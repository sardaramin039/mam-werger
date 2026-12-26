import { GoogleGenAI } from "@google/genai";

export type GeminiErrorCategory =
  | "quota"
  | "invalid_key"
  | "transient"
  | "client_error"
  | "abort"
  | "unknown";

export interface GeminiErrorClassification {
  category: GeminiErrorCategory;
  statusCode: number;
  retryAfterMs: number | null;
  isDailyQuota: boolean;
  isPerModelQuota?: boolean;
  reason: string;
}

export interface GeminiKeyPoolHealth {
  totalKeys: number;
  healthyKeys: number;
  coolingDownKeys: number;
  disabledKeys: number;
  earliestRetryInSeconds: number;
}

export interface GeminiRotationOptions {
  maxAttempts?: number;
  maxQuotaRotations?: number;
  requestTimeoutMs?: number;
  retryOnTimeout?: boolean;
  apiVersion?: "default" | "v1beta";
  hasFlushedChunk?: () => boolean;
}

interface KeyRuntimeState {
  index: number;
  key: string;
  maskedId: string;
  cooldownUntil: number;
  consecutiveRateLimits: number;
  disabled: boolean;
  disabledReason: string | null;
  lastUsedAt: number | null;
  successCount: number;
  errorCount: number;
  client: GoogleGenAI | null;
  betaClient: GoogleGenAI | null;
}

const PROGRESSIVE_COOLDOWN_MS = [
  2 * 1000,   // 1st 429: 2s (no 60s lockout)
  4 * 1000,   // 2nd 429: 4s
  8 * 1000,   // 3rd 429: 8s
  15 * 1000,  // 4th+ 429: capped at 15s
];

const MAX_NON_DAILY_COOLDOWN_MS = 15 * 1000;
const MAX_ROTATION_ATTEMPTS = 64;
const MAX_TRANSIENT_RETRIES = 5;
const MAX_TIMEOUT_RETRIES = 1;
const DAILY_QUOTA_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour
const DEFAULT_REQUEST_TIMEOUT_MS = 120 * 1000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

export class AllKeysUnavailableError extends Error {
  public readonly statusCode: 429 | 503;
  public readonly retryAfterSeconds: number;
  public readonly health: GeminiKeyPoolHealth;

  constructor(
    message: string,
    statusCode: 429 | 503,
    retryAfterSeconds: number,
    health: GeminiKeyPoolHealth
  ) {
    super(message);
    this.name = "AllKeysUnavailableError";
    this.statusCode = statusCode;
    this.retryAfterSeconds = Math.max(0, Math.ceil(retryAfterSeconds));
    this.health = health;
  }
}

export class GeminiClientPayloadError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "GeminiClientPayloadError";
    this.statusCode = statusCode;
  }
}

export const maskApiKey = (key: string, indexZeroBased: number): string => {
  const num = indexZeroBased + 1;
  const trimmed = key.trim();
  if (trimmed.length >= 10) {
    return `#${num} (...${trimmed.slice(-4)})`;
  }
  if (trimmed.length >= 6) {
    return `#${num} (...${trimmed.slice(-3)})`;
  }
  return `#${num} (***)`;
};

/**
 * Splits raw env var secret values on ASCII/Arabic commas, semicolons, whitespace, or newlines,
 * strips surrounding quotes, ignores empty tokens, and deduplicates while preserving order.
 * Makes ZERO prefix assumptions (supports AIza..., AQ., or any valid provider token).
 */
export const parseGeminiApiKeys = (raw: string | undefined): string[] => {
  if (!raw || typeof raw !== "string") return [];
  const tokens = raw.split(/[\s,;،٫]+/);
  const seen = new Set<string>();
  const keys: string[] = [];

  for (const token of tokens) {
    let cleaned = token.trim();
    // Strip one or more surrounding single/double/backtick quotes
    while (
      cleaned.length >= 2 &&
      ((cleaned.startsWith('"') && cleaned.endsWith('"')) ||
        (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
        (cleaned.startsWith("`") && cleaned.endsWith("`")))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    cleaned = cleaned.replace(/^['"`]+|['"`]+$/g, "").trim();
    if (!cleaned) continue;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      keys.push(cleaned);
    }
  }

  return keys;
};

const readConfiguredKeysFromEnv = (): { fingerprint: string; keys: string[] } => {
  const multiRaw = process.env.GEMINI_API_KEYS;
  const parsedMulti = parseGeminiApiKeys(multiRaw);
  if (parsedMulti.length > 0) {
    return { fingerprint: `MULTI:${multiRaw}`, keys: parsedMulti };
  }

  const singleRaw = process.env.GEMINI_API_KEY;
  const parsedSingle = parseGeminiApiKeys(singleRaw);
  if (parsedSingle.length > 0) {
    return { fingerprint: `SINGLE:${singleRaw}`, keys: parsedSingle };
  }

  const fallbackRaw = process.env.API_KEY;
  const parsedFallback = parseGeminiApiKeys(fallbackRaw);
  if (parsedFallback.length > 0) {
    return { fingerprint: `FALLBACK:${fallbackRaw}`, keys: parsedFallback };
  }

  return { fingerprint: "EMPTY", keys: [] };
};

const parseDurationStringToMs = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Seconds e.g. "42s", "42.5s"
  const secMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?$/i);
  if (secMatch) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(parseFloat(secMatch[1]) * 1000));
  }

  // Minutes e.g. "2m"
  const minMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?$/i);
  if (minMatch) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(parseFloat(minMatch[1]) * 60 * 1000));
  }

  // Plain numeric seconds (HTTP Retry-After: 120)
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(parseFloat(trimmed) * 1000));
  }

  // HTTP Date header
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? Math.min(MAX_RETRY_AFTER_MS, diff) : null;
  }

  return null;
};

const extractRetryAfterMs = (err: any, messageText: string): number | null => {
  // 1. Check HTTP headers (Fetch Headers object or plain object)
  const headerContainers = [err?.headers, err?.response?.headers, err?.cause?.headers];
  for (const headers of headerContainers) {
    if (!headers) continue;
    let rawHeader: string | null | undefined;
    if (typeof headers.get === "function") {
      rawHeader = headers.get("retry-after") || headers.get("Retry-After");
    } else if (typeof headers === "object") {
      rawHeader = headers["retry-after"] ?? headers["Retry-After"];
    }
    if (rawHeader != null) {
      const parsed = parseDurationStringToMs(String(rawHeader));
      if (parsed && parsed > 0) return parsed;
    }
  }

  // 2. Check structured Google RPC RetryInfo details
  const detailSources = [err?.details, err?.error?.details, err?.response?.data?.error?.details];
  for (const details of detailSources) {
    if (!Array.isArray(details)) continue;
    for (const item of details) {
      if (item && typeof item === "object" && item.retryDelay) {
        const parsed = parseDurationStringToMs(String(item.retryDelay));
        if (parsed && parsed > 0) return parsed;
      }
    }
  }

  // 3. Check embedded JSON / human-readable retryDelay in message
  const rpcJsonMatch = messageText.match(/"retryDelay"\s*:\s*"([^"]+)"/i);
  if (rpcJsonMatch) {
    const parsed = parseDurationStringToMs(rpcJsonMatch[1]);
    if (parsed && parsed > 0) return parsed;
  }

  const proseMatch = messageText.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?\s*(?:s|sec|seconds|m|min|minutes))/i);
  if (proseMatch) {
    const parsed = parseDurationStringToMs(proseMatch[1]);
    if (parsed && parsed > 0) return parsed;
  }

  return null;
};

const extractStatusCode = (err: any, messageText: string): number => {
  const candidates = [
    err?.status,
    err?.statusCode,
    err?.response?.status,
    err?.error?.code,
    err?.cause?.status,
  ];
  for (const c of candidates) {
    if (typeof c === "number" && c >= 100 && c < 600) {
      return c;
    }
    if (typeof c === "string" && /^\d{3}$/.test(c)) {
      const parsed = parseInt(c, 10);
      if (parsed >= 100 && parsed < 600) return parsed;
    }
  }

  const msgMatch = messageText.match(/\b(400|401|403|404|408|413|422|429|500|502|503|504)\b/);
  if (msgMatch) {
    return parseInt(msgMatch[1], 10);
  }
  return 0;
};

const redactSecretTokens = (text: string): string =>
  text
    .replace(/AIza[0-9A-Za-z\-_]{12,}/g, "[REDACTED_KEY]")
    .replace(/AQ\.[0-9A-Za-z\-_.]{12,}/g, "[REDACTED_KEY]")
    .replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED_KEY]");

export const extractReadableGeminiError = (err: any): string => {
  // 1. Parse raw HTTP response body set by @google/genai v2 GoogleGenAiError / wrapped cause
  const bodyCandidates = [err?.body, err?.cause?.body];
  for (const candidateBody of bodyCandidates) {
    if (typeof candidateBody !== "string" || !candidateBody.trim()) continue;
    const rawBody = candidateBody.trim();
    try {
      const parsed = JSON.parse(rawBody);
      const nestedMsg = parsed?.error?.message || parsed?.message;
      const nestedStatus = parsed?.error?.status || parsed?.error?.code;
      const details = Array.isArray(parsed?.error?.details) ? parsed.error.details : [];
      const errorInfoParts: string[] = [];
      for (const d of details) {
        if (!d || typeof d !== "object") continue;
        if (String(d["@type"] || "").includes("ErrorInfo")) {
          if (typeof d.reason === "string" && d.reason.trim()) {
            errorInfoParts.push(`reason=${d.reason.trim()}`);
          }
          if (d.metadata && typeof d.metadata === "object") {
            for (const mk of ["model", "quota_limit", "quota_metric", "service"]) {
              const mv = d.metadata[mk];
              if (typeof mv === "string" && mv.trim()) {
                errorInfoParts.push(`${mk}=${mv.trim().slice(0, 80)}`);
              }
            }
          }
        }
      }
      const infoSuffix = errorInfoParts.length > 0 ? ` [${errorInfoParts.join(", ")}]` : "";
      if (typeof nestedMsg === "string" && nestedMsg.trim()) {
        const prefix = nestedStatus && typeof nestedStatus === "string" ? `${nestedStatus}: ` : "";
        return redactSecretTokens(`${prefix}${nestedMsg.trim()}${infoSuffix}`).slice(0, 400);
      }
      if (infoSuffix) {
        const prefix = nestedStatus ? `${nestedStatus}: ` : "";
        return redactSecretTokens(`${prefix}Google RPC error${infoSuffix}`).slice(0, 400);
      }
    } catch {
      if (!rawBody.startsWith("<!DOCTYPE") && !rawBody.startsWith("<html")) {
        return redactSecretTokens(rawBody).slice(0, 400);
      }
    }
  }

  // 2. Check structured error message fields (Speakeasy data$ / error / cause.data$)
  const structuredCandidates = [
    err?.error?.message,
    err?.error?.error?.message,
    err?.data$?.error?.message,
    err?.cause?.data$?.error?.message,
    err?.response?.data?.error?.message,
  ];
  for (const candidate of structuredCandidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return redactSecretTokens(candidate.trim()).slice(0, 400);
    }
  }

  // 3. Fallback to err.message, stripping useless Speakeasy {"httpMeta":{"response":{},"request":{}}}
  //    (including when APIError.makeMessage prepends the HTTP status code e.g. "429 API error occurred: ...")
  const raw = String(err?.message || err || "").trim();
  if (/^(?:\d{3}\s+)?API error occurred:\s*\{\s*"httpMeta"/i.test(raw)) {
    const status = err?.statusCode || err?.status;
    return status
      ? `سێرڤەری Gemini هەڵەی HTTP ${status} گەڕاندەوە بەبێ وردەکاریی زیاتر.`
      : "سێرڤەری Gemini هەڵەیەکی نادیاری گەڕاندەوە.";
  }

  return redactSecretTokens(raw).slice(0, 400);
};

const flattenErrorText = (err: any): string => {
  const parts: string[] = [];
  if (typeof err === "string") parts.push(err);
  if (err?.message) parts.push(String(err.message));
  if (typeof err?.body === "string" && err.body) parts.push(err.body);
  if (typeof err?.cause?.body === "string" && err.cause.body) parts.push(err.cause.body);
  if (err?.error?.message) parts.push(String(err.error.message));
  if (err?.error?.status) parts.push(String(err.error.status));
  if (err?.code) parts.push(String(err.code));
  if (err?.cause?.message) parts.push(String(err.cause.message));
  for (const obj of [
    err?.details,
    err?.error?.details,
    err?.error?.error,
    err?.data$,
    err?.cause?.data$,
    err?.error,
    err?.response?.data,
  ]) {
    if (!obj) continue;
    try {
      parts.push(JSON.stringify(obj));
    } catch {
      // ignore non-serializable details
    }
  }
  return parts.join(" | ");
};

export const classifyGeminiError = (err: any): GeminiErrorClassification => {
  if (err?.name === "AbortError") {
    return {
      category: "abort",
      statusCode: 499,
      retryAfterMs: null,
      isDailyQuota: false,
      reason: "ABORTED",
    };
  }

  const fullText = flattenErrorText(err);
  const lower = fullText.toLowerCase();
  const statusCode = extractStatusCode(err, fullText);
  const retryAfterMs = extractRetryAfterMs(err, fullText);

  // 1. Invalid / Revoked / Unsupported credential (checked BEFORE generic 400 checks because API_KEY_INVALID arrives as 400)
  const isInvalidKeyToken =
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("access_token_type_unsupported") ||
    lower.includes("api_key_service_blocked") ||
    lower.includes("api_key_http_referrer_blocked") ||
    lower.includes("api_key_ip_address_blocked") ||
    lower.includes("api key expired") ||
    lower.includes("key expired") ||
    lower.includes("key has been revoked") ||
    lower.includes("consumer_invalid") ||
    lower.includes("consumer_suspended") ||
    lower.includes("project_deleted") ||
    lower.includes("unauthenticated");

  const isCredential403 =
    statusCode === 403 &&
    (lower.includes("permission_denied") ||
      lower.includes("service_disabled") ||
      lower.includes("billing") ||
      lower.includes("disabled") ||
      lower.includes("not enabled") ||
      lower.includes("has not been used in project") ||
      lower.includes("consumer") ||
      lower.includes("api key") ||
      !lower.includes("safety"));

  if (statusCode === 401 || isInvalidKeyToken || isCredential403) {
    let reason = "INVALID_KEY";
    if (statusCode === 401 || lower.includes("unauthenticated")) reason = "UNAUTHENTICATED";
    else if (lower.includes("access_token_type_unsupported")) reason = "ACCESS_TOKEN_TYPE_UNSUPPORTED";
    else if (lower.includes("api_key_invalid") || lower.includes("api key not valid")) reason = "API_KEY_INVALID";
    else if (lower.includes("billing")) reason = "BILLING_OR_PERMISSION_403";
    else if (statusCode === 403) reason = "PERMISSION_DENIED_403";

    return {
      category: "invalid_key",
      statusCode: statusCode || 401,
      retryAfterMs: null,
      isDailyQuota: false,
      reason,
    };
  }

  // 2. Quota / Rate limit (429 / RESOURCE_EXHAUSTED)
  const isQuota =
    statusCode === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("too many requests");

  if (isQuota) {
    const isDailyQuota =
      /\bper\s*day\b|perday|requests_per_day|generate_requests_per_model_per_day|daily\s+(?:limit|quota)/i.test(
        fullText
      );
    const isPerModelQuota =
      /for\s+(?:model\s+)?gemini-|\bmodel["']?\s*[:=]\s*["']?gemini-|generate_requests_per_model|generate_content_free_tier_requests|per[_\s-]?model|quotaid.*model|model[_\s-]?quota/i.test(
        fullText
      );
    return {
      category: "quota",
      statusCode: 429,
      retryAfterMs,
      isDailyQuota,
      ...(isPerModelQuota ? { isPerModelQuota: true } : {}),
      reason: isDailyQuota ? "DAILY_QUOTA_EXHAUSTED" : "RATE_LIMIT_EXHAUSTED",
    };
  }

  // 3. Client / Prompt payload error (DO NOT rotate keys or penalize key)
  const isClientPayloadError =
    statusCode === 400 ||
    statusCode === 404 ||
    statusCode === 413 ||
    statusCode === 422 ||
    lower.includes("invalid_argument") ||
    lower.includes("failed_precondition") ||
    lower.includes("safety") ||
    lower.includes("prohibited_content") ||
    lower.includes("recitation") ||
    lower.includes("malformed") ||
    lower.includes("payload too large") ||
    lower.includes("too large") ||
    lower.includes("unsupported mime");

  if (isClientPayloadError) {
    return {
      category: "client_error",
      statusCode: statusCode || 400,
      retryAfterMs: null,
      isDailyQuota: false,
      reason: "CLIENT_OR_PAYLOAD_ERROR",
    };
  }

  // 4. Transient upstream server or network failures
  const isTransient =
    statusCode === 408 ||
    statusCode === 500 ||
    statusCode === 502 ||
    statusCode === 503 ||
    statusCode === 504 ||
    lower.includes("unavailable") ||
    lower.includes("deadline_exceeded") ||
    lower.includes("overloaded") ||
    lower.includes("etimedout") ||
    lower.includes("econnreset") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("eai_again") ||
    lower.includes("socket hang up") ||
    lower.includes("fetch failed") ||
    lower.includes("timeout") ||
    lower.includes("timed out");

  if (isTransient) {
    return {
      category: "transient",
      statusCode: statusCode || 503,
      retryAfterMs,
      isDailyQuota: false,
      reason: statusCode ? `UPSTREAM_${statusCode}` : "TRANSIENT_NETWORK",
    };
  }

  return {
    category: "unknown",
    statusCode: statusCode || 500,
    retryAfterMs: null,
    isDailyQuota: false,
    reason: "UNKNOWN_ERROR",
  };
};

class GeminiKeyPoolManager {
  private states: KeyRuntimeState[] = [];
  private envFingerprint = "";
  private roundRobinCursor = 0;
  private loggedEmptyFailure = false;

  private ensureSynced(): void {
    const { fingerprint, keys } = readConfiguredKeysFromEnv();
    if (fingerprint === this.envFingerprint) {
      return;
    }

    this.envFingerprint = fingerprint;
    this.roundRobinCursor = 0;

    if (keys.length === 0) {
      this.states = [];
      if (!this.loggedEmptyFailure) {
        this.loggedEmptyFailure = true;
        console.error(
          "[GeminiKeyPool] FATAL: Zero Gemini API keys configured. Set GEMINI_API_KEYS or GEMINI_API_KEY in the server environment."
        );
      }
      return;
    }

    this.loggedEmptyFailure = false;
    this.states = keys.map((key, index) => ({
      index,
      key,
      maskedId: maskApiKey(key, index),
      cooldownUntil: 0,
      consecutiveRateLimits: 0,
      disabled: false,
      disabledReason: null,
      lastUsedAt: null,
      successCount: 0,
      errorCount: 0,
      client: null,
      betaClient: null,
    }));

    console.info(`[GeminiKeyPool] Initialized key pool with ${this.states.length} configured server key(s).`);
  }

  /**
   * Forces a refresh from process.env and clears runtime state. Useful for unit tests.
   */
  public resetForTests(): void {
    this.envFingerprint = "";
    this.states = [];
    this.roundRobinCursor = 0;
    this.loggedEmptyFailure = false;
    this.ensureSynced();
  }

  public getPoolSize(): number {
    this.ensureSynced();
    return this.states.length;
  }

  public getHealthSummary(): GeminiKeyPoolHealth {
    this.ensureSynced();
    const now = Date.now();
    let healthyKeys = 0;
    let coolingDownKeys = 0;
    let disabledKeys = 0;
    let earliestCooldownUntil = Number.POSITIVE_INFINITY;

    for (const s of this.states) {
      if (s.disabled) {
        disabledKeys++;
      } else if (s.cooldownUntil > now) {
        coolingDownKeys++;
        if (s.cooldownUntil < earliestCooldownUntil) {
          earliestCooldownUntil = s.cooldownUntil;
        }
      } else {
        healthyKeys++;
      }
    }

    const earliestRetryInSeconds =
      healthyKeys === 0 && coolingDownKeys > 0 && Number.isFinite(earliestCooldownUntil)
        ? Math.max(1, Math.ceil((earliestCooldownUntil - now) / 1000))
        : 0;

    return {
      totalKeys: this.states.length,
      healthyKeys,
      coolingDownKeys,
      disabledKeys,
      earliestRetryInSeconds,
    };
  }

  private getOrCreateClient(state: KeyRuntimeState, apiVersion: "default" | "v1beta"): GoogleGenAI {
    if (apiVersion === "v1beta") {
      if (!state.betaClient) {
        state.betaClient = new GoogleGenAI({
          apiKey: state.key,
          apiVersion: "v1beta",
          httpOptions: {
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });
      }
      return state.betaClient;
    }

    if (!state.client) {
      state.client = new GoogleGenAI({
        apiKey: state.key,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return state.client;
  }

  /**
   * Synchronously picks the next healthy key in round-robin order that hasn't been tried in this request.
   * Because selection and cursor increment happen synchronously with no await in between,
   * concurrent requests safely spread across distinct healthy keys.
   */
  private selectNextHealthyState(excludeIndices: Set<number>): KeyRuntimeState | null {
    this.ensureSynced();
    const total = this.states.length;
    if (total === 0) return null;

    const now = Date.now();
    // Pass 1: Prefer a healthy key NOT yet tried in this execution
    for (let offset = 0; offset < total; offset++) {
      const idx = (this.roundRobinCursor + offset) % total;
      const candidate = this.states[idx];
      if (!candidate.disabled && candidate.cooldownUntil <= now && !excludeIndices.has(candidate.index)) {
        this.roundRobinCursor = (idx + 1) % total;
        candidate.lastUsedAt = now;
        return candidate;
      }
    }

    // Pass 2: If every healthy key was tried once already (e.g. single healthy key after transient), allow retry on healthy
    for (let offset = 0; offset < total; offset++) {
      const idx = (this.roundRobinCursor + offset) % total;
      const candidate = this.states[idx];
      if (!candidate.disabled && candidate.cooldownUntil <= now) {
        this.roundRobinCursor = (idx + 1) % total;
        candidate.lastUsedAt = now;
        return candidate;
      }
    }

    return null;
  }

  private buildUnavailableError(): AllKeysUnavailableError {
    const health = this.getHealthSummary();

    if (health.totalKeys === 0) {
      return new AllKeysUnavailableError(
        "هیچ کلیلێکی Gemini API لە سێرڤەر ڕێکنەخراوە. تکایە GEMINI_API_KEYS یان GEMINI_API_KEY لە Secrets زیاد بکە.",
        503,
        0,
        health
      );
    }

    if (health.coolingDownKeys > 0) {
      const waitSec = Math.max(1, health.earliestRetryInSeconds || 2);
      return new AllKeysUnavailableError(
        `سەرجەم کلیلە چالاکەکانی Gemini گەیشتوونەتە سنووری کاتیی داواکاری (Quota Limit). تکایە دوای ${waitSec} چرکە دووبارە هەوڵ بدەرەوە.`,
        429,
        waitSec,
        health
      );
    }

    return new AllKeysUnavailableError(
      "سەرجەم کلیلەکانی Gemini ناچالاکن یان نادروستن. تکایە پشکنینی کلیلەکان بکە لە سێرڤەر.",
      503,
      0,
      health
    );
  }

  private recordSuccess(state: KeyRuntimeState): void {
    state.consecutiveRateLimits = 0;
    state.cooldownUntil = 0;
    state.successCount++;
  }

  private recordQuotaFailure(
    state: KeyRuntimeState,
    classification: GeminiErrorClassification,
    rawError?: any
  ): number {
    state.errorCount++;
    state.consecutiveRateLimits++;

    let cooldownMs: number;
    if (classification.isDailyQuota) {
      cooldownMs = Math.min(
        MAX_RETRY_AFTER_MS,
        Math.max(DAILY_QUOTA_COOLDOWN_MS, classification.retryAfterMs || 0)
      );
    } else if (classification.retryAfterMs && classification.retryAfterMs > 0) {
      cooldownMs = Math.min(MAX_NON_DAILY_COOLDOWN_MS, Math.max(1000, classification.retryAfterMs));
    } else {
      const stepIdx = Math.min(state.consecutiveRateLimits - 1, PROGRESSIVE_COOLDOWN_MS.length - 1);
      cooldownMs = Math.min(MAX_NON_DAILY_COOLDOWN_MS, Math.max(1000, PROGRESSIVE_COOLDOWN_MS[stepIdx]));
    }

    state.cooldownUntil = Date.now() + cooldownMs;

    const detail = rawError ? ` detail=${JSON.stringify(extractReadableGeminiError(rawError).slice(0, 180))}` : "";
    const metaParts: string[] = [];
    if (rawError?.contentType) metaParts.push(`ct=${JSON.stringify(String(rawError.contentType).slice(0, 40))}`);
    if (typeof rawError?.body === "string") metaParts.push(`bodyLen=${rawError.body.length}`);
    if (classification.retryAfterMs && classification.retryAfterMs > 0) {
      metaParts.push(`ra=${Math.ceil(classification.retryAfterMs / 1000)}s`);
    }
    const metaSuffix = metaParts.length > 0 ? ` ${metaParts.join(" ")}` : "";
    console.warn(
      `[GeminiKeyPool] Rotate/Cooldown ${state.maskedId} status=${classification.statusCode} category=${classification.category} reason=${classification.reason} cooldownSec=${Math.ceil(cooldownMs / 1000)} streak=${state.consecutiveRateLimits}${metaSuffix}${detail}`
    );

    return cooldownMs;
  }

  private recordInvalidKeyFailure(
    state: KeyRuntimeState,
    classification: GeminiErrorClassification
  ): void {
    state.errorCount++;
    state.disabled = true;
    state.disabledReason = classification.reason;
    state.cooldownUntil = Number.POSITIVE_INFINITY;

    console.error(
      `[GeminiKeyPool] Disabled ${state.maskedId} status=${classification.statusCode} category=${classification.category} reason=${classification.reason}`
    );
  }

  private recordTransientFailure(
    state: KeyRuntimeState,
    classification: GeminiErrorClassification
  ): void {
    state.errorCount++;
    console.warn(
      `[GeminiKeyPool] Transient ${state.maskedId} status=${classification.statusCode} category=${classification.category} reason=${classification.reason}`
    );
  }

  private runWithTimeout<T>(promiseFactory: () => Promise<T>, timeoutMs: number): Promise<T> {
    if (!timeoutMs || timeoutMs <= 0) {
      return promiseFactory();
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const timeoutErr: any = new Error(`Request timeout after ${Math.round(timeoutMs / 1000)}s`);
        timeoutErr.status = 504;
        timeoutErr.code = "ETIMEDOUT";
        reject(timeoutErr);
      }, timeoutMs);
      if (typeof (timer as any).unref === "function") {
        (timer as any).unref();
      }

      promiseFactory().then(
        (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  public async executeWithRotation<T>(
    operation: (ai: GoogleGenAI) => Promise<T>,
    options: GeminiRotationOptions = {}
  ): Promise<T> {
    this.ensureSynced();

    if (this.states.length === 0) {
      throw this.buildUnavailableError();
    }

    const apiVersion = options.apiVersion || "default";
    const requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const maxAttempts = Math.max(
      1,
      Math.min(
        options.maxAttempts ?? Math.max(this.states.length, 2),
        MAX_ROTATION_ATTEMPTS
      )
    );

    const triedIndices = new Set<number>();
    const maxQuotaRotations =
      typeof options.maxQuotaRotations === "number" && options.maxQuotaRotations > 0
        ? Math.floor(options.maxQuotaRotations)
        : null;
    let transientRetryCount = 0;
    let timeoutRetryCount = 0;
    let quotaRotationCount = 0;
    let singleKeyQuotaWaitCount = 0;
    let lastError: any = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const state = this.selectNextHealthyState(triedIndices);
      if (!state) {
        throw this.buildUnavailableError();
      }

      triedIndices.add(state.index);
      const client = this.getOrCreateClient(state, apiVersion);

      try {
        const result = await this.runWithTimeout(() => operation(client), requestTimeoutMs);
        this.recordSuccess(state);
        return result;
      } catch (err: any) {
        lastError = err;

        // Stream safety: if chunks were already flushed to client, never restart/failover mid-stream
        if (options.hasFlushedChunk?.()) {
          throw err;
        }

        const classification = classifyGeminiError(err);

        if (classification.category === "abort") {
          throw err;
        }

        if (classification.category === "client_error") {
          // Prompt/payload issue: never penalize the key and never rotate
          throw err;
        }

        if (classification.category === "invalid_key") {
          this.recordInvalidKeyFailure(state, classification);
          continue;
        }

        if (classification.category === "quota") {
          // A per-model quota (daily OR per-minute RPM on e.g. gemini-3-flash-preview) only blocks
          // THAT model, NOT the entire API key across other healthy models like gemini-3.5-flash-lite.
          if (classification.isPerModelQuota) {
            state.errorCount++;
            quotaRotationCount++;
            const readable = extractReadableGeminiError(err).slice(0, 180);
            const hasAnotherKey = this.states.some(
              (s) =>
                !triedIndices.has(s.index) &&
                !s.disabled &&
                s.cooldownUntil <= Date.now()
            );
            const withinPerModelRotationCap =
              maxQuotaRotations === null || quotaRotationCount < maxQuotaRotations;
            if (!classification.isDailyQuota && hasAnotherKey && withinPerModelRotationCap) {
              console.warn(
                `[GeminiKeyPool] Per-model RPM quota on ${state.maskedId} (${quotaRotationCount}/${maxQuotaRotations ?? "∞"}) — trying next healthy key without locking this key. detail=${JSON.stringify(readable)}`
              );
              continue;
            }
            console.warn(
              `[GeminiKeyPool] Per-model ${classification.isDailyQuota ? "daily" : "RPM"} quota on ${state.maskedId} (attempts=${quotaRotationCount}) — skipping whole-key lockout so failover can switch models. detail=${JSON.stringify(readable)}`
            );
            if (maxQuotaRotations !== null && quotaRotationCount >= maxQuotaRotations && err && typeof err === "object") {
              err._multiKeyQuotaExhausted = true;
            }
            throw err;
          }
          const cooldownMs = this.recordQuotaFailure(state, classification, err);
          quotaRotationCount++;
          if (
            !classification.isDailyQuota &&
            this.states.length === 1 &&
            singleKeyQuotaWaitCount < 1 &&
            cooldownMs <= 5_000 &&
            requestTimeoutMs > cooldownMs + 5_000 &&
            attempt < maxAttempts - 1
          ) {
            singleKeyQuotaWaitCount++;
            await new Promise((resolve) => setTimeout(resolve, cooldownMs + 150));
            continue;
          }
          if (
            maxQuotaRotations !== null &&
            quotaRotationCount >= maxQuotaRotations &&
            this.states.length > 1
          ) {
            console.warn(
              `[GeminiKeyPool] Stopping key rotation after ${quotaRotationCount} consecutive 429s to protect remaining keys and allow model failover.`
            );
            if (err && typeof err === "object") {
              err._multiKeyQuotaExhausted = true;
            }
            throw err;
          }
          continue;
        }

        if (classification.category === "transient") {
          this.recordTransientFailure(state, classification);
          const isTimeout =
            err?.code === "ETIMEDOUT" ||
            classification.statusCode === 408 ||
            classification.statusCode === 504 ||
            /timeout|timed out|deadline_exceeded|continuationinterrupted/i.test(
              `${err?.name || ""} ${err?.message || ""}`
            );
          if (isTimeout) {
            if (options.retryOnTimeout === false || timeoutRetryCount >= MAX_TIMEOUT_RETRIES) {
              throw err;
            }
            timeoutRetryCount++;
            if (attempt < maxAttempts - 1) {
              continue;
            }
            throw err;
          }
          transientRetryCount++;
          if (transientRetryCount < MAX_TRANSIENT_RETRIES && attempt < maxAttempts - 1) {
            const jitterMs = 200 + Math.floor(Math.random() * 400);
            const backoffMs = Math.min(2500, 350 * Math.pow(2, Math.min(transientRetryCount - 1, 3)) + jitterMs);
            await new Promise((resolve) => setTimeout(resolve, backoffMs));
            continue;
          }
          throw err;
        }

        // Unknown error: record count without disabling key; rethrow cleanly
        state.errorCount++;
        console.warn(
          `[GeminiKeyPool] Error ${state.maskedId} status=${classification.statusCode} category=${classification.category}`
        );
        throw err;
      }
    }

    // If loop ended because all keys became disabled or cooling down, surface AllKeysUnavailableError
    const healthAfter = this.getHealthSummary();
    if (healthAfter.healthyKeys === 0) {
      throw this.buildUnavailableError();
    }

    throw lastError || new Error("Gemini request failed after maximum key rotation attempts.");
  }

  public getDistinctBackupEnvKey(): string | null {
    this.ensureSynced();
    const multiRaw = process.env.GEMINI_API_KEYS;
    if (parseGeminiApiKeys(multiRaw).length === 0) {
      return null;
    }
    const singleCandidates = parseGeminiApiKeys(process.env.GEMINI_API_KEY);
    if (singleCandidates.length === 0) {
      return null;
    }
    const primarySet = new Set(this.states.map((s) => s.key));
    const distinct = singleCandidates.find((k) => !primarySet.has(k));
    return distinct || null;
  }

  public async runWithSingleKey<T>(
    apiKey: string,
    operation: (ai: GoogleGenAI) => Promise<T>,
    options: Pick<GeminiRotationOptions, "apiVersion" | "requestTimeoutMs"> = {}
  ): Promise<T> {
    const client = new GoogleGenAI({
      apiKey,
      ...(options.apiVersion === "v1beta" ? { apiVersion: "v1beta" } : {}),
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    const timeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    return this.runWithTimeout(() => operation(client), timeoutMs);
  }
}

export const geminiKeyPool = new GeminiKeyPoolManager();

export const withGeminiRotation = <T>(
  operation: (ai: GoogleGenAI) => Promise<T>,
  options?: GeminiRotationOptions
): Promise<T> => {
  return geminiKeyPool.executeWithRotation(operation, options);
};

export const getDistinctBackupEnvKey = (): string | null => {
  return geminiKeyPool.getDistinctBackupEnvKey();
};

export const runWithSingleGeminiKey = <T>(
  apiKey: string,
  operation: (ai: GoogleGenAI) => Promise<T>,
  options?: Pick<GeminiRotationOptions, "apiVersion" | "requestTimeoutMs">
): Promise<T> => {
  return geminiKeyPool.runWithSingleKey(apiKey, operation, options);
};

export const getGeminiPoolHealth = (): GeminiKeyPoolHealth => {
  return geminiKeyPool.getHealthSummary();
};
