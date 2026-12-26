import { GoogleGenAI } from "@google/genai";
import {
  withGeminiRotation,
  classifyGeminiError,
  extractReadableGeminiError,
  AllKeysUnavailableError,
} from "./geminiKeyPool";
import {
  isModelUnavailableError,
  isPerModelQuotaError,
  markModelUnavailable,
  prioritizeAvailableModels,
} from "./modelConfig";

/**
 * Raw media larger than 4 MB uses the Gemini Files API (`ai.files.upload` → `uri` → cleanup)
 * instead of stuffing giant base64 JSON payloads inline on every request/retry.
 */
export const INLINE_MEDIA_MAX_BYTES = 4 * 1024 * 1024;
const FILE_POLL_INTERVAL_MS = 1_500;
const FILE_POLL_MAX_ATTEMPTS = 120; // up to ~180s for large video processing

export interface MediaInteractionParams {
  mediaBase64: string;
  mimeType: string;
  mediaBlockType: "audio" | "video" | "image" | "document";
  fileName?: string;
  prompt: string;
  systemInstruction?: string;
  models: string[];
  thinkingLevel?: "minimal" | "low" | "high";
  responseFormat?: any;
  apiVersion?: "default" | "v1beta";
  totalBudgetMs?: number;
  perModelTimeoutMs?: number;
}

export interface MediaInteractionResult {
  outputText: string;
  modelUsed: string;
  transport: "inline" | "files_api";
  sdkUsage?: any;
}

const stripDataUrl = (raw: string): string => {
  if (raw.startsWith("data:")) {
    const idx = raw.indexOf(";base64,");
    if (idx !== -1 && idx < 256) return raw.slice(idx + 8);
  }
  return raw;
};

const isModelOrSchemaError = (err: any): boolean => {
  const detail = extractReadableGeminiError(err).toLowerCase();
  const status = err?.statusCode || err?.status;
  return (
    status === 404 ||
    detail.includes("no longer available") ||
    detail.includes("model not found") ||
    detail.includes("is not supported") ||
    detail.includes("schema") ||
    detail.includes("response_format") ||
    detail.includes("thinking_level") ||
    detail.includes("generation_config")
  );
};

const isPayloadSizeOrInlineError = (err: any): boolean => {
  const detail = extractReadableGeminiError(err).toLowerCase();
  const status = err?.statusCode || err?.status;
  return (
    status === 413 ||
    detail.includes("payload") ||
    detail.includes("too large") ||
    detail.includes("request size") ||
    detail.includes("inline")
  );
};

const waitForActiveFile = async (
  ai: GoogleGenAI,
  uploaded: any,
  deadlineMs: number
): Promise<any> => {
  let current = uploaded;
  for (let i = 0; i < FILE_POLL_MAX_ATTEMPTS; i++) {
    const state = String(current?.state || "").toUpperCase();
    if (!state || state === "ACTIVE") return current;
    if (state === "FAILED") {
      throw new Error("فایلە میدیاکە لە سێرڤەری Gemini نەتوانرا پرۆسێس بکرێت (File state: FAILED).");
    }
    if (Date.now() >= deadlineMs - 10_000) {
      throw new Error("کاتی چاوەڕوانیی پرۆسێسکردنی فایلە میدیاکە بەسەرچوو (ETIMEDOUT).");
    }
    await new Promise((resolve) => setTimeout(resolve, FILE_POLL_INTERVAL_MS));
    current = await ai.files.get({ name: current.name });
  }
  return current;
};

const runSingleMediaAttempt = async (
  ai: GoogleGenAI,
  params: MediaInteractionParams,
  model: string,
  useFilesApi: boolean,
  includeResponseFormat: boolean,
  includeThinkingConfig: boolean,
  mediaBuffer: Buffer,
  cleanBase64: string,
  timeoutMs: number,
  deadlineMs: number
): Promise<{ outputText: string; sdkUsage?: any }> => {
  let uploadedName: string | null = null;

  try {
    let mediaPart: any;
    if (useFilesApi) {
      const safeName = (params.fileName || "media")
        .replace(/[^a-zA-Z0-9._-]/g, "_")
        .slice(0, 80);
      const uploaded = await ai.files.upload({
        file: new Blob([mediaBuffer], { type: params.mimeType }),
        config: {
          mimeType: params.mimeType,
          displayName: safeName,
        },
      });
      uploadedName = uploaded?.name || null;
      const activeFile = await waitForActiveFile(ai, uploaded, deadlineMs);
      if (!activeFile?.uri) {
        throw new Error("نەتوانرا ناونیشانی فایلە بارکراوەکە لە سێرڤەر وەربگیرێت.");
      }
      mediaPart = {
        type: params.mediaBlockType,
        mime_type: activeFile.mimeType || params.mimeType,
        uri: activeFile.uri,
      };
    } else {
      mediaPart = {
        type: params.mediaBlockType,
        mime_type: params.mimeType,
        data: cleanBase64,
      };
    }

    const requestBody: any = {
      model,
      input: [
        mediaPart,
        {
          type: "text",
          text: params.prompt,
        },
      ],
      store: false,
    };

    if (params.systemInstruction) {
      requestBody.system_instruction = params.systemInstruction;
    }
    if (includeThinkingConfig && params.thinkingLevel) {
      const supportsThinkingLevel =
        model === "gemini-helium" || model === "gemini-3-flash-preview";
      if (supportsThinkingLevel) {
        requestBody.generation_config = { thinking_level: params.thinkingLevel };
      } else if (/gemini-3\.[678]-flash/.test(model)) {
        requestBody.generation_config = {
          thinking_level: params.thinkingLevel === "minimal" ? "low" : params.thinkingLevel,
        };
      }
    }
    if (includeResponseFormat && params.responseFormat) {
      requestBody.response_format = params.responseFormat;
    }

    const remainingTimeoutMs = Math.max(15_000, Math.min(timeoutMs, deadlineMs - Date.now()));
    const interaction = await ai.interactions.create(requestBody, {
      timeout_ms: remainingTimeoutMs,
      retries: { strategy: "none" },
    });

    const outputText = String((interaction as any)?.output_text || "").trim();
    return {
      outputText,
      sdkUsage: (interaction as any)?.usage || (interaction as any)?.usage_metadata,
    };
  } finally {
    if (uploadedName) {
      await ai.files.delete({ name: uploadedName }).catch(() => {});
    }
  }
};

/**
 * Executes a multimodal audio/video Gemini interaction with:
 * - Automatic Files API upload/poll/cleanup for payloads > 4 MB (or inline size failures)
 * - Full API key rotation across all healthy keys
 * - Automatic multi-model failover (`gemini-helium` -> `gemini-2.5-flash` -> `gemini-3.1-flash-lite`)
 * - Graceful schema/thinking_level compatibility retry when switching models
 */
export const executeMediaInteraction = async (
  params: MediaInteractionParams
): Promise<MediaInteractionResult> => {
  const cleanBase64 = stripDataUrl(params.mediaBase64);
  const mediaBuffer = Buffer.from(cleanBase64, "base64");
  const totalBudgetMs = Math.max(30_000, params.totalBudgetMs ?? 210_000);
  const deadlineMs = Date.now() + totalBudgetMs;
  const models = prioritizeAvailableModels(
    params.models.length > 0 ? params.models : ["gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]
  );

  let useFilesApi = mediaBuffer.byteLength > INLINE_MEDIA_MAX_BYTES;
  let lastError: any = null;

  for (let mIdx = 0; mIdx < models.length; mIdx++) {
    const model = models[mIdx];
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs < 12_000) break;

    const remainingModels = models.length - mIdx;
    const perModelBudgetMs = Math.max(
      20_000,
      Math.min(
        params.perModelTimeoutMs ?? 90_000,
        Math.floor(remainingMs / (remainingModels > 1 ? 1.5 : 1))
      )
    );

    const tryVariants: Array<{
      filesApi: boolean;
      responseFormat: boolean;
      thinkingConfig: boolean;
    }> = [{ filesApi: useFilesApi, responseFormat: Boolean(params.responseFormat), thinkingConfig: Boolean(params.thinkingLevel) }];

    for (let vIdx = 0; vIdx < tryVariants.length; vIdx++) {
      const variant = tryVariants[vIdx];
      const attemptRemainingMs = deadlineMs - Date.now();
      if (attemptRemainingMs < 12_000) break;

      const attemptTimeoutMs = Math.max(15_000, Math.min(perModelBudgetMs, attemptRemainingMs - 2_000));

      try {
        const res = await withGeminiRotation(
          (ai) =>
            runSingleMediaAttempt(
              ai,
              params,
              model,
              variant.filesApi,
              variant.responseFormat,
              variant.thinkingConfig,
              mediaBuffer,
              cleanBase64,
              attemptTimeoutMs,
              deadlineMs
            ),
          {
            apiVersion: params.apiVersion || "default",
            requestTimeoutMs: attemptTimeoutMs + 4_000,
            retryOnTimeout: false,
            maxQuotaRotations: 3,
          }
        );

        if (mIdx > 0 || variant.filesApi !== (mediaBuffer.byteLength > INLINE_MEDIA_MAX_BYTES)) {
          console.info(
            `[MediaPipeline] Succeeded via model=${model} transport=${variant.filesApi ? "files_api" : "inline"} sizeKB=${Math.round(mediaBuffer.byteLength / 1024)}`
          );
        }

        return {
          outputText: res.outputText,
          modelUsed: model,
          transport: variant.filesApi ? "files_api" : "inline",
          sdkUsage: res.sdkUsage,
        };
      } catch (err: any) {
        lastError = err;

        // If EVERY configured key is permanently disabled/invalid, stop immediately
        if (err instanceof AllKeysUnavailableError && err.statusCode === 503 && err.health.coolingDownKeys === 0) {
          throw err;
        }

        const cls = classifyGeminiError(err);
        if (cls.category === "abort") throw err;

        // Upgrade small inline media to Files API once if inline size/payload rejected
        if (!variant.filesApi && isPayloadSizeOrInlineError(err)) {
          useFilesApi = true;
          if (!tryVariants.some((v) => v.filesApi)) {
            console.info(`[MediaPipeline] Switching model=${model} to Files API after inline payload error.`);
            tryVariants.push({
              filesApi: true,
              responseFormat: variant.responseFormat,
              thinkingConfig: variant.thinkingConfig,
            });
            continue;
          }
        }

        // Retry same model once without strict response_format / thinking_level if rejected by schema check
        if (
          cls.category === "client_error" &&
          (variant.responseFormat || variant.thinkingConfig) &&
          isModelOrSchemaError(err) &&
          !tryVariants.some((v) => !v.responseFormat && !v.thinkingConfig)
        ) {
          const detail = extractReadableGeminiError(err).toLowerCase();
          if (!detail.includes("no longer available") && !detail.includes("model not found")) {
            console.info(`[MediaPipeline] Retrying model=${model} without optional schema/thinking config.`);
            tryVariants.push({
              filesApi: variant.filesApi,
              responseFormat: false,
              thinkingConfig: false,
            });
            continue;
          }
        }

        // Genuine user/safety 400 (not model/schema/size): don't spin through fallback models
        if (cls.category === "client_error" && !isModelOrSchemaError(err) && !isPayloadSizeOrInlineError(err)) {
          throw err;
        }

        if (isModelUnavailableError(err)) {
          markModelUnavailable(model);
        } else if (err?._multiKeyQuotaExhausted) {
          const rpmCooldownMs = cls.isDailyQuota
            ? undefined
            : Math.min(120_000, Math.max(45_000, cls.retryAfterMs ?? 60_000));
          markModelUnavailable(model, rpmCooldownMs);
        } else if (isPerModelQuotaError(err)) {
          if (cls.isDailyQuota) {
            markModelUnavailable(model);
          } else {
            const rpmCooldownMs = Math.min(120_000, Math.max(15_000, cls.retryAfterMs ?? 30_000));
            markModelUnavailable(model, rpmCooldownMs);
          }
        } else if (cls.category === "transient") {
          markModelUnavailable(model, 30_000);
        }

        console.info(
          `[MediaPipeline] Failing over from model=${model} (${cls.category}/${cls.reason}: ${extractReadableGeminiError(err).slice(0, 140)})`
        );
        break;
      }
    }
  }

  throw lastError || new Error("نەتوانرا فایلە میدیاکە لەلایەن هیچ کام لە مۆدێلەکانەوە پرۆسێس بکرێت.");
};
