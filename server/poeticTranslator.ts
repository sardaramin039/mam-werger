import { POETIC_SYSTEM_INSTRUCTION } from "./prompts";
import {
  getModelChainForTask,
  getThinkingLevel,
  isModelUnavailableError,
  isPerModelQuotaError,
  markModelUnavailable,
  prioritizeAvailableModels,
} from "./modelConfig";
import {
  withGeminiRotation,
  classifyGeminiError,
  AllKeysUnavailableError,
} from "./geminiKeyPool";
import { parseJsonObject } from "./jsonParser";
import { auditPoemProsody, detectSourceProsodyHint } from "./kurdishProsody";
import { postProcessKurdishSorani } from "./kurdishPostProcessor";
import { buildFewShotBlock } from "./fewShotExamples";

const looksLikeRawJsonLeak = (text: string): boolean => {
  const t = text.trim();
  return (
    t.startsWith("{") &&
    /"(?:faithfulLines|draft|translation|blueprint|rhymeBank)"\s*:/.test(t)
  );
};

export interface PoeticTranslationParams {
  sourceText: string;
  sourceLang: string;
  targetLang: string;
  styleDirective: string;
  instructions?: string;
  poetryOptions?: any;
  preserveMarkers?: boolean;
  totalBudgetMs?: number;
}

export interface PoeticTranslationResult {
  translation: string;
  phonetics?: string;
  modelUsed: string;
  inputChars: number;
  outputChars: number;
  usedFallback?: boolean;
  sdkUsage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
  };
}

const DEFAULT_TOTAL_BUDGET_MS = 180_000;

const sumNumeric = (a: number | undefined, b: number | undefined): number | undefined => {
  if (typeof a !== "number" && typeof b !== "number") return undefined;
  return (typeof a === "number" ? a : 0) + (typeof b === "number" ? b : 0);
};

const readUsageTokens = (interaction: any): { input?: number; output?: number } => {
  const usage = interaction?.usage || interaction?.usage_metadata;
  if (!usage || typeof usage !== "object") return {};
  const input =
    typeof usage.total_input_tokens === "number"
      ? usage.total_input_tokens
      : typeof usage.input_tokens === "number"
      ? usage.input_tokens
      : typeof usage.prompt_token_count === "number"
      ? usage.prompt_token_count
      : undefined;
  const output =
    typeof usage.total_output_tokens === "number"
      ? usage.total_output_tokens
      : typeof usage.output_tokens === "number"
      ? usage.output_tokens
      : typeof usage.candidates_token_count === "number"
      ? usage.candidates_token_count
      : undefined;
  return { input, output };
};

export const runPoeticTwoPassTranslation = async (
  params: PoeticTranslationParams
): Promise<PoeticTranslationResult> => {
  const {
    sourceText,
    sourceLang,
    targetLang,
    styleDirective,
    instructions = "",
    poetryOptions,
    preserveMarkers = false,
    totalBudgetMs = DEFAULT_TOTAL_BUDGET_MS,
  } = params;

  const getActiveModelChain = () => {
    const base = prioritizeAvailableModels(getModelChainForTask("translate_poetic"));
    const fresh = base.filter((m) => !requestFailedModels.has(m));
    return fresh.length > 0 ? fresh : base;
  };
  const requestFailedModels = new Set<string>();
  const modelChain = getActiveModelChain();
  let modelUsed = modelChain[0] || "gemini-3-flash-preview";
  const auditThinkingLevel = getThinkingLevel("translate_poetic", true);
  const safeTotalBudgetMs = Math.max(45_000, totalBudgetMs);
  const deadlineMs = Date.now() + safeTotalBudgetMs;

  const isPoeticSchemaOrConfigError = (err: any): boolean => {
    const status = err?.statusCode ?? err?.status;
    if (status !== 400 && status !== 422) return false;
    const text = [err?.message, typeof err?.body === "string" ? err.body : "", err?.error?.message]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return (
      text.includes("schema") ||
      text.includes("response_format") ||
      text.includes("thinking_level") ||
      text.includes("generation_config") ||
      text.includes("is not supported")
    );
  };

  const runPoeticCallWithModelChain = async (
    prompt: string,
    thinking: "low" | "high",
    schema: Record<string, any>,
    timeoutMs: number
  ): Promise<{ interaction: any; model: string }> => {
    const activeChain = getActiveModelChain();
    let lastErr: any = null;
    for (let i = 0; i < activeChain.length; i++) {
      const candidateModel = activeChain[i];
      const remaining = deadlineMs - Date.now();
      if (remaining < 10_000 && i > 0) break;
      // On tight sync budgets (<= 60s), cap any model attempt while untried backups remain
      // so a stalled model in Pass 1/2/3 never starves failover models.
      const effectiveTimeoutMs =
        i < activeChain.length - 1 && safeTotalBudgetMs <= 60_000
          ? Math.min(timeoutMs, 11_000)
          : timeoutMs;
      const callTimeoutMs = Math.max(10_000, Math.min(effectiveTimeoutMs, remaining - 2_000));
      const supportsThinkingLevel =
        candidateModel === "gemini-helium" || candidateModel === "gemini-3-flash-preview";
      try {
        const requestBody: any = {
          model: candidateModel,
          input: [{ type: "text", text: prompt }],
          system_instruction: POETIC_SYSTEM_INSTRUCTION,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema,
          },
          store: false,
        };
        if (supportsThinkingLevel) {
          requestBody.generation_config = { thinking_level: thinking };
        }
        const interaction = await withGeminiRotation(
          (ai) =>
            ai.interactions.create(requestBody, {
              timeout_ms: callTimeoutMs,
              retries: { strategy: "none" },
            }),
          { requestTimeoutMs: callTimeoutMs + 2_000, retryOnTimeout: false, maxQuotaRotations: 3 }
        );
        return { interaction, model: candidateModel };
      } catch (err: any) {
        lastErr = err;
        if (err instanceof AllKeysUnavailableError && err.statusCode === 503 && err.health.coolingDownKeys === 0) {
          throw err;
        }
        const cls = classifyGeminiError(err);
        if (cls.category === "abort") {
          throw err;
        }
        requestFailedModels.add(candidateModel);
        if (isModelUnavailableError(err) || isPerModelQuotaError(err) || err?._multiKeyQuotaExhausted) {
          if (isModelUnavailableError(err) || cls.isDailyQuota) {
            markModelUnavailable(candidateModel);
          } else if (err?._multiKeyQuotaExhausted) {
            const rpmCooldownMs = Math.min(120_000, Math.max(45_000, cls.retryAfterMs ?? 60_000));
            markModelUnavailable(candidateModel, rpmCooldownMs);
          } else {
            const rpmCooldownMs = Math.min(120_000, Math.max(15_000, cls.retryAfterMs ?? 30_000));
            markModelUnavailable(candidateModel, rpmCooldownMs);
          }
          if (i < activeChain.length - 1) {
            console.warn(
              `[PoeticTranslator] Model ${candidateModel} unavailable (404/per-model quota); failing over to ${activeChain[i + 1]}`
            );
            continue;
          }
          throw err;
        }
        if (cls.category === "transient") {
          markModelUnavailable(candidateModel, 30_000);
        }
        if (isPoeticSchemaOrConfigError(err)) {
          try {
            const fallbackInteraction = await withGeminiRotation(
              (ai) =>
                ai.interactions.create(
                  {
                    model: candidateModel,
                    input: [{ type: "text", text: prompt }],
                    system_instruction: POETIC_SYSTEM_INSTRUCTION,
                    store: false,
                  },
                  { timeout_ms: callTimeoutMs, retries: { strategy: "none" } }
                ),
              { requestTimeoutMs: callTimeoutMs + 2_000, retryOnTimeout: false, maxQuotaRotations: 3 }
            );
            return { interaction: fallbackInteraction, model: candidateModel };
          } catch (retryErr: any) {
            lastErr = retryErr;
            if (isModelUnavailableError(retryErr)) {
              markModelUnavailable(candidateModel);
            }
          }
        } else if (cls.category === "client_error") {
          throw err;
        }
        if (i < activeChain.length - 1) {
          console.info(
            `[PoeticTranslator] Failing over from ${candidateModel} (${cls.reason}) to ${activeChain[i + 1]}`
          );
        }
      }
    }
    throw lastErr || new Error("نەتوانرا هۆنراوەکە لەلایەن مۆدێلەکانەوە وەربگێڕدرێت.");
  };

  const keepMeterRhyme = poetryOptions?.preserveMeterAndRhyme !== false;
  const includeAnalysis = poetryOptions?.includePoeticAnalysis === true;

  const hasCueMarkers = sourceText.includes("<<<CUE_");
  const markerRule = preserveMarkers
    ? "\n- MARKER PRESERVATION (MANDATORY): The source contains <<<SEG_N>>> ... <<<END_N>>> markers. Keep every single marker verbatim with the exact same N, placing that segment's translated verse inside its matching markers, while STILL maintaining ONE unified rhyme, refrain, meter, and voice across ALL segments together!"
    : hasCueMarkers
    ? "\n- SUBTITLE MARKER PRESERVATION (MANDATORY): The source contains <<<CUE_N>>> ... <<<END_N>>> markers. Keep every single marker verbatim with the exact same N, placing that cue's translated verse inside its matching markers, while STILL maintaining ONE unified rhyme, refrain, meter, and voice across ALL cues together!"
    : "";

  const sourceHint = detectSourceProsodyHint(sourceText);
  const sourceSchemeGuide =
    sourceHint.detectedScheme === "ghazal"
      ? `Detected source structure: GHAZAL/QASIDA (${sourceHint.sourceLineCount} lines — classical AA BA CA DA... rhyme scheme! Lines 1, 2, 4, 6... MUST share one unified end-rhyme; odd unrhymed lines 3, 5, 7... are FREE_POS and MUST NOT have a forced rhyme or refrain!).`
      : sourceHint.detectedScheme === "abab"
      ? `Detected source structure: ALTERNATING QUATRAIN (${sourceHint.sourceLineCount} lines — ABAB rhyme scheme! Line 1 rhymes with Line 3, Line 2 rhymes with Line 4 — using DISTINCT Kurdish rhyming words, never repeating the exact same word!).`
      : sourceHint.detectedScheme === "couplets"
      ? `Detected source structure: MASNAVI / COUPLETS (${sourceHint.sourceLineCount} lines — AA BB CC... where each pair shares its own rhyme).`
      : sourceHint.detectedScheme === "monorhyme"
      ? `Detected source structure: MONORHYME / UNIFIED RHYME (${sourceHint.sourceLineCount} lines — keep one unified rhyme across rhyming lines).`
      : `Detected source structure: inspect the source carefully — preserve meter, rhyme, and refrain if the source uses them; do NOT force artificial rhyme onto free verse.`;

  const sourceRefrainNote = sourceHint.sourceRefrain
    ? `\nSource refrain detected: "${sourceHint.sourceRefrain}" — preserve an EQUIVALENT recurring natural Kurdish refrain with the EXACT SAME polarity/meaning (e.g., if source refrain is negative like "نیست" / "never" / "no", the Kurdish refrain MUST stay negative like "نییە" / "هەرگیز" — NEVER flip it to an affirmative word like "بێت"!).`
    : "";

  const poeticFewShotBlock = buildFewShotBlock({
    register: "POETIC",
    targetLang,
    maxExamples: 1,
  });

  // PASS 1: Meaning-First Anchoring (faithfulLines BEFORE rhyme!) + metrical Kurdish poetic draft
  const pass1Prompt = `
PASS 1 — MEANING-FIRST LITERAL GLOSS & METRICAL POETIC DRAFT (${sourceLang} → ${targetLang})

${styleDirective}
${sourceSchemeGuide}${sourceRefrainNote}
${poeticFewShotBlock ? `\n${poeticFewShotBlock}\n` : ""}${instructions ? `\nREFERENCE DICTIONARIES, GLOSSARY & DIRECTIVES (USE ACTIVELY FOR PURE, ELOQUENT ${targetLang}):\n${instructions}` : ""}${markerRule}

MANDATORY ORDER OF WORK (DO NOT SKIP STEP 1!):
1. **STEP 1 — faithfulLines (MOST IMPORTANT):** First translate EVERY source line/hemistich literally and faithfully into plain, accurate ${targetLang} prose inside the "faithfulLines" array — one entry per source line!
   - Preserve 100% of the exact meaning, subject, tense, emotion, metaphor, and **polarity (negation vs affirmation!)**.
   - Catch **false friends** immediately (especially Persian→Kurdish: Persian "چرا" = "بۆچی" NOT lamp; "غمخوار" = "خەمخۆر/هاودەم"; "قرار" = "ئارامی/قەرار"; "دگر" = "ئیدی/چیتر"; "گر" = "ئەگەر"; "سخت" = "سەخت/دژوار"; "بار" = "جار/بار").
   - ZERO inventions, ZERO omissions!
2. **STEP 2 — METER & RHYME THAT FIT THE MEANING (NOT VICE VERSA!):**
   - Choose a classic, compact, musical Kurdish syllabic meter (کێشی بڕگەیی — e.g., **10 (5+5), 11, 12 (6+6), 14 (7+7), or 16 (8+8)** syllables). Do NOT bloat lines to 17–19 syllables with padding filler!
   - Count every syllable honestly in your head (include short Kurdish *bizroke* vowels like بِکە=2, بِڵێ=2, بِرین=2, چاوِم=2, دەزانِم=3, دەناڵێنِم=4).
   - ${keepMeterRhyme ? `Choose 4–6 100% REAL, common, pure ${targetLang} rhyming words (سەروا) using rich rhyme families like **-ان، -ار، -او، -ێ، -ە، -ین، -انە، -وو** that **DIRECTLY EXPRESS THE IDEAS INSIDE faithfulLines**! NEVER choose impossible 1-syllable pronouns (like "تۆ") that trap you into ending another line with "بۆ", NEVER invent fake/non-existent words (like "تالیان"), and NEVER choose random rhyming words that force you to invent fake scenes (like adding "spring", "a killed heart", "the poor", or "cold and warm breath").` : `Craft natural musical cadence suited to free/modern verse.`}
3. **STEP 3 — draft:** Write the COMPLETE poem matching BOTH your "faithfulLines" meaning (100% faithful, zero hallucinations!) AND strict balanced Kurdish meter (same syllable count across ALL lines, ±1 max) + real distinct rhyme + accurate refrain (if source has one)!

STRICTLY FORBIDDEN IN DRAFT:
- NEVER sacrifice, twist, invent, or drop meaning just to hit a rhyme word! If a rhyme forces a fake meaning, CHANGE THE RHYME WORD — never change the author's meaning!
- NEVER end ANY line with a dangling preposition, conjunction, or filler word ("بۆ", "لە", "بە", "کە", "تاوەکو", "و", "بێ", "هیچ", "دا" without a real verb)!
- NEVER invent fake/non-existent Kurdish words just to rhyme!
- NEVER flip negation/affirmation (e.g., source "نیست / no / not" → Kurdish MUST stay "نییە / نە / نا", NEVER "بێت"!).
- NEVER leave Persian/Arabic false friends or unadapted Persian spellings (write "ئاهـ / ئاخ", "ناڵە / فەغان", "خەمخۆر", "ئەوین / عیشق", "تەنیایی" — proper Sorani ک، ی، ێ، ڕ، ڵ، ۆ، ە!).
- NEVER pad lines with empty filler words ("لە ناو ئەم", "هەرگیز", "ئەی هاوار", "بەڕاستی") just to stretch syllables.
- NEVER repeat identical end-words ("تۆ / تۆ / تۆ") as a fake rhyme.
- In a Ghazal (AA BA), leave unrhymed lines (L3, L5, L7...) natural and free of forced rhyme/refrain.

--- SOURCE POEM ---
${sourceText}
--- END SOURCE POEM ---

Return strictly JSON: { "faithfulLines": ["<exact literal meaning of source line 1>", "..."], "form": "<ghazal/masnavi/couplets/abab/monorhyme/free>", "meterTarget": "<exact compact syllable count per line, e.g., 12 or 14>", "rhymeBank": "<4-6 real Kurdish rhyming words that FIT faithfulLines>", "rhymeFamily": "<exact Kurdish rhyme suffix WITHOUT refrain, e.g., ار or ان>", "refrain": "<exact recurring natural Kurdish refrain matching source polarity, or empty string>", "blueprint": "<concise note on core meaning, tone, meter, rhyme, and refrain>", "draft": "<complete drafted poem>" }`;

  const pass1Schema = {
    type: "object",
    properties: {
      faithfulLines: { type: "array", items: { type: "string" } },
      form: { type: "string" },
      meterTarget: { type: "string" },
      rhymeBank: { type: "string" },
      rhymeFamily: { type: "string" },
      refrain: { type: "string" },
      blueprint: { type: "string" },
      draft: { type: "string" },
    },
    required: ["faithfulLines", "draft"],
  };
  const pass1TimeoutMs = Math.min(60_000, Math.max(18_000, Math.floor(safeTotalBudgetMs * 0.4)));
  const pass1Start = Date.now();

  const pass1Res = await runPoeticCallWithModelChain(pass1Prompt, "low", pass1Schema, pass1TimeoutMs);
  const draftInteraction = pass1Res.interaction;
  modelUsed = pass1Res.model;

  const pass1Ms = Date.now() - pass1Start;
  const draftRaw = (draftInteraction.output_text || "").trim();
  const parsedDraft = parseJsonObject<{
    faithfulLines?: string[];
    form?: string;
    meterTarget?: string;
    rhymeBank?: string;
    rhymeFamily?: string;
    refrain?: string;
    blueprint?: string;
    draft?: string;
  }>(draftRaw);
  const lockedForm =
    sourceHint.detectedScheme !== "none"
      ? sourceHint.detectedScheme
      : String(parsedDraft?.form || "").trim();
  const faithfulLines = Array.isArray(parsedDraft?.faithfulLines)
    ? parsedDraft!.faithfulLines.map((s) => String(s || "").trim()).filter(Boolean)
    : [];
  const faithfulGlossBlock =
    faithfulLines.length > 0
      ? `LOCKED FAITHFUL MEANING (GROUND TRUTH — DO NOT INVENT, DROP, OR FLIP POLARITY!):\n${faithfulLines
          .map((l, idx) => `L${idx + 1}: ${l}`)
          .join("\n")}\n`
      : "";
  const meterTargetNum = parseInt(String(parsedDraft?.meterTarget || ""), 10);
  const meterTargetHint =
    Number.isFinite(meterTargetNum) && meterTargetNum >= 6 && meterTargetNum <= 20
      ? meterTargetNum
      : 0;
  const rhymeBank = String(parsedDraft?.rhymeBank || "").trim();
  const blueprint = String(parsedDraft?.blueprint || "").trim();
  const rawDraftCandidate = String(parsedDraft?.draft || "").trim();
  const safeDraftFallback = !looksLikeRawJsonLeak(draftRaw) ? draftRaw : "";
  const draftPoemRaw = (rawDraftCandidate || safeDraftFallback).trim();

  if (!draftPoemRaw) {
    throw new Error("نەتوانرا دەقی هۆنراوەکە دابڕێژرێت.");
  }

  const draftPoem = postProcessKurdishSorani(draftPoemRaw, { targetLang }).text;

  // Let the analyzer discover the ACTUAL Kurdish rhyme/refrain formed in the draft
  // instead of blindly forcing a source-language suffix (like Persian "-ها") onto Kurdish lines.
  const draftAudit = auditPoemProsody({
    sourceText,
    targetText: draftPoem,
    formHint: lockedForm || undefined,
  });

  // PASS 2: Adversarial Poetic Critic & Final Polish (anchored on faithfulLines + exact word syllable counts!)
  const targetSylForPass2 =
    draftAudit.medianSyllables >= 6 && draftAudit.medianSyllables <= 16
      ? draftAudit.medianSyllables
      : meterTargetHint || draftAudit.medianSyllables;
  const pass2Prompt = `
PASS 2 — POETIC MEANING, METER & ELOQUENCE CRITIC (${sourceLang} → ${targetLang})

You are a Master Kurdish Poet & Brutally Honest Literary Editor auditing a draft translation.
Your job is to catch and FIX every meaning distortion, hallucination, false friend, polarity flip, filler word, and syllable imbalance — NEVER letting rhyme hijack truth!
${instructions ? `\nREFERENCE DICTIONARIES, GLOSSARY & DIRECTIVES (MUST RESPECT & APPLY):\n${instructions}\n` : ""}
AUDIT CHECKLIST (ALL MANDATORY — FIX EVERY SINGLE FAILURE):
1. **ORIGINAL MEANING & ANTI-HALLUCINATION (واتای ڕەسەن و ڕێگری لە خەیاڵ‌کردن — #1 PRIORITY):**
   Compare EVERY line of the draft directly against BOTH the ORIGINAL SOURCE POEM and the LOCKED FAITHFUL MEANING below.
   - If the draft **invented** any image, person, or idea not in the source (e.g., adding "بەهار", "هەژار", "دڵێک کوژراوە", "غەریبم", "ئەی هاوار"), **DELETE IT** and restore the true source meaning!
   - If the draft **flipped negation/affirmation** (e.g., source "نیست" / "no" turned into "بێت"), **FIX IT** immediately so negation stays exact ("نییە")!
   - Fix any Persian→Kurdish false friend (e.g., Persian "چرا" = "بۆچی", NOT "چرا"/lamp!).
2. ${keepMeterRhyme ? `**STRICT METER (کێش), RHYME (سەروا) & REFRAIN (ڕەدیف) USING EXACT WORD SYLLABLES:**
   Look at the **Words:** syllable breakdown measured in code below (DO NOT guess counts — add the numbers in parentheses!).
   - Adjust word choice on EVERY line so ALL lines match **~${targetSylForPass2} syllables (max ±1 across the entire poem — ideally EXACT same count on every line!)**. Remove bloated filler words if a line is too long!
   - Every RHYME_POS line MUST share one REAL distinct Kurdish rhyme family (NO identical repeated words, NO "-ۆری" mixed with "-اری", NO invented fake words, NO dangling prepositions like "بۆ"/"لە"/"بە"/"تاوەکو", NO meaningless particles "دا"/"ها"/"جا").
   - If the source uses a refrain, keep its natural equivalent with the exact same polarity on every RHYME_POS line.
   - Lines marked FREE_POS (e.g., line 3 of a ghazal) stay unrhymed and natural!` : `**LYRICAL CADENCE:** Smooth out awkward rhythm or clunky line endings.`}
3. **PURE, ELOQUENT SORANI KURDISH (کوردیی پاراو):** Use standard Sorani Unicode (ک، ی، ێ، ڕ، ڵ، ۆ، ە) and natural Kurdish vocabulary (never leave raw Persian spellings like "آه", "فغان", "عشق", "چرا"=why when pure Kurdish fits).
4. **LIVING POETIC VOICE — NOT DRY GRAMMAR:** Read every line aloud. Smooth stiff syntax into musical, natural, emotional verse — zero clumsy synonym-pair stuffing ("X و Y + verb") and zero word-for-word literal idioms.
5. **CLEAN VERSE FORMATTING:** Keep exact line/couplet/stanza structure matching the source poem.${markerRule}
6. ${includeAnalysis ? 'Append a concise section after the poem titled "**شیکردنەوەی هونەریی وەرگێڕانەکە**" detailing how meaning, meter (کێش), rhyme (سەروا), refrain (ڕەدیف), eloquent Kurdish diction, and poetic imagery were preserved.' : 'Output ONLY the final polished poem with ZERO prose explanations or meta-commentary.'}

${faithfulGlossBlock}${blueprint ? `BLUEPRINT FROM PASS 1:\n${blueprint}\n` : ""}${rhymeBank ? `RHYME BANK CANDIDATES: ${rhymeBank}\n` : ""}${keepMeterRhyme && draftAudit.formattedReport ? `\n${draftAudit.formattedReport}\n` : ""}
--- ORIGINAL SOURCE POEM ---
${sourceText}
--- END SOURCE POEM ---

--- DRAFT TO AUDIT & POLISH ---
${draftPoem}
--- END DRAFT ---

Return strictly JSON: { "translation": "<final perfected poem>", "phonetics": "<optional 1-line note on meter/cadence & rhyme, or empty string>" }`;

  const pass2Schema = {
    type: "object",
    properties: {
      translation: { type: "string" },
      phonetics: { type: "string" },
    },
    required: ["translation"],
  };

  const runPolishCall = async (thinking: "low" | "high", timeoutMs: number) => {
    const res = await runPoeticCallWithModelChain(pass2Prompt, thinking, pass2Schema, timeoutMs);
    modelUsed = res.model;
    return res.interaction;
  };

  const remainingAfterPass1 = deadlineMs - Date.now();
  const allowHighAudit = process.env.POETIC_AUDIT_THINKING?.trim().toLowerCase() === "high";
  const useHighForPass2 =
    allowHighAudit && auditThinkingLevel === "high" && remainingAfterPass1 >= 55_000;
  const pass2Start = Date.now();
  let pass2ThinkingUsed: "low" | "high" = useHighForPass2 ? "high" : "low";
  let polishInteraction: any = null;
  let usedFallback = false;

  if (remainingAfterPass1 >= 15_000) {
    // Low-thinking audit avoids repeated gemini-helium high-thinking ETIMEDOUT stalls while keeping the full 2-pass critic checklist
    const primaryPass2TimeoutMs = useHighForPass2
      ? Math.min(85_000, Math.max(25_000, remainingAfterPass1 - 30_000))
      : Math.min(75_000, Math.max(15_000, remainingAfterPass1 - 3_000));

    try {
      polishInteraction = await runPolishCall(pass2ThinkingUsed, primaryPass2TimeoutMs);
    } catch (pass2Err: any) {
      const remainingForRescue = deadlineMs - Date.now();
      if (useHighForPass2 && remainingForRescue >= 18_000) {
        const rescueTimeoutMs = Math.min(50_000, Math.max(12_000, remainingForRescue - 3_000));
        console.warn(
          `[PoeticTranslator] Pass 2 (high) failed (${pass2Err?.code || pass2Err?.name || "error"}); retrying with low thinking (${rescueTimeoutMs}ms budget).`
        );
        pass2ThinkingUsed = "low";
        try {
          polishInteraction = await runPolishCall("low", rescueTimeoutMs);
        } catch (rescueErr: any) {
          usedFallback = true;
          console.warn(
            `[PoeticTranslator] Pass 2 rescue (low) failed (${rescueErr?.code || rescueErr?.name || "error"}); returning Pass 1 blueprint draft.`
          );
        }
      } else {
        usedFallback = true;
        console.warn(
          `[PoeticTranslator] Pass 2 failed (${pass2Err?.code || pass2Err?.name || "error"}); returning Pass 1 blueprint draft.`
        );
      }
    }
  } else {
    usedFallback = true;
    console.warn(
      `[PoeticTranslator] Insufficient budget (${remainingAfterPass1}ms) for Pass 2; returning Pass 1 blueprint draft.`
    );
  }

  const pass2Ms = Date.now() - pass2Start;
  const polishRaw = polishInteraction ? (polishInteraction.output_text || "").trim() : "";
  const parsedPolish = polishRaw
    ? parseJsonObject<{ translation?: string; phonetics?: string }>(polishRaw)
    : null;
  const polishCandidateRaw = String(parsedPolish?.translation || "").trim();
  const safePolishFallback =
    polishRaw && !looksLikeRawJsonLeak(polishRaw) ? polishRaw : "";
  const polishChosenRaw = (polishCandidateRaw || safePolishFallback || draftPoem).trim();
  let finalTranslation = postProcessKurdishSorani(polishChosenRaw, { targetLang }).text;
  const finalPhonetics = parsedPolish?.phonetics ? String(parsedPolish.phonetics).trim() : undefined;

  // PASS 3: Conditional targeted repair ONLY if deterministic prosody check finds real broken meter/rhyme/refrain
  let pass3Ms = 0;
  let repairInteraction: any = null;
  let repairRaw = "";
  let repairPromptChars = 0;
  let bestAudit = auditPoemProsody({
    sourceText,
    targetText: finalTranslation,
    formHint: lockedForm || draftAudit.detectedScheme || undefined,
  });

  // Never let Pass 2 silently collapse/drop lines compared to the Pass 1 draft
  if (
    draftAudit.totalLines >= 2 &&
    bestAudit.totalLines < draftAudit.totalLines &&
    !usedFallback
  ) {
    finalTranslation = draftPoem;
    bestAudit = draftAudit;
    usedFallback = true;
  }

  const remainingForRepair = deadlineMs - Date.now();
  const needsProsodyRepair =
    bestAudit.issueCount > 0 ||
    (bestAudit.detectedScheme !== "none" && bestAudit.meterSpread > 2);
  if (
    keepMeterRhyme &&
    !usedFallback &&
    bestAudit.totalLines >= 2 &&
    needsProsodyRepair &&
    remainingForRepair >= 14_000
  ) {
    const repairStart = Date.now();
    const repairPrompt = `
PASS 3 — SURGICAL METER (کێش), RHYME (سەروا) & REFRAIN (ڕەدیف) REPAIR (${sourceLang} → ${targetLang})

Our code-based Sorani prosody analyzer measured every word's exact syllable count and found ${bestAudit.issueCount} issue(s) (meter spread: ${bestAudit.meterSpread}, min=${bestAudit.minSyllables}, max=${bestAudit.maxSyllables}).
Repair ONLY the flagged/uneven lines using the exact **Words:** counts below — WITHOUT EVER sacrificing, inventing, or flipping the poem's true meaning!

MANDATORY RULES:
1. **EXACT METER (کێش):** Target **~${bestAudit.medianSyllables} syllables** on EVERY line (spread ≤ 1 ideally, max ±1). Add the exact numbers inside parentheses in **Words:** — trim filler words or choose crisper Kurdish synonyms to hit the exact count!
2. ${bestAudit.rhymeFamily ? `Unified real distinct end-rhyme family "-${bestAudit.rhymeFamily}" (NO identical repeated words, NO "-ۆری" mixed with "-اری")` : "Matching real distinct end-rhyme across RHYME_POS lines"}
3. ${bestAudit.refrain ? `EXACT recurring refrain "${bestAudit.refrain}" at the end of every RHYME_POS line (keep source polarity!)` : `Do NOT invent a fake refrain or tack on meaningless particles ("دا", "ها", "جا")`}
4. Leave FREE_POS lines unrhymed and natural; ONLY enforce rhyme on RHYME_POS lines!
5. **MEANING GUARD (#1):** Every repaired line MUST still accurately match the **LOCKED FAITHFUL MEANING** and **ORIGINAL SOURCE POEM** below! NEVER invent unstated stories/images, NEVER flip negation, NEVER use raw Persian spellings.
6. Keep the exact same number of lines (${bestAudit.totalLines} lines).
${faithfulGlossBlock}${instructions ? `\nREFERENCE DICTIONARIES & GLOSSARY:\n${instructions}\n` : ""}${rhymeBank ? `\nREAL KURDISH RHYME BANK: ${rhymeBank}\n` : ""}${markerRule}

${bestAudit.formattedReport}

--- ORIGINAL SOURCE POEM ---
${sourceText}
--- END SOURCE POEM ---

--- CURRENT POEM TO REPAIR ---
${finalTranslation}
--- END CURRENT POEM ---

Return strictly JSON: { "meaningPreserved": true, "translation": "<repaired complete poem with exact same line structure>" }`;

    repairPromptChars = repairPrompt.length;
    try {
      const repairRes = await runPoeticCallWithModelChain(
        repairPrompt,
        "low",
        {
          type: "object",
          properties: {
            meaningPreserved: { type: "boolean" },
            translation: { type: "string" },
          },
          required: ["translation"],
        },
        Math.min(40_000, Math.max(12_000, remainingForRepair - 2_000))
      );
      repairInteraction = repairRes.interaction;
      repairRaw = (repairInteraction.output_text || "").trim();
      const parsedRepair = parseJsonObject<{ meaningPreserved?: boolean; translation?: string }>(repairRaw);
      const candidateRaw = String(parsedRepair?.translation || "").trim();
      const meaningOk = parsedRepair?.meaningPreserved !== false;
      if (candidateRaw && !looksLikeRawJsonLeak(candidateRaw) && meaningOk) {
        const candidate = postProcessKurdishSorani(candidateRaw, { targetLang }).text;
        const candidateAudit = auditPoemProsody({
          sourceText,
          targetText: candidate,
          formHint: lockedForm || bestAudit.detectedScheme || undefined,
        });
        // Never regress or drop lines: only accept repair when line count holds AND prosody/spread improves
        const sameLineCount = candidateAudit.totalLines === bestAudit.totalLines;
        const improvedScore = candidateAudit.prosodyScore > bestAudit.prosodyScore;
        const tiedBetterIssues =
          candidateAudit.prosodyScore === bestAudit.prosodyScore &&
          (candidateAudit.issueCount < bestAudit.issueCount ||
            (candidateAudit.issueCount === bestAudit.issueCount &&
              candidateAudit.meterSpread < bestAudit.meterSpread));
        if (sameLineCount && (improvedScore || tiedBetterIssues)) {
          finalTranslation = candidate;
          modelUsed = repairRes.model;
          bestAudit = candidateAudit;
        }
      }
    } catch (repairErr: any) {
      console.warn(
        `[PoeticTranslator] Pass 3 prosody repair skipped (${repairErr?.code || repairErr?.name || "error"}).`
      );
    }
    pass3Ms = Date.now() - repairStart;
  }

  console.info(
    `[PoeticTranslator] Completed pass1Ms=${pass1Ms} pass2Ms=${pass2Ms} pass3Ms=${pass3Ms} pass2Thinking=${pass2ThinkingUsed} usedFallback=${usedFallback} prosodyScore=${bestAudit.prosodyScore} issues=${bestAudit.issueCount}`
  );

  const u1 = readUsageTokens(draftInteraction);
  const u2 = polishInteraction ? readUsageTokens(polishInteraction) : {};
  const u3 = repairInteraction ? readUsageTokens(repairInteraction) : {};
  const totalInputTokens = sumNumeric(sumNumeric(u1.input, u2.input), u3.input);
  const totalOutputTokens = sumNumeric(sumNumeric(u1.output, u2.output), u3.output);

  return {
    translation: finalTranslation,
    phonetics: finalPhonetics,
    modelUsed,
    inputChars:
      pass1Prompt.length +
      (polishInteraction ? pass2Prompt.length : 0) +
      repairPromptChars,
    outputChars: draftRaw.length + polishRaw.length + repairRaw.length,
    ...(usedFallback ? { usedFallback: true } : {}),
    ...(totalInputTokens !== undefined || totalOutputTokens !== undefined
      ? {
          sdkUsage: {
            total_input_tokens: totalInputTokens,
            total_output_tokens: totalOutputTokens,
          },
        }
      : {}),
  };
};
