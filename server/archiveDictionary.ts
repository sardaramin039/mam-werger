const ARCHIVE_ORIGIN = "https://archive.org";
const MAX_PREVIEW_BYTES = 120_000;
const MAX_FULL_EXTRACT_BYTES = 2_500_000;
const MAX_REDIRECTS = 4;
const REQUEST_TIMEOUT_MS = 10_000;

export interface ArchiveSearchItem {
  identifier: string;
  title: string;
  creator?: string;
  year?: string;
  downloads: number;
  mediatype: string;
  hasTextFile: boolean;
  archiveUrl: string;
}

export interface ArchiveSearchResponse {
  query: string;
  page: number;
  numFound: number;
  items: ArchiveSearchItem[];
  archiveSearchUrl: string;
}

export interface ArchiveFileEntry {
  name: string;
  format: string;
  sizeBytes: number;
  isInspectableText: boolean;
  downloadUrl: string;
}

export interface ArchiveItemDetails {
  identifier: string;
  title: string;
  creator?: string;
  year?: string;
  description?: string;
  licenseUrl?: string;
  downloads: number;
  archiveUrl: string;
  files: ArchiveFileEntry[];
}

export type OcrQualityVerdict =
  | "USABLE_OCR"
  | "LOW_QUALITY_OCR"
  | "UNUSABLE_MOJIBAKE"
  | "EMPTY";

export interface ExtractedDictionaryCandidate {
  source: string;
  target: string;
  rawLine: string;
  normalized: boolean;
}

export interface ArchivePreviewExtractResult {
  identifier: string;
  fileName: string;
  offsetBytes: number;
  bytesRead: number;
  totalBytes: number | null;
  nextOffsetBytes: number | null;
  quality: OcrQualityVerdict;
  qualityMessageKu: string;
  stats: {
    arabicKurdishChars: number;
    latinChars: number;
    symbolNoiseChars: number;
    arabicRatio: number;
    noiseRatio: number;
    parsedCount: number;
  };
  entries: ExtractedDictionaryCandidate[];
}

export class ArchiveValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "ArchiveValidationError";
    this.statusCode = statusCode;
  }
}

export function validateArchiveIdentifier(raw: string): string {
  const id = String(raw || "").trim();
  if (!id || id.length > 160 || !/^[a-zA-Z0-9._-]+$/.test(id) || id.includes("..")) {
    throw new ArchiveValidationError("ناسنامەی فایل لە ئارکایڤ دروست نییە.", 400);
  }
  return id;
}

export function validateArchiveFileName(raw: string): string {
  const name = String(raw || "").trim();
  if (
    !name ||
    name.length > 400 ||
    name.startsWith("/") ||
    name.includes("..") ||
    name.includes("\\") ||
    /[\x00-\x1f]/.test(name)
  ) {
    throw new ArchiveValidationError("ناوی فایل دروست نییە.", 400);
  }
  return name;
}

export function isAllowedArchiveHost(hostname: string): boolean {
  const h = String(hostname || "").toLowerCase();
  return h === "archive.org" || h.endsWith(".archive.org");
}

/**
 * Fetches strictly from archive.org / *.archive.org hosts, validating every redirect hop
 * so callers cannot trigger SSRF against arbitrary external or internal hosts.
 */
async function safeArchiveFetch(
  initialUrl: string,
  init?: RequestInit
): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new ArchiveValidationError("ناونیشانی ئارکایڤ نادروستە.", 400);
    }

    if (parsed.protocol !== "https:" || !isAllowedArchiveHost(parsed.hostname)) {
      throw new ArchiveValidationError("بەستەری ڕێگەپێنەدراو بلۆک کرا.", 403);
    }

    const res = await fetch(currentUrl, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        "User-Agent": "MamWerger-ArchiveDictionary/1.0",
        ...(init?.headers || {}),
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        throw new Error("Archive.org returned redirect without Location header.");
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return res;
  }

  throw new Error("Too many redirects while contacting Archive.org.");
}

async function readBoundedBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (!res.body) {
    const ab = await res.arrayBuffer();
    return new Uint8Array(ab.slice(0, maxBytes));
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.slice(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

function normalizeStringField(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(value)) {
    const joined = value
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .slice(0, 3)
      .join("، ");
    return joined || undefined;
  }
  return undefined;
}

function stripHtml(text?: string): string | undefined {
  if (!text) return undefined;
  const cleaned = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 600) : undefined;
}

export async function searchArchiveDictionaries(
  rawQuery?: string,
  rawPage = 1,
  rawRows = 15
): Promise<ArchiveSearchResponse> {
  const query = String(rawQuery || "فەرهەنگ").trim().slice(0, 120) || "فەرهەنگ";
  const page = Number.isFinite(rawPage) ? Math.min(20, Math.max(1, Math.floor(rawPage))) : 1;
  const rows = Number.isFinite(rawRows) ? Math.min(30, Math.max(1, Math.floor(rawRows))) : 15;

  const url = new URL("/advancedsearch.php", ARCHIVE_ORIGIN);
  url.searchParams.set("q", `(${query}) AND mediatype:(texts)`);
  url.searchParams.append("fl[]", "identifier");
  url.searchParams.append("fl[]", "title");
  url.searchParams.append("fl[]", "creator");
  url.searchParams.append("fl[]", "year");
  url.searchParams.append("fl[]", "mediatype");
  url.searchParams.append("fl[]", "format");
  url.searchParams.append("fl[]", "downloads");
  url.searchParams.append("sort[]", "downloads desc");
  url.searchParams.set("rows", String(rows));
  url.searchParams.set("page", String(page));
  url.searchParams.set("output", "json");

  const res = await safeArchiveFetch(url.toString());
  if (!res.ok) {
    throw new Error(`Archive.org search returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as {
    response?: {
      numFound?: number;
      docs?: Array<Record<string, unknown>>;
    };
  };

  const docs = Array.isArray(data?.response?.docs) ? data.response!.docs! : [];
  const items: ArchiveSearchItem[] = docs
    .map((doc) => {
      const id = String(doc.identifier || "").trim();
      if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) return null;
      const formats = Array.isArray(doc.format)
        ? doc.format.map((f) => String(f || ""))
        : [];
      const hasTextFile = formats.some((f) => /DjVuTXT|OCR Search Text|Plain Text/i.test(f));
      return {
        identifier: id,
        title: normalizeStringField(doc.title) || id,
        creator: normalizeStringField(doc.creator),
        year: doc.year ? String(doc.year) : undefined,
        downloads: Number(doc.downloads || 0),
        mediatype: String(doc.mediatype || "texts"),
        hasTextFile,
        archiveUrl: `${ARCHIVE_ORIGIN}/details/${encodeURIComponent(id)}`,
      } as ArchiveSearchItem;
    })
    .filter((item): item is ArchiveSearchItem => item !== null);

  return {
    query,
    page,
    numFound: Number(data?.response?.numFound || items.length),
    items,
    archiveSearchUrl: `${ARCHIVE_ORIGIN}/search?query=${encodeURIComponent(query)}&tab=all`,
  };
}

export async function getArchiveItemDetails(
  rawIdentifier: string
): Promise<ArchiveItemDetails> {
  const identifier = validateArchiveIdentifier(rawIdentifier);
  const url = `${ARCHIVE_ORIGIN}/metadata/${encodeURIComponent(identifier)}`;

  const res = await safeArchiveFetch(url);
  if (res.status === 404) {
    throw new ArchiveValidationError("ئەم فایلە لە ئارکایڤ نەدۆزرایەوە.", 404);
  }
  if (!res.ok) {
    throw new Error(`Archive.org metadata returned HTTP ${res.status}.`);
  }

  const data = (await res.json()) as {
    metadata?: Record<string, unknown>;
    files?: Array<Record<string, unknown>>;
  };

  if (!data || !data.metadata) {
    throw new ArchiveValidationError("ئەم فایلە لە ئارکایڤ نەدۆزرایەوە.", 404);
  }

  const rawFiles = Array.isArray(data.files) ? data.files : [];
  const files: ArchiveFileEntry[] = rawFiles
    .map((f) => {
      const name = String(f.name || "").trim();
      const format = String(f.format || "").trim();
      if (!name || name.startsWith("/") || name.includes("..")) return null;
      const isDjvuTxt = /_djvu\.txt$/i.test(name) || /DjVuTXT|Plain Text/i.test(format);
      const isBook = /\.(pdf|epub)$/i.test(name);
      if (!isDjvuTxt && !isBook) return null;
      return {
        name,
        format: format || (isDjvuTxt ? "Text" : "Document"),
        sizeBytes: Number(f.size || 0),
        isInspectableText: isDjvuTxt,
        downloadUrl: `${ARCHIVE_ORIGIN}/download/${encodeURIComponent(identifier)}/${name
          .split("/")
          .map(encodeURIComponent)
          .join("/")}`,
      } as ArchiveFileEntry;
    })
    .filter((f): f is ArchiveFileEntry => f !== null)
    .sort((a, b) => Number(b.isInspectableText) - Number(a.isInspectableText) || a.name.localeCompare(b.name))
    .slice(0, 60);

  const rawLicenseUrl = normalizeStringField(data.metadata.licenseurl);
  let safeLicenseUrl = "";
  if (rawLicenseUrl) {
    try {
      const parsedLicense = new URL(rawLicenseUrl);
      if (parsedLicense.protocol === "https:" || parsedLicense.protocol === "http:") {
        safeLicenseUrl = parsedLicense.toString();
      }
    } catch {
      safeLicenseUrl = "";
    }
  }

  return {
    identifier,
    title: normalizeStringField(data.metadata.title) || identifier,
    creator: normalizeStringField(data.metadata.creator),
    year: normalizeStringField(data.metadata.year) || normalizeStringField(data.metadata.date),
    description: stripHtml(normalizeStringField(data.metadata.description)),
    licenseUrl: safeLicenseUrl,
    downloads: Number(data.metadata.downloads || 0),
    archiveUrl: `${ARCHIVE_ORIGIN}/details/${encodeURIComponent(identifier)}`,
    files,
  };
}

/**
 * Applies high-confidence Sorani orthography normalization ONLY to target text
 * when it clearly contains Kurdish/Arabic script letters.
 */
export function normalizeSoraniCandidate(text: string): { value: string; changed: boolean } {
  const original = text.trim();
  const normalized = original
    .replace(/\u0643/g, "\u06A9") // ك -> ک
    .replace(/[\u064A\u0649]/g, "\u06CC") // ي/ى -> ی
    .replace(/\u0647\u200C/g, "\u06D5") // ه + ZWNJ -> ە
    .replace(/\s+/g, " ")
    .replace(/^[\s،,.;:»«\-–—]+|[\s،,.;:»«\-–—]+$/g, "")
    .trim();
  return { value: normalized, changed: normalized !== original };
}

export function analyzeAndParseOcrDictionaryText(
  rawText: string,
  options?: { maxEntries?: number }
): {
  quality: OcrQualityVerdict;
  qualityMessageKu: string;
  stats: ArchivePreviewExtractResult["stats"];
  entries: ExtractedDictionaryCandidate[];
} {
  const maxEntries = Math.max(10, Math.min(5000, options?.maxEntries ?? 80));
  const sample = String(rawText || "").replace(/\u0000/g, "");
  if (!sample.trim()) {
    return {
      quality: "EMPTY",
      qualityMessageKu: "ئەم بەشەی فایلەکە هیچ دەقێکی تێدا نییە.",
      stats: {
        arabicKurdishChars: 0,
        latinChars: 0,
        symbolNoiseChars: 0,
        arabicRatio: 0,
        noiseRatio: 0,
        parsedCount: 0,
      },
      entries: [],
    };
  }

  const nonSpaceChars = sample.replace(/\s+/g, "");
  const totalLen = Math.max(1, nonSpaceChars.length);
  const arabicMatches = nonSpaceChars.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || [];
  const latinMatches = nonSpaceChars.match(/[A-Za-z]/g) || [];
  const noiseMatches = nonSpaceChars.match(/[\^`~_|<>§¤°£€¥¬¦■◆★☆•]/g) || [];

  const arabicKurdishChars = arabicMatches.length;
  const latinChars = latinMatches.length;
  const symbolNoiseChars = noiseMatches.length;
  const arabicRatio = Number((arabicKurdishChars / totalLen).toFixed(3));
  const noiseRatio = Number((symbolNoiseChars / totalLen).toFixed(3));

  const hasBrokenPdfBanner = /Amyuni PDF Creator|ActiveX - Copyright/i.test(sample.slice(0, 600));
  const hasReplacementChars = (sample.match(/\uFFFD/g) || []).length > 8;

  // Detect font-encoding mojibake (common in older Kurdish PDFs converted without Unicode CMap)
  const isMojibake =
    hasReplacementChars ||
    (hasBrokenPdfBanner && arabicRatio < 0.25) ||
    (arabicRatio < 0.12 && noiseRatio > 0.025) ||
    (arabicRatio < 0.05 && latinChars > 80 && noiseRatio > 0.015);

  // Extract candidate `source : target` or `source = target` pairs
  const seen = new Set<string>();
  const entries: ExtractedDictionaryCandidate[] = [];
  const rawLines = sample.split(/\r?\n/);

  // Also support inline entries separated by 2+ spaces or Arabic/Kurdish blocks with colon
  const expandedLines: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    expandedLines.push(trimmed);
  }

  const fullTextLines = expandedLines.length >= 6 ? expandedLines : sample.split(/(?=[\u0600-\u06FF]{2,}[^:\n]{0,30}:)/);

  for (const rawLine of fullTextLines) {
    const cleanLine = rawLine.replace(/\s+/g, " ").trim();
    if (cleanLine.length < 4 || cleanLine.length > 260) continue;

    // Split on first colon, equals, or en/em dash
    const sepMatch = cleanLine.match(/^(.{2,75}?)\s*[:=—–]\s*(.{2,160})$/);
    if (!sepMatch) continue;

    const rawSrc = sepMatch[1].trim().replace(/^[\d.\-*•\s]+/, "").trim();
    const rawTgt = sepMatch[2].trim();

    if (rawSrc.length < 2 || rawTgt.length < 2) continue;
    // Skip URLs, page headers, preface, or bibliographic/copyright metadata lines
    if (
      /https?:|www\.|صفحة|لاپەڕە|ناوی کتیب|ناوی کتێب|چاپی|تیراژ|ژماره‌ی سپاردن|ژمارەی سپاردن|نووسینی|ئامادەکردنی|ئاماده‌کردنی|وەرگێڕانی|مۆنتاژ|بەڕێوەبەری|سەرپەرشتی|پێشەکی|پێشه‌کی|Copyright/i.test(
        cleanLine
      )
    ) {
      continue;
    }
    // At least one side must contain Arabic/Kurdish script characters
    const srcHasScript = /[\u0600-\u06FF]/.test(rawSrc);
    const tgtHasScript = /[\u0600-\u06FF]/.test(rawTgt);
    if (!srcHasScript && !tgtHasScript) continue;
    // Filter noisy garbage pairs
    const pairNoise = (cleanLine.match(/[\^`~_|<>§¤°£¬¦]/g) || []).length;
    if (pairNoise > 2) continue;
    // Require meaningful letters in source and target
    if ((rawSrc.match(/[\p{L}]/gu) || []).length < 2) continue;
    if ((rawTgt.match(/[\p{L}]/gu) || []).length < 2) continue;

    const tgtNorm = tgtHasScript
      ? normalizeSoraniCandidate(rawTgt)
      : { value: rawTgt, changed: false };
    const cleanSrc = rawSrc.replace(/^[\s»«"']+|[\s»«"']+$/g, "").trim();

    if (!cleanSrc || !tgtNorm.value) continue;
    const dedupeKey = cleanSrc.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    entries.push({
      source: cleanSrc.slice(0, 120),
      target: tgtNorm.value.slice(0, 180),
      rawLine: cleanLine.slice(0, 220),
      normalized: tgtNorm.changed,
    });

    if (entries.length >= maxEntries) break;
  }

  let quality: OcrQualityVerdict;
  let qualityMessageKu: string;

  if (isMojibake) {
    quality = "UNUSABLE_MOJIBAKE";
    qualityMessageKu =
      "هۆشداری: دەقی OCRی ئەم فایلە تێکچووە (کێشەی فۆنت/ئینکۆدینگی PDF). بە شێوەی خۆکار ڕەتکرایەوە بۆ ئەوەی فەرهەنگۆکەکەت پیس نەکات.";
  } else if (entries.length >= 5 && arabicRatio >= 0.25) {
    quality = "USABLE_OCR";
    qualityMessageKu =
      "دەقی کوردی/عەرەبی دۆزرایەوە، بەڵام چونکە OCRە تکایە پێش قفڵکردن هەر زاراوەیەک پێداچوونەوە بکە.";
  } else {
    quality = "LOW_QUALITY_OCR";
    qualityMessageKu =
      "لەم بەشەدا زاراوەی ڕوونی «سەرچاوە : وەرگێڕان» کەم دۆزرایەوە (ڕەنگە پێشەکی کتێبەکە بێت). دوگمەی «بەشی داهاتوو» تاقی بکەرەوە.";
  }

  return {
    quality,
    qualityMessageKu,
    stats: {
      arabicKurdishChars,
      latinChars,
      symbolNoiseChars,
      arabicRatio,
      noiseRatio,
      parsedCount: entries.length,
    },
    entries: isMojibake ? [] : entries,
  };
}

export async function previewExtractArchiveFile(
  rawIdentifier: string,
  rawFileName: string,
  rawOffsetBytes = 0
): Promise<ArchivePreviewExtractResult> {
  const identifier = validateArchiveIdentifier(rawIdentifier);
  const fileName = validateArchiveFileName(rawFileName);
  if (!/\.txt$/i.test(fileName)) {
    throw new ArchiveValidationError("تەنها فایلی دەقی (.txt / DjVuTXT) دەپشکنرێت.", 400);
  }

  const offsetBytes = Number.isFinite(rawOffsetBytes)
    ? Math.max(0, Math.min(20_000_000, Math.floor(rawOffsetBytes)))
    : 0;
  const endByte = offsetBytes + MAX_PREVIEW_BYTES - 1;

  const encodedPath = fileName.split("/").map(encodeURIComponent).join("/");
  const url = `${ARCHIVE_ORIGIN}/download/${encodeURIComponent(identifier)}/${encodedPath}`;

  const res = await safeArchiveFetch(url, {
    headers: {
      Range: `bytes=${offsetBytes}-${endByte}`,
    },
  });

  if (res.status === 404) {
    throw new ArchiveValidationError("فایلەکە لە ئارکایڤ نەدۆزرایەوە.", 404);
  }
  if (!res.ok && res.status !== 206) {
    throw new Error(`Archive.org download returned HTTP ${res.status}.`);
  }

  let totalBytes: number | null = null;
  const contentRange = res.headers.get("content-range");
  if (contentRange) {
    const match = contentRange.match(/\/(\d+)$/);
    if (match) totalBytes = Number(match[1]);
  } else {
    const contentLength = res.headers.get("content-length");
    if (contentLength && offsetBytes === 0) totalBytes = Number(contentLength);
  }

  const bytes = await readBoundedBytes(res, MAX_PREVIEW_BYTES);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const analysis = analyzeAndParseOcrDictionaryText(text);

  const nextOffset =
    bytes.byteLength >= MAX_PREVIEW_BYTES &&
    (totalBytes === null || offsetBytes + bytes.byteLength < totalBytes)
      ? offsetBytes + bytes.byteLength
      : null;

  return {
    identifier,
    fileName,
    offsetBytes,
    bytesRead: bytes.byteLength,
    totalBytes,
    nextOffsetBytes: nextOffset,
    ...analysis,
  };
}

export async function extractFullArchiveFile(
  rawIdentifier: string,
  rawFileName: string
): Promise<ArchivePreviewExtractResult> {
  const identifier = validateArchiveIdentifier(rawIdentifier);
  const fileName = validateArchiveFileName(rawFileName);
  if (!/\.txt$/i.test(fileName)) {
    throw new ArchiveValidationError("تەنها فایلی دەقی (.txt / DjVuTXT) دەخوێندرێتەوە.", 400);
  }

  const encodedPath = fileName.split("/").map(encodeURIComponent).join("/");
  const url = `${ARCHIVE_ORIGIN}/download/${encodeURIComponent(identifier)}/${encodedPath}`;

  const res = await safeArchiveFetch(url, {
    headers: {
      Range: `bytes=0-${MAX_FULL_EXTRACT_BYTES - 1}`,
    },
  });

  if (res.status === 404) {
    throw new ArchiveValidationError("فایلەکە لە ئارکایڤ نەدۆزرایەوە.", 404);
  }
  if (!res.ok && res.status !== 206) {
    throw new Error(`Archive.org download returned HTTP ${res.status}.`);
  }

  let totalBytes: number | null = null;
  const contentRange = res.headers.get("content-range");
  if (contentRange) {
    const match = contentRange.match(/\/(\d+)$/);
    if (match) totalBytes = Number(match[1]);
  } else {
    const contentLength = res.headers.get("content-length");
    if (contentLength) totalBytes = Number(contentLength);
  }

  const bytes = await readBoundedBytes(res, MAX_FULL_EXTRACT_BYTES);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const analysis = analyzeAndParseOcrDictionaryText(text, { maxEntries: 4000 });

  return {
    identifier,
    fileName,
    offsetBytes: 0,
    bytesRead: bytes.byteLength,
    totalBytes,
    nextOffsetBytes: null,
    ...analysis,
  };
}
