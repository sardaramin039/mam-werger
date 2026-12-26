import { describe, it, expect, vi, beforeEach } from 'vitest';
import JSZip from 'jszip';
import {
  chunkTextMultilingual,
  extractContextTail,
  extractTextFromEpubBuffer,
  extractTextFromRtfString,
  htmlToStructuredMarkdown,
  truncateAtSentenceBoundary,
} from '../lib/documentExtractors';
import {
  buildGlossaryDirective,
  termAppearsInText,
} from '../services/glossaryService';
import { TranslationQAEngine } from '../services/translationQAEngine';
import { getModelChainForTask, getModelForTask } from '../server/modelConfig';

const mockCreate = vi.fn();

vi.mock('../server/geminiKeyPool', async () => {
  const actual = await vi.importActual<typeof import('../server/geminiKeyPool')>(
    '../server/geminiKeyPool'
  );
  return {
    ...actual,
    withGeminiRotation: vi.fn(async (fn: any) => fn({ interactions: { create: mockCreate } })),
  };
});

import { executeInteractionWithModelChain } from '../server/textPipeline';

describe('Phase 2: Multilingual chunker & document extractors', () => {
  it('splits Kurdish/Arabic/Persian text cleanly using ؟/۔ and preserves paragraphs & poetry lines', () => {
    const poem = ['ئەمە دێڕی یەکەمی شیعرە بۆ تاقیکردنەوە؟', 'ئەمە دێڕی دووەمی شیعرە بۆ تاقیکردنەوە۔', 'ئەمە دێڕی سێیەمی شیعرە بۆ تاقیکردنەوە؟'].join('\n\n');
    const chunks = chunkTextMultilingual(poem, 55);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(55);
    }

    const tail = extractContextTail('یەکەم ڕستەی کورت. دووەم ڕستەی درێژ بۆ تاقیکردنەوەی پەیوەندیی مانا و ناوەکان.', 40);
    expect(tail.length).toBeGreaterThan(0);
    expect(tail.length).toBeLessThanOrEqual(40);
  });

  it('converts DOCX/EPUB HTML to structured Markdown preserving headings, bold, lists, and tables', () => {
    const html = '<h1>Chapter One</h1><p>This is <strong>important</strong>.</p><ul><li>Item A</li></ul><table><tr><th>Key</th><th>Val</th></tr><tr><td>1</td><td>2</td></tr></table>';
    const md = htmlToStructuredMarkdown(html);
    expect(md).toContain('# Chapter One');
    expect(md).toContain('**important**');
    expect(md).toContain('- Item A');
    expect(md).toContain('| Key | Val |');
  });

  it('extracts readable chapters from an EPUB ZIP archive in spine order', async () => {
    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>'
    );
    zip.file(
      'OEBPS/content.opf',
      `<package><manifest>
        <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
        <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
      </manifest><spine>
        <itemref idref="ch1"/>
        <itemref idref="ch2"/>
      </spine></package>`
    );
    zip.file('OEBPS/ch1.xhtml', '<html><body><h1>First</h1><p>Hello world.</p></body></html>');
    zip.file('OEBPS/ch2.xhtml', '<html><body><h1>Second</h1><p>Goodbye world.</p></body></html>');
    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    const text = await extractTextFromEpubBuffer(buf);
    expect(text.indexOf('First')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('Second')).toBeGreaterThan(text.indexOf('First'));
  });

  it('decodes RTF including Kurdish/Arabic Unicode escapes', () => {
    const rtf = '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\u1705?\\u1740?\\u1705?\\par Hello!}';
    const text = extractTextFromRtfString(rtf);
    expect(text).toContain('کیک');
    expect(text).toContain('Hello!');
  });

  it('truncates TTS text cleanly at a sentence boundary', () => {
    const text = 'Sentence one is here. Sentence two ends right here. Sentence three is very long and should be omitted.';
    const res = truncateAtSentenceBoundary(text, 55);
    expect(res.truncated).toBe(true);
    expect(res.text).toBe('Sentence one is here. Sentence two ends right here.');
  });
});

describe('Phase 2: Glossary matching & real QA scoring', () => {
  it('avoids false substring matches (art vs article) and normalizes Arabic/Kurdish letters', () => {
    expect(termAppearsInText('This article discusses science.', 'art')).toBe(false);
    expect(termAppearsInText('The art of translation.', 'art')).toBe(true);
    expect(termAppearsInText('دەقی كوردی و عەرەبي', 'کوردی')).toBe(true);

    const directive = buildGlossaryDirective(
      [
        { id: '1', source: 'art', target: 'هونەر', enabled: true, createdAt: 1 },
        { id: '2', source: 'science', target: 'زانست', enabled: true, createdAt: 2 },
      ],
      'This article studies science.'
    );
    expect(directive).toContain('"science" -> "زانست"');
    expect(directive).not.toContain('"art" -> "هونەر"');
  });

  it('scores grammar honestly using real checks and enforces user glossary terms', () => {
    const clean = TranslationQAEngine.inspectTranslation(
      'Science changed 2024 [1].',
      'زانست لە ساڵی 2024 گۆڕا [1].',
      {
        targetLang: 'Kurdish Sorani',
        userGlossary: [{ source: 'science', target: 'زانست', enabled: true }],
      }
    );
    expect(clean.grammarScore).toBe(100);
    expect(clean.terminologyScore).toBe(100);
    expect(clean.overallScore).toBe(100);

    const flawed = TranslationQAEngine.inspectTranslation(
      'Science changed 2024 [1].',
      'علم لە ساڵي 2024 گۆڕا [1] ،، <<<SEG_0>>> (((',
      {
        targetLang: 'Kurdish Sorani',
        userGlossary: [{ source: 'science', target: 'زانست', enabled: true }],
      }
    );
    expect(flawed.grammarScore).toBeLessThan(70);
    expect(flawed.terminologyScore).toBeLessThan(100);
    expect(flawed.overallScore).toBeLessThan(80);
  });
});

describe('Phase 2: Model tiering & text pipeline failover', () => {
  beforeEach(() => {
    mockCreate.mockReset();
  });

  it('uses distinct model tiers for fast vs balanced/pro tasks', () => {
    expect(getModelForTask('extract_terms')).toBe('gemini-3.5-flash-lite');
    expect(getModelForTask('translate_standard')).toBe('gemini-3.5-flash-lite');
    expect(getModelForTask('translate_poetic')).toBe('gemini-3-flash-preview');
    expect(getModelChainForTask('translate_standard').length).toBeGreaterThanOrEqual(2);
    expect(getModelChainForTask('extract_terms')[0]).toBe('gemini-3.5-flash-lite');
  });

  it('fails over across models on transient 503 errors', async () => {
    mockCreate
      .mockRejectedValueOnce(Object.assign(new Error('503 overloaded'), { status: 503 }))
      .mockResolvedValueOnce({ output_text: '{"translation":"سڵاو"}' });

    const res = await executeInteractionWithModelChain({
      input: 'hello',
      models: ['gemini-helium', 'gemini-2.5-flash'],
      thinkingLevel: 'low',
    });

    expect(res.modelUsed).toBe('gemini-2.5-flash');
    expect(res.outputText).toBe('{"translation":"سڵاو"}');
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('fails over on per-model daily quota 429 instead of failing the whole request', async () => {
    const quotaErr: any = new Error(
      'RESOURCE_EXHAUSTED: Quota exceeded for metric generate_requests_per_model_per_day'
    );
    quotaErr.status = 429;
    mockCreate
      .mockRejectedValueOnce(quotaErr)
      .mockResolvedValueOnce({ output_text: 'لە بێدەنگیی شەودا، دڵ یادی پەرۆشییەکانی دەکاتەوە.' });

    const res = await executeInteractionWithModelChain({
      input: 'In the silence of night, the heart remembers its longing.',
      models: ['gemini-3.6-flash', 'gemini-3-flash-preview'],
      thinkingLevel: 'low',
    });

    expect(res.modelUsed).toBe('gemini-3-flash-preview');
    expect(res.outputText).toContain('بێدەنگیی شەودا');
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it('forwards timeout_ms, caps first attempt on <=60s budget, and reports active model', async () => {
    const seenModels: string[] = [];
    const timeoutErr: any = new Error('Request timed out');
    timeoutErr.name = 'RequestTimeoutError';
    timeoutErr.status = 504;

    mockCreate
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({ output_text: 'سڵاو جیهان' });

    const res = await executeInteractionWithModelChain({
      input: 'Hello world',
      models: ['gemini-3-flash-preview', 'gemini-3.5-flash-lite'],
      thinkingLevel: 'low',
      totalBudgetMs: 42_000,
      perModelTimeoutMs: 20_000,
      onAttemptModel: (m) => seenModels.push(m),
    });

    expect(res.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(seenModels).toEqual(['gemini-3-flash-preview', 'gemini-3.5-flash-lite']);
    const firstOpts = mockCreate.mock.calls[0][1];
    const secondOpts = mockCreate.mock.calls[1][1];
    expect(firstOpts?.timeout_ms).toBeGreaterThanOrEqual(10_000);
    expect(firstOpts?.timeout_ms).toBeLessThanOrEqual(20_000);
    expect(secondOpts?.timeout_ms).toBeGreaterThanOrEqual(10_000);
    expect(secondOpts?.timeout_ms).toBeLessThanOrEqual(20_000);
  });
});
