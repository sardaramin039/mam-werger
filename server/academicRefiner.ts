import { buildSystemInstruction } from "./prompts";
import { getModelChainForTask, getThinkingLevel, ModelTask } from "./modelConfig";
import { executeInteractionWithModelChain } from "./textPipeline";
import { parseJsonObject } from "./jsonParser";
import {
  buildMaskingDirective,
  maskImmutableTokens,
  unmaskImmutableTokens,
} from "./tokenMasking";
import { postProcessKurdishSorani } from "./kurdishPostProcessor";
import { buildFewShotBlock } from "./fewShotExamples";

export interface AcademicGlossaryEntry {
  source: string;
  target: string;
  context?: string;
}

export interface AcademicRefinerParams {
  sourceText: string;
  sourceLang: string;
  targetLang: string;
  style: string;
  domain?: string;
  styleDirective?: string;
  instructions?: string;
  glossary?: AcademicGlossaryEntry[];
  totalBudgetMs?: number;
}

export interface AcademicRefinerResult {
  translation: string;
  phonetics?: string;
  modelUsed: string;
  inputChars: number;
  outputChars: number;
  usedFallback?: boolean;
  missingTokens?: string[];
  sdkUsage?: any;
}

const DEFAULT_ACADEMIC_BUDGET_MS = 165_000;

function sumUsage(u1: any, u2: any): any {
  if (!u1 && !u2) return undefined;
  const in1 = Number(u1?.total_input_tokens ?? u1?.input_tokens ?? u1?.prompt_token_count ?? 0);
  const out1 = Number(u1?.total_output_tokens ?? u1?.output_tokens ?? u1?.candidates_token_count ?? 0);
  const in2 = Number(u2?.total_input_tokens ?? u2?.input_tokens ?? u2?.prompt_token_count ?? 0);
  const out2 = Number(u2?.total_output_tokens ?? u2?.output_tokens ?? u2?.candidates_token_count ?? 0);
  if (in1 + out1 + in2 + out2 === 0) return undefined;
  return {
    total_input_tokens: in1 + in2,
    total_output_tokens: out1 + out2,
  };
}

function buildGlossaryBlock(glossary?: AcademicGlossaryEntry[]): string {
  if (!glossary || glossary.length === 0) return "";
  const lines = glossary
    .filter((g) => g.source?.trim() && g.target?.trim())
    .slice(0, 60)
    .map((g) => `- "${g.source.trim()}" → "${g.target.trim()}"${g.context ? ` (${g.context.trim()})` : ""}`);
  if (lines.length === 0) return "";
  return [
    "### LOCKED TERMINOLOGY & ENTITIES (MANDATORY EXACT USE) ###",
    ...lines,
    "### END LOCKED TERMINOLOGY ###",
  ].join("\n");
}

/**
 * Two-pass academic/legal/religious translation refiner:
 * Pass 1 produces a faithful draft with masked immutable tokens & locked terminology.
 * Pass 2 performs adversarial QA checking epistemic modality, completeness, terminology,
 * numbers, placeholders, and target-language orthography. Falls back safely to Pass 1 draft
 * if time budget runs low or Pass 2 fails transiently.
 */
export async function runAcademicTwoPassTranslation(
  params: AcademicRefinerParams
): Promise<AcademicRefinerResult> {
  const {
    sourceText,
    sourceLang,
    targetLang,
    style,
    domain = "academic",
    styleDirective = "",
    instructions = "",
    glossary,
    totalBudgetMs = DEFAULT_ACADEMIC_BUDGET_MS,
  } = params;

  const task: ModelTask = "translate_academic";
  const models = getModelChainForTask(task);
  const deadlineMs = Date.now() + Math.max(45_000, totalBudgetMs);

  const systemInstruction = buildSystemInstruction({
    taskMode: "translate",
    register: style,
    targetLang,
    domain,
  });

  const { maskedText, tokens } = maskImmutableTokens(sourceText);
  const maskingDirective = buildMaskingDirective(tokens);
  const glossaryBlock = buildGlossaryBlock(glossary);
  const fewShotBlock = buildFewShotBlock({
    register: style,
    domain,
    targetLang,
    maxExamples: 1,
  });

  const responseFormat = {
    type: "text",
    mime_type: "application/json",
    schema: {
      type: "object",
      properties: {
        translation: { type: "string" },
        phonetics: { type: "string" },
      },
      required: ["translation"],
    },
  };

  // PASS 1: Faithful structured draft (low thinking prevents stalls before a draft exists)
  const pass1Prompt = [
    `PASS 1 — HIGH-FIDELITY ACADEMIC DRAFT (${sourceLang} → ${targetLang})`,
    `Domain: ${domain}. Style: ${style}.`,
    styleDirective,
    fewShotBlock,
    glossaryBlock,
    maskingDirective,
    instructions ? `ADDITIONAL INSTRUCTIONS:\n${instructions}` : "",
    "--- SOURCE CONTENT TO TRANSLATE ---",
    maskedText,
    "--- END OF SOURCE CONTENT ---",
    'Return strictly JSON: { "translation": "<complete faithful draft>", "phonetics": "" }',
  ]
    .filter(Boolean)
    .join("\n\n");

  const pass1Budget = Math.min(70_000, Math.max(20_000, Math.floor(totalBudgetMs * 0.45)));
  const pass1Res = await executeInteractionWithModelChain({
    input: pass1Prompt,
    systemInstruction,
    models,
    thinkingLevel: "low",
    responseFormat,
    totalBudgetMs: pass1Budget,
    perModelTimeoutMs: Math.min(50_000, pass1Budget),
  });

  const parsed1 = parseJsonObject<{ translation?: string; phonetics?: string }>(
    pass1Res.outputText.trim()
  );
  const draftTranslation = String(parsed1?.translation || pass1Res.outputText || "").trim();
  if (!draftTranslation) {
    throw new Error("نەتوانرا ڕەشنووسی وەرگێڕانە ئەکادیمییەکە دابڕێژرێت.");
  }

  let finalRaw = draftTranslation;
  let finalPhonetics = parsed1?.phonetics ? String(parsed1.phonetics).trim() : undefined;
  let modelUsed = pass1Res.modelUsed;
  let polishRes: { outputText: string; modelUsed: string; sdkUsage?: any } | null = null;
  let usedFallback = false;

  const remaining = deadlineMs - Date.now();
  if (remaining >= 20_000) {
    const pass2Prompt = [
      `PASS 2 — ADVERSARIAL ACADEMIC CRITIC & FINAL POLISH (${sourceLang} → ${targetLang})`,
      "Audit the DRAFT against the SOURCE line-by-line and fix EVERY flaw:",
      "1. COMPLETENESS: Restore ANY omitted clause, footnote, qualifier, or example.",
      "2. EPISTEMIC MODALITY: Verify hedging/certainty matches the source EXACTLY (never turn 'may/suggests/appears' into 'proves/is', nor weaken definitive claims).",
      "3. TERMINOLOGY & ENTITIES: Enforce every locked glossary/entity form consistently throughout.",
      "4. NUMBERS & PLACEHOLDERS: Preserve EVERY number, date, percentage, and placeholder token (⟦...⟧) EXACTLY verbatim.",
      "5. SCHOLARLY FLUENCY & ORTHOGRAPHY: Refine stiff calques into rigorous, natural target-language academic prose (for Kurdish Sorani use standard ک، ی، ێ، ڕ، ڵ، ۆ، ە).",
      "6. Output ONLY the perfected translation inside JSON (zero commentary or notes).",
      glossaryBlock,
      maskingDirective,
      "--- ORIGINAL SOURCE (MASKED) ---",
      maskedText,
      "--- END ORIGINAL SOURCE ---",
      "--- DRAFT TO AUDIT & PERFECT ---",
      draftTranslation,
      "--- END DRAFT ---",
      'Return strictly JSON: { "translation": "<final perfected translation>", "phonetics": "<optional 1-line note or empty string>" }',
    ]
      .filter(Boolean)
      .join("\n\n");

    const pass2Budget = Math.min(75_000, Math.max(15_000, remaining - 3_000));
    const allowHigh = process.env.ACADEMIC_AUDIT_THINKING?.trim().toLowerCase() === "high";
    const thinking = allowHigh ? getThinkingLevel(task, true) : "low";

    try {
      polishRes = await executeInteractionWithModelChain({
        input: pass2Prompt,
        systemInstruction,
        models,
        thinkingLevel: thinking,
        responseFormat,
        totalBudgetMs: pass2Budget,
        perModelTimeoutMs: Math.min(55_000, pass2Budget),
      });

      const parsed2 = parseJsonObject<{ translation?: string; phonetics?: string }>(
        polishRes.outputText.trim()
      );
      const candidate = String(parsed2?.translation || polishRes.outputText || "").trim();
      if (candidate) {
        finalRaw = candidate;
        modelUsed = polishRes.modelUsed;
        if (parsed2?.phonetics) finalPhonetics = String(parsed2.phonetics).trim();
      }
    } catch {
      usedFallback = true;
    }
  } else {
    usedFallback = true;
  }

  // Prefer whichever version preserves more immutable tokens if Pass 2 dropped any
  const unmaskedFinal = unmaskImmutableTokens(finalRaw, tokens);
  const unmaskedDraft = unmaskImmutableTokens(draftTranslation, tokens);

  let chosen = unmaskedFinal;
  if (unmaskedFinal.missingTokens.length > unmaskedDraft.missingTokens.length) {
    chosen = unmaskedDraft;
    usedFallback = true;
  }

  const normalized = postProcessKurdishSorani(chosen.text, { targetLang });

  return {
    translation: normalized.text,
    phonetics: finalPhonetics,
    modelUsed,
    inputChars: pass1Prompt.length + (polishRes ? draftTranslation.length + maskedText.length : 0),
    outputChars: pass1Res.outputText.length + (polishRes ? polishRes.outputText.length : 0),
    ...(usedFallback ? { usedFallback: true } : {}),
    ...(chosen.missingTokens.length > 0
      ? { missingTokens: chosen.missingTokens.map((t) => t.original) }
      : {}),
    sdkUsage: sumUsage(pass1Res.sdkUsage, polishRes?.sdkUsage),
  };
}
