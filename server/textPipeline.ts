import {
  withGeminiRotation,
  classifyGeminiError,
  extractReadableGeminiError,
  getDistinctBackupEnvKey,
  runWithSingleGeminiKey,
  AllKeysUnavailableError,
} from "./geminiKeyPool";
import {
  isModelUnavailableError,
  isPerModelQuotaError,
  markModelUnavailable,
  prioritizeAvailableModels,
} from "./modelConfig";
import { tryExternalTextFallback } from "./externalProviders";

export interface TextInteractionParams {
  input: any;
  systemInstruction?: string;
  models: string[];
  thinkingLevel?: "minimal" | "low" | "high";
  responseFormat?: any;
  tools?: any[];
  apiVersion?: "default" | "v1beta";
  totalBudgetMs?: number;
  perModelTimeoutMs?: number;
  onAttemptModel?: (model: string) => void;
}

export interface TextInteractionResult {
  outputText: string;
  modelUsed: string;
  sdkUsage?: any;
}

const isConfigOrSchemaRejection = (err: any): boolean => {
  const status = err?.statusCode || err?.status;
  if (status !== 400) return false;
  const detail = extractReadableGeminiError(err).toLowerCase();
  return (
    detail.includes("schema") ||
    detail.includes("response_format") ||
    detail.includes("thinking_level") ||
    detail.includes("generation_config") ||
    detail.includes("unsupported")
  );
};

/**
 * Executes a non-media (or small tool-grounded) Gemini interaction across a prioritized
 * model failover chain with automatic key rotation and optional schema/thinking fallback.
 */
export async function executeInteractionWithModelChain(
  params: TextInteractionParams
): Promise<TextInteractionResult> {
  const uniqueModels = prioritizeAvailableModels(params.models);
  if (uniqueModels.length === 0) {
    throw new Error("No Gemini model configured for this task.");
  }

  const totalBudgetMs = Math.max(20_000, params.totalBudgetMs ?? 170_000);
  const deadline = Date.now() + totalBudgetMs;
  const perModelTimeoutMs = params.perModelTimeoutMs ?? 75_000;
  let didWaitForShortCooldown = false;
  let lastError: any = null;
  const attemptedModels: Array<{ model: string; statusCode: number; reason: string; detail: string }> = [];

  const tryBackupEnvKey = async (
    reasonErr: any
  ): Promise<TextInteractionResult | null> => {
    if (deadline - Date.now() <= 8_000) return null;
    const backupKey = getDistinctBackupEnvKey();
    if (!backupKey) return null;
    const backupModels = ["gemini-3.5-flash-lite", "gemini-2.5-flash"];
    for (const backupModel of backupModels) {
      const rem = deadline - Date.now();
      if (rem <= 5_000) break;
      try {
        params.onAttemptModel?.(backupModel);
        const req: any = { model: backupModel, input: params.input, store: false };
        if (params.systemInstruction) req.system_instruction = params.systemInstruction;
        if (params.tools && params.tools.length > 0) req.tools = params.tools;
        else if (params.responseFormat) req.response_format = params.responseFormat;
        const timeoutMs = Math.max(8_000, Math.min(perModelTimeoutMs, rem - 1_500));
        const interaction = await runWithSingleGeminiKey(
          backupKey,
          (ai) =>
            ai.interactions.create(req, {
              timeout_ms: timeoutMs,
              retries: { strategy: "none" },
            }),
          { apiVersion: params.apiVersion, requestTimeoutMs: timeoutMs }
        );
        const out = String(interaction.output_text || "").trim();
        if (out) {
          console.info(
            `[TextPipeline] Succeeded via distinct backup GEMINI_API_KEY on model=${backupModel} after ${reasonErr?.name || "error"}`
          );
          return {
            outputText: out,
            modelUsed: backupModel,
            sdkUsage: (interaction as any)?.usage || (interaction as any)?.usage_metadata,
          };
        }
      } catch (backupErr: any) {
        const bCls = classifyGeminiError(backupErr);
        attemptedModels.push({
          model: `${backupModel}(backup)`,
          statusCode: bCls.statusCode,
          reason: bCls.reason,
          detail: extractReadableGeminiError(backupErr).slice(0, 120),
        });
      }
    }
    return null;
  };

  const tryExternalFallback = async (
    reasonErr: any
  ): Promise<TextInteractionResult | null> => {
    if (deadline - Date.now() <= 6_000) return null;
    const extRes = await tryExternalTextFallback({
      input: params.input,
      systemInstruction: params.systemInstruction,
      responseFormat: params.responseFormat,
      tools: params.tools,
      deadlineMs: deadline,
      onAttemptModel: params.onAttemptModel,
    });
    if (extRes) {
      console.info(
        `[TextPipeline] Succeeded via external fallback ${extRes.modelUsed} after ${reasonErr?.name || "error"}`
      );
      return {
        outputText: extRes.outputText,
        modelUsed: extRes.modelUsed,
        sdkUsage: extRes.sdkUsage,
      };
    }
    return null;
  };

  for (let i = 0; i < uniqueModels.length; i++) {
    const model = uniqueModels[i];
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 3_000) {
      break;
    }

    const hasFailoverRemaining = i < uniqueModels.length - 1;
    const failoverCapMs =
      hasFailoverRemaining && totalBudgetMs <= 60_000
        ? Math.floor(remainingMs * 0.5)
        : remainingMs;
    const attemptTimeoutMs = Math.max(
      10_000,
      Math.min(perModelTimeoutMs, failoverCapMs, remainingMs)
    );

    const buildRequest = (includeOptionalConfig: boolean): any => {
      const req: any = {
        model,
        input: params.input,
        store: false,
      };
      if (params.systemInstruction) {
        req.system_instruction = params.systemInstruction;
      }
      if (params.tools && params.tools.length > 0) {
        req.tools = params.tools;
      } else if (includeOptionalConfig && params.responseFormat) {
        req.response_format = params.responseFormat;
      }
      if (includeOptionalConfig && params.thinkingLevel) {
        const supportsThinkingLevel =
          model === "gemini-helium" || model === "gemini-3-flash-preview";
        if (supportsThinkingLevel) {
          req.generation_config = {
            thinking_level: params.thinkingLevel,
          };
        } else if (/gemini-3\.[678]-flash/.test(model)) {
          req.generation_config = {
            thinking_level: params.thinkingLevel === "minimal" ? "low" : params.thinkingLevel,
          };
        }
      }
      return req;
    };

    params.onAttemptModel?.(model);

    try {
      const res = await withGeminiRotation(
        async (ai) => {
          try {
            const interaction = await ai.interactions.create(buildRequest(true), {
              timeout_ms: attemptTimeoutMs,
              retries: { strategy: "none" },
            });
            return {
              outputText: String(interaction.output_text || "").trim(),
              sdkUsage: (interaction as any)?.usage || (interaction as any)?.usage_metadata,
            };
          } catch (innerErr: any) {
            if (
              (params.responseFormat || params.thinkingLevel) &&
              isConfigOrSchemaRejection(innerErr)
            ) {
              console.warn(
                `[TextPipeline] Retrying model=${model} without optional schema/thinking config.`
              );
              const interaction = await ai.interactions.create(buildRequest(false), {
                timeout_ms: attemptTimeoutMs,
                retries: { strategy: "none" },
              });
              return {
                outputText: String(interaction.output_text || "").trim(),
                sdkUsage: (interaction as any)?.usage || (interaction as any)?.usage_metadata,
              };
            }
            throw innerErr;
          }
        },
        {
          apiVersion: params.apiVersion,
          requestTimeoutMs: attemptTimeoutMs,
          retryOnTimeout: false,
          maxQuotaRotations: 3,
        }
      );

      if (!res.outputText) {
        throw new Error(`Model ${model} returned an empty response.`);
      }

      return {
        outputText: res.outputText,
        modelUsed: model,
        sdkUsage: res.sdkUsage,
      };
    } catch (err: any) {
      lastError = err;

      if (err instanceof AllKeysUnavailableError) {
        const waitMs = err.retryAfterSeconds * 1000;
        const canWaitBriefly =
          err.statusCode === 429 &&
          !didWaitForShortCooldown &&
          err.retryAfterSeconds > 0 &&
          err.retryAfterSeconds <= 5 &&
          deadline - Date.now() > waitMs + 10_000;
        if (canWaitBriefly) {
          didWaitForShortCooldown = true;
          console.warn(
            `[TextPipeline] Brief key cooldown (${err.retryAfterSeconds}s); waiting once before retrying model=${model}.`
          );
          await new Promise((resolve) => setTimeout(resolve, waitMs + 150));
          i--;
          continue;
        }
        const backupResult = await tryBackupEnvKey(err);
        if (backupResult) {
          return backupResult;
        }
        const extResult = await tryExternalFallback(err);
        if (extResult) {
          return extResult;
        }
        if (err && typeof err === "object") {
          (err as any)._attemptedModels = attemptedModels;
        }
        throw err;
      }

      const cls = classifyGeminiError(err);
      attemptedModels.push({
        model,
        statusCode: cls.statusCode,
        reason: cls.reason,
        detail: extractReadableGeminiError(err).slice(0, 140),
      });
      const isLast = i === uniqueModels.length - 1;
      const canFailover =
        cls.category === "transient" ||
        cls.category === "quota" ||
        cls.statusCode === 404 ||
        err?.message?.toLowerCase?.().includes("empty response") ||
        isConfigOrSchemaRejection(err);

      if (isModelUnavailableError(err)) {
        markModelUnavailable(model);
      } else if (err?._multiKeyQuotaExhausted) {
        const rpmCooldownMs = cls.isDailyQuota
          ? undefined
          : Math.min(30_000, Math.max(8_000, cls.retryAfterMs ?? 12_000));
        markModelUnavailable(model, rpmCooldownMs);
      } else if (isPerModelQuotaError(err)) {
        if (cls.isDailyQuota) {
          markModelUnavailable(model);
        } else {
          const rpmCooldownMs = Math.min(30_000, Math.max(8_000, cls.retryAfterMs ?? 12_000));
          markModelUnavailable(model, rpmCooldownMs);
        }
      } else if (cls.category === "transient") {
        // Briefly skip stalling/503/504 models on subsequent chunks so requests don't re-stall
        markModelUnavailable(model, 30_000);
      }

      if (!canFailover || isLast) {
        if (isLast && (cls.category === "quota" || cls.category === "invalid_key" || cls.category === "transient")) {
          if (cls.category === "quota" || cls.category === "invalid_key") {
            const backupResult = await tryBackupEnvKey(err);
            if (backupResult) {
              return backupResult;
            }
          }
          const extResult = await tryExternalFallback(err);
          if (extResult) {
            return extResult;
          }
        }
        if (err && typeof err === "object") {
          err._attemptedModels = attemptedModels;
        }
        throw err;
      }

      console.warn(
        `[TextPipeline] Failing over from model=${model} (${cls.category}/${cls.reason}: ${extractReadableGeminiError(err)})`
      );
    }
  }

  if (lastError && typeof lastError === "object") {
    lastError._attemptedModels = attemptedModels;
  }
  throw lastError || new Error("All configured Gemini models failed.");
}
