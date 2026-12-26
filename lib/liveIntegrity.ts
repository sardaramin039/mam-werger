const DIGIT_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

export interface LiveIntegritySummary {
  missingNumbers: string[];
  missingCitations: string[];
  missingUrls: string[];
  arabicCharIssues: number;
  hasChecks: boolean;
  isClean: boolean;
}

function normalizeDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (ch) => DIGIT_MAP[ch] ?? ch);
}

function extractNumbers(text: string): string[] {
  const matches =
    text.match(/[%٪]?\s*[0-9٠-٩۰-۹]+(?:[.,٬،٫][0-9٠-٩۰-۹]+)*(?:\s*[%٪])?/g) ?? [];
  return matches.map((value) => {
    const hasPercent = /[%٪]/.test(value);
    const cleaned = normalizeDigits(value)
      .replace(/[٬،]/g, '')
      .replace(/\s+/g, '')
      .replace(/,/g, '')
      .replace(/[%٪]/g, '');
    return hasPercent ? `${cleaned}%` : cleaned;
  });
}

function extractCitations(text: string): string[] {
  return normalizeDigits(text).match(/\[\d+(?:\s*[-–,]\s*\d+)*\]/g) ?? [];
}

function extractUrls(text: string): string[] {
  return (text.match(/https?:\/\/[^\s)>\]]+|www\.[^\s)>\]]+/g) ?? []).map((u) =>
    u.replace(/[.,;:!?]+$/, '')
  );
}

function diffMultiset(source: string[], target: string[], limit = 10): string[] {
  if (source.length === 0) return [];
  const counts = new Map<string, number>();
  for (const item of target) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  const missing: string[] = [];
  for (const item of source) {
    const remaining = counts.get(item) ?? 0;
    if (remaining > 0) {
      counts.set(item, remaining - 1);
    } else if (!missing.includes(item)) {
      missing.push(item);
      if (missing.length >= limit) break;
    }
  }
  return missing;
}

export function countArabicKurdishIssues(text: string): number {
  if (!text) return 0;
  return (text.match(/[\u0643\u064A\u0649]/g) ?? []).length;
}

/**
 * Fast, deterministic code-level integrity audit comparing source vs translated output
 * without any extra LLM calls.
 */
export function computeLiveIntegrity(
  sourceText: string | undefined,
  translatedText: string,
  checkKurdishOrthography = true
): LiveIntegritySummary {
  const arabicCharIssues = checkKurdishOrthography ? countArabicKurdishIssues(translatedText) : 0;
  if (!sourceText?.trim() || !translatedText?.trim()) {
    return {
      missingNumbers: [],
      missingCitations: [],
      missingUrls: [],
      arabicCharIssues,
      hasChecks: arabicCharIssues > 0,
      isClean: arabicCharIssues === 0,
    };
  }

  const srcNums = extractNumbers(sourceText).filter((n) => n.length >= 2 || n.includes('%'));
  const tgtNums = extractNumbers(translatedText);
  const srcCits = extractCitations(sourceText);
  const tgtCits = extractCitations(translatedText);
  const srcUrls = extractUrls(sourceText);
  const tgtUrls = extractUrls(translatedText);

  const missingNumbers = diffMultiset(srcNums, tgtNums);
  const missingCitations = diffMultiset(srcCits, tgtCits);
  const missingUrls = diffMultiset(srcUrls, tgtUrls);

  const hasChecks =
    srcNums.length > 0 || srcCits.length > 0 || srcUrls.length > 0 || arabicCharIssues > 0;
  const isClean =
    missingNumbers.length === 0 &&
    missingCitations.length === 0 &&
    missingUrls.length === 0 &&
    arabicCharIssues === 0;

  return {
    missingNumbers,
    missingCitations,
    missingUrls,
    arabicCharIssues,
    hasChecks,
    isClean,
  };
}

/**
 * Detects both SRT (.srt, comma ms) and WebVTT (.vtt, dot ms or WEBVTT header).
 */
export function detectSubtitleFormat(text: string): 'srt' | 'vtt' | null {
  const trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return null;
  if (
    /^WEBVTT(?:\s|$)/m.test(trimmed) ||
    /\d{2}:\d{2}(?::\d{2})?\.\d{3}\s+-->\s+\d{2}:\d{2}(?::\d{2})?\.\d{3}/.test(trimmed)
  ) {
    return 'vtt';
  }
  if (/^\d+\s*\n\s*\d{2}:\d{2}:\d{2},\d{3}\s+-->\s+\d{2}:\d{2}:\d{2},\d{3}/m.test(trimmed)) {
    return 'srt';
  }
  return null;
}

/**
 * Neutralizes spreadsheet formula prefixes (=, +, -, @, tab, CR) and quotes CSV cells.
 */
export function escapeCsvCell(raw: string): string {
  const str = String(raw ?? '');
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Builds an Excel-compatible UTF-8 BOM CSV from plain text, markdown tables, or TSV.
 */
export function buildSafeCsvExport(content: string, sourceContent?: string): string {
  const BOM = '\uFEFF';
  const normalized = String(content || '').replace(/\r\n/g, '\n').trim();
  const lines = normalized.split('\n').filter((l) => l.trim().length > 0);

  // Markdown pipe table detection
  const pipeLines = lines.filter((l) => l.trim().startsWith('|') && l.trim().endsWith('|'));
  if (pipeLines.length >= 2) {
    const rows = pipeLines
      .filter((l) => !/^\|[\s:|\-]+\|$/.test(l.trim()))
      .map((l) =>
        l
          .trim()
          .slice(1, -1)
          .split('|')
          .map((cell) => escapeCsvCell(cell.trim()))
          .join(',')
      );
    if (rows.length > 0) {
      return `${BOM}${rows.join('\r\n')}`;
    }
  }

  // TSV detection
  if (lines.length >= 2 && lines.every((l) => l.includes('\t'))) {
    const rows = lines.map((l) =>
      l
        .split('\t')
        .map((cell) => escapeCsvCell(cell.trim()))
        .join(',')
    );
    return `${BOM}${rows.join('\r\n')}`;
  }

  // Bilingual paragraph pairs or single-column text
  const tgtParas = normalized.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (sourceContent?.trim()) {
    const srcParas = sourceContent
      .replace(/\r\n/g, '\n')
      .trim()
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const maxLen = Math.max(srcParas.length, tgtParas.length);
    const rows = ['segment,source_text,translated_text'];
    for (let i = 0; i < maxLen; i++) {
      rows.push(`${i + 1},${escapeCsvCell(srcParas[i] ?? '')},${escapeCsvCell(tgtParas[i] ?? '')}`);
    }
    return `${BOM}${rows.join('\r\n')}`;
  }

  const rows = ['segment,translated_text'];
  tgtParas.forEach((p, idx) => {
    rows.push(`${idx + 1},${escapeCsvCell(p)}`);
  });
  return `${BOM}${rows.join('\r\n')}`;
}

/**
 * Generates clean bilingual Markdown pairing source and translated paragraphs.
 */
export function buildBilingualMarkdown(
  sourceContent: string,
  translatedContent: string,
  options?: { sourceLang?: string; targetLang?: string; title?: string }
): string {
  const srcParas = String(sourceContent || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const tgtParas = String(translatedContent || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const header = [
    `# ${options?.title || 'MAM WERGÊR — وەرگێڕانی دووزمانە'}`,
    options?.sourceLang || options?.targetLang
      ? `> ${options?.sourceLang || 'Auto'} → ${options?.targetLang || 'Kurdish'}`
      : '',
    '---',
  ]
    .filter(Boolean)
    .join('\n\n');

  const maxLen = Math.max(srcParas.length, tgtParas.length);
  const sections: string[] = [];
  for (let i = 0; i < maxLen; i++) {
    const parts: string[] = [`## بڕگەی ${i + 1}`];
    if (srcParas[i]) {
      parts.push(`**سەرچاوە:**\n\n> ${srcParas[i].replace(/\n/g, '\n> ')}`);
    }
    if (tgtParas[i]) {
      parts.push(`**وەرگێڕان:**\n\n${tgtParas[i]}`);
    }
    sections.push(parts.join('\n\n'));
  }

  return `${header}\n\n${sections.join('\n\n---\n\n')}\n`;
}

/**
 * Restricts external metadata URLs strictly to http: or https:.
 */
export function sanitizeExternalUrl(raw: string | undefined | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * Builds an RFC 5987 Content-Disposition header preserving Kurdish/Unicode filenames
 * while also supplying a safe ASCII fallback.
 */
export function buildContentDisposition(fileName: string): string {
  const clean = String(fileName || 'translation.txt')
    .replace(/[\r\n\0"\\;]/g, '_')
    .trim() || 'translation.txt';
  const asciiFallback = clean.replace(/[^\x20-\x7E]/g, '_').replace(/_+/g, '_') || 'translation.txt';
  const utf8Encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

/**
 * Formats seconds into compact Kurdish ETA / duration display.
 */
export function formatEtaKu(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const rounded = Math.ceil(seconds);
  if (rounded < 60) return `~${rounded} چرکە ماوە`;
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return secs > 0 ? `~${mins} خولەک و ${secs} چرکە ماوە` : `~${mins} خولەک ماوە`;
}
