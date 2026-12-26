import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Language, SourceLanguage, TranslationStyle } from '../types';

const mockTranslateContent = vi.fn();

vi.mock('../services/geminiService', async () => {
  const actual = await vi.importActual<typeof import('../services/geminiService')>(
    '../services/geminiService'
  );
  return {
    ...actual,
    translateContent: (...args: any[]) => mockTranslateContent(...args),
  };
});

import { translateSubtitleCues } from '../services/mediaService';

const makeCues = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    startTime: `00:00:${String(i * 2).padStart(2, '0')},000`,
    endTime: `00:00:${String(i * 2 + 2).padStart(2, '0')},000`,
    startMs: i * 2000,
    endMs: (i + 1) * 2000,
    text: `Line ${i + 1}`,
    speaker: '',
  }));

describe('translateSubtitleCues adaptive batch splitting', () => {
  beforeEach(() => {
    mockTranslateContent.mockReset();
  });

  it('splits a failing 4-cue batch into 2+2 on timeout and preserves exact cue ordering', async () => {
    mockTranslateContent.mockImplementation(async (payload: string, ...rest: any[]) => {
      const cueMatches = [...payload.matchAll(/<<<CUE_(\d+)>>>/g)];
      // Fail the initial 4-cue batch with a 504 timeout error
      if (cueMatches.length === 4) {
        expect(rest[17]).toBe(1); // maxAttempts = 1 for multi-cue batches
        const err: any = new Error(
          'داواکارییەکە (وەرگێڕان) زیاتر لە 46 چرکەی خایاند و کاتەکەی بەسەرچوو.'
        );
        err.status = 504;
        throw err;
      }

      const translated = cueMatches
        .map((m) => `<<<CUE_${m[1]}>>>\nوەرگێڕانی دێڕی ${m[1]}\n<<<END_${m[1]}>>>`)
        .join('\n\n');
      return { translation: translated };
    });

    const out = await translateSubtitleCues({
      items: makeCues(4),
      sourceLang: SourceLanguage.ENGLISH,
      targetLang: Language.KURDISH,
      style: TranslationStyle.AUTOMATIC,
    });

    expect(out).toHaveLength(4);
    expect(out.map((s) => s.translatedText)).toEqual([
      'وەرگێڕانی دێڕی 0',
      'وەرگێڕانی دێڕی 1',
      'وەرگێڕانی دێڕی 0',
      'وەرگێڕانی دێڕی 1',
    ]);
    // 1 failed 4-cue batch + 2 successful 2-cue splits
    expect(mockTranslateContent).toHaveBeenCalledTimes(3);
  });

  it('splits down to single cues on TypeError Failed to fetch and keeps timestamps intact', async () => {
    mockTranslateContent.mockImplementation(async (payload: string) => {
      const cueMatches = [...payload.matchAll(/<<<CUE_(\d+)>>>/g)];
      if (cueMatches.length > 1) {
        throw new TypeError('Failed to fetch');
      }
      return { translation: `KU:${payload}` };
    });

    const items = makeCues(2);
    const out = await translateSubtitleCues({
      items,
      sourceLang: SourceLanguage.ENGLISH,
      targetLang: Language.KURDISH,
      style: TranslationStyle.AUTOMATIC,
    });

    expect(out).toHaveLength(2);
    expect(out[0].translatedText).toBe('KU:Line 1');
    expect(out[1].translatedText).toBe('KU:Line 2');
    expect(out[0].start).toBe(items[0].startTime);
    expect(out[1].end).toBe(items[1].endTime);
  });

  it('does not split on non-retryable 401/429 errors', async () => {
    const err401: any = new Error('Unauthorized');
    err401.status = 401;
    mockTranslateContent.mockRejectedValueOnce(err401);

    await expect(
      translateSubtitleCues({
        items: makeCues(4),
        sourceLang: SourceLanguage.ENGLISH,
        targetLang: Language.KURDISH,
        style: TranslationStyle.AUTOMATIC,
      })
    ).rejects.toThrow('Unauthorized');

    expect(mockTranslateContent).toHaveBeenCalledTimes(1);
  });

  it('packs 48 short cues into 2 adaptive batches of 24 instead of 6 small batches of 8', async () => {
    mockTranslateContent.mockImplementation(async (payload: string) => {
      const cueMatches = [...payload.matchAll(/<<<CUE_(\d+)>>>/g)];
      const translated = cueMatches
        .map((m) => `<<<CUE_${m[1]}>>>\nتێکست ${m[1]}\n<<<END_${m[1]}>>>`)
        .join('\n\n');
      return { translation: translated };
    });

    const out = await translateSubtitleCues({
      items: makeCues(48),
      sourceLang: SourceLanguage.ENGLISH,
      targetLang: Language.KURDISH,
      style: TranslationStyle.AUTOMATIC,
    });

    expect(out).toHaveLength(48);
    expect(out.every((s) => s.translatedText.startsWith('تێکست '))).toBe(true);
    expect(mockTranslateContent).toHaveBeenCalledTimes(2);
  });

  it('recovers multiple dropped cue markers in ONE compact batched retry instead of N single calls', async () => {
    mockTranslateContent.mockImplementation(async (payload: string) => {
      const cueMatches = [...payload.matchAll(/<<<CUE_(\d+)>>>/g)];
      // First call drops cues 2, 3, and 4
      if (cueMatches.length === 5) {
        return {
          translation:
            '<<<CUE_0>>>\nدێڕی 0\n<<<END_0>>>\n\n<<<CUE_1>>>\nدێڕی 1\n<<<END_1>>>',
        };
      }
      // Batched retry returns all 3 missing cues in a single call
      return {
        translation: cueMatches
          .map((m) => `<<<CUE_${m[1]}>>>\nچاککراو ${m[1]}\n<<<END_${m[1]}>>>`)
          .join('\n\n'),
      };
    });

    const out = await translateSubtitleCues({
      items: makeCues(5),
      sourceLang: SourceLanguage.ENGLISH,
      targetLang: Language.KURDISH,
      style: TranslationStyle.AUTOMATIC,
    });

    expect(out.map((s) => s.translatedText)).toEqual([
      'دێڕی 0',
      'دێڕی 1',
      'چاککراو 0',
      'چاککراو 1',
      'چاککراو 2',
    ]);
    // 1 initial batch + 1 compact retry batch (NOT 3 sequential single-cue calls!)
    expect(mockTranslateContent).toHaveBeenCalledTimes(2);
  });

  it('retries once after a brief 429 cooldown instead of aborting the whole video', async () => {
    let calls = 0;
    mockTranslateContent.mockImplementation(async (payload: string) => {
      calls++;
      if (calls === 1) {
        const err429: any = new Error('Quota Limit');
        err429.status = 429;
        err429.retryAfterSeconds = 0.1;
        throw err429;
      }
      const cueMatches = [...payload.matchAll(/<<<CUE_(\d+)>>>/g)];
      return {
        translation: cueMatches
          .map((m) => `<<<CUE_${m[1]}>>>\nسەرکەوتوو ${m[1]}\n<<<END_${m[1]}>>>`)
          .join('\n\n'),
      };
    });

    const out = await translateSubtitleCues({
      items: makeCues(3),
      sourceLang: SourceLanguage.ENGLISH,
      targetLang: Language.KURDISH,
      style: TranslationStyle.AUTOMATIC,
    });

    expect(out.map((s) => s.translatedText)).toEqual([
      'سەرکەوتوو 0',
      'سەرکەوتوو 1',
      'سەرکەوتوو 2',
    ]);
    expect(calls).toBe(2);
  });
});
