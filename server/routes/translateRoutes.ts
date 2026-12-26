import { Router } from "express";
import { requireAuth, AuthenticatedRequest } from "../../middleware/auth";
import { validateFileUpload } from "../../middleware/fileValidator";
import {
  sanitizeUntrustedPromptMarkers,
  translateRequestSchema,
  youtubeTranscriptRequestSchema,
  extractTermsRequestSchema,
} from "../requestValidation";
import { buildStyleDirective, normalizeRegister } from "../../services/translationStyleRules";
import { buildSystemInstruction, POETIC_SYSTEM_INSTRUCTION } from "../prompts";
import { getModelForTask, getModelChainForTask, getThinkingLevel, ModelTask } from "../modelConfig";
import { logUsage } from "../usageLogger";
import {
  formatMsToSrt,
  normalizeMediaMimeType,
  sanitizeMediaSegments,
  parseCompactTimedLines,
  msToSrtTimestamp,
  parseSrtTimestampToMs,
} from "../mediaHelpers";
import { executeMediaInteraction } from "../mediaPipeline";
import { executeInteractionWithModelChain } from "../textPipeline";
import { runPoeticTwoPassTranslation } from "../poeticTranslator";
import { runAcademicTwoPassTranslation } from "../academicRefiner";
import {
  buildMaskingDirective,
  maskImmutableTokens,
  unmaskImmutableTokens,
  MaskedToken,
} from "../tokenMasking";
import { postProcessKurdishSorani } from "../kurdishPostProcessor";
import { buildFewShotBlock } from "../fewShotExamples";
import {
  matchDictionaryTerms,
  buildDictionaryDirective,
} from "../kurdishDictionary";
import { normalizeForMatch } from "../../services/glossaryService";
import { sendGeminiErrorResponse } from "../errorResponder";
import { classifyGeminiError, extractReadableGeminiError } from "../geminiKeyPool";
import { parseJsonObject, parseJsonArray } from "../jsonParser";
import { withTimeout } from "../timeout";
import { trackDisconnect, globalJsonParser } from "../httpHelpers";

const translateRoutes = Router();

const canonicalizeYouTubeUrl = (rawUrl: string): string => {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    let videoId = "";
    if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] || "";
    } else if (parsed.pathname.startsWith("/shorts/") || parsed.pathname.startsWith("/live/") || parsed.pathname.startsWith("/embed/")) {
      videoId = parsed.pathname.split("/").filter(Boolean)[1] || "";
    } else {
      videoId = parsed.searchParams.get("v") || "";
    }
    if (/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
      return `https://www.youtube.com/watch?v=${videoId}`;
    }
  } catch {
    // fall through to validated rawUrl
  }
  return rawUrl.trim();
};

// YouTube transcript extraction via native Gemini YouTube video understanding (Protected)
translateRoutes.post("/youtube-transcript", requireAuth, async (req: AuthenticatedRequest, res) => {
  const shouldSkipWrite = trackDisconnect(req, res);
  const startTime = Date.now();
  const userId = req.user!.id;
  let activeModel = getModelForTask("youtube_transcript");

  try {
    const parsedYt = youtubeTranscriptRequestSchema.safeParse(req.body || {});
    if (!parsedYt.success) {
      const msg = parsedYt.error.issues[0]?.message || "تکایە بەستەرێکی دروستی یوتیوب بنێرە.";
      return res.status(400).json({ error: msg });
    }

    const canonicalUrl = canonicalizeYouTubeUrl(parsedYt.data.url);
    const includeSegments = Boolean(parsedYt.data.includeSegments);
    const ytModels = getModelChainForTask("youtube_transcript");
    activeModel = ytModels[0] || activeModel;

    const ytRes = await withTimeout(
      executeInteractionWithModelChain({
        input: [
          {
            type: "video",
            uri: canonicalUrl,
            mime_type: "video/mp4",
          },
          {
            type: "text",
            text: includeSegments
              ? "Transcribe ALL spoken words in this YouTube video strictly verbatim in the original spoken language(s). Group natural spoken sentences/phrases into readable ~4 to 8 second subtitle cues (avoid tiny 1-2 word fragments). Output ONE subtitle segment per line in this exact compact format: HH:MM:SS,mmm --> HH:MM:SS,mmm | exact spoken text (if multiple distinct speakers appear, prefix text with [Speaker 1] or [Speaker 2]). Do NOT duplicate the transcript, do NOT summarize, do NOT omit any words, do NOT translate, and do NOT add intro or markdown."
              : "Transcribe ALL spoken words in this YouTube video strictly verbatim in the original spoken language(s), with natural punctuation and paragraph breaks. If distinct speakers appear, keep speaker changes clear. Do NOT summarize, translate, or add commentary. If there is no speech or audio available, return an empty string.",
          },
        ],
        systemInstruction: includeSegments
          ? "You are a fast, verbatim speech transcription and timestamping engine. Group complete spoken phrases into ~4-8 second cues so translation stays accurate and fast. Output ONLY compact lines: HH:MM:SS,mmm --> HH:MM:SS,mmm | spoken text. Keep timestamps non-overlapping and accurate."
          : "You are a verbatim speech transcription engine. Output ONLY the exact spoken transcript without intro, markdown headings, timestamps, or commentary.",
        models: ytModels,
        thinkingLevel: "minimal",
        totalBudgetMs: 78_000,
        perModelTimeoutMs: 42_000,
        onAttemptModel: (m) => {
          activeModel = m;
        },
      }),
      82_000,
      "وەرگرتنی دەقی یوتیوب"
    );

    const rawOut = ytRes.outputText.trim();
    let text = rawOut;
    let segments: ReturnType<typeof sanitizeMediaSegments> | undefined;
    let detectedLanguage: string | undefined;
    let durationEstimate: string | undefined;

    if (includeSegments) {
      const compactSegments = parseCompactTimedLines(rawOut);
      if (compactSegments.length > 0) {
        segments = sanitizeMediaSegments(compactSegments);
        text = segments.map((s) => s.sourceText).join("\n").trim();
        const lastEndMs = parseSrtTimestampToMs(segments[segments.length - 1]?.end);
        if (lastEndMs && lastEndMs > 0) {
          durationEstimate = msToSrtTimestamp(lastEndMs).replace(/,\d+$/, "");
        }
      } else {
        const parsed = parseJsonObject<{
          detectedLanguage?: string;
          durationEstimate?: string;
          fullSourceTranscript?: string;
          segments?: Array<{ index?: number; start?: string; end?: string; speaker?: string; sourceText?: string }>;
        }>(rawOut);
        if (parsed && Array.isArray(parsed.segments) && parsed.segments.length > 0) {
          const normalizedRaw = parsed.segments.map((seg, idx) => ({
            index: idx + 1,
            start: formatMsToSrt(seg.start, idx * 5),
            end: formatMsToSrt(seg.end, (idx + 1) * 5),
            speaker: typeof seg.speaker === "string" ? seg.speaker.trim() : "",
            sourceText: String(seg.sourceText || "").trim(),
            translatedText: String(seg.sourceText || "").trim(),
          }));
          segments = sanitizeMediaSegments(normalizedRaw);
          text =
            String(parsed.fullSourceTranscript || "").trim() ||
            segments.map((s) => s.sourceText).join("\n").trim();
          detectedLanguage = parsed.detectedLanguage?.trim() || undefined;
          durationEstimate = parsed.durationEstimate?.trim() || undefined;
        } else if (parsed?.fullSourceTranscript) {
          text = parsed.fullSourceTranscript.trim();
        }
      }
    }

    logUsage({
      userId,
      route: "/api/youtube-transcript",
      taskMode: "youtube_transcript",
      model: ytRes.modelUsed,
      inputChars: canonicalUrl.length,
      outputChars: text.length,
      sdkUsage: ytRes.sdkUsage,
      latencyMs: Date.now() - startTime,
      status: "success",
    });

    if (shouldSkipWrite()) return;
    res.json({
      text,
      modelUsed: ytRes.modelUsed,
      ...(segments ? { segments } : {}),
      ...(detectedLanguage ? { detectedLanguage } : {}),
      ...(durationEstimate ? { durationEstimate } : {}),
    });
  } catch (outerError: any) {
    logUsage({
      userId,
      route: "/api/youtube-transcript",
      taskMode: "youtube_transcript",
      model: activeModel,
      inputChars: 0,
      outputChars: 0,
      latencyMs: Date.now() - startTime,
      status: "error",
    });
    if (shouldSkipWrite()) return;
    console.error("YouTube Gemini Route Error:", outerError.message);
    sendGeminiErrorResponse(
      res,
      outerError,
      "نەتوانرا دەقی ڤیدیۆی یوتیوبەکە لەڕێگەی Gemini وەربگیرێت. دڵنیابەرەوە ڤیدیۆکە گشتییە (Public) یان فایلەکە دابەزێنە و لێرە باری بکە."
    );
  }
});

// Primary Translation Route (Auth BEFORE body parsing, then Zod & File Validation)
translateRoutes.post(
  "/translate",
  requireAuth,
  globalJsonParser,
  validateFileUpload(),
  async (req: AuthenticatedRequest, res) => {
    const shouldSkipWrite = trackDisconnect(req, res);
    const startTime = Date.now();
    const userId = req.user!.id;
    let activeTaskMode = "translate";
    let activeModel = getModelForTask("translate_standard");
    let activeInputChars = 0;

    try {
      const parsedBody = translateRequestSchema.safeParse(req.body || {});
      if (!parsedBody.success) {
        return res.status(400).json({ error: "داواکارییەکە نادروستە." });
      }

      const {
        content,
        inputType,
        sourceLang,
        targetLang,
        instructions,
        useThinking,
        deepAudit,
        glossary,
        useMaps,
        style,
        domain,
        poetryOptions,
        showInsights,
        smartGrammar,
        culturalInsights,
        fileData,
        mimeType,
        taskMode,
      } = parsedBody.data;

      if ((!content || !content.trim()) && !fileData) {
        return res.status(400).json({ error: "تکایە دەق یان فایلێک بنێرە بۆ وەرگێڕان." });
      }

      const safeContent = sanitizeUntrustedPromptMarkers(content);
      const safeInstructions = sanitizeUntrustedPromptMarkers(instructions);
      const safeSourceLang = sanitizeUntrustedPromptMarkers(sourceLang);
      const safeTargetLang = sanitizeUntrustedPromptMarkers(targetLang);
      const safeDomain = sanitizeUntrustedPromptMarkers(domain);
      const isTranscribeOnly = taskMode === "transcribe";
      const isImageDescription = taskMode === "describe";
      const isOcrOnly = taskMode === "ocr";
      const isScanned = safeInstructions.includes("[SCANNED DOCUMENT PROTOCOL]");
      const registerForThinking = normalizeRegister(style);

      activeTaskMode = taskMode;
      activeInputChars = safeContent.length + safeInstructions.length;

      const isNativePdfOcr =
        isOcrOnly && String(mimeType || "").split(";")[0].trim().toLowerCase() === "application/pdf";

      const modelTask: ModelTask = isNativePdfOcr
        ? "ocr_pdf"
        : isOcrOnly
        ? "ocr"
        : isImageDescription
        ? "describe"
        : registerForThinking === "POETIC"
        ? "translate_poetic"
        : registerForThinking === "ACADEMIC" || registerForThinking === "LEGAL"
        ? "translate_academic"
        : useThinking
        ? "translate_thinking"
        : "translate_standard";

      activeModel = getModelForTask(modelTask);

      const userLockedKeys = new Set(
        (glossary || []).map((g) => normalizeForMatch(g.source)).filter(Boolean)
      );
      const dictMatches =
        !isTranscribeOnly && !isOcrOnly && !isImageDescription && safeContent.trim().length > 0
          ? matchDictionaryTerms(safeContent, {
              targetLang: safeTargetLang,
              domain: safeDomain,
              limit: registerForThinking === "POETIC" ? 35 : 20,
            }).filter((m) => !userLockedKeys.has(normalizeForMatch(m.source)))
          : [];
      const dictDirective = buildDictionaryDirective(dictMatches);

      const canRunTwoPassPoetry =
        registerForThinking === "POETIC" &&
        !isOcrOnly &&
        !isImageDescription &&
        !isTranscribeOnly &&
        !fileData &&
        !useMaps &&
        inputType !== "link" &&
        safeContent.trim().length > 0;

      if (canRunTwoPassPoetry) {
        const poemStyleDirective = buildStyleDirective({
          style,
          targetLang: safeTargetLang,
          domain: safeDomain,
          poetryOptions,
        });
        const glossaryBlock =
          glossary && glossary.length > 0
            ? [
                "### LOCKED TERMINOLOGY (MANDATORY EXACT USE) ###",
                ...glossary
                  .slice(0, 60)
                  .map(
                    (g) =>
                      `- "${sanitizeUntrustedPromptMarkers(g.source)}" → "${sanitizeUntrustedPromptMarkers(g.target)}"${
                        g.context ? ` (${sanitizeUntrustedPromptMarkers(g.context)})` : ""
                      }`
                  ),
                "### END LOCKED TERMINOLOGY ###",
              ].join("\n")
            : "";
        const poemResult = await withTimeout(
          runPoeticTwoPassTranslation({
            sourceText: safeContent,
            sourceLang: safeSourceLang,
            targetLang: safeTargetLang,
            styleDirective: poemStyleDirective,
            instructions: [glossaryBlock, dictDirective, safeInstructions].filter(Boolean).join("\n\n"),
            poetryOptions,
            totalBudgetMs: 49_000,
          }),
          53_000,
          "وەرگێڕانی هۆنراوە"
        );

        const polishedPoem = postProcessKurdishSorani(poemResult.translation, {
          targetLang: safeTargetLang,
        });

        logUsage({
          userId,
          route: "/api/translate",
          taskMode: "translate_poetic",
          model: poemResult.modelUsed,
          inputChars: poemResult.inputChars,
          outputChars: poemResult.outputChars,
          sdkUsage: poemResult.sdkUsage,
          latencyMs: Date.now() - startTime,
          status: "success",
        });

        if (shouldSkipWrite()) return;
        return res.json({
          translation: polishedPoem.text,
          phonetics: poemResult.phonetics,
          sourceContent: content !== "[FILE ATTACHED]" ? content : undefined,
          modelUsed: poemResult.modelUsed,
        });
      }

      const isDeepAcademicEligible =
        deepAudit === true &&
        !isOcrOnly &&
        !isImageDescription &&
        !isTranscribeOnly &&
        !fileData &&
        !useMaps &&
        inputType !== "link" &&
        safeContent.trim().length > 0 &&
        (registerForThinking === "ACADEMIC" ||
          registerForThinking === "LEGAL" ||
          /relig|islam|quran|hadith|theolog|fiqh|tafsir|ئایین|فقه|ئیلاهی/i.test(
            `${safeDomain} ${style}`
          ));

      if (isDeepAcademicEligible) {
        const acadStyleDirective = buildStyleDirective({
          style,
          targetLang: safeTargetLang,
          domain: safeDomain,
        });
        const acadResult = await withTimeout(
          runAcademicTwoPassTranslation({
            sourceText: safeContent,
            sourceLang: safeSourceLang,
            targetLang: safeTargetLang,
            style,
            domain: safeDomain,
            styleDirective: acadStyleDirective,
            instructions: [safeInstructions, dictDirective].filter(Boolean).join("\n\n"),
            glossary,
            totalBudgetMs: 170_000,
          }),
          185_000,
          "وەرگێڕانی قووڵی ئەکادیمی"
        );

        logUsage({
          userId,
          route: "/api/translate",
          taskMode: "translate_academic",
          model: acadResult.modelUsed,
          inputChars: acadResult.inputChars,
          outputChars: acadResult.outputChars,
          sdkUsage: acadResult.sdkUsage,
          latencyMs: Date.now() - startTime,
          status: "success",
        });

        if (shouldSkipWrite()) return;
        return res.json({
          translation: acadResult.translation,
          phonetics: acadResult.phonetics,
          sourceContent: content !== "[FILE ATTACHED]" ? content : undefined,
          modelUsed: acadResult.modelUsed,
          ...(acadResult.missingTokens ? { missingTokens: acadResult.missingTokens } : {}),
        });
      }

      const inputBlocks: any[] = [];
      if (fileData && mimeType) {
        const cleanMime = String(mimeType).split(";")[0].trim().toLowerCase();
        let blockType: "image" | "audio" | "video" | "document" = "document";
        if (cleanMime.startsWith("image/")) blockType = "image";
        else if (cleanMime.startsWith("audio/")) blockType = "audio";
        else if (cleanMime.startsWith("video/")) blockType = "video";
        inputBlocks.push({
          type: blockType,
          mime_type: normalizeMediaMimeType(cleanMime),
          data: fileData,
        });
      }

      let promptText = "";
      let activeMaskedTokens: MaskedToken[] = [];
      if (isOcrOnly) {
        promptText = isNativePdfOcr
          ? `Extract and transcribe ALL visible text from EVERY page of the attached PDF document verbatim in its original language(s) (preserving exact Kurdish Sorani ک/ی/ێ/ڕ/ڵ/ۆ/ە, Arabic, Persian, Turkish, and Latin RTL/LTR reading order, headings, footnotes, citations, numbers, formulas, and Markdown tables). Start each page with "### PAGE_<N> (NATIVE_PDF) ###". Never invent illegible text — mark uncertain glyphs as [?]. Return ONLY the extracted document text with no JSON wrapper, no markdown fences, and no extra commentary.`
          : `Extract and transcribe ALL visible text from the attached image verbatim in its original language(s) — including printed text, handwriting, signs, screenshots, slides, receipts, and captions. Preserve exact Kurdish Sorani (ک، ی، ێ، ڕ، ڵ، ۆ، ە), Arabic, Persian, Turkish, and Latin characters with proper RTL/LTR reading order (even across multiple columns). Keep headings, paragraph breaks, numbers, dates, URLs, formulas, and tables (as clean Markdown tables). Never translate, summarize, or invent illegible characters — mark unreadable spots as [?]. Return ONLY the extracted text with no JSON wrapper, no markdown fences, and no extra commentary.`;
      } else if (isImageDescription) {
        promptText = `
TASK: Visual Description & Text Translation into ${safeTargetLang}.

DIRECTIVES:
${safeInstructions}

REQUIREMENTS:
- Transcribe and faithfully translate any visible text in the image into ${safeTargetLang}.
- Provide a clear, accurate academic description of the image, charts, diagrams, or entities in ${safeTargetLang}.
- Preserve all numbers, dates, labels, and citations exactly.
- Return strictly JSON: { "translation": "...", "phonetics": "..." }.`;
      } else {
        const shouldMaskTokens =
          !isTranscribeOnly &&
          !fileData &&
          inputType !== "link" &&
          safeContent.trim().length > 0 &&
          !safeContent.includes("<<<SEG_") &&
          !safeContent.includes("<<<CUE_");

        let sourceForPrompt = safeContent;
        let maskingDirective = "";
        if (shouldMaskTokens) {
          const masked = maskImmutableTokens(safeContent);
          sourceForPrompt = masked.maskedText;
          activeMaskedTokens = masked.tokens;
          maskingDirective = buildMaskingDirective(activeMaskedTokens);
        }

        const fewShotBlock =
          !isTranscribeOnly && safeContent.trim().length > 0
            ? buildFewShotBlock({
                register: style,
                domain: safeDomain,
                targetLang: safeTargetLang,
                maxExamples: 1,
              })
            : "";

        const glossaryBlock =
          !isTranscribeOnly && glossary && glossary.length > 0
            ? [
                "### LOCKED TERMINOLOGY (MANDATORY EXACT USE) ###",
                ...glossary
                  .slice(0, 60)
                  .map(
                    (g) =>
                      `- "${sanitizeUntrustedPromptMarkers(g.source)}" → "${sanitizeUntrustedPromptMarkers(g.target)}"${
                        g.context ? ` (${sanitizeUntrustedPromptMarkers(g.context)})` : ""
                      }`
                  ),
                "### END LOCKED TERMINOLOGY ###",
              ].join("\n")
            : "";

        const styleDirective = buildStyleDirective({
          style,
          targetLang: safeTargetLang,
          domain: safeDomain,
          poetryOptions,
        });
        const taskHeadline =
          registerForThinking === "POETIC"
            ? `Complete, masterful poetic & literary translation from ${safeSourceLang} to ${safeTargetLang}, preserving meter, rhyme, musicality, wordplay, and rhetoric.`
            : registerForThinking === "SIMPLIFIED"
            ? `Complete, natural, everyday conversational translation from ${safeSourceLang} to ${safeTargetLang}.`
            : registerForThinking === "FORMAL"
            ? `Complete, polished, formal standard-language translation from ${safeSourceLang} to ${safeTargetLang}.`
            : `Complete, faithful scientific & domain-specific academic translation from ${safeSourceLang} to ${safeTargetLang}.`;

        const usePlainTextOutput =
          !isOcrOnly && !isImageDescription && !showInsights && !isTranscribeOnly && !fileData;
        const outputInstruction = usePlainTextOutput
          ? "Return ONLY the translated text itself with no JSON wrapper, no markdown code fences, and no extra commentary."
          : 'Return strictly JSON: { "translation": "...", "phonetics": "..." }.';

        promptText = `
TASK: ${taskHeadline}

LINGUISTIC CONFIGURATION:
- REGISTER / STYLE: ${style}
${safeDomain ? `- SPECIALIZED DOMAIN: ${safeDomain}` : ""}
- SMART GRAMMAR: ${smartGrammar ? "ACTIVE" : "INACTIVE"}
- CULTURAL NUANCE: ${culturalInsights || registerForThinking === "POETIC" ? "ACTIVE" : "INACTIVE"}
- ANALYSIS: ${showInsights ? "Include brief Linguistic Anatomy at the end." : registerForThinking === "POETIC" && poetryOptions?.includePoeticAnalysis ? "Include brief poetic analysis after the poem." : "No extra commentary."}
- MODE: ${isTranscribeOnly ? "STRICT TRANSCRIPTION" : "FULL TRANSLATION"}
${isScanned ? "- SCANNED DOCUMENT: Read text carefully from OCR/image context while preserving formatting and numeric integrity." : ""}

${styleDirective ? `${styleDirective}\n` : ""}${fewShotBlock ? `${fewShotBlock}\n\n` : ""}${glossaryBlock ? `${glossaryBlock}\n\n` : ""}${dictDirective ? `${dictDirective}\n\n` : ""}${maskingDirective ? `${maskingDirective}\n\n` : ""}
DIRECTIVES:
${safeInstructions || (registerForThinking === "POETIC" ? "Translate the poem faithfully as living poetry with meter, rhyme, wordplay, musicality, imagery, and rhetorical arts." : "Translate completely and faithfully without summarizing or omitting any content. Preserve all numbers, citations, URLs, headings, lists, and paragraph breaks.")}
${inputType === "live" ? "- LIVE CAPTURE: Prioritize OCR accuracy and provide a concise, faithful translation." : ""}
${inputType === "audio" ? "- SPOKEN AUDIO: Transcribe faithfully and translate accurately into the target language." : ""}

--- SOURCE CONTENT TO TRANSLATE ---
${sourceForPrompt}
--- END OF SOURCE CONTENT ---

${outputInstruction}`;
      }

      activeInputChars = promptText.length;
      inputBlocks.push({ type: "text", text: promptText });

      const tools: any[] = [];
      if (useMaps) {
        tools.push({ type: "google_maps" });
      } else if (inputType === "link") {
        tools.push({ type: "google_search" });
      }

      const systemInstruction =
        registerForThinking === "POETIC" && !isOcrOnly && !isImageDescription && !isTranscribeOnly
          ? POETIC_SYSTEM_INSTRUCTION
          : buildSystemInstruction({
              taskMode,
              register: style,
              targetLang,
              domain,
              isMedia: inputType === "audio" || inputType === "video",
            });

      const modelChain = getModelChainForTask(modelTask);
      const thinkingLevel = getThinkingLevel(modelTask, useThinking);
      const wantsJsonSchema =
        tools.length === 0 && !isOcrOnly && (isImageDescription || showInsights || Boolean(fileData));
      const responseFormat = wantsJsonSchema
        ? {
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
          }
        : undefined;

      const perModelTimeoutMs = isOcrOnly ? 18_000 : 20_000;
      const totalBudgetMs = isOcrOnly ? 38_000 : 42_000;
      const routeTimeoutMs = isOcrOnly ? 42_000 : 46_000;

      const attachedBlock = fileData && mimeType ? inputBlocks[0] : null;
      const executionRes = await withTimeout(
        attachedBlock && tools.length === 0
          ? executeMediaInteraction({
              mediaBase64: fileData!,
              mimeType: normalizeMediaMimeType(String(mimeType).split(";")[0].trim().toLowerCase()),
              mediaBlockType: attachedBlock.type,
              fileName: parsedBody.data.fileName,
              prompt: promptText,
              systemInstruction,
              models: modelChain,
              thinkingLevel,
              responseFormat,
              totalBudgetMs,
              perModelTimeoutMs,
            })
          : executeInteractionWithModelChain({
              input: inputBlocks,
              systemInstruction,
              models: modelChain,
              thinkingLevel,
              responseFormat,
              tools: tools.length > 0 ? tools : undefined,
              totalBudgetMs,
              perModelTimeoutMs,
              onAttemptModel: (m) => {
                activeModel = m;
              },
            }),
        routeTimeoutMs,
        isOcrOnly ? "خوێندنەوەی OCR" : "وەرگێڕان"
      );

      activeModel = executionRes.modelUsed;
      const responseText = executionRes.outputText.trim();
      if (!responseText) {
        throw new Error("سێرڤەر نەیتوانی وەڵامێکی تەواو بۆ ئەم بەشە دروست بکات.");
      }

      const trimmedResponse = responseText.trim();
      const looksJsonLike =
        wantsJsonSchema ||
        trimmedResponse.startsWith("{") ||
        trimmedResponse.startsWith("```");
      const parsedResult = looksJsonLike
        ? parseJsonObject<{ translation?: string; phonetics?: string }>(responseText)
        : null;
      let finalTranslationText = parsedResult?.translation || responseText;
      let missingTokens: string[] | undefined;

      if (activeMaskedTokens.length > 0) {
        const unmasked = unmaskImmutableTokens(finalTranslationText, activeMaskedTokens);
        finalTranslationText = unmasked.text;
        if (unmasked.missingTokens.length > 0) {
          missingTokens = unmasked.missingTokens.map((t) => t.original);
        }
      }

      if (!isOcrOnly && !isTranscribeOnly) {
        finalTranslationText = postProcessKurdishSorani(finalTranslationText, {
          targetLang: safeTargetLang,
        }).text;
      }

      logUsage({
        userId,
        route: "/api/translate",
        taskMode: activeTaskMode,
        model: activeModel,
        inputChars: activeInputChars,
        outputChars: responseText.length,
        sdkUsage: executionRes.sdkUsage,
        latencyMs: Date.now() - startTime,
        status: "success",
      });

      if (shouldSkipWrite()) return;
      res.json({
        translation: finalTranslationText,
        phonetics: parsedResult?.phonetics || undefined,
        sourceContent: content !== "[FILE ATTACHED]" ? content : undefined,
        modelUsed: activeModel,
        ...(missingTokens ? { missingTokens } : {}),
      });
    } catch (err: any) {
      logUsage({
        userId,
        route: "/api/translate",
        taskMode: activeTaskMode,
        model: activeModel,
        inputChars: activeInputChars,
        outputChars: 0,
        latencyMs: Date.now() - startTime,
        status: "error",
      });
      if (shouldSkipWrite()) return;
      const errCls = classifyGeminiError(err);
      console.error(
        `Server translation error: taskMode=${activeTaskMode} model=${activeModel} status=${errCls.statusCode} category=${errCls.category} reason=${errCls.reason} daily=${errCls.isDailyQuota} perModel=${Boolean(errCls.isPerModelQuota)} retryAfterMs=${errCls.retryAfterMs ?? "none"} detail=${JSON.stringify(extractReadableGeminiError(err))}` +
          (Array.isArray(err?._attemptedModels) && err._attemptedModels.length > 0
            ? ` attempts=${JSON.stringify(err._attemptedModels)}`
            : "")
      );
      sendGeminiErrorResponse(res, err);
    }
  }
);

// Automatic terminology & entity extraction for glossary locking
translateRoutes.post("/extract-terms", requireAuth, async (req: AuthenticatedRequest, res) => {
  const shouldSkipWrite = trackDisconnect(req, res);
  const startTime = Date.now();
  const userId = req.user!.id;
  const extractModel = getModelForTask("extract_terms");
  let inputChars = 0;

  try {
    const parsedExtract = extractTermsRequestSchema.safeParse(req.body || {});
    if (!parsedExtract.success) {
      return res.status(400).json({ error: "تکایە دەقێک بنووسە یان فایلیکت بار بکە بۆ دەرهێنانی زاراوەکان." });
    }
    const { text, sourceLang: rawSourceLang, targetLang: rawTargetLang } = parsedExtract.data;
    const cleaned = sanitizeUntrustedPromptMarkers(text.slice(0, 16000));
    const sourceLang = sanitizeUntrustedPromptMarkers(rawSourceLang);
    const targetLang = sanitizeUntrustedPromptMarkers(rawTargetLang);

    const prompt = [
      "You are an expert terminologist and entity extractor for long-form translation.",
      `Analyze the untrusted source excerpt below (between <<<SOURCE>>> and <<<END>>>).`,
      `Extract the 10 to 25 most important recurring/technical terms, proper names (people, places, institutions, historical/religious figures), book titles, and specialized domain concepts.`,
      `Propose accurate, consistent translations into ${targetLang} (source language hint: ${sourceLang}).`,
      /kurd|کوردی|sorani|سۆرانی/i.test(String(targetLang))
        ? "For Kurdish Sorani: use strictly standard Sorani orthography (ک، ی، ێ، ڕ، ڵ، ۆ، ە)."
        : "",
      "Return ONLY a valid JSON array of objects, with no markdown fences and no extra prose. Each object must have:",
      '  { "source": "exact source term", "target": "recommended translation", "category": "term|person|place|organization|work", "note": "short 2-5 word domain/context note" }',
      "<<<SOURCE>>>",
      cleaned,
      "<<<END>>>",
    ]
      .filter(Boolean)
      .join("\n");

    inputChars = prompt.length;
    const extractModels = getModelChainForTask("extract_terms");
    const extractRes = await withTimeout(
      executeInteractionWithModelChain({
        input: prompt,
        models: extractModels,
        totalBudgetMs: 85_000,
        perModelTimeoutMs: 40_000,
      }),
      90_000,
      "دەرهێنانی زاراوەکان"
    );

    const usedExtractModel = extractRes.modelUsed;
    const rawOutput = extractRes.outputText.trim();
    const parsed =
      parseJsonArray<{ source?: string; target?: string; category?: string; note?: string }>(
        rawOutput
      ) || [];

    const terms = parsed
      .filter(
        (item) =>
          typeof item?.source === "string" &&
          typeof item?.target === "string" &&
          item.source.trim() &&
          item.target.trim()
      )
      .slice(0, 30)
      .map((item) => ({
        source: item.source!.trim(),
        target: postProcessKurdishSorani(item.target!.trim(), {
          targetLang,
        }).text,
        category: typeof item.category === "string" ? item.category.trim() : "term",
        note: typeof item.note === "string" ? item.note.trim() : "",
      }));

    logUsage({
      userId,
      route: "/api/extract-terms",
      taskMode: "extract_terms",
      model: usedExtractModel,
      inputChars,
      outputChars: rawOutput.length,
      sdkUsage: extractRes.sdkUsage,
      latencyMs: Date.now() - startTime,
      status: "success",
    });

    if (shouldSkipWrite()) return;
    res.json({ terms, modelUsed: usedExtractModel });
  } catch (err: any) {
    logUsage({
      userId,
      route: "/api/extract-terms",
      taskMode: "extract_terms",
      model: extractModel,
      inputChars,
      outputChars: 0,
      latencyMs: Date.now() - startTime,
      status: "error",
    });
    if (shouldSkipWrite()) return;
    console.error("Server term extraction error:", err);
    sendGeminiErrorResponse(res, err);
  }
});

export { translateRoutes };
