/**
 * Deterministic Kurdish (Central / Sorani) orthography post-processor.
 * Safely normalizes leaked Arabic/Persian presentation characters and spacing
 * while strictly preserving code blocks, URLs, DOIs, masked tokens, and
 * explicit sacred/Arabic quotations.
 */

export interface KurdishPostProcessOptions {
  targetLang?: string;
  /** Preserve Arabic text inside explicit Qur'anic brackets ﴿...﴾ or fenced quotes */
  preserveArabicBrackets?: boolean;
}

export interface KurdishPostProcessResult {
  text: string;
  changesApplied: number;
}

const KURDISH_SORANI_RE = /kurd|کوردی|sorani|سۆرانی/i;
const KURMANJI_RE = /kurmanji|کورمانجی|northern kurdish/i;

export function isKurdishSoraniTarget(targetLang?: string): boolean {
  if (!targetLang) return true;
  if (KURMANJI_RE.test(targetLang) && !/sorani|سۆرانی/i.test(targetLang)) {
    return false;
  }
  return KURDISH_SORANI_RE.test(targetLang);
}

/**
 * Splits text into protected (verbatim) segments and normalizable prose segments.
 * Protects: fenced code, inline code, URLs, DOIs, LaTeX math, mask tokens ⟦...⟧,
 * segment/cue markers <<<...>>>, and Qur'anic ornate parentheses ﴿...﴾.
 */
const PROTECTED_SEGMENT_RE =
  /(```[\s\S]*?```|`[^`\n]+`|⟦[A-Z_]+_\d+⟧|<<<[A-Z_]+_\d+>>>|\$\$[\s\S]*?\$\$|\$[^$\n]+\$|﴿[\s\S]*?﴾|https?:\/\/[^\s)>"']+|10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/g;

function normalizeKurdishProseSegment(segment: string): { text: string; changes: number } {
  let out = segment;
  let changes = 0;

  const apply = (pattern: RegExp, replacement: string) => {
    const next = out.replace(pattern, replacement);
    if (next !== out) {
      changes += 1;
      out = next;
    }
  };

  // 1. Arabic/Persian Kaf & Yeh variants -> standard Kurdish Sorani
  apply(/\u0643/g, "ک"); // ك -> ک
  apply(/\u06AA/g, "ک"); // ک swash -> ک
  apply(/\u064A/g, "ی"); // ي -> ی
  apply(/\u0649/g, "ی"); // ى -> ی
  apply(/\u06D2/g, "ێ"); // ے -> ێ
  apply(/\u06D0/g, "ێ"); // ې -> ێ

  // 2. Doachashmee heh (ھ) & Urdu/Persian heh leaks -> standard Kurdish Sorani
  // Keep standalone Kurdish هـ / ه properly while unifying non-Sorani presentation glyphs.
  apply(/\u06BE/g, "ه"); // ھ -> ه
  apply(/\u06C1/g, "ه"); // ہ -> ه
  apply(/[\u06C0\u06C2\u06C3]/g, "ە"); // ۀ ۂ ۃ -> ە
  apply(/\u0647\u200C\u06CC/g, "ەی"); // Persian ه‌ی izafe -> Sorani ەی

  // 3. Arabic tatweel/kashida padding removed unless inside decorative headers
  apply(/\u0640{1,}/g, "");

  // 4. Clean excessive ZWNJ stacking and stray spaces before ZWNJ
  apply(/\u200C{2,}/g, "\u200C");
  apply(/[ \t]+\u200C/g, "\u200C");
  apply(/\u200C[ \t]+/g, " ");

  // 5. Collapse repeated inline spaces between words (preserve newlines & leading Markdown indentation)
  apply(/(?<=\S)[^\S\r\n]{2,}(?=\S)/g, " ");

  // 6. Remove stray space before Kurdish/Arabic punctuation (، ؛ ؟ ! .)
  apply(/([^\S\r\n]+)([،؛؟!])/g, "$2");

  // 7. Standardize comma/semicolon/question mark when attached to Kurdish script (incl. EOL/closing quotes)
  apply(/([\u0600-\u06FF])\s*,(?=\s|$|[)"»\]])/g, "$1،");
  apply(/([\u0600-\u06FF])\s*;(?=\s|$|[)"»\]])/g, "$1؛");
  apply(/([\u0600-\u06FF])\s*\?/g, "$1؟");

  // 8. Trim trailing spaces before newlines
  apply(/[^\S\r\n]+\n/g, "\n");

  return { text: out, changes };
}

/**
 * Normalizes Central Kurdish (Sorani) text deterministically and idempotently.
 * Returns original text unchanged for non-Sorani targets.
 */
export function postProcessKurdishSorani(
  text: string,
  options: KurdishPostProcessOptions = {}
): KurdishPostProcessResult {
  if (!text || !isKurdishSoraniTarget(options.targetLang)) {
    return { text, changesApplied: 0 };
  }

  const preserveArabicBrackets = options.preserveArabicBrackets !== false;
  if (!preserveArabicBrackets) {
    const res = normalizeKurdishProseSegment(text);
    return { text: res.text, changesApplied: res.changes };
  }

  let totalChanges = 0;
  const parts = text.split(PROTECTED_SEGMENT_RE);
  const rebuilt = parts
    .map((part, idx) => {
      // Odd indices are exact regex captures (protected verbatim tokens)
      if (idx % 2 === 1) return part;
      const res = normalizeKurdishProseSegment(part);
      totalChanges += res.changes;
      return res.text;
    })
    .join("");

  return { text: rebuilt, changesApplied: totalChanges };
}

/**
 * Counts remaining non-Sorani Arabic presentation chars (ك، ي، ى، ھ) outside protected segments.
 */
export function countSoraniOrthographyLeaks(text: string): number {
  if (!text) return 0;
  const parts = text.split(PROTECTED_SEGMENT_RE);
  let leaks = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const matches = parts[i].match(/[\u0643\u06AA\u064A\u0649\u06BE\u06C0\u06C1\u06C2\u06C3]/g);
    if (matches) leaks += matches.length;
  }
  return leaks;
}
