export interface NormalizationResult {
  originalText: string;
  normalizedText: string;
  hasArabicQuotes: boolean;
  replacementsCount: number;
  isKurdishSorani: boolean;
  isKurdishKurmanji: boolean;
  isArabicText: boolean;
}

const ARABIC_MARKERS_RE = /[\u0629\u0643\u0649\u064A\u064B-\u0652]/;
const SORANI_SPECIFIC_RE = /[ڕڵۆێەڤ]/;

export class UnicodeNormalizationEngine {
  /**
   * Performs forensic Unicode & Orthographic Normalization for Kurdish/Arabic script documents.
   * Preserves legitimate Arabic quotations verbatim while normalizing Kurdish Sorani text (including inside Kurdish quotes).
   * Preserves BiDi marks (LRM/RLM) and ZWJ/ZWNJ joiners.
   */
  public static normalizeText(text: string, forceQuotation = false): NormalizationResult {
    if (!text) {
      return {
        originalText: '',
        normalizedText: '',
        hasArabicQuotes: false,
        replacementsCount: 0,
        isKurdishSorani: false,
        isKurdishKurmanji: false,
        isArabicText: false,
      };
    }

    const originalText = text;
    let replacements = 0;
    let hasArabicQuotes = forceQuotation;

    // Split text into quoted («...» or "...") and non-quoted segments
    const quoteRegex = /(«[^»]+»|"[^"]+")/g;
    const parts = text.split(quoteRegex);

    const processedParts = parts.map((part) => {
      const isQuoted =
        (part.startsWith('«') && part.endsWith('»')) ||
        (part.startsWith('"') && part.endsWith('"'));

      // Only skip normalization inside quotes when the quote is actually Arabic (or forceQuotation is true)
      if (isQuoted) {
        const isGenuineArabicQuote =
          ARABIC_MARKERS_RE.test(part) && !SORANI_SPECIFIC_RE.test(part);
        if (forceQuotation || isGenuineArabicQuote) {
          hasArabicQuotes = true;
          return part;
        }
      }

      // Perform Kurdish Sorani normalization
      let cleaned = part.normalize('NFC');

      // 1. Strip tatweel / kashida (\u0640) outside preserved Arabic quotes
      const tatweelMatches = (cleaned.match(/\u0640/g) || []).length;
      if (tatweelMatches > 0) {
        cleaned = cleaned.replace(/\u0640/g, '');
        replacements += tatweelMatches;
      }

      // 2. Arabic Kaf (ك \u0643) -> Kurdish Keheh (ک \u06A9)
      const kafMatches = (cleaned.match(/\u0643/g) || []).length;
      if (kafMatches > 0) {
        cleaned = cleaned.replace(/\u0643/g, '\u06A9');
        replacements += kafMatches;
      }

      // 3. Arabic Yeh (ي \u064A) or Alef Maksura (ى \u0649) -> Farsi/Kurdish Yeh (ی \u06CC)
      const yehMatches = (cleaned.match(/[\u064A\u0649]/g) || []).length;
      if (yehMatches > 0) {
        cleaned = cleaned.replace(/[\u064A\u0649]/g, '\u06CC');
        replacements += yehMatches;
      }

      // 4. Teh Marbuta (ة \u0629) -> Ae (ە \u06D5)
      const tehMatches = (cleaned.match(/\u0629/g) || []).length;
      if (tehMatches > 0) {
        cleaned = cleaned.replace(/\u0629/g, '\u06D5');
        replacements += tehMatches;
      }

      return cleaned;
    });

    let normalized = processedParts.join('');

    // Strip zero-width space (\u200B) and BOM (\uFEFF) only; preserve LRM (\u200E), RLM (\u200F), ZWNJ (\u200C), ZWJ (\u200D)
    normalized = normalized.replace(/[\u200B\uFEFF]/g, '');

    const isKurdishSorani =
      /[ڕڵۆێڤ]/.test(normalized) || /\u06D5/.test(originalText);
    const isKurdishKurmanji = /[âêîûçş]/i.test(normalized);
    const isArabicText = ARABIC_MARKERS_RE.test(originalText) && !isKurdishSorani;

    return {
      originalText,
      normalizedText: normalized,
      hasArabicQuotes,
      replacementsCount: replacements,
      isKurdishSorani,
      isKurdishKurmanji,
      isArabicText,
    };
  }

  public static cleanKurdishOrthography(text: string): string {
    return this.normalizeText(text).normalizedText;
  }
}
