import { getOptimizedModelChain } from "./autoModelOptimizer";

export const MODEL_CONFIG = {
  fast: process.env.TRANSLATION_FAST_MODEL?.trim() || "gemini-3.5-flash-lite",
  balanced: process.env.TRANSLATION_BALANCED_MODEL?.trim() || "gemini-3.5-flash-lite",
  pro: process.env.TRANSLATION_PRO_MODEL?.trim() || "gemini-3-flash-preview",
  transcribe: process.env.TRANSCRIBE_MODEL?.trim() || "gemini-3.5-transcribe",
  tts: process.env.TTS_MODEL?.trim() || "gemini-3.8-flash-lite-tts",
} as const;

export type ModelTask =
  | "ocr"
  | "ocr_pdf"
  | "extract_terms"
  | "youtube_transcript"
  | "describe"
  | "translate_standard"
  | "translate_academic"
  | "translate_poetic"
  | "translate_thinking"
  | "media_translate"
  | "audio_transcribe"
  | "tts";

export function getModelForTask(task: ModelTask): string {
  switch (task) {
    case "ocr":
    case "ocr_pdf":
    case "extract_terms":
    case "youtube_transcript":
      return MODEL_CONFIG.fast;
    case "describe":
    case "translate_standard":
    case "media_translate":
      return MODEL_CONFIG.balanced;
    case "translate_academic":
    case "translate_poetic":
    case "translate_thinking":
      return MODEL_CONFIG.pro;
    case "audio_transcribe":
      return MODEL_CONFIG.transcribe;
    case "tts":
      return MODEL_CONFIG.tts;
  }
}

const RETIRED_DEFAULTS = new Set(["gemini-2.5-pro", "gemini-4-argon"]);
const cleanOptimized = (list: string[] | null): string[] =>
  (list || []).filter((m) => m && !RETIRED_DEFAULTS.has(m));

export function getModelChainForTask(task: ModelTask): string[] {
  const primary = getModelForTask(task);
  if (task === "audio_transcribe") {
    return prioritizeAvailableModels([primary, "gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3.1-flash-lite"]);
  }
  if (task === "tts") {
    return [primary];
  }
  if (task === "ocr_pdf") {
    const optimized = cleanOptimized(getOptimizedModelChain("ocr_pdf"));
    return prioritizeAvailableModels([primary, ...optimized, "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3-flash-preview", "gemini-3.1-flash-lite"]);
  }
  if (task === "ocr") {
    const optimized = cleanOptimized(getOptimizedModelChain("ocr"));
    return prioritizeAvailableModels([primary, ...optimized, "gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-3-flash-preview", "gemini-3.1-flash-lite"]);
  }
  if (task === "extract_terms" || task === "youtube_transcript") {
    return prioritizeAvailableModels([primary, "gemini-2.5-flash", "gemini-3-flash-preview", "gemini-3.1-flash-lite"]);
  }
  if (task === "translate_poetic") {
    // Verified fast, complete models only (excludes gemini-3.6-flash which stalls >10s & gemini-3.1-flash-lite which drops text)
    return prioritizeAvailableModels([primary, "gemini-3.5-flash-lite", "gemini-2.5-flash"]);
  }
  if (task === "translate_academic" || task === "translate_thinking") {
    const explicitProOverride = Boolean(process.env.TRANSLATION_PRO_MODEL?.trim());
    return prioritizeAvailableModels(
      explicitProOverride
        ? [primary, "gemini-3.5-flash-lite", "gemini-2.5-flash"]
        : ["gemini-3.5-flash-lite", "gemini-2.5-flash", primary]
    );
  }
  const optimizedTx = cleanOptimized(getOptimizedModelChain("translate"));
  return prioritizeAvailableModels([primary, ...optimizedTx, "gemini-2.5-flash", "gemini-3-flash-preview"]);
}

export function getThinkingLevel(
  task: ModelTask,
  explicitThinking?: boolean
): "minimal" | "low" | "high" {
  if (explicitThinking === true || task === "translate_thinking") {
    return "high";
  }
  // Never rush translations with "minimal" thinking — it severely degrades Kurdish meaning & vocabulary.
  if (
    task === "ocr" ||
    task === "ocr_pdf" ||
    task === "extract_terms" ||
    task === "youtube_transcript" ||
    task === "audio_transcribe"
  ) {
    return "minimal";
  }
  return "low";
}

const UNAVAILABLE_MODEL_TTL_MS = 60 * 60 * 1000; // 1 hour
const unavailableModels = new Map<string, number>();

export function isModelUnavailableError(err: any): boolean {
  const status = err?.statusCode ?? err?.status ?? err?.response?.status ?? err?.error?.code;
  const text = [
    err?.message,
    typeof err?.body === "string" ? err.body : "",
    err?.error?.message,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return (
    status === 404 ||
    text.includes("no longer available") ||
    text.includes("model not found") ||
    (text.includes("models/") && text.includes("not found"))
  );
}

export function isPerModelQuotaError(err: any): boolean {
  const status = err?.statusCode ?? err?.status ?? err?.response?.status ?? err?.error?.code;
  const text = [
    err?.message,
    typeof err?.body === "string" ? err.body : "",
    err?.error?.message,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const is429 = status === 429 || text.includes("resource_exhausted") || text.includes("quota");
  return (
    is429 &&
    /for\s+(?:model\s+)?gemini-|\bmodel["']?\s*[:=]\s*["']?gemini-|generate_requests_per_model|generate_content_free_tier_requests|per[_\s-]?model|quotaid.*model|model[_\s-]?quota/i.test(
      text
    )
  );
}

export function markModelUnavailable(model: string, ttlMs: number = UNAVAILABLE_MODEL_TTL_MS): void {
  const key = (model || "").trim().replace(/^models\//, "");
  if (!key) return;
  const safeTtl = Math.max(5_000, Math.min(UNAVAILABLE_MODEL_TTL_MS, Math.round(ttlMs)));
  unavailableModels.set(key, Date.now() + safeTtl);
}

export function isModelUnavailable(model: string): boolean {
  const key = (model || "").trim().replace(/^models\//, "");
  const until = unavailableModels.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    unavailableModels.delete(key);
    return false;
  }
  return true;
}

export function prioritizeAvailableModels(models: string[]): string[] {
  const unique = Array.from(new Set(models.filter(Boolean)));
  const available = unique.filter((m) => !isModelUnavailable(m));
  return available.length > 0 ? available : unique;
}

export function clearUnavailableModelsForTests(): void {
  unavailableModels.clear();
}

