import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockCreate = vi.fn();
const mockWithGeminiRotation = vi.fn(
  async (operation: (ai: any) => Promise<any>, _options?: any) =>
    operation({ interactions: { create: mockCreate } })
);

vi.mock('../server/geminiKeyPool', async () => {
  const actual = await vi.importActual<typeof import('../server/geminiKeyPool')>(
    '../server/geminiKeyPool'
  );
  return {
    ...actual,
    withGeminiRotation: (...args: any[]) =>
      mockWithGeminiRotation(args[0], args[1]),
  };
});

import { runPoeticTwoPassTranslation } from '../server/poeticTranslator';
import { getModelChainForTask, clearUnavailableModelsForTests } from '../server/modelConfig';
import { auditPoemProsody, countWordSyllables } from '../server/kurdishProsody';
import { postProcessKurdishSorani, countSoraniOrthographyLeaks } from '../server/kurdishPostProcessor';
import { maskImmutableTokens, unmaskImmutableTokens } from '../server/tokenMasking';

describe('Poetic two-pass translator timeout resilience', () => {
  const originalAuditThinking = process.env.POETIC_AUDIT_THINKING;

  beforeEach(() => {
    delete process.env.POETIC_AUDIT_THINKING;
    clearUnavailableModelsForTests();
    mockCreate.mockReset();
    mockWithGeminiRotation.mockClear();
  });

  afterEach(() => {
    if (originalAuditThinking === undefined) delete process.env.POETIC_AUDIT_THINKING;
    else process.env.POETIC_AUDIT_THINKING = originalAuditThinking;
  });

  it('runs both Pass 1 and Pass 2 with low thinking by default plus SDK timeout_ms', async () => {
    mockCreate
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          blueprint: 'rhyme: -ان, refrain: نییە',
          draft: '<<<SEG_0>>>\nدڵی من بێ تاوان نییە\n<<<END_0>>>',
        }),
        usage: { total_input_tokens: 100, total_output_tokens: 40 },
      })
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          translation: '<<<SEG_0>>>\nدڵی من بێ ئامان نییە\n<<<END_0>>>',
          phonetics: 'رمل / قافیە: -ان',
        }),
        usage: { total_input_tokens: 140, total_output_tokens: 45 },
      });

    const result = await runPoeticTwoPassTranslation({
      sourceText: '<<<SEG_0>>>\nMy heart is not without longing\n<<<END_0>>>',
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      styleDirective: 'POETIC MODE',
      preserveMarkers: true,
      totalBudgetMs: 180_000,
    });

    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[0][0].generation_config.thinking_level).toBe('low');
    expect(mockCreate.mock.calls[0][1].timeout_ms).toBeGreaterThan(0);
    expect(mockCreate.mock.calls[1][0].generation_config.thinking_level).toBe('low');
    expect(mockCreate.mock.calls[1][1].timeout_ms).toBeGreaterThan(0);
    expect(mockWithGeminiRotation.mock.calls[0][1]).toMatchObject({
      retryOnTimeout: false,
    });
    expect(mockWithGeminiRotation.mock.calls[0][1].maxAttempts).toBeUndefined();
    expect(result.translation).toContain('دڵی من بێ ئامان نییە');
    expect(result.phonetics).toBe('رمل / قافیە: -ان');
    expect(result.usedFallback).toBeUndefined();
    expect(result.sdkUsage).toEqual({ total_input_tokens: 240, total_output_tokens: 85 });
  });

  it('fails over from primary model to second model when Pass 2 times out', async () => {
    const chain = getModelChainForTask('translate_poetic');
    process.env.POETIC_AUDIT_THINKING = 'high';
    const timeoutErr: any = new Error('Request timeout');
    timeoutErr.status = 504;
    timeoutErr.code = 'ETIMEDOUT';

    mockCreate
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          blueprint: 'rhyme: -ار',
          draft: 'بەهاری دڵ نەما بە جار',
        }),
      })
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          translation: 'بەهاری دڵ نەهاتە بار',
          phonetics: 'هزج',
        }),
      });

    const result = await runPoeticTwoPassTranslation({
      sourceText: 'Spring of the heart did not return',
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      styleDirective: 'POETIC MODE',
      totalBudgetMs: 180_000,
    });

    expect(mockCreate).toHaveBeenCalledTimes(3);
    expect(mockCreate.mock.calls[0][0].model).toBe(chain[0]);
    expect(mockCreate.mock.calls[1][0].model).toBe(chain[0]);
    expect(mockCreate.mock.calls[2][0].model).toBe(chain[1]);
    expect(result.modelUsed).toBe(chain[1]);
    expect(result.translation).toBe('بەهاری دڵ نەهاتە بار');
    expect(result.usedFallback).toBeUndefined();
  });

  it('falls back gracefully to Pass 1 blueprint draft if all models fail in Pass 2', async () => {
    const timeoutErr: any = new Error('Request timeout');
    timeoutErr.status = 504;
    timeoutErr.code = 'ETIMEDOUT';

    mockCreate
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          blueprint: 'rhyme: -ەم',
          draft: 'ئەگەرچی غەمگینە دڵم',
        }),
      })
      .mockRejectedValueOnce(timeoutErr) // gemini-3-flash-preview
      .mockRejectedValueOnce(timeoutErr) // gemini-3.5-flash-lite
      .mockRejectedValueOnce(timeoutErr); // gemini-2.5-flash

    const result = await runPoeticTwoPassTranslation({
      sourceText: 'Though my heart is sorrowful',
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      styleDirective: 'POETIC MODE',
      totalBudgetMs: 180_000,
    });

    expect(mockCreate).toHaveBeenCalledTimes(4);
    expect(result.translation).toBe('ئەگەرچی غەمگینە دڵم');
    expect(result.usedFallback).toBe(true);
  });

  it('fails over on 404 deprecated model error and skips that model in subsequent passes', async () => {
    const chain = getModelChainForTask('translate_poetic');
    const notFoundErr: any = new Error(
      'This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements.'
    );
    notFoundErr.name = 'NotFoundError';
    notFoundErr.status = 404;

    mockCreate
      .mockRejectedValueOnce(notFoundErr) // Pass 1: gemini-2.5-flash -> 404
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          blueprint: 'rhyme: -ان',
          draft: '<<<SEG_0>>>\nدڵم لە دووریت دەناڵێ لە شەوان\n<<<END_0>>>',
        }),
      }) // Pass 1: gemini-3.5-flash-lite -> OK
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          translation: '<<<SEG_0>>>\nدڵم لە دووریت دەسووتێ لە شەوان\n<<<END_0>>>',
          phonetics: 'قافیە: -ان',
        }),
      }); // Pass 2: skips gemini-2.5-flash, calls gemini-3.5-flash-lite directly

    const result = await runPoeticTwoPassTranslation({
      sourceText: '<<<SEG_0>>>\nMy heart aches in separation at night\n<<<END_0>>>',
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      styleDirective: 'POETIC MODE',
      preserveMarkers: true,
      totalBudgetMs: 180_000,
    });

    expect(mockCreate).toHaveBeenCalledTimes(3);
    expect(mockCreate.mock.calls[0][0].model).toBe(chain[0]);
    expect(mockCreate.mock.calls[1][0].model).toBe(chain[1]);
    expect(mockCreate.mock.calls[2][0].model).toBe(chain[1]);
    expect(result.modelUsed).toBe(chain[1]);
    expect(result.translation).toContain('دڵم لە دووریت دەسووتێ لە شەوان');
    expect(result.usedFallback).toBeUndefined();
  });

  it('guards against raw JSON leaks and Pass 2 line drops while injecting gold poetic example', async () => {
    const fourLineDraft = [
      'لە شاردا چیتر هیچ هاودەم و خەمخۆرێک نییە',
      'هیچ دڵێک کە عیشقی تیابێت و هیچ یارێک نییە',
      'بۆچی لە شەوی تاریکدا بە تەنیا دەناڵێم',
      'کە جگە لە ئاخ و فەغان هیچ قەرارێک نییە',
    ].join('\n');

    mockCreate
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          faithfulLines: ['L1', 'L2', 'L3', 'L4'],
          draft: fourLineDraft,
        }),
      })
      .mockResolvedValueOnce({
        // Pass 2 drops half the poem
        output_text: JSON.stringify({
          translation: 'تەنیا دوو دێڕ ماوەتەوە\nدێڕی دووەم',
        }),
      });

    const result = await runPoeticTwoPassTranslation({
      sourceText: 'L1\nL2\nL3\nL4',
      sourceLang: 'Persian',
      targetLang: 'Kurdish (Sorani)',
      styleDirective: 'POETIC MODE',
      totalBudgetMs: 180_000,
    });

    // Pass 1 prompt includes the curated gold poetic calibration example
    expect(mockCreate.mock.calls[0][0].input[0].text).toContain('دڵ لە دەستم دەردەچێ');
    // Line-drop guard preserves the complete 4-line draft
    expect(result.translation.split('\n').length).toBe(4);
    expect(result.usedFallback).toBe(true);
  });

  it('does not leak truncated raw JSON from Pass 2 over a valid Pass 1 draft', async () => {
    mockCreate
      .mockResolvedValueOnce({
        output_text: JSON.stringify({
          faithfulLines: ['L1'],
          draft: 'شەوی تاریکە و مانگ دەرکەوت\nدڵم بێ‌ئارام و پڕ ئازارە',
        }),
      })
      .mockResolvedValueOnce({
        output_text: '{"translation": "شەوی تاریکە و', // truncated invalid JSON
      });

    const result = await runPoeticTwoPassTranslation({
      sourceText: 'Dark night\nRestless heart',
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      styleDirective: 'POETIC MODE',
      totalBudgetMs: 180_000,
    });

    expect(result.translation).toBe('شەوی تاریکە و مانگ دەرکەوت\nدڵم بێ‌ئارام و پڕ ئازارە');
  });
});

describe('Deterministic Kurdish prosody, orthography, and token masking guards', () => {
  it('preserves LaTeX $$ and $& verbatim during fuzzy placeholder recovery', () => {
    const src = 'Compute $$x^2 + y^2$$ and check $& inline.';
    const { tokens } = maskImmutableTokens(src);
    expect(tokens.length).toBe(1);
    const recovered = unmaskImmutableTokens('ئەنجام [MATH_0] دیاری بکە.', tokens);
    expect(recovered.text).toContain('$$x^2 + y^2$$');
    expect(recovered.missingTokens).toHaveLength(0);
  });

  it('normalizes Urdu/Persian heh variants, Persian izafe, EOL commas, and preserves Markdown indentation', () => {
    const input = '  - خانہ\u200Cی كوردستان,  به‌  سلامتی\n  - خەباتە،';
    const cleaned = postProcessKurdishSorani(input, { targetLang: 'Kurdish (Sorani)' }).text;
    expect(cleaned.startsWith('  - ')).toBe(true);
    expect(cleaned).toContain('کوردستان،');
    expect(cleaned).not.toContain('ك');
    expect(cleaned).not.toContain('ہ');
    expect(countSoraniOrthographyLeaks('ك ي ى ھ ہ ۀ ۂ ۃ')).toBe(8);
  });

  it('counts Sorani bizroke syllables accurately and catches fake rhymes & dangling endings', () => {
    expect(countWordSyllables('بکە')).toBe(2);
    expect(countWordSyllables('بڵێم')).toBe(2);
    expect(countWordSyllables('برین')).toBe(2);
    expect(countWordSyllables('چاوم')).toBe(2);
    expect(countWordSyllables('دەناڵێنم')).toBe(4);
    expect(countWordSyllables('چیتر')).toBe(2);
    expect(countWordSyllables('پشت')).toBe(1);
    expect(countWordSyllables('گەرم')).toBe(1);
    expect(countWordSyllables('خوێن')).toBe(1);

    const badEndingAudit = auditPoemProsody({
      sourceText: '',
      targetText: [
        'شەوی سارد و قووڵ بێ تۆ',
        'دڵی تەنیای من بێ بەیان بۆ',
        'هەموو خەونەکان دەگێڕمەوە',
        'لە چاوەڕوانیی ئارام تاوەکو بۆ',
      ].join('\n'),
    });
    expect(badEndingAudit.formattedReport).toContain('DANGLING_BAD_ENDING');
    expect(badEndingAudit.prosodyScore).toBeLessThan(80);
  });
});
