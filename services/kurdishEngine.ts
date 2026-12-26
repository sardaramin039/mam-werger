import { KurdishDialect } from '../types';
import { UnicodeNormalizationEngine } from './unicodeNormalizationEngine';

export class KurdishLanguageEngine {
  /**
   * Performs context-aware orthographic normalization for Kurdish text.
   * Standardizes Arabic variants (ك -> ک, ي -> ی, ى -> ی) without corrupting quotes or distinct symbols.
   */
  public static normalizeKurdishText(text: string): string {
    if (!text) return '';
    return UnicodeNormalizationEngine.cleanKurdishOrthography(text);
  }

  /**
   * Returns specific linguistic prompt constraints based on the chosen dialect.
   */
  public static getDialectInstructions(dialect: KurdishDialect): string {
    switch (dialect) {
      case KurdishDialect.SORANI:
        return "Use Standard Kurdish Sorani orthography (سۆرانی پێوەر), respecting Kurdish letters (ڕ, ڵ, ێ, ۆ, ڤ).";
      case KurdishDialect.KURMANJI:
        return "Use Standard Kurdish Kurmanji orthography in Latin script (Ç, Ş, Ê, Î, Û), maintaining authentic Northern Kurdish vocabulary.";
      case KurdishDialect.BADINI:
        return "Use Badini Kurdish dialect conventions (شێوەزاری بادینی) preserving local terminology and phonetic alignment.";
      case KurdishDialect.HEWLERI:
        return "Maintain Hewleri dialect stylistic nuances while adhering to standard Kurdish Sorani grammar.";
      case KurdishDialect.MUKRYANI:
        return "Reflect Mukryani dialect literary phrasing and vocabulary where appropriate.";
      default:
        return "Use standard Kurdish Sorani literary orthography.";
    }
  }

  /**
   * Detects if the text contains mixed Kurdish-Arabic-English script issues.
   */
  public static validateKurdishOrthography(text: string): { isValid: boolean; issues: string[] } {
    const issues: string[] = [];
    if (!text) return { isValid: true, issues };

    if (/ك/.test(text)) {
      issues.push("دەقەکە پیتی (ك)ی عەرەبی تێدایە، دەبێت بگۆڕدرێت بۆ (ک)ی کوردی.");
    }
    if (/ي|ى/.test(text)) {
      issues.push("دەقەکە پیتی (ي) یان (ى)ی عەرەبی تێدایە، دەبێت بگۆڕدرێت بۆ (ی)ی کوردی.");
    }

    return {
      isValid: issues.length === 0,
      issues
    };
  }
}

export class KurdishEngine {
  public static normalizeOrthography(text: string): string {
    return KurdishLanguageEngine.normalizeKurdishText(text);
  }
}

