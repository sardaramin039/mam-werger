export const formatMsToSrt = (raw: string | undefined, fallbackSec: number): string => {
  if (raw && typeof raw === "string") {
    const clean = raw.trim().replace(".", ",");
    const mFull = clean.match(/^(\d{1,2}):(\d{2}):(\d{2}),(\d{1,3})$/);
    if (mFull) {
      return `${mFull[1].padStart(2, "0")}:${mFull[2]}:${mFull[3]},${mFull[4].padEnd(3, "0")}`;
    }
    const mShort = clean.match(/^(\d{1,2}):(\d{2})(?:,(\d{1,3}))?$/);
    if (mShort) {
      return `00:${mShort[1].padStart(2, "0")}:${mShort[2]},${(mShort[3] || "000").padEnd(3, "0")}`;
    }
  }
  const totalMs = Math.max(0, Math.round(fallbackSec * 1000));
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
};

export const buildSrtFromSegments = (
  segments: Array<{ index: number; start: string; end: string; speaker?: string; sourceText: string; translatedText: string }>,
  useTranslation: boolean
): string => {
  return segments
    .map((seg, i) => {
      const idx = i + 1;
      const text = (useTranslation ? seg.translatedText : seg.sourceText) || seg.sourceText || "";
      const prefix = seg.speaker ? `[${seg.speaker}] ` : "";
      return `${idx}\n${seg.start} --> ${seg.end}\n${prefix}${text.trim()}`;
    })
    .join("\n\n");
};

export const buildVttFromSegments = (
  segments: Array<{ index: number; start: string; end: string; speaker?: string; sourceText: string; translatedText: string }>,
  useTranslation: boolean
): string => {
  const cues = segments
    .map((seg, i) => {
      const idx = i + 1;
      const start = seg.start.replace(",", ".");
      const end = seg.end.replace(",", ".");
      const text = (useTranslation ? seg.translatedText : seg.sourceText) || seg.sourceText || "";
      const prefix = seg.speaker ? `<v ${seg.speaker}>` : "";
      return `${idx}\n${start} --> ${end}\n${prefix}${text.trim()}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${cues}`;
};

export const parseSrtTimestampToMs = (raw: string | undefined): number | null => {
  if (!raw || typeof raw !== "string") return null;
  const clean = raw.trim().replace(".", ",");
  const mFull = clean.match(/^(\d{1,2}):(\d{2}):(\d{2})(?:,(\d{1,3}))?$/);
  if (mFull) {
    const hrs = parseInt(mFull[1], 10);
    const mins = parseInt(mFull[2], 10);
    const secs = parseInt(mFull[3], 10);
    const ms = parseInt((mFull[4] || "0").padEnd(3, "0").slice(0, 3), 10);
    return ((hrs * 60 + mins) * 60 + secs) * 1000 + ms;
  }
  const mShort = clean.match(/^(\d{1,2}):(\d{2})(?:,(\d{1,3}))?$/);
  if (mShort) {
    const mins = parseInt(mShort[1], 10);
    const secs = parseInt(mShort[2], 10);
    const ms = parseInt((mShort[3] || "0").padEnd(3, "0").slice(0, 3), 10);
    return (mins * 60 + secs) * 1000 + ms;
  }
  return null;
};

export const msToSrtTimestamp = (totalMs: number): string => {
  const safeMs = Math.max(0, Math.round(Number.isFinite(totalMs) ? totalMs : 0));
  const hrs = Math.floor(safeMs / 3600000);
  const mins = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
};

export interface SanitizableMediaSegment {
  index: number;
  start: string;
  end: string;
  speaker: string;
  sourceText: string;
  translatedText: string;
}

/**
 * Ensures subtitle segments are non-empty, monotonic, non-overlapping, have positive durations,
 * and stay within the real media duration when provided.
 */
export const sanitizeMediaSegments = (
  segments: SanitizableMediaSegment[],
  durationSeconds?: number
): SanitizableMediaSegment[] => {
  const maxMs =
    typeof durationSeconds === "number" && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? Math.round(durationSeconds * 1000)
      : undefined;
  const MIN_DURATION_MS = 400;
  const cleaned: SanitizableMediaSegment[] = [];
  let prevEndMs = 0;

  for (const raw of segments) {
    const sourceText = String(raw.sourceText || "").trim();
    const translatedText = String(raw.translatedText || sourceText).trim();
    if (!sourceText && !translatedText) continue;

    let startMs = parseSrtTimestampToMs(raw.start);
    let endMs = parseSrtTimestampToMs(raw.end);

    if (startMs === null) {
      startMs = prevEndMs;
    }
    if (cleaned.length > 0 && startMs < prevEndMs) {
      startMs = prevEndMs;
    }
    if (endMs === null || endMs <= startMs) {
      const estDuration = Math.min(8000, Math.max(1500, sourceText.length * 65));
      endMs = startMs + estDuration;
    }
    if (endMs - startMs < MIN_DURATION_MS) {
      endMs = startMs + MIN_DURATION_MS;
    }
    if (maxMs !== undefined && maxMs > MIN_DURATION_MS) {
      if (startMs >= maxMs) {
        startMs = Math.max(prevEndMs, maxMs - MIN_DURATION_MS);
        endMs = maxMs;
      } else if (endMs > maxMs) {
        endMs = maxMs;
      }
      if (endMs <= startMs) {
        endMs = startMs + MIN_DURATION_MS;
      }
    }

    prevEndMs = endMs;
    cleaned.push({
      index: cleaned.length + 1,
      start: msToSrtTimestamp(startMs),
      end: msToSrtTimestamp(endMs),
      speaker: String(raw.speaker || "").trim(),
      sourceText: sourceText || translatedText,
      translatedText: translatedText || sourceText,
    });
  }

  return cleaned;
};

/**
 * Parses compact line-based timestamped transcript output:
 *   HH:MM:SS,mmm --> HH:MM:SS,mmm | [Speaker 1] spoken text
 * Also accepts MM:SS,mmm / MM:SS.mmm timestamps and optional leading line index.
 * Avoids duplicating transcripts inside huge JSON objects (measured ~9x-10x faster on 15-min video).
 */
export const parseCompactTimedLines = (raw: string): SanitizableMediaSegment[] => {
  if (!raw || typeof raw !== "string") return [];
  const cleanedRaw = raw.replace(/```[a-z]*\s*/gi, "").replace(/```/g, "");
  const lines = cleanedRaw.split(/\r?\n/);
  const segments: SanitizableMediaSegment[] = [];
  const tsPattern = /^(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*--?>\s*(\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?)\s*\|\s*(.+)$/;

  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/^\d+\.\s+/, "");
    if (!line) continue;
    const match = line.match(tsPattern);
    if (!match) continue;

    let body = match[3].trim();
    if (!body) continue;

    let speaker = "";
    const speakerMatch = body.match(/^\[([^\]]{1,40})\]\s*(.+)$/);
    if (speakerMatch) {
      speaker = speakerMatch[1].trim();
      body = speakerMatch[2].trim();
    }
    if (!body) continue;

    segments.push({
      index: segments.length + 1,
      start: formatMsToSrt(match[1], segments.length * 5),
      end: formatMsToSrt(match[2], (segments.length + 1) * 5),
      speaker,
      sourceText: body,
      translatedText: body,
    });
  }

  return segments;
};

export const normalizeMediaMimeType = (mimeType: string, fileName?: string): string => {
  const base = (mimeType || "").split(";")[0].trim().toLowerCase();
  if (base && base !== "application/octet-stream") {
    if (base === "audio/x-m4a" || base === "audio/mp4") return "audio/m4a";
    if (base === "audio/x-wav") return "audio/wav";
    if (base === "audio/mp3") return "audio/mpeg";
    if (base === "video/quicktime") return "video/mov";
    return base;
  }
  const ext = (fileName || "").split(".").pop()?.toLowerCase() || "";
  const map: Record<string, string> = {
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/m4a",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    flac: "audio/flac",
    aac: "audio/aac",
    webm: "video/webm",
    mp4: "video/mp4",
    mov: "video/mov",
    mkv: "video/x-matroska",
    avi: "video/avi",
    mpeg: "video/mpeg",
    mpg: "video/mpeg",
  };
  return map[ext] || "audio/webm";
};
