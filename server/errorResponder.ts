import type { Response } from "express";
import {
  AllKeysUnavailableError,
  classifyGeminiError,
  extractReadableGeminiError,
} from "./geminiKeyPool";
import { RequestTimeoutError } from "./timeout";

export interface FormattedGeminiError {
  status: number;
  message: string;
  retryAfterSeconds?: number;
}

export const formatFriendlyGeminiError = (
  err: any,
  fallbackMessage = "هەڵەیەکی ناوخۆیی لە سێرڤەر ڕوویدا."
): FormattedGeminiError => {
  if (err instanceof RequestTimeoutError) {
    return {
      status: 504,
      message: err.message,
      retryAfterSeconds: err.retryAfterSeconds,
    };
  }

  if (err instanceof AllKeysUnavailableError) {
    return {
      status: err.statusCode,
      message: err.message,
      ...(err.retryAfterSeconds > 0 ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
    };
  }

  const raw = String(err?.message || err || "");
  const lower = raw.toLowerCase();
  if (lower.includes("daily api usage quota exceeded")) {
    return {
      status: 429,
      message: "قەبارەی بەکارهێنانی ڕۆژانەی API تەواو بووە. تکایە سبەینێ دووبارە هەوڵ بدەرەوە.",
    };
  }

  const classification = classifyGeminiError(err);

  if (classification.category === "invalid_key") {
    return {
      status: 503,
      message:
        "سەرجەم کلیلەکانی Gemini ناچالاکن یان مۆڵەتی پێویستیان نییە. تکایە لە Settings > Secrets پشکنین بۆ کلیلەکان بکە.",
    };
  }
  if (classification.category === "quota") {
    if (classification.isDailyQuota) {
      return {
        status: 429,
        message:
          "سنووری داواکارییەکانی ڕۆژانەی Free Tier بۆ مۆدێلە بەردەستەکان تەواو بووە (Daily Quota Limit). تکایە دواتر هەوڵ بدەرەوە یان پلانی API لە Google AI Studio بەرز بکەرەوە.",
        retryAfterSeconds: 60,
      };
    }
    const retryAfterSeconds = Math.min(
      15,
      Math.max(1, Math.ceil((classification.retryAfterMs || 2 * 1000) / 1000))
    );
    return {
      status: 429,
      message: `قەبارەی داواکارییەکانی API کاتێکی پڕبووە (Quota Limit). تکایە دوای ${retryAfterSeconds} چرکە دووبارە هەوڵ بدەرەوە.`,
      retryAfterSeconds,
    };
  }
  if (lower.includes("payload") || lower.includes("too large") || classification.statusCode === 413) {
    return {
      status: 413,
      message: "قەبارەی فایلەکە زۆر گەورەیە بۆ پرۆسێسکردنی ڕاستەوخۆ. تکایە فایلی کورتتر یان بچووکتر هەڵبژێرە.",
    };
  }
  if (lower.includes("unsupported") && lower.includes("mime")) {
    return {
      status: 400,
      message: "ئەم جۆرە فایلە پشتگیری ناکرێت. تکایە فایلی MP3، WAV، M4A، WEBM، MP4 یان MOV بەکاربهێنە.",
    };
  }
  const isProd = process.env.NODE_ENV === "production";

  const readable = extractReadableGeminiError(err);

  if (classification.category === "client_error") {
    return {
      status: classification.statusCode || 400,
      message: isProd
        ? "داواکارییەکە نادروستە یان لەلایەن فیلتەری سەلامەتییەوە بلۆک کراوە."
        : readable || "داواکارییەکە نادروستە یان لەلایەن فیلتەری سەلامەتییەوە بلۆک کراوە.",
    };
  }
  if (classification.category === "transient") {
    return {
      status: 503,
      message: `سێرڤەری Gemini لەم کاتەدا وەڵام ناداتەوە یان کاتەکەی بەسەرچووە (${classification.reason}). تکایە چەند چرکەیەکی تر دووبارە هەوڵ بدەرەوە.`,
      retryAfterSeconds: 5,
    };
  }
  return {
    status: 500,
    message: isProd ? fallbackMessage : readable || fallbackMessage,
  };
};

export const sendGeminiErrorResponse = (
  res: Response,
  err: any,
  fallbackMessage?: string
): void => {
  if (res.writableEnded) return;
  const formatted = formatFriendlyGeminiError(err, fallbackMessage);
  if (formatted.retryAfterSeconds && formatted.retryAfterSeconds > 0) {
    res.setHeader("Retry-After", String(formatted.retryAfterSeconds));
  }
  res.status(formatted.status).json({
    error: formatted.message,
    ...(formatted.retryAfterSeconds ? { retryAfterSeconds: formatted.retryAfterSeconds } : {}),
  });
};
