import { describe, it, expect } from 'vitest';
import { inspectPdfPageTextQuality, needsVisionOcr } from '../lib/pdfQuality';
import {
  buildBenchmarkPdfBase64,
  buildRankingsFromResults,
  evaluateKurdishTranslationSample,
  normalizeDigitsToAscii,
  scoreBenchmarkResult,
  type ModelBenchmarkResult,
} from '../server/autoModelOptimizer';

describe('Hybrid PDF Quality & Corruption Detector', () => {
  it('keeps clean Kurdish Sorani and English digital text without OCR', () => {
    const cleanKu = 'ئەمە بەڵگەنامەیەکی زانستی و ئەکادیمییە کە بە شێوەیەکی ڕوون و دروست نووسراوە [1] 2026.';
    expect(inspectPdfPageTextQuality(cleanKu)).toEqual({ needsOcr: false, reason: 'ok' });

    const cleanEn = 'In 2026, approximately 68.4% of archival documents passed verification [1].';
    expect(needsVisionOcr(cleanEn)).toBe(false);
  });

  it('routes empty, replacement-char, PUA-font, and mojibake pages to Vision OCR', () => {
    expect(inspectPdfPageTextQuality('   short   ')).toEqual({ needsOcr: true, reason: 'empty' });
    expect(inspectPdfPageTextQuality('Some text \uFFFD\uFFFD\uFFFD\uFFFD broken encoding in PDF')).toEqual({
      needsOcr: true,
      reason: 'replacement_chars',
    });
    expect(inspectPdfPageTextQuality('Legacy Kurdish \uE001\uE002\uE003\uE004\uE005 font glyphs')).toEqual({
      needsOcr: true,
      reason: 'private_use_glyphs',
    });
    expect(inspectPdfPageTextQuality('Ø§Ù„ÙƒØªØ§Ø¨ Ø§Ù„ÙƒØ¨ÙŠØ± Ã©Ã¨Ãª')).toEqual({
      needsOcr: true,
      reason: 'mojibake',
    });
  });
});

describe('Weekly Auto Model Optimizer', () => {
  it('builds a valid %PDF-1.4 benchmark payload containing test markers', () => {
    const b64 = buildBenchmarkPdfBase64('MAM WERGER 2026 [1] 68.4%');
    const decoded = Buffer.from(b64, 'base64').toString('utf8');
    expect(decoded.startsWith('%PDF-1.4')).toBe(true);
    expect(decoded).toContain('MAM WERGER 2026 [1] 68.4%');
  });

  it('normalizes Eastern Arabic and Persian digits and scores Kurdish Sorani accurately', () => {
    expect(normalizeDigitsToAscii('ساڵی ٢٠٢٦ — ٦٨٫٤٪ [١]')).toBe('ساڵی 2026 — 68.4٪ [1]');

    const clean = evaluateKurdishTranslationSample(
      'لە ساڵی ٢٠٢٦دا، نزیکەی ٦٨.٤٪ی بەڵگەنامە ئەرشیفییەکان پێویستیان بە پشتڕاستکردنەوەی بینایی بوو [١].'
    );
    expect(clean).toEqual({
      numericOk: true,
      citationOk: true,
      kurdishOk: true,
      cleanOutput: true,
    });

    const chatty = evaluateKurdishTranslationSample(
      'لێرەدا وەرگێڕانی دەقەکەت بە کوردی دەخەینە ڕوو: لە ساڵی 2026 نزیکەی 68.4% [1].'
    );
    expect(chatty.cleanOutput).toBe(false);
  });

  it('ranks verified fast/accurate models above slow or failing candidates', () => {
    const makeResult = (
      partial: Partial<ModelBenchmarkResult> & { model: string }
    ): ModelBenchmarkResult => {
      const base = {
        available: true,
        pdfSupported: true,
        pdfMs: 1200,
        pdfExact: true,
        visionSupported: true,
        visionMs: 1200,
        translateSupported: true,
        translateMs: 1200,
        translateNumericOk: true,
        translateCitationOk: true,
        translateKurdishOk: true,
        translateCleanOutput: true,
        ...partial,
      };
      return { ...base, ...scoreBenchmarkResult(base) };
    };

    const results: ModelBenchmarkResult[] = [
      makeResult({ model: 'gemini-dead', available: false, pdfSupported: false, visionSupported: false, translateSupported: false, pdfExact: false }),
      makeResult({ model: 'gemini-fast-clean', pdfMs: 700, visionMs: 550, translateMs: 650, translateCleanOutput: true }),
      makeResult({ model: 'gemini-slow-chatty', pdfMs: 6500, visionMs: 7200, translateMs: 5400, translateCleanOutput: false }),
    ];

    const { winners, rankings } = buildRankingsFromResults(results);
    expect(winners.ocr).toBe('gemini-fast-clean');
    expect(winners.ocr_pdf).toBe('gemini-fast-clean');
    expect(winners.translate).toBe('gemini-fast-clean');
    expect(rankings.ocr).not.toContain('gemini-dead');
    expect(rankings.ocr_pdf).not.toContain('gemini-dead');
    expect(rankings.translate).not.toContain('gemini-dead');
  });

  it('falls back safely when every candidate fails all probes', () => {
    const failed = buildRankingsFromResults([
      {
        model: 'broken-model',
        available: false,
        pdfSupported: false,
        pdfMs: null,
        pdfExact: false,
        visionSupported: false,
        visionMs: null,
        translateSupported: false,
        translateMs: null,
        translateNumericOk: false,
        translateCitationOk: false,
        translateKurdishOk: false,
        translateCleanOutput: false,
        ocrScore: 0,
        pdfScore: 0,
        translateScore: 0,
      },
    ]);
    expect(failed.winners.ocr).toBe('gemini-3-flash-preview');
    expect(failed.winners.ocr_pdf).toBe('gemini-3-flash-preview');
    expect(failed.winners.translate).toBe('gemini-3-flash-preview');
  });
});
