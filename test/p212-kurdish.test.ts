import { describe, it, expect } from 'vitest';
import { KurdishLanguageEngine } from '../services/kurdishEngine';
import { UnicodeNormalizationEngine } from '../services/unicodeNormalizationEngine';

describe('P212: Kurdish Language & Unicode Normalization Engine', () => {
  it('normalizes Arabic Kaf, Yeh, Alef Maksura, Teh Marbuta, and Tatweel into standard Sorani', () => {
    const input = 'تێكستى بێ كێشە كوردى ـ ة';
    const normalized = KurdishLanguageEngine.normalizeKurdishText(input);

    expect(normalized).not.toContain('\u0643'); // ك
    expect(normalized).not.toContain('\u064A'); // ي
    expect(normalized).not.toContain('\u0649'); // ى
    expect(normalized).not.toContain('\u0629'); // ة
    expect(normalized).not.toContain('\u0640'); // tatweel
    expect(normalized).toContain('ک');
    expect(normalized).toContain('ی');
    expect(normalized).toContain('ە');
  });

  it('preserves ZWNJ, ZWJ, LRM, and RLM directional/joiner marks while stripping BOM/ZWSP', () => {
    const input = '\uFEFF\u200Bکوردی\u200Cسۆرانی\u200D \u200E2026\u200F';
    const result = UnicodeNormalizationEngine.normalizeText(input);

    expect(result.normalizedText).not.toContain('\uFEFF');
    expect(result.normalizedText).not.toContain('\u200B');
    expect(result.normalizedText).toContain('\u200C');
    expect(result.normalizedText).toContain('\u200D');
    expect(result.normalizedText).toContain('\u200E');
    expect(result.normalizedText).toContain('\u200F');
  });

  it('preserves genuine Arabic quotations verbatim while normalizing Kurdish quotes', () => {
    const mixed = 'لە دەقەکەدا «كِتَابُ الْعِلْمِ» هاتووە و هەروەها "ڕێگای كوردستانى ئازاد" نووسراوە';
    const result = UnicodeNormalizationEngine.normalizeText(mixed);

    expect(result.hasArabicQuotes).toBe(true);
    expect(result.normalizedText).toContain('«كِتَابُ الْعِلْمِ»');
    expect(result.normalizedText).toContain('"ڕێگای کوردستانی ئازاد"');
  });

  it('distinguishes Sorani, Kurmanji (excluding Turkish ğ), and Arabic script flags accurately', () => {
    const sorani = UnicodeNormalizationEngine.normalizeText('ڕێنووسی کوردی سۆرانی لە هەولێر');
    expect(sorani.isKurdishSorani).toBe(true);
    expect(sorani.isArabicText).toBe(false);

    const kurmanji = UnicodeNormalizationEngine.normalizeText('Zimanê kurdî pir şêrîn e');
    expect(kurmanji.isKurdishKurmanji).toBe(true);

    const turkishOnly = UnicodeNormalizationEngine.normalizeText('dağ');
    expect(turkishOnly.isKurdishKurmanji).toBe(false);

    const arabic = UnicodeNormalizationEngine.normalizeText('العلم نور في كل مكان');
    expect(arabic.isArabicText).toBe(true);
    expect(arabic.isKurdishSorani).toBe(false);
  });
});
