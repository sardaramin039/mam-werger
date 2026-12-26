import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  maskImmutableTokens,
  unmaskImmutableTokens,
  buildMaskingDirective,
} from '../server/tokenMasking';
import {
  postProcessKurdishSorani,
  countSoraniOrthographyLeaks,
  isKurdishSoraniTarget,
} from '../server/kurdishPostProcessor';
import {
  KURDISH_GOLD_EXAMPLES,
  selectFewShotExamples,
  buildFewShotBlock,
} from '../server/fewShotExamples';

let tempDir: string;
let JobsRepositoryClass: typeof import('../server/persistence/jobsRepository').JobsRepository;
let LongFormJobWorkerClass: typeof import('../server/jobWorker').LongFormJobWorker;
let saveJobSourceTextFn: typeof import('../server/jobWorker').saveJobSourceText;
let filterRelevantGlossaryFn: typeof import('../server/jobWorker').filterRelevantGlossary;
let filterRelevantEntitiesFn: typeof import('../server/jobWorker').filterRelevantEntities;
let auditChunkIntegrityFn: typeof import('../server/jobWorker').auditChunkIntegrity;

describe('Translation Quality Suite (20-Passage Multilingual Benchmark)', () => {
  const origJobsDir = process.env.JOBS_DATA_DIR;
  const origCheckpointDir = process.env.CHECKPOINT_DIR;
  const origJobsStore = process.env.JOBS_STORE;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mam-werger-tq-eval-'));
    process.env.JOBS_DATA_DIR = tempDir;
    process.env.CHECKPOINT_DIR = tempDir;
    process.env.JOBS_STORE = 'file';

    const repoMod = await import('../server/persistence/jobsRepository');
    const workerMod = await import('../server/jobWorker');

    JobsRepositoryClass = repoMod.JobsRepository;
    LongFormJobWorkerClass = workerMod.LongFormJobWorker;
    saveJobSourceTextFn = workerMod.saveJobSourceText;
    filterRelevantGlossaryFn = workerMod.filterRelevantGlossary;
    filterRelevantEntitiesFn = workerMod.filterRelevantEntities;
    auditChunkIntegrityFn = workerMod.auditChunkIntegrity;
  });

  afterAll(() => {
    if (origJobsDir === undefined) delete process.env.JOBS_DATA_DIR;
    else process.env.JOBS_DATA_DIR = origJobsDir;
    if (origCheckpointDir === undefined) delete process.env.CHECKPOINT_DIR;
    else process.env.CHECKPOINT_DIR = origCheckpointDir;
    if (origJobsStore === undefined) delete process.env.JOBS_STORE;
    else process.env.JOBS_STORE = origJobsStore;
    rmSync(tempDir, { recursive: true, force: true });
  });

  // --- Group A: Token Masking (Passages 1–5) ---
  it('[P01] masks and restores inline citations [1], [2-4], [5, 8]', () => {
    const src = 'Recent surveys [1] confirm earlier models [2-4] with notable exceptions [5, 8].';
    const { maskedText, tokens } = maskImmutableTokens(src);
    expect(tokens.length).toBe(3);
    expect(maskedText).not.toContain('[2-4]');
    const restored = unmaskImmutableTokens(
      `ڕاپرسییە نوێیەکان ${tokens[0].placeholder} مۆدێلە پێشووەکان ${tokens[1].placeholder} پشتڕاست دەکەنەوە ${tokens[2].placeholder}.`,
      tokens
    );
    expect(restored.missingTokens).toHaveLength(0);
    expect(restored.text).toContain('[1]');
    expect(restored.text).toContain('[2-4]');
    expect(restored.text).toContain('[5, 8]');
  });

  it('[P02] masks and restores URL, DOI, and ISBN verbatim', () => {
    const src =
      'Source: https://example.org/paper?id=42 DOI: 10.1038/s41586-024-00001-x ISBN 978-0-14-103614-4.';
    const { maskedText, tokens } = maskImmutableTokens(src);
    expect(tokens.map((t) => t.category)).toEqual(expect.arrayContaining(['URL', 'DOI', 'ISBN']));
    expect(buildMaskingDirective(tokens)).toContain('PROTECTED PLACEHOLDERS');
    const restored = unmaskImmutableTokens(maskedText, tokens);
    expect(restored.missingTokens).toHaveLength(0);
    expect(restored.text).toBe(src);
  });

  it('[P03] masks and restores LaTeX inline/display math and code blocks', () => {
    const src = 'Energy obeys $E = mc^2$ and $$\\int_0^1 x^2 dx = \\frac{1}{3}$$.\n```ts\nconst x = 1;\n```';
    const { maskedText, tokens } = maskImmutableTokens(src);
    expect(tokens.filter((t) => t.category === 'MATH')).toHaveLength(2);
    expect(tokens.filter((t) => t.category === 'CODE')).toHaveLength(1);
    const restored = unmaskImmutableTokens(maskedText, tokens);
    expect(restored.missingTokens).toHaveLength(0);
    expect(restored.text).toBe(src);
  });

  it('[P04] recovers placeholders even if LLM drifts brackets, spaces, or Arabic digits', () => {
    const src = 'See [12] and [13] for data.';
    const { tokens } = maskImmutableTokens(src);
    const drifted = `بڕوانە ( CIT_0 ) و ⟦CIT_١⟧ بۆ داتا.`;
    const restored = unmaskImmutableTokens(drifted, tokens);
    expect(restored.missingTokens).toHaveLength(0);
    expect(restored.text).toContain('[12]');
    expect(restored.text).toContain('[13]');
  });

  it('[P05] flags missing tokens accurately when LLM drops a citation placeholder', () => {
    const src = 'Claim A [1] and Claim B [2].';
    const { tokens } = maskImmutableTokens(src);
    const restored = unmaskImmutableTokens(`بانگەشەی یەکەم ${tokens[0].placeholder}.`, tokens);
    expect(restored.missingTokens).toHaveLength(1);
    expect(restored.missingTokens[0].original).toBe('[2]');
  });

  // --- Group B: Deterministic Kurdish Sorani Post-Processor (Passages 6–10) ---
  it('[P06] converts leaked Arabic ك/ي/ى/ھ and tatweel into standard Sorani', () => {
    const leaky = 'ئەم كـتێبـە باســی زانيارى و هھەڵە دەکات ، لە داهاتوودا ؟';
    const out = postProcessKurdishSorani(leaky, { targetLang: 'Kurdish (Sorani)' });
    expect(out.changesApplied).toBeGreaterThan(0);
    expect(countSoraniOrthographyLeaks(out.text)).toBe(0);
    expect(out.text).toContain('کتێبە');
    expect(out.text).toContain('زانیاری');
    expect(out.text).not.toContain('ـ');
    expect(out.text).toContain('دەکات،');
    expect(out.text).toContain('داهاتوودا؟');
  });

  it('[P07] is strictly idempotent on already clean Kurdish Sorani text', () => {
    const clean = 'لێکۆڵینەوەی زانستی پێویستی بە وردبینی، بەڵگە و یەکدەنگیی زاراوەکان هەیە.';
    const first = postProcessKurdishSorani(clean, { targetLang: 'Kurdish Sorani' });
    const second = postProcessKurdishSorani(first.text, { targetLang: 'Kurdish Sorani' });
    expect(first.text).toBe(clean);
    expect(second.text).toBe(clean);
    expect(second.changesApplied).toBe(0);
  });

  it('[P08] preserves Qur’anic ornate brackets ﴿...﴾ verbatim without altering Arabic letters inside', () => {
    const sacred = 'خودا دەفەرموێت: ﴿يَا أَيُّهَا الَّذِينَ آمَنُوا كُتِبَ عَلَيْكُمُ﴾، و لێكۆڵەران شرۆڤەی دەکەن.';
    const out = postProcessKurdishSorani(sacred, { targetLang: 'Kurdish Sorani' });
    expect(out.text).toContain('﴿يَا أَيُّهَا الَّذِينَ آمَنُوا كُتِبَ عَلَيْكُمُ﴾');
    expect(out.text).toContain('لێکۆڵەران'); // Outside brackets fixed!
  });

  it('[P09] preserves URLs, DOIs, and inline code during Kurdish normalization', () => {
    const text = 'سەرچاوە: https://example.com/ك/ي و کۆد `const k = "ك ي"` و كوردی.';
    const out = postProcessKurdishSorani(text, { targetLang: 'Kurdish Sorani' });
    expect(out.text).toContain('https://example.com/ك/ي');
    expect(out.text).toContain('`const k = "ك ي"`');
    expect(out.text).toContain('کوردی.');
  });

  it('[P10] leaves non-Sorani targets (English / Kurmanji) completely untouched', () => {
    expect(isKurdishSoraniTarget('English')).toBe(false);
    expect(isKurdishSoraniTarget('Kurdish (Kurmanji)')).toBe(false);
    expect(isKurdishSoraniTarget('Kurdish (Sorani)')).toBe(true);
    const sample = 'Text with ك and ي';
    expect(postProcessKurdishSorani(sample, { targetLang: 'English' }).text).toBe(sample);
    expect(postProcessKurdishSorani(sample, { targetLang: 'Kurdish Kurmanji' }).text).toBe(sample);
  });

  // --- Group C: Few-Shot Gold Calibration Examples (Passages 11–14) ---
  it('[P11] every gold Kurdish Sorani example itself has zero orthography leaks', () => {
    for (const ex of KURDISH_GOLD_EXAMPLES) {
      expect(countSoraniOrthographyLeaks(ex.target)).toBe(0);
    }
  });

  it('[P12] selects matching examples across Academic, Legal, Religious, Simplified, Formal, Poetic', () => {
    expect(selectFewShotExamples({ register: 'Academic' })[0]?.register).toBe('ACADEMIC');
    expect(selectFewShotExamples({ register: 'Legal' })[0]?.register).toBe('LEGAL');
    expect(selectFewShotExamples({ domain: 'theology' })[0]?.register).toBe('RELIGIOUS');
    expect(selectFewShotExamples({ register: 'Simple/Easy' })[0]?.register).toBe('SIMPLIFIED');
    expect(selectFewShotExamples({ register: 'Formal/Standard' })[0]?.register).toBe('FORMAL');
    expect(selectFewShotExamples({ register: 'Poetic/Literary' })[0]?.register).toBe('POETIC');
  });

  it('[P13] skips Kurdish calibration examples for non-Sorani target languages', () => {
    expect(selectFewShotExamples({ register: 'Academic', targetLang: 'English' })).toEqual([]);
    expect(buildFewShotBlock({ register: 'Academic', targetLang: 'Kurmanji' })).toBe('');
  });

  it('[P14] formats calibration block cleanly with delimiter boundaries', () => {
    const block = buildFewShotBlock({ register: 'Academic', targetLang: 'Kurdish Sorani', maxExamples: 1 });
    expect(block).toContain('GOLD CALIBRATION EXAMPLES');
    expect(block).toContain('p = 0.08');
  });

  // --- Group D: Glossary, Entity Filtering & Chunk Integrity Audit (Passages 15–17) ---
  it('[P15] matches English & Arabic glossary entries using Unicode word boundaries', () => {
    const glossary = [
      { source: 'epistemology', target: 'مەعریفەناسی' },
      { source: 'art', target: 'هونەر' },
      { source: 'العقل', target: 'ئەقڵ' },
    ];
    const matched = filterRelevantGlossaryFn(
      'This chapter studies epistemology and العقل, not earthquake or start.',
      glossary
    );
    expect(matched.map((g) => g.source)).toEqual(['epistemology', 'العقل']);
  });

  it('[P16] matches historical entities accurately without leaking irrelevant names', () => {
    const entities = [
      { source: 'Ibn Sina', target: 'ئیبن سینا', type: 'person' },
      { source: 'Al-Ghazali', target: 'غەزالی', type: 'person' },
    ];
    const matched = filterRelevantEntitiesFn('Ibn Sina influenced medieval medicine.', entities);
    expect(matched).toHaveLength(1);
    expect(matched[0].target).toBe('ئیبن سینا');
  });

  it('[P17] audits chunk defects across numbers, citations, and locked glossary terms', () => {
    const audit = auditChunkIntegrityFn(
      'Ibn Sina wrote on epistemology in 1025 [7].',
      'دەرەنجامەکان لەم بەشەدا گرنگن.',
      [{ source: 'epistemology', target: 'مەعریفەناسی' }],
      [{ source: 'Ibn Sina', target: 'ئیبن سینا' }]
    );
    expect(audit.missingNumbers).toContain('1025');
    expect(audit.missingCitations).toContain('[7]');
    expect(audit.missingGlossaryTerms).toHaveLength(2);
    expect(audit.defectCount).toBe(4);
  });

  // --- Group E: End-to-End Long-Form Worker Lookahead, Glossary & Auto-Repair (Passages 18–20) ---
  it('[P18] passes lookahead preview and matched locked glossary/entities to each chunk', async () => {
    const repo = new JobsRepositoryClass('file');
    const sourceText = [
      'Paragraph one introduces epistemology and Ibn Sina in 1020 [1].'.repeat(10),
      'Paragraph two continues with ontology and Al-Ghazali in 1105 [2].'.repeat(10),
    ].join('\n\n');

    const job = await repo.createJob({
      userId: 'tq_user_1',
      type: 'DOCX',
      priority: 'high',
      maxAttempts: 3,
      metadata: {
        title: 'Philosophy Book',
        sourceLang: 'English',
        targetLang: 'Kurdish (Sorani)',
        style: 'Academic',
        domain: 'philosophy',
        chunkSize: 520,
        glossary: [
          { source: 'epistemology', target: 'مەعریفەناسی' },
          { source: 'ontology', target: 'بوونناسی' },
        ],
        entities: [
          { source: 'Ibn Sina', target: 'ئیبن سینا', type: 'person' },
          { source: 'Al-Ghazali', target: 'غەزالی', type: 'person' },
        ],
      },
    });
    saveJobSourceTextFn(job.id, sourceText);

    const seenInputs: any[] = [];
    const worker = new LongFormJobWorkerClass({
      repo,
      translateChunk: async (input) => {
        seenInputs.push(input);
        return {
          translatedText:
            input.chunkIndex === 0
              ? 'مەعریفەناسی و ئیبن سینا لە 1020 [1].'
              : 'بوونناسی و غەزالی لە 1105 [2].',
          modelUsed: 'mock-model',
        };
      },
    });

    const completed = await worker.processJob(job.id, 'tq_user_1');
    expect(completed?.status).toBe('completed');
    expect(seenInputs.length).toBeGreaterThanOrEqual(2);
    expect(seenInputs[0].nextSourcePreview).toContain('ontology');
    expect(seenInputs[0].glossary.map((g: any) => g.source)).toEqual(['epistemology']);
    expect(seenInputs[0].entities.map((e: any) => e.source)).toEqual(['Ibn Sina']);
    expect(completed?.result?.qa?.integrityPassed).toBe(true);
  });

  it('[P19] runs targeted auto-repair on a defective chunk and keeps repaired result', async () => {
    const repo = new JobsRepositoryClass('file');
    const sourceText = 'Study on epistemology found 82.5% improvement in 2024 [3].';
    const job = await repo.createJob({
      userId: 'tq_user_2',
      type: 'DOCX',
      priority: 'high',
      maxAttempts: 3,
      metadata: {
        title: 'Repair Test',
        sourceLang: 'English',
        targetLang: 'Kurdish (Sorani)',
        style: 'Academic',
        domain: 'academic',
        chunkSize: 2000,
        glossary: [{ source: 'epistemology', target: 'مەعریفەناسی' }],
      },
    });
    saveJobSourceTextFn(job.id, sourceText);

    let callCount = 0;
    const worker = new LongFormJobWorkerClass({
      repo,
      translateChunk: async (input) => {
        callCount += 1;
        if (!input.repairFeedback) {
          // First attempt intentionally drops 82.5%, [3], and locked term
          return { translatedText: 'لێکۆڵینەوەکە باشبوونێکی دۆزییەوە.', modelUsed: 'mock-model' };
        }
        expect(input.repairFeedback.join(' ')).toContain('82.5%');
        expect(input.repairFeedback.join(' ')).toContain('[3]');
        expect(input.repairFeedback.join(' ')).toContain('مەعریفەناسی');
        return {
          translatedText: 'لێکۆڵینەوەی مەعریفەناسی باشبوونی 82.5%ی لە 2024 دۆزییەوە [3].',
          modelUsed: 'mock-repair',
        };
      },
    });

    const completed = await worker.processJob(job.id, 'tq_user_2');
    expect(callCount).toBe(2);
    expect(completed?.result?.qa?.repairedChunks).toBe(1);
    expect(completed?.result?.qa?.integrityPassed).toBe(true);
  });

  it('[P20] preserves initial draft if targeted repair fails or does not improve defects', async () => {
    const repo = new JobsRepositoryClass('file');
    const sourceText = 'Report cites 1998 [4] and 2001 [5].';
    const job = await repo.createJob({
      userId: 'tq_user_3',
      type: 'DOCX',
      priority: 'high',
      maxAttempts: 3,
      metadata: {
        title: 'Safe Repair Fallback',
        sourceLang: 'English',
        targetLang: 'Kurdish (Sorani)',
        style: 'Formal',
        chunkSize: 2000,
      },
    });
    saveJobSourceTextFn(job.id, sourceText);

    const worker = new LongFormJobWorkerClass({
      repo,
      translateChunk: async (input) => {
        if (!input.repairFeedback) {
          return { translatedText: 'ڕاپۆرتەکە باسی 1998 دەکات [4].', modelUsed: 'mock-initial' };
        }
        // Worse repair drops everything
        return { translatedText: 'ڕاپۆرت.', modelUsed: 'mock-worse' };
      },
    });

    const completed = await worker.processJob(job.id, 'tq_user_3');
    expect(completed?.status).toBe('completed');
    expect(completed?.result?.qa?.repairedChunks).toBe(0);
    expect(completed?.result?.qa?.integrityPassed).toBe(false);
    expect(completed?.result?.preview).toContain('1998');
  });
});
