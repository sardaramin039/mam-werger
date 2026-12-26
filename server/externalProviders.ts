/**
 * Optional server-side secondary AI providers (Groq & OpenRouter :free).
 *
 * Keys are read strictly from server environment variables (`GROQ_API_KEY`,
 * `OPENROUTER_API_KEY`) and are never exposed to client code or logs.
 * These providers act purely as resilience fallbacks when Gemini hits quota/429
 * limits, or as a fast Whisper STT accelerator for plain audio transcription.
 */

export interface ExternalProviderStatus {
  groq: {
    configured: boolean;
    chatModels: string[];
    whisperModel: string;
  };
  openrouter: {
    configured: boolean;
    models: string[];
  };
}

export interface ExternalTextFallbackParams {
  input: unknown;
  systemInstruction?: string;
  responseFormat?: unknown;
  tools?: unknown[];
  timeoutMs?: number;
  deadlineMs?: number;
  onAttemptModel?: (model: string) => void;
  fetchImpl?: typeof fetch;
}

export interface ExternalTextFallbackResult {
  outputText: string;
  modelUsed: string;
  provider: "groq" | "openrouter";
  sdkUsage?: {
    total_input_tokens: number;
    total_output_tokens: number;
  };
}

export interface GroqWhisperSegment {
  start: number;
  end: number;
  text: string;
}

export interface GroqWhisperResult {
  text: string;
  language: string;
  durationSeconds?: number;
  segments: GroqWhisperSegment[];
  modelUsed: string;
}

const DEFAULT_GROQ_CHAT_MODELS = ["llama-3.3-70b-versatile", "qwen/qwen3-32b"];
const DEFAULT_GROQ_WHISPER_MODEL = "whisper-large-v3-turbo";
const DEFAULT_OPENROUTER_MODELS = [
  "google/gemma-3-27b-it:free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "qwen/qwen3-235b-a22b:free",
];
// Groq Whisper free API enforces ~25 MB per file; keep 1 MB safety margin.
export const GROQ_WHISPER_MAX_BYTES = 24 * 1024 * 1024;

function parseModelList(raw: string | undefined, defaults: string[]): string[] {
  const cleaned = String(raw || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned : defaults;
}

function getGroqKey(): string {
  return String(process.env.GROQ_API_KEY || "").trim();
}

function getOpenRouterKey(): string {
  return String(process.env.OPENROUTER_API_KEY || "").trim();
}

function getGroqChatModels(): string[] {
  return parseModelList(process.env.GROQ_MODELS || process.env.GROQ_MODEL, DEFAULT_GROQ_CHAT_MODELS);
}

function getGroqWhisperModel(): string {
  return String(process.env.GROQ_WHISPER_MODEL || DEFAULT_GROQ_WHISPER_MODEL).trim() || DEFAULT_GROQ_WHISPER_MODEL;
}

function getOpenRouterModels(): string[] {
  return parseModelList(
    process.env.OPENROUTER_MODELS || process.env.OPENROUTER_MODEL,
    DEFAULT_OPENROUTER_MODELS
  );
}

function redactSecret(text: string, secret: string): string {
  if (!text) return "";
  let out = text;
  if (secret && secret.length >= 6) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out
    .replace(/\b(?:gsk_|sk-or-v1-|AIza)[a-zA-Z0-9_-]{8,}\b/g, "[REDACTED]")
    .slice(0, 220);
}

/**
 * Returns aggregate-only configuration status without exposing any API keys or previews.
 */
export function getExternalProvidersStatus(): ExternalProviderStatus {
  return {
    groq: {
      configured: Boolean(getGroqKey()),
      chatModels: getGroqChatModels(),
      whisperModel: getGroqWhisperModel(),
    },
    openrouter: {
      configured: Boolean(getOpenRouterKey()),
      models: getOpenRouterModels(),
    },
  };
}

function wantsJsonResponse(responseFormat: unknown): boolean {
  if (!responseFormat || typeof responseFormat !== "object") return false;
  const rf = responseFormat as Record<string, unknown>;
  return rf.mime_type === "application/json" || rf.type === "json_object";
}

function extractChatText(data: any): string {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
  }
  return "";
}

async function callOpenAiCompatibleChat(options: {
  provider: "groq" | "openrouter";
  endpoint: string;
  apiKey: string;
  model: string;
  prompt: string;
  systemInstruction?: string;
  jsonMode: boolean;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
  fetchImpl: typeof fetch;
}): Promise<ExternalTextFallbackResult> {
  const messages: Array<{ role: string; content: string }> = [];
  if (options.systemInstruction?.trim()) {
    messages.push({ role: "system", content: options.systemInstruction.trim() });
  }
  messages.push({ role: "user", content: options.prompt });

  const sendRequest = async (includeJsonMode: boolean) => {
    const body: Record<string, unknown> = {
      model: options.model,
      messages,
      temperature: 0.2,
    };
    if (includeJsonMode) {
      body.response_format = { type: "json_object" };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(4_000, options.timeoutMs));
    try {
      return await options.fetchImpl(options.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${options.apiKey}`,
          ...(options.extraHeaders || {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await sendRequest(options.jsonMode);
  if (!res.ok && res.status === 400 && options.jsonMode) {
    // Some free OpenRouter/Groq models reject response_format: json_object
    res = await sendRequest(false);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `${options.provider} HTTP ${res.status}: ${redactSecret(errText, options.apiKey)}`
    );
  }

  const data = (await res.json()) as any;
  const outputText = extractChatText(data);
  if (!outputText) {
    throw new Error(`${options.provider} model ${options.model} returned an empty response.`);
  }

  const promptTokens = Number(data?.usage?.prompt_tokens || 0);
  const completionTokens = Number(data?.usage?.completion_tokens || 0);

  return {
    outputText,
    modelUsed: `${options.provider}/${options.model}`,
    provider: options.provider,
    ...(promptTokens + completionTokens > 0
      ? {
          sdkUsage: {
            total_input_tokens: promptTokens,
            total_output_tokens: completionTokens,
          },
        }
      : {}),
  };
}

/**
 * Attempts secondary text failover via Groq then OpenRouter (:free) for plain
 * text requests only (never replaces grounded search tools or multimodal inputs).
 */
export async function tryExternalTextFallback(
  params: ExternalTextFallbackParams
): Promise<ExternalTextFallbackResult | null> {
  // Only pure text requests without tool grounding can safely fail over externally.
  if (typeof params.input !== "string" || !params.input.trim()) return null;
  if (params.tools && params.tools.length > 0) return null;

  const groqKey = getGroqKey();
  const openRouterKey = getOpenRouterKey();
  if (!groqKey && !openRouterKey) return null;

  const fetchImpl = params.fetchImpl ?? fetch;
  const jsonMode = wantsJsonResponse(params.responseFormat);
  const defaultDeadline = Date.now() + Math.max(15_000, params.timeoutMs ?? 45_000);
  const deadlineMs = params.deadlineMs ?? defaultDeadline;
  const attempts: Array<{
    provider: "groq" | "openrouter";
    endpoint: string;
    apiKey: string;
    model: string;
    extraHeaders?: Record<string, string>;
  }> = [];

  if (groqKey) {
    for (const model of getGroqChatModels()) {
      attempts.push({
        provider: "groq",
        endpoint: "https://api.groq.com/openai/v1/chat/completions",
        apiKey: groqKey,
        model,
      });
    }
  }

  if (openRouterKey) {
    for (const model of getOpenRouterModels()) {
      attempts.push({
        provider: "openrouter",
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        apiKey: openRouterKey,
        model,
        extraHeaders: {
          "X-Title": "MAM WERGER",
          ...(process.env.APP_URL ? { "HTTP-Referer": process.env.APP_URL } : {}),
        },
      });
    }
  }

  for (const target of attempts) {
    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 4_000) break;
    const perCallTimeout = Math.min(35_000, Math.max(6_000, remainingMs - 1_000));
    const label = `${target.provider}/${target.model}`;
    try {
      params.onAttemptModel?.(label);
      const res = await callOpenAiCompatibleChat({
        provider: target.provider,
        endpoint: target.endpoint,
        apiKey: target.apiKey,
        model: target.model,
        prompt: params.input,
        systemInstruction: params.systemInstruction,
        jsonMode,
        timeoutMs: perCallTimeout,
        extraHeaders: target.extraHeaders,
        fetchImpl,
      });
      console.info(`[ExternalFallback] Succeeded via ${label}`);
      return res;
    } catch (err: any) {
      console.warn(
        `[ExternalFallback] ${label} failed: ${redactSecret(String(err?.message || err), target.apiKey)}`
      );
    }
  }

  return null;
}

const MIME_TO_EXT: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/ogg": "ogg",
  "audio/oga": "ogg",
  "audio/flac": "flac",
  "audio/webm": "webm",
  "audio/aac": "aac",
};

/**
 * Transcribes plain audio rapidly via Groq Whisper when GROQ_API_KEY is configured
 * and the audio buffer fits within Groq's upload limit. Returns null to let the
 * caller fall back seamlessly to Gemini when unconfigured or on error.
 */
export async function tryGroqWhisperTranscribe(options: {
  mediaBase64: string;
  mimeType: string;
  fileName?: string;
  sourceLang?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<GroqWhisperResult | null> {
  const apiKey = getGroqKey();
  if (!apiKey) return null;

  const buffer = Buffer.from(options.mediaBase64, "base64");
  if (buffer.length === 0 || buffer.length > GROQ_WHISPER_MAX_BYTES) {
    return null;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const model = getGroqWhisperModel();
  const safeMime = options.mimeType || "audio/mpeg";
  const ext = MIME_TO_EXT[safeMime.toLowerCase()] || "mp3";
  const safeName = (options.fileName || `audio.${ext}`).replace(/[^\w.\-]/g, "_");
  const finalName = /\.[a-z0-9]{2,5}$/i.test(safeName) ? safeName : `${safeName}.${ext}`;

  const form = new FormData();
  form.append("file", new Blob([buffer], { type: safeMime }), finalName);
  form.append("model", model);
  form.append("response_format", "verbose_json");

  // Only forward ISO-639-1 hint when explicitly provided and recognizable
  const langMap: Record<string, string> = {
    english: "en",
    arabic: "ar",
    persian: "fa",
    farsi: "fa",
    turkish: "tr",
    french: "fr",
    german: "de",
    spanish: "es",
    russian: "ru",
  };
  const langLower = String(options.sourceLang || "").trim().toLowerCase();
  const iso = Object.entries(langMap).find(([k]) => langLower.includes(k))?.[1];
  if (iso) {
    form.append("language", iso);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(10_000, options.timeoutMs ?? 90_000));
  try {
    const res = await fetchImpl("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      console.warn(
        `[GroqWhisper] HTTP ${res.status}: ${redactSecret(errText, apiKey)}`
      );
      return null;
    }

    const data = (await res.json()) as any;
    const text = String(data?.text || "").trim();
    if (!text) return null;

    const rawSegments = Array.isArray(data?.segments) ? data.segments : [];
    const segments: GroqWhisperSegment[] = rawSegments
      .map((s: any) => ({
        start: Number(s?.start ?? 0),
        end: Number(s?.end ?? 0),
        text: String(s?.text || "").trim(),
      }))
      .filter((s: GroqWhisperSegment) => s.text.length > 0 && Number.isFinite(s.start) && Number.isFinite(s.end));

    console.info(
      `[GroqWhisper] Transcribed ${Math.round(buffer.length / 1024)}KB via ${model} (${segments.length} segments)`
    );

    return {
      text,
      language: String(data?.language || options.sourceLang || "Auto"),
      durationSeconds: Number.isFinite(Number(data?.duration)) ? Number(data.duration) : undefined,
      segments,
      modelUsed: `groq/${model}`,
    };
  } catch (err: any) {
    console.warn(
      `[GroqWhisper] Failed, falling back to Gemini: ${redactSecret(String(err?.message || err), apiKey)}`
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}
