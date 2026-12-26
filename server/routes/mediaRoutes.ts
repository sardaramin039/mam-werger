import crypto from "crypto";
import { Router } from "express";
import { requireAuth, AuthenticatedRequest } from "../../middleware/auth";
import { validateFileUpload } from "../../middleware/fileValidator";
import {
  sanitizeUntrustedPromptMarkers,
  mediaTranslateRequestSchema,
  generateSpeechRequestSchema,
  VALID_TTS_VOICES,
} from "../requestValidation";
import { buildStyleDirective, normalizeRegister } from "../../services/translationStyleRules";
import {
  withGeminiRotation,
  classifyGeminiError,
  extractReadableGeminiError,
} from "../geminiKeyPool";
import { buildSystemInstruction } from "../prompts";
import { getModelForTask, getModelChainForTask, ModelTask } from "../modelConfig";
import { logUsage } from "../usageLogger";
import {
  formatMsToSrt,
  msToSrtTimestamp,
  sanitizeMediaSegments,
  buildSrtFromSegments,
  buildVttFromSegments,
  normalizeMediaMimeType,
} from "../mediaHelpers";
import { executeMediaInteraction } from "../mediaPipeline";
import { tryGroqWhisperTranscribe } from "../externalProviders";
import { truncateAtSentenceBoundary } from "../../lib/documentExtractors";
import { runPoeticTwoPassTranslation } from "../poeticTranslator";
import { postProcessKurdishSorani } from "../kurdishPostProcessor";
import { matchDictionaryTerms, buildDictionaryDirective } from "../kurdishDictionary";
import { formatFriendlyGeminiError, sendGeminiErrorResponse } from "../errorResponder";
import { parseJsonObject } from "../jsonParser";
import { withTimeout } from "../timeout";
import {
  trackDisconnect,
  mediaConcurrencyGuard,
  mediaJsonParser,
} from "../httpHelpers";

const mediaRoutes = Router();

interface MediaJobRecord {
  id: string;
  userId: string;
  status: "processing" | "completed" | "failed" | "cancelled";
  stage: string;
  createdAt: number;
  updatedAt: number;
  result?: any;
  error?: string;
  statusCode?: number;
  retryAfterSeconds?: number;
}

const MEDIA_JOB_TTL_MS = 15 * 60 * 1000;
const mediaJobs = new Map<string, MediaJobRecord>();

const pruneMediaJobs = () => {
  const now = Date.now();
  for (const [id, job] of mediaJobs.entries()) {
    if (job.status !== "processing" && now - job.updatedAt > MEDIA_JOB_TTL_MS) {
      mediaJobs.delete(id);
    }
  }
};

const pruneTimer = setInterval(pruneMediaJobs, 60_000);
if (typeof (pruneTimer as any).unref === "function") {
  (pruneTimer as any).unref();
}

interface MediaJobInput {
  userId: string;
  mediaData: string;
  normalizedMime: string;
  isAudio: boolean;
  isVideo: boolean;
  fileName: string;
  sourceLang: string;
  targetLang: string;
  mode: "translate" | "transcribe";
  identifySpeakers: boolean;
  style: string;
  domain: string;
  poetryOptions: any;
  instructions: string;
  durationSeconds?: number;
}

async function runMediaTranslationPipeline(
  input: MediaJobInput,
  onStage?: (stage: string) => void
): Promise<any> {
  const startTime = Date.now();
  const {
    userId,
    mediaData,
    normalizedMime,
    isAudio,
    isVideo,
    fileName,
    sourceLang,
    targetLang,
    mode,
    identifySpeakers,
    style,
    domain,
    poetryOptions,
    instructions,
    durationSeconds,
  } = input;

  let activeTaskMode = "media_translate";
  let activeModel = getModelForTask("media_translate");
  let activeInputChars = 0;
  let totalOutputChars = 0;

  try {
    if (isAudio && mode === "transcribe" && !identifySpeakers) {
      activeTaskMode = "audio_transcribe";
      const transcribeModels = getModelChainForTask("audio_transcribe");
      activeModel = transcribeModels[0];
      activeInputChars = Math.ceil(mediaData.length / 100);
      onStage?.("خەریکی گوێگرتن و نووسینەوەی دەق...");

      const whisperRes = await tryGroqWhisperTranscribe({
        mediaBase64: mediaData,
        mimeType: normalizedMime,
        fileName,
        sourceLang,
      });
      if (whisperRes && whisperRes.text) {
        activeModel = whisperRes.modelUsed;
        const effectiveDuration =
          typeof durationSeconds === "number" && durationSeconds > 0
            ? durationSeconds
            : whisperRes.durationSeconds;
        const durationEstimate =
          typeof effectiveDuration === "number" && effectiveDuration > 0
            ? `${Math.floor(effectiveDuration / 60)}:${String(Math.round(effectiveDuration % 60)).padStart(2, "0")}`
            : "";

        const rawSegments =
          whisperRes.segments.length > 0
            ? whisperRes.segments.map((seg, idx) => ({
                index: idx + 1,
                start: msToSrtTimestamp(seg.start * 1000),
                end: msToSrtTimestamp(seg.end * 1000),
                speaker: "",
                sourceText: seg.text,
                translatedText: seg.text,
              }))
            : [
                {
                  index: 1,
                  start: "00:00:00,000",
                  end:
                    typeof effectiveDuration === "number" && effectiveDuration > 0
                      ? formatMsToSrt(undefined, effectiveDuration)
                      : "00:00:00,000",
                  speaker: "",
                  sourceText: whisperRes.text,
                  translatedText: whisperRes.text,
                },
              ];

        const segments = sanitizeMediaSegments(rawSegments, effectiveDuration);

        logUsage({
          userId,
          route: "/api/media/translate",
          taskMode: activeTaskMode,
          model: activeModel,
          inputChars: activeInputChars,
          outputChars: whisperRes.text.length,
          latencyMs: Date.now() - startTime,
          status: "success",
        });

        return {
          detectedLanguage: whisperRes.language || sourceLang,
          durationEstimate,
          mediaType: "audio",
          mode,
          fullSourceTranscript: whisperRes.text,
          fullTranslation: whisperRes.text,
          segments,
          srt: buildSrtFromSegments(segments, false),
          vtt: buildVttFromSegments(segments, false),
          modelUsed: activeModel,
        };
      }

      let plainRes = await withTimeout(
        executeMediaInteraction({
          mediaBase64: mediaData,
          mimeType: normalizedMime,
          mediaBlockType: "audio",
          fileName,
          prompt: "Transcribe this audio accurately in its original spoken language. Include punctuation and paragraph breaks.",
          models: transcribeModels,
          apiVersion: "v1beta",
          totalBudgetMs: 280_000,
          perModelTimeoutMs: 120_000,
        }),
        295_000,
        "دەرهێنانی دەق لە میدیا"
      );

      activeModel = plainRes.modelUsed;
      let fullSourceTranscript = plainRes.outputText.trim();
      if (!fullSourceTranscript && transcribeModels.length > 1) {
        const remainingMs = 290_000 - (Date.now() - startTime);
        const fallbackModels = transcribeModels.filter((m) => m !== plainRes.modelUsed);
        if (remainingMs >= 20_000 && fallbackModels.length > 0) {
          onStage?.("تاقیکردنەوەی مۆدێلی جێگرەوە بۆ دەرهێنانی دەق...");
          plainRes = await withTimeout(
            executeMediaInteraction({
              mediaBase64: mediaData,
              mimeType: normalizedMime,
              mediaBlockType: "audio",
              fileName,
              prompt: "Transcribe this audio accurately in its original spoken language. Include punctuation and paragraph breaks.",
              models: fallbackModels,
              thinkingLevel: "minimal",
              totalBudgetMs: remainingMs,
              perModelTimeoutMs: Math.min(120_000, remainingMs),
            }),
            remainingMs + 5_000,
            "دەرهێنانی دەق لە میدیا"
          );
          activeModel = plainRes.modelUsed;
          fullSourceTranscript = plainRes.outputText.trim();
        }
      }
      if (!fullSourceTranscript) {
        throw new Error("هیچ دەنگێکی تێگەیشتوو لەم فایلەدا نەدۆزرایەوە.");
      }

      const realEndSrt =
        typeof durationSeconds === "number" && durationSeconds > 0
          ? formatMsToSrt(undefined, durationSeconds)
          : "00:00:00,000";
      const durationEstimate =
        typeof durationSeconds === "number" && durationSeconds > 0
          ? `${Math.floor(durationSeconds / 60)}:${String(Math.round(durationSeconds % 60)).padStart(2, "0")}`
          : "";

      const segments = [
        {
          index: 1,
          start: "00:00:00,000",
          end: realEndSrt,
          speaker: "",
          sourceText: fullSourceTranscript,
          translatedText: fullSourceTranscript,
        },
      ];

      logUsage({
        userId,
        route: "/api/media/translate",
        taskMode: activeTaskMode,
        model: activeModel,
        inputChars: activeInputChars,
        outputChars: fullSourceTranscript.length,
        sdkUsage: plainRes.sdkUsage,
        latencyMs: Date.now() - startTime,
        status: "success",
      });

      return {
        detectedLanguage: sourceLang,
        durationEstimate,
        mediaType: "audio",
        mode,
        fullSourceTranscript,
        fullTranslation: fullSourceTranscript,
        segments,
        srt: buildSrtFromSegments(segments, false),
        vtt: buildVttFromSegments(segments, false),
        modelUsed: activeModel,
      };
    }

    const mediaBlockType = isVideo ? "video" : "audio";
    const speakerInstruction = identifySpeakers
      ? "Identify distinct speakers consistently (e.g., Speaker 1, Speaker 2, or actual names only if clearly stated in speech)."
      : "Leave speaker field as an empty string unless clearly necessary.";

    const mediaRegister = normalizeRegister(style);
    const isPoeticMedia = mode !== "transcribe" && mediaRegister === "POETIC";
    const mediaModelTask: ModelTask = isPoeticMedia
      ? "translate_poetic"
      : mediaRegister === "ACADEMIC" || mediaRegister === "LEGAL"
      ? "translate_academic"
      : "media_translate";

    activeTaskMode = mode === "transcribe" ? "transcribe" : mediaModelTask;
    activeModel = getModelForTask(mediaModelTask);

    const mediaStyleDirective =
      mode === "transcribe" || isPoeticMedia
        ? ""
        : buildStyleDirective({ style, targetLang, domain, poetryOptions });

    const taskInstruction =
      mode === "transcribe" || isPoeticMedia
        ? `Transcribe the complete spoken speech from this ${mediaBlockType} accurately in its original language, preserving exact poetic verse/line boundaries and on-screen subtitle text when present. Set translatedText equal to sourceText for every segment.`
        : `Transcribe the complete spoken speech from this ${mediaBlockType} accurately in its original language, AND translate EVERY single spoken segment completely and faithfully into ${targetLang} (Register/Style: ${style}). Do NOT summarize, skip, or omit any spoken sentence. Preserve numbers, dates, names, and technical terms accurately.`;

    const mediaDictDirective =
      mode !== "transcribe" && !isPoeticMedia
        ? buildDictionaryDirective(
            matchDictionaryTerms(`${domain} ${instructions}`, {
              targetLang,
              domain,
              limit: 18,
            })
          )
        : "";
    const durationHint =
      typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0
        ? `- Exact media duration: ${msToSrtTimestamp(durationSeconds * 1000)} (${Math.round(durationSeconds)} seconds). Do NOT exceed this end timestamp.`
        : "";

    const prompt = `
${taskInstruction}

${mediaStyleDirective ? `${mediaStyleDirective}\n` : ""}${mediaDictDirective ? `${mediaDictDirective}\n` : ""}
RULES:
- Break the speech into natural subtitle-sized segments (roughly 1 to 2 lines/hemistichs or 4 to 10 seconds per cue).
- Provide accurate timestamps in SRT format HH:MM:SS,mmm for both "start" and "end". Never leave overlapping or negative-duration timestamps.
${durationHint}
- ${speakerInstruction}
- Source language hint: ${sourceLang}.
- Target language: ${targetLang}.
${instructions && !isPoeticMedia ? `- Additional user directives: ${instructions}` : ""}
- Do NOT duplicate the text into separate full-transcript fields; output each spoken segment ONCE inside "segments".
- If the target language is Kurdish Sorani, use standard Sorani orthography (ک، ی، ێ، ڕ، ڵ، ۆ، ە).
- If no intelligible speech exists, return an empty segments array.
`;

    activeInputChars = prompt.length;
    const systemInstruction = isPoeticMedia
      ? buildSystemInstruction({
          taskMode: "transcribe",
          isMedia: true,
        })
      : buildSystemInstruction({
          taskMode: mode === "transcribe" ? "transcribe" : "translate",
          register: style,
          targetLang,
          domain,
          isMedia: true,
        });

    const envMediaThinking = process.env.MEDIA_THINKING_LEVEL?.trim().toLowerCase();
    const phase1ThinkingLevel: "minimal" | "low" | "high" =
      envMediaThinking === "high"
        ? "high"
        : envMediaThinking === "minimal"
        ? "minimal"
        : mode === "transcribe" || isPoeticMedia
        ? "minimal"
        : "low";
    const mediaModels = getModelChainForTask(mediaModelTask);
    const phase1BudgetMs = isPoeticMedia ? 160_000 : 280_000;

    onStage?.(
      mode === "transcribe"
        ? "خەریکی گوێگرتن و نووسینەوەی دەق..."
        : isPoeticMedia
        ? "قۆناغی یەکەم: دەرهێنانی دەقی ڕەسەن لە میدیا..."
        : "خەریکی نووسینەوەی دەق و وەرگێڕانی میدیا..."
    );

    const mediaSchema = {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          detectedLanguage: { type: "string" },
          durationEstimate: { type: "string" },
          segments: {
            type: "array",
            items: {
              type: "object",
              properties: {
                start: { type: "string" },
                end: { type: "string" },
                speaker: { type: "string" },
                sourceText: { type: "string" },
                translatedText: { type: "string" },
              },
              required: ["start", "end", "sourceText", "translatedText"],
            },
          },
        },
        required: ["segments"],
      },
    };

    const mediaInteractionRes = await withTimeout(
      executeMediaInteraction({
        mediaBase64: mediaData,
        mimeType: normalizedMime,
        mediaBlockType,
        fileName,
        prompt: `${prompt}\nReturn strictly valid JSON with keys: detectedLanguage, durationEstimate, segments (array of { start, end, speaker, sourceText, translatedText }).`,
        systemInstruction,
        models: mediaModels,
        thinkingLevel: phase1ThinkingLevel,
        responseFormat: mediaSchema,
        totalBudgetMs: phase1BudgetMs,
        perModelTimeoutMs: isPoeticMedia ? 90_000 : 120_000,
      }),
      phase1BudgetMs + 10_000,
      "وەرگێڕانی میدیا"
    );

    activeModel = mediaInteractionRes.modelUsed;
    const rawText = mediaInteractionRes.outputText.trim();
    if (!rawText) {
      throw new Error("سێرڤەر نەیتوانی دەق لەم فایلە دەنگ/ڤیدیۆیە دەربهێنێت.");
    }

    const parsedMedia = parseJsonObject<any>(rawText) || {
      detectedLanguage: sourceLang,
      durationEstimate: "",
      fullSourceTranscript: rawText,
      fullTranslation: rawText,
      segments: [],
    };

    const rawSegments = Array.isArray(parsedMedia.segments) ? parsedMedia.segments : [];
    let segments = rawSegments.map((seg: any, idx: number) => ({
      index: idx + 1,
      start: formatMsToSrt(seg.start, idx * 5),
      end: formatMsToSrt(seg.end, (idx + 1) * 5),
      speaker: typeof seg.speaker === "string" ? seg.speaker.trim() : "",
      sourceText: String(seg.sourceText || "").trim(),
      translatedText: String(seg.translatedText || seg.sourceText || "").trim(),
    }));

    const fullSourceTranscript =
      String(parsedMedia.fullSourceTranscript || "").trim() ||
      segments.map((s: any) => s.sourceText).join("\n").trim();

    let fullTranslation =
      String(parsedMedia.fullTranslation || "").trim() ||
      segments.map((s: any) => s.translatedText).join("\n").trim();

    if (segments.length === 0 && fullSourceTranscript) {
      segments = [
        {
          index: 1,
          start: "00:00:00,000",
          end: "00:00:30,000",
          speaker: "",
          sourceText: fullSourceTranscript,
          translatedText: fullTranslation || fullSourceTranscript,
        },
      ];
    }

    const parsedMediaResponse = {
      sdkUsage: mediaInteractionRes.sdkUsage,
      outputChars: rawText.length,
    };
    totalOutputChars = parsedMediaResponse.outputChars;

    let combinedSdkUsage = parsedMediaResponse.sdkUsage;
    if (isPoeticMedia && segments.length > 0 && fullSourceTranscript) {
      onStage?.("قۆناغی دووەم: وەرگێڕانی شیعری بە پاراستنی واتا، کێش، سەروا و ڕەدیف...");
      const poetryDirective = buildStyleDirective({
        style,
        targetLang,
        domain,
        poetryOptions,
      });
      const dictMatches = matchDictionaryTerms(fullSourceTranscript, {
        targetLang,
        domain,
        limit: 35,
      });
      const dictDirective = buildDictionaryDirective(dictMatches);
      const markedSource = segments
        .map((seg: any, i: number) => `<<<SEG_${i}>>>\n${seg.sourceText}\n<<<END_${i}>>>`)
        .join("\n\n");

      const remainingBudgetMs = Math.max(
        45_000,
        Math.min(180_000, 290_000 - (Date.now() - startTime))
      );
      const poeticRes = await withTimeout(
        runPoeticTwoPassTranslation({
          sourceText: markedSource,
          sourceLang: String(parsedMedia.detectedLanguage || sourceLang),
          targetLang,
          styleDirective: poetryDirective,
          instructions: [dictDirective, instructions].filter(Boolean).join("\n\n"),
          poetryOptions,
          preserveMarkers: true,
          totalBudgetMs: remainingBudgetMs,
        }),
        remainingBudgetMs + 5_000,
        "وەرگێڕانی هۆنراوەی میدیا"
      );

      activeModel = poeticRes.modelUsed || activeModel;
      totalOutputChars += poeticRes.outputChars;
      if (poeticRes.sdkUsage) {
        const u1: any = combinedSdkUsage || {};
        const u2 = poeticRes.sdkUsage;
        const inTotal =
          Number(u1.total_input_tokens ?? u1.input_tokens ?? u1.prompt_token_count ?? 0) +
          Number(u2.total_input_tokens ?? 0);
        const outTotal =
          Number(u1.total_output_tokens ?? u1.output_tokens ?? u1.candidates_token_count ?? 0) +
          Number(u2.total_output_tokens ?? 0);
        if (inTotal + outTotal > 0) {
          combinedSdkUsage = {
            total_input_tokens: inTotal,
            total_output_tokens: outTotal,
          };
        }
      }
      const segRegex = /<<<SEG_(\d+)>>>\s*([\s\S]*?)\s*(?:<<<END_\1>>>|(?=<<<SEG_\d+>>>)|$)/g;
      const mapped = new Map<number, string>();
      let m: RegExpExecArray | null;
      while ((m = segRegex.exec(poeticRes.translation)) !== null) {
        const idx = parseInt(m[1], 10);
        if (Number.isFinite(idx) && idx >= 0 && idx < segments.length) {
          const cleaned = m[2].trim();
          if (cleaned) mapped.set(idx, cleaned);
        }
      }

      if (mapped.size > 0) {
        segments = segments.map((seg: any, idx: number) => ({
          ...seg,
          translatedText: mapped.get(idx) || seg.translatedText,
        }));
        fullTranslation = segments.map((s: any) => s.translatedText).filter(Boolean).join("\n");
      } else {
        fullTranslation = poeticRes.translation.replace(/<<<(?:SEG|END)_\d+>>>/g, "").trim();
      }
    }

    if (mode !== "transcribe") {
      segments = segments.map((seg: any) => ({
        ...seg,
        translatedText: postProcessKurdishSorani(seg.translatedText, { targetLang }).text,
      }));
      fullTranslation = postProcessKurdishSorani(fullTranslation, { targetLang }).text;
    }

    segments = sanitizeMediaSegments(segments, durationSeconds);

    logUsage({
      userId,
      route: "/api/media/translate",
      taskMode: activeTaskMode,
      model: activeModel,
      inputChars: activeInputChars,
      outputChars: totalOutputChars,
      sdkUsage: combinedSdkUsage,
      latencyMs: Date.now() - startTime,
      status: "success",
    });

    const useTranslation = mode !== "transcribe";
    return {
      detectedLanguage: String(parsedMedia.detectedLanguage || sourceLang),
      durationEstimate: String(parsedMedia.durationEstimate || ""),
      mediaType: mediaBlockType,
      mode,
      fullSourceTranscript,
      fullTranslation,
      segments,
      srt: buildSrtFromSegments(segments, useTranslation),
      vtt: buildVttFromSegments(segments, useTranslation),
      modelUsed: activeModel,
    };
  } catch (err: any) {
    logUsage({
      userId,
      route: "/api/media/translate",
      taskMode: activeTaskMode,
      model: activeModel,
      inputChars: activeInputChars,
      outputChars: totalOutputChars,
      latencyMs: Date.now() - startTime,
      status: "error",
    });
    const cls = classifyGeminiError(err);
    console.error(
      `[MediaTranslate] Error name=${err?.name || "Error"} status=${cls.statusCode} category=${cls.category} reason=${cls.reason} detail=${extractReadableGeminiError(err)}`
    );
    throw err;
  }
}

// Dedicated Audio & Video Transcription + Automatic Translation Route
// Auth & concurrency guard run BEFORE 145MB JSON parsing to prevent unauthenticated memory DoS
mediaRoutes.post(
  "/media/translate",
  requireAuth,
  (req, res, next) => {
    const release = mediaConcurrencyGuard.tryAcquire();
    if (!release) {
      res.setHeader("Retry-After", "5");
      res.status(429).json({
        error:
          "سێرڤەر لە ئێستادا سەرقاڵی پرۆسێسکردنی چەند فایلی میدیای ترە. تکایە دوای چەند چرکەیەک دووبارە هەوڵ بدەرەوە.",
        retryAfterSeconds: 5,
      });
      return;
    }
    (req as any).__mediaReleaseSlot = release;
    res.once("close", () => {
      if (!(req as any).__mediaAsyncHandedOff) {
        release();
      }
    });
    res.once("finish", () => {
      if (!(req as any).__mediaAsyncHandedOff) {
        release();
      }
    });
    next();
  },
  mediaJsonParser,
  validateFileUpload({
    maxSizeBytes: 100 * 1024 * 1024,
    allowedExtensions: [
      "mp3",
      "wav",
      "m4a",
      "ogg",
      "oga",
      "flac",
      "aac",
      "mp4",
      "mov",
      "mkv",
      "avi",
      "webm",
      "mpeg",
      "mpg",
    ],
    allowedMimeTypes: [
      "audio/mpeg",
      "audio/mp3",
      "audio/wav",
      "audio/x-wav",
      "audio/mp4",
      "audio/m4a",
      "audio/x-m4a",
      "audio/ogg",
      "audio/flac",
      "audio/aac",
      "audio/webm",
      "video/mp4",
      "video/quicktime",
      "video/mov",
      "video/x-matroska",
      "video/avi",
      "video/webm",
      "video/mpeg",
      "application/octet-stream",
    ],
  }),
  async (req: AuthenticatedRequest, res) => {
    const shouldSkipWrite = trackDisconnect(req, res);
    const userId = req.user!.id;
    const releaseSlot: (() => void) = (req as any).__mediaReleaseSlot || (() => {});

    try {
      const parsedBody = mediaTranslateRequestSchema.safeParse(req.body || {});
      if (!parsedBody.success) {
        const tooLarge = parsedBody.error.issues.some((i) => i.path.includes("mediaData") && i.code === "too_big");
        return res.status(tooLarge ? 413 : 400).json({
          error: tooLarge
            ? "قەبارەی فایلی میدیا لە ١٠٠MB زیاترە. تکایە کلیپێکی کورتتر یان فایلێکی قەبارە بچووکتر بار بکە."
            : "داواکاری فایلی میدیا نادروستە.",
        });
      }

      const {
        mediaData,
        mimeType,
        fileName,
        sourceLang: rawSourceLang,
        targetLang: rawTargetLang,
        mode,
        identifySpeakers,
        style,
        domain: rawDomain,
        poetryOptions,
        instructions: rawInstructions,
        durationSeconds,
      } = parsedBody.data;

      const sourceLang = sanitizeUntrustedPromptMarkers(rawSourceLang);
      const targetLang = sanitizeUntrustedPromptMarkers(rawTargetLang);
      const domain = sanitizeUntrustedPromptMarkers(rawDomain);
      const instructions = sanitizeUntrustedPromptMarkers(rawInstructions);

      const normalizedMime = normalizeMediaMimeType(mimeType, fileName);
      const isAudio = normalizedMime.startsWith("audio/");
      const isVideo = normalizedMime.startsWith("video/");

      if (!isAudio && !isVideo) {
        return res.status(400).json({
          error: `جۆری فایلەکە (${mimeType || "نەزانراو"}) دەنگ یان ڤیدیۆ نییە. تکایە MP3, WAV, M4A, WEBM, MP4 یان MOV هەڵبژێرە.`,
        });
      }

      if (mediaData.length > 140 * 1024 * 1024) {
        return res.status(413).json({
          error: "قەبارەی فایلی میدیا لە ١٠٠MB زیاترە. تکایە کلیپێکی کورتتر یان فایلێکی قەبارە بچووکتر بار بکە.",
        });
      }

      const jobInput: MediaJobInput = {
        userId,
        mediaData,
        normalizedMime,
        isAudio,
        isVideo,
        fileName,
        sourceLang,
        targetLang,
        mode,
        identifySpeakers,
        style,
        domain,
        poetryOptions,
        instructions,
        durationSeconds,
      };

      const wantsAsync =
        req.headers["x-media-async"] === "1" || (req.body && req.body.async === true);

      if (wantsAsync) {
        pruneMediaJobs();
        const jobId = crypto.randomUUID();
        const initialStage =
          mode === "transcribe"
            ? "خەریکی گوێگرتن و نووسینەوەی دەق..."
            : "دەستپێکردنی پرۆسێسکردنی میدیا...";
        const now = Date.now();
        const job: MediaJobRecord = {
          id: jobId,
          userId,
          status: "processing",
          stage: initialStage,
          createdAt: now,
          updatedAt: now,
        };
        mediaJobs.set(jobId, job);
        (req as any).__mediaAsyncHandedOff = true;

        // Release request body reference ASAP after handing off payload
        if (req.body && typeof req.body === "object") {
          delete req.body.mediaData;
        }

        void runMediaTranslationPipeline(jobInput, (stage) => {
          const current = mediaJobs.get(jobId);
          if (current && current.status === "processing") {
            current.stage = stage;
            current.updatedAt = Date.now();
          }
        })
          .then((result) => {
            const current = mediaJobs.get(jobId);
            if (!current || current.status === "cancelled") return;
            current.status = "completed";
            current.stage = "تەواوبوو";
            current.result = result;
            current.updatedAt = Date.now();
          })
          .catch((err: any) => {
            const current = mediaJobs.get(jobId);
            if (!current || current.status === "cancelled") return;
            const formatted = formatFriendlyGeminiError(err);
            current.status = "failed";
            current.error = formatted.message;
            current.statusCode = formatted.status;
            current.retryAfterSeconds = formatted.retryAfterSeconds;
            current.updatedAt = Date.now();
          })
          .finally(() => {
            releaseSlot();
          });

        return res.status(202).json({
          jobId,
          status: "processing",
          stage: initialStage,
        });
      }

      const result = await runMediaTranslationPipeline(jobInput);
      if (shouldSkipWrite()) return;
      return res.json(result);
    } catch (err: any) {
      if (shouldSkipWrite()) return;
      sendGeminiErrorResponse(res, err);
    }
  }
);

mediaRoutes.get("/media/jobs/:jobId", requireAuth, (req: AuthenticatedRequest, res) => {
  pruneMediaJobs();
  const jobId = String(req.params.jobId || "").trim();
  const job = mediaJobs.get(jobId);
  if (!job || job.userId !== req.user!.id) {
    return res.status(404).json({
      error: "کاری پرۆسێسکردنی میدیا نەدۆزرایەوە یان کاتەکەی بەسەرچووە. تکایە دووبارە هەوڵ بدەرەوە.",
    });
  }

  return res.json({
    jobId: job.id,
    status: job.status,
    stage: job.stage,
    elapsedMs: Date.now() - job.createdAt,
    ...(job.status === "completed" ? { result: job.result } : {}),
    ...(job.status === "failed"
      ? {
          error: job.error || "هەڵەیەک ڕوویدا لە کاتی پرۆسێسکردنی میدیا.",
          statusCode: job.statusCode || 500,
          ...(job.retryAfterSeconds ? { retryAfterSeconds: job.retryAfterSeconds } : {}),
        }
      : {}),
  });
});

mediaRoutes.delete("/media/jobs/:jobId", requireAuth, (req: AuthenticatedRequest, res) => {
  const jobId = String(req.params.jobId || "").trim();
  const job = mediaJobs.get(jobId);
  if (!job || job.userId !== req.user!.id) {
    return res.status(404).json({ ok: false });
  }
  job.status = "cancelled";
  job.updatedAt = Date.now();
  return res.json({ ok: true });
});

// TTS Speech Generation Route (Protected)
mediaRoutes.post("/generate-speech", requireAuth, async (req: AuthenticatedRequest, res) => {
  const shouldSkipWrite = trackDisconnect(req, res);
  const startTime = Date.now();
  const userId = req.user!.id;
  const ttsModel = getModelForTask("tts");
  let inputChars = 0;

  try {
    const parsedTts = generateSpeechRequestSchema.safeParse(req.body || {});
    if (!parsedTts.success) {
      return res.status(400).json({ error: "دەق یان زمان دیاری نەکراوە یان زۆر درێژە." });
    }

    const { text, language, voice } = parsedTts.data;
    const safeLanguage = sanitizeUntrustedPromptMarkers(language);
    const voiceName = VALID_TTS_VOICES.includes(voice as any) ? voice! : "Kore";
    const truncatedResult = truncateAtSentenceBoundary(text, 4000);
    const safeText = truncatedResult.text;
    if (truncatedResult.truncated) {
      res.setHeader("X-Text-Truncated", "true");
      res.setHeader("X-Text-Truncated-Chars", String(safeText.length));
    }
    inputChars = safeText.length;

    const result = await withTimeout(
      withGeminiRotation(
        async (audioAi) => {
          const interaction = await audioAi.interactions.create({
            model: ttsModel,
            input: [
              {
                type: "text",
                text: safeText,
                annotations: [
                  {
                    type: "speech_metadata",
                    style: `Clear, calm, natural reading in ${safeLanguage}`,
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [
                {
                  voice: voiceName,
                },
              ],
            },
              store: false,
            },
            { retries: { strategy: "none" } }
          );

          const audio = interaction.output_audio;
          if (!audio?.data) {
            throw new Error("هیچ دەنگێک دروست نەکرا لەلایەن سێرڤەرەوە.");
          }
          return {
            audioBase64: audio.data,
            mimeType: audio.mime_type || "audio/wav",
            modelUsed: ttsModel,
            sdkUsage: (interaction as any)?.usage || (interaction as any)?.usage_metadata,
          };
        },
        { apiVersion: "v1beta", maxQuotaRotations: 3 }
      ),
      180_000,
      "دروستکردنی دەنگ"
    );

    logUsage({
      userId,
      route: "/api/generate-speech",
      taskMode: "tts",
      model: ttsModel,
      inputChars,
      outputChars: result.audioBase64.length,
      sdkUsage: result.sdkUsage,
      latencyMs: Date.now() - startTime,
      status: "success",
    });

    if (shouldSkipWrite()) return;
    res.json({
      audioBase64: result.audioBase64,
      mimeType: result.mimeType,
      modelUsed: result.modelUsed,
    });
  } catch (err: any) {
    logUsage({
      userId,
      route: "/api/generate-speech",
      taskMode: "tts",
      model: ttsModel,
      inputChars,
      outputChars: 0,
      latencyMs: Date.now() - startTime,
      status: "error",
    });
    if (shouldSkipWrite()) return;
    console.error("Server speech generation error:", err);
    sendGeminiErrorResponse(res, err);
  }
});

export { mediaRoutes };
