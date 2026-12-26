/**
 * Deterministic immutable-token masking & restoration.
 * Masks URLs, DOIs, ISBNs, fenced/inline code, LaTeX math, numeric bracket
 * citations ([1], [1-3], [1, 2]), and segment/cue markers before calling the LLM,
 * then restores them verbatim and reports any missing tokens.
 */

export type TokenCategory = "CODE" | "MATH" | "URL" | "DOI" | "ISBN" | "CIT";

export interface MaskedToken {
  placeholder: string;
  original: string;
  category: TokenCategory;
}

export interface MaskResult {
  maskedText: string;
  tokens: MaskedToken[];
}

export interface UnmaskResult {
  text: string;
  restoredCount: number;
  missingTokens: MaskedToken[];
}

const FENCED_CODE_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`\n]+`/g;
const DISPLAY_MATH_RE = /\$\$[\s\S]*?\$\$/g;
const INLINE_MATH_RE = /(?<!\\)\$(?!\s)(?:\\.|[^$\\\n]){1,200}(?<!\s)\$/g;
const URL_RE = /https?:\/\/[^\s)>"'\]⟧]+/g;
const DOI_RE = /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g;
const ISBN_RE = /\bISBN(?:-1[03])?:?\s*(?:97[89][-\s]?)?\d{1,5}[-\s]?\d{1,7}[-\s]?\d{1,7}[-\s]?[\dX]\b/gi;
const CITATION_RE = /\[\d{1,4}(?:\s*[-–,]\s*\d{1,4})*\]/g;

function normalizePlaceholderForLooseMatch(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, "")
    .toUpperCase();
}

export function maskImmutableTokens(sourceText: string): MaskResult {
  if (!sourceText) return { maskedText: "", tokens: [] };

  const tokens: MaskedToken[] = [];
  let text = sourceText;

  const replaceWithMask = (regex: RegExp, category: TokenCategory) => {
    text = text.replace(regex, (match) => {
      // Avoid double-masking an already generated placeholder
      if (match.startsWith("⟦") && match.endsWith("⟧")) return match;
      const placeholder = `⟦${category}_${tokens.length}⟧`;
      tokens.push({ placeholder, original: match, category });
      return placeholder;
    });
  };

  // Strict ordering: outer/multi-line blocks first, then structured identifiers, then short citations
  replaceWithMask(FENCED_CODE_RE, "CODE");
  replaceWithMask(DISPLAY_MATH_RE, "MATH");
  replaceWithMask(INLINE_CODE_RE, "CODE");
  replaceWithMask(INLINE_MATH_RE, "MATH");
  replaceWithMask(URL_RE, "URL");
  replaceWithMask(DOI_RE, "DOI");
  replaceWithMask(ISBN_RE, "ISBN");
  replaceWithMask(CITATION_RE, "CIT");

  return { maskedText: text, tokens };
}

/**
 * Restores masked placeholders verbatim into translated output.
 * Handles minor LLM spacing/bracket mutations (e.g., `[CIT_0]` or `⟦ CIT_0 ⟧` or Arabic digits)
 * cleanly without inventing missing content.
 */
export function unmaskImmutableTokens(
  translatedText: string,
  tokens: MaskedToken[]
): UnmaskResult {
  if (!translatedText || tokens.length === 0) {
    return {
      text: translatedText || "",
      restoredCount: 0,
      missingTokens: translatedText ? [] : [...tokens],
    };
  }

  let output = translatedText;
  let restoredCount = 0;
  const missingTokens: MaskedToken[] = [];

  for (const token of tokens) {
    if (output.includes(token.placeholder)) {
      output = output.split(token.placeholder).join(token.original);
      restoredCount += 1;
      continue;
    }

    // Attempt tolerant recovery for whitespace/digit/bracket drift around exact token key
    const keyMatch = token.placeholder.match(/^⟦([A-Z]+)_(\d+)⟧$/);
    if (keyMatch) {
      const [, cat, num] = keyMatch;
      const fuzzyRe = new RegExp(
        `[⟦\\[\\(]\\s*${cat}\\s*[_-]\\s*${num}\\s*[⟧\\]\\)]`,
        "gi"
      );
      if (fuzzyRe.test(output)) {
        output = output.replace(fuzzyRe, () => token.original);
        restoredCount += 1;
        continue;
      }

      // Check Arabic/Persian digit variant inside placeholder
      const normalizedOut = normalizePlaceholderForLooseMatch(output);
      if (normalizedOut.includes(`⟦${cat}_${num}⟧`)) {
        const digitPattern = num
          .split("")
          .map((d) => {
            const n = Number(d);
            return `[${d}${String.fromCharCode(0x0660 + n)}${String.fromCharCode(0x06f0 + n)}]`;
          })
          .join("");
        const arabicDigitRe = new RegExp(`⟦\\s*${cat}\\s*_\\s*${digitPattern}\\s*⟧`, "gi");
        if (arabicDigitRe.test(output)) {
          output = output.replace(arabicDigitRe, () => token.original);
          restoredCount += 1;
          continue;
        }
      }
    }

    // If the model already emitted the original token verbatim (e.g., bypassed masking), count as intact
    if (output.includes(token.original)) {
      restoredCount += 1;
      continue;
    }

    missingTokens.push(token);
  }

  return {
    text: output,
    restoredCount,
    missingTokens,
  };
}

/**
 * Generates a concise prompt rule only when at least one immutable token was masked.
 */
export function buildMaskingDirective(tokens: MaskedToken[]): string {
  if (tokens.length === 0) return "";
  return [
    `PROTECTED PLACEHOLDERS (${tokens.length} locked tokens):`,
    `- The source contains immutable placeholders shaped like ⟦CIT_0⟧, ⟦URL_1⟧, ⟦DOI_2⟧, ⟦MATH_3⟧, ⟦ISBN_4⟧, ⟦CODE_5⟧.`,
    `- Copy EVERY placeholder EXACTLY character-for-character into the right grammatical position in your translation.`,
    `- NEVER translate, delete, rename, alter brackets, or split any placeholder.`,
  ].join("\n");
}
