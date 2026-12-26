import { TranslationIssue, TranslationQualityReport } from '../types';

import { TerminologyManager } from './terminologyManager';
import { normalizeForMatch, termAppearsInText } from './glossaryService';

export interface QAUserGlossaryTerm {
  source: string;
  target: string;
  enabled?: boolean;
}

export interface QAInspectOptions {
  userGlossary?: QAUserGlossaryTerm[];
  targetLang?: string;
}

const DIGIT_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9'
};

function normalizeDigits(value: string): string {
  return [...value]
    .map((char) => DIGIT_MAP[char] ?? char)
    .join('');
}

function extractNumberTokens(text: string): string[] {
  const matches = text.match(/[%٪]?\s*[0-9٠-٩۰-۹]+(?:[.,٬،٫][0-9٠-٩۰-۹]+)*(?:\s*[%٪])?/g) ?? [];

  return matches.map((value) => {
    const hasPercent = /[%٪]/.test(value);
    const cleaned = normalizeDigits(value)
      .replace(/[٬،]/g, ',')
      .replace(/\s+/g, '')
      .replace(/,/g, '')
      .replace(/[%٪]/g, '');
    return hasPercent ? `${cleaned}%` : cleaned;
  });
}

function extractCitationTokens(text: string): string[] {
  // Match bracketed numeric citations strictly ([1], [12]); avoids false positives when author names are transliterated
  return text.match(/\[\d+(?:\s*[-–,]\s*\d+)*\]/g) ?? [];
}

function extractUrlTokens(text: string): string[] {
  return text.match(/https?:\/\/[^\s)]+|www\.[^\s)]+/g) ?? [];
}

function extractMathTokens(text: string): string[] {
  return text.match(/\$\$.*?\$\$|\$.*?\$/g) ?? [];
}

function extractFootnoteTokens(text: string): string[] {
  return text.match(/\[\^[^\]]+\]/g) ?? [];
}

function sameMultiset(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;

  const leftSorted = [...left].sort();
  const rightSorted = [...right].sort();

  return leftSorted.every((value, index) => value === rightSorted[index]);
}

function countChar(text: string, char: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === char) count++;
  }
  return count;
}

export class TranslationQAEngine {
  public static inspectTranslation(
    sourceText: string,
    translatedText: string,
    options?: QAInspectOptions
  ): TranslationQualityReport {
    const issues: TranslationIssue[] = [];

    if (!sourceText?.trim() || !translatedText?.trim()) {
      return {
        overallScore: 0,
        accuracyScore: 0,
        completenessScore: 0,
        terminologyScore: 100,
        grammarScore: 0,
        formattingScore: 100,
        issues: [{
          type: 'omission',
          severity: 'high',
          message: 'دەقی سەرچاوە یان وەرگێڕان بەتاڵە.',
          suggestion: 'هەردوو دەقەکە پێش export پشکنە.'
        }]
      };
    }

    // 1. Exact number preservation, including Arabic/Kurdish digits and percentages.
    const sourceNumbers = extractNumberTokens(sourceText);
    const targetNumbers = extractNumberTokens(translatedText);

    if (!sameMultiset(sourceNumbers, targetNumbers)) {
      issues.push({
        type: 'number_mismatch',
        severity: 'high',
        message: `ژمارەکان لە وەرگێڕاندا بە تەواوی نەپارێزراون. سەرچاوە: [${sourceNumbers.join(', ')}]؛ وەرگێڕان: [${targetNumbers.join(', ')}].`,
        suggestion: 'بەهای ژمارە، ساڵ، ڕێژە و unit ـەکان بەراورد و چاک بکە.'
      });
    }

    // 2. Exact numeric citation preservation ([1], [2-4]).
    const sourceCitations = extractCitationTokens(sourceText);
    const targetCitations = extractCitationTokens(translatedText);

    if (!sameMultiset(sourceCitations, targetCitations)) {
      issues.push({
        type: 'citation_altered',
        severity: 'high',
        message: `Citation ـەکان یەکسان نین. سەرچاوە: [${sourceCitations.join(', ')}]؛ وەرگێڕان: [${targetCitations.join(', ')}].`,
        suggestion: 'ژمارەی citation، ناوی نووسەر و ساڵی بڵاوکردنەوە مەگۆڕە.'
      });
    }

    // 2.1 URL/Link preservation
    const sourceUrls = extractUrlTokens(sourceText);
    const targetUrls = extractUrlTokens(translatedText);
    if (!sameMultiset(sourceUrls, targetUrls)) {
      issues.push({
        type: 'formatting',
        severity: 'high',
        message: `بەستەرەکان (URL/Links) لەدەستچوون یان گۆڕاون. سەرچاوە: [${sourceUrls.join(', ')}].`,
        suggestion: 'هەموو بەستەرەکان بە هەمان شێوەی خۆیان بپارێزە.'
      });
    }

    // 2.2 Math Equation preservation
    const sourceMath = extractMathTokens(sourceText);
    const targetMath = extractMathTokens(translatedText);
    if (!sameMultiset(sourceMath, targetMath)) {
      issues.push({
        type: 'formatting',
        severity: 'high',
        message: `هاوکێشە بیرکارییەکان لەدەستچوون یان گۆڕاون.`,
        suggestion: 'هێما بیرکارییەکان ($...$) و ($$...$$) بەبێ وەرگێڕان بپارێزە.'
      });
    }

    // 2.3 Footnote Marker preservation
    const sourceFootnotes = extractFootnoteTokens(sourceText);
    const targetFootnotes = extractFootnoteTokens(translatedText);
    if (!sameMultiset(sourceFootnotes, targetFootnotes)) {
      issues.push({
        type: 'formatting',
        severity: 'high',
        message: `هێماکانی پەراوێز (Footnotes) گۆڕاون یان سڕاونەتەوە.`,
        suggestion: 'هێماکانی وەک [^1] بە دروستی لە وەرگێڕانەکەدا دابنێ.'
      });
    }

    // 2.4 Terminology Consistency Validation (real user glossary preferred, legacy fallback supported)
    let terminologyMisses = 0;
    const normTranslated = normalizeForMatch(translatedText);

    if (options?.userGlossary && options.userGlossary.length > 0) {
      const activeUserTerms = options.userGlossary.filter(
        (t) => t.enabled !== false && t.source.trim() && t.target.trim()
      );
      for (const term of activeUserTerms) {
        if (termAppearsInText(sourceText, term.source)) {
          const normTarget = normalizeForMatch(term.target);
          if (normTarget && !normTranslated.includes(normTarget)) {
            terminologyMisses++;
            issues.push({
              type: 'terminology',
              severity: 'high',
              message: `زاراوەی قفڵکراو بەکارنەهاتووە. دەبێت "${term.source}" بە "${term.target}" وەربگێڕدرێت.`,
              suggestion: `زاراوەکە بۆ "${term.target}" بگۆڕە بۆ پاراستنی یەکگرتوویی.`
            });
          }
        }
      }
    } else {
      const requiredTerms = TerminologyManager.getMatchingTerms(sourceText);
      for (const term of requiredTerms) {
        if (!translatedText.includes(term.targetTerm)) {
          terminologyMisses++;
          issues.push({
            type: 'terminology',
            severity: 'high',
            message: `زاراوەی ئەکادیمی پێویست بەکارنەهاتووە. دەبێت وشەی "${term.sourceTerm}" بە "${term.targetTerm}" وەربگێڕدرێت.`,
            suggestion: `زاراوە ئەکادیمییەکە بۆ "${term.targetTerm}" بگۆڕە بۆ پاراستنی یەکگرتوویی.`
          });
        }
      }
    }

    // 2.5 Real orthography, punctuation & artifact checks (replaces hardcoded grammarScore: 95)
    let grammarPenalty = 0;

    if (/<<<(?:SEG|END|CUE)_\d+>>>|\[\/?PREVIOUS CONTEXT\]/.test(translatedText)) {
      grammarPenalty += 25;
      issues.push({
        type: 'formatting',
        severity: 'high',
        message: 'هێمای ناوخۆیی (Marker) لە ئەنجامی وەرگێڕانەکەدا ماوەتەوە.',
        suggestion: 'ئەو بڕگەیە پاک بکەرەوە یان دووبارە وەریبگێڕە.'
      });
    }

    const isKurdishTarget =
      !options?.targetLang || /kurd|کوردی|sorani|سۆرانی/i.test(options.targetLang);
    if (isKurdishTarget) {
      const arabicVariantMatches = translatedText.match(/[\u0643\u064A\u0649]/g) ?? [];
      if (arabicVariantMatches.length > 0) {
        const deduction = Math.min(25, 5 + arabicVariantMatches.length * 2);
        grammarPenalty += deduction;
        issues.push({
          type: 'grammar',
          severity: arabicVariantMatches.length >= 5 ? 'medium' : 'low',
          message: `${arabicVariantMatches.length} پیتی عەرەبی (ك/ي/ى) لە دەقی کوردی سۆرانیدا دۆزرایەوە.`,
          suggestion: 'دوگمەی ڕاستکردنەوەی ڕێنووسی کوردی (ک/ی) بەکاربهێنە.'
        });
      }
    }

    const parenDiff = Math.abs(countChar(translatedText, '(') - countChar(translatedText, ')'));
    const bracketDiff = Math.abs(countChar(translatedText, '[') - countChar(translatedText, ']'));
    if (parenDiff >= 2 || bracketDiff >= 2) {
      grammarPenalty += 10;
      issues.push({
        type: 'grammar',
        severity: 'medium',
        message: 'کەوانەکان () یان [] لە وەرگێڕانەکەدا هاوسەنگ نین.',
        suggestion: 'کەوانە کراوە و داخراوەکان بپشکنە.'
      });
    }

    if (/[،,؟?]{2,}|(?<!\.)\.{2}(?!\.)/.test(translatedText)) {
      grammarPenalty += 5;
      issues.push({
        type: 'grammar',
        severity: 'low',
        message: 'نیشانەی خاڵبەندیی دووبارە (وەک ،، یان ؟؟) لە دەقەکەدا هەیە.',
        suggestion: 'خاڵبەندییە زیادەکان لاببە.'
      });
    }

    // 3. Basic omission/addition signal.
    const lengthRatio = translatedText.length / Math.max(sourceText.length, 1);
    if (lengthRatio < 0.4 && sourceText.length > 100) {
      issues.push({
        type: 'omission',
        severity: 'high',
        message: 'گومانی فەرامۆشکردنی بەشێک لە دەقی سەرچاوە هەیە.',
        suggestion: 'segment ـەکە دووبارە وەرگێڕە و بە source بەراوردی بکە.'
      });
    } else if (lengthRatio > 2.5 && sourceText.length > 100) {
      issues.push({
        type: 'addition',
        severity: 'medium',
        message: 'گومانی زیادکردنی ناوەڕۆکی ناپێویست هەیە.',
        suggestion: 'وەرگێڕانەکە لە ڕووی زیادەنووسی و تێبینییە ناپێویستەکان بپشکنە.'
      });
    }

    const penalty = issues.reduce((total, issue) => {
      if (issue.severity === 'high') return total + 20;
      if (issue.severity === 'medium') return total + 10;
      return total + 5;
    }, 0);

    const accuracyScore = Math.max(0, 100 - penalty);
    const completenessScore = issues.some((issue) => issue.type === 'omission') ? 65 : 100;
    const terminologyScore = Math.max(0, 100 - terminologyMisses * 20);
    const grammarScore = Math.max(0, 100 - grammarPenalty);
    const formattingScore = issues.some((issue) => issue.type === 'formatting') ? 75 : 100;
    const overallScore = Math.round(
      accuracyScore * 0.4 +
        completenessScore * 0.2 +
        terminologyScore * 0.15 +
        grammarScore * 0.15 +
        formattingScore * 0.1
    );

    return {
      overallScore,
      accuracyScore,
      completenessScore,
      terminologyScore,
      grammarScore,
      formattingScore,
      issues
    };
  }
}
