import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Packer } from 'docx';
import JSZip from 'jszip';
import {
  parseMarkdownBlocks,
  parseInlineMarkdown,
  buildWordDocument,
  buildBilingualWordDocument,
  buildPdfPrintHtml,
  renderSafeMarkdownToHtml,
  sanitizeExportFileName,
} from '../lib/exportUtils';

let tempDir: string;
let JobsRepositoryClass: typeof import('../server/persistence/jobsRepository').JobsRepository;
let LongFormJobWorkerClass: typeof import('../server/jobWorker').LongFormJobWorker;
let saveJobSourceTextFn: typeof import('../server/jobWorker').saveJobSourceText;
let loadJobOutputTextFn: typeof import('../server/jobWorker').loadJobOutputText;
let resolveJobSourcePathFn: typeof import('../server/jobWorker').resolveJobSourcePath;
let verifyLongFormIntegrityFn: typeof import('../server/jobWorker').verifyLongFormIntegrity;
let sanitizeDownloadFileNameFn: typeof import('../server/jobWorker').sanitizeDownloadFileName;

describe('Phase 3: Background Long-Form Job Worker', () => {
  const origJobsDir = process.env.JOBS_DATA_DIR;
  const origCheckpointDir = process.env.CHECKPOINT_DIR;
  const origJobsStore = process.env.JOBS_STORE;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mam-werger-phase3-'));
    process.env.JOBS_DATA_DIR = tempDir;
    process.env.CHECKPOINT_DIR = tempDir;
    process.env.JOBS_STORE = 'file';

    const repoMod = await import('../server/persistence/jobsRepository');
    const workerMod = await import('../server/jobWorker');

    JobsRepositoryClass = repoMod.JobsRepository;
    LongFormJobWorkerClass = workerMod.LongFormJobWorker;
    saveJobSourceTextFn = workerMod.saveJobSourceText;
    loadJobOutputTextFn = workerMod.loadJobOutputText;
    resolveJobSourcePathFn = workerMod.resolveJobSourcePath;
    verifyLongFormIntegrityFn = workerMod.verifyLongFormIntegrity;
    sanitizeDownloadFileNameFn = workerMod.sanitizeDownloadFileName;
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

  it('blocks path traversal in job source paths and sanitizes download filenames', () => {
    expect(() => resolveJobSourcePathFn('../secret')).toThrow();
    expect(() => resolveJobSourcePathFn('job/../../etc/passwd')).toThrow();
    expect(sanitizeDownloadFileNameFn('../../کتێب: ١', 'md')).not.toContain('..');
    expect(sanitizeDownloadFileNameFn('bad/name*?.txt', 'txt')).toMatch(/\.txt$/);
  });

  it('processes chunks, persists per-chunk checkpoints, and passes integrity QA', async () => {
    const repo = new JobsRepositoryClass('file');
    const sourceText = [
      'Paragraph one discusses history in 1924 with citation [1].'.repeat(12),
      'Paragraph two discusses science in 2025 with 45% accuracy [2].'.repeat(12),
    ].join('\n\n');

    const job = await repo.createJob({
      userId: 'worker_user_1',
      type: 'DOCX',
      priority: 'high',
      maxAttempts: 3,
      metadata: {
        title: 'Academic Book',
        sourceLang: 'English',
        targetLang: 'Kurdish (Sorani)',
        style: 'Academic',
        domain: 'academic',
        chunkSize: 550,
      },
    });
    saveJobSourceTextFn(job.id, sourceText);

    const calls: number[] = [];
    const worker = new LongFormJobWorkerClass({
      repo,
      translateChunk: async (input) => {
        calls.push(input.chunkIndex);
        return {
          translatedText: `وەرگێڕانی بەشی ${input.chunkIndex + 1} (1924, 2025, 45%, [1], [2])`,
          modelUsed: 'mock-model',
        };
      },
    });

    const completed = await worker.processJob(job.id, 'worker_user_1');
    expect(completed?.status).toBe('completed');
    expect(completed?.progress).toBe(100);
    expect(calls.length).toBeGreaterThanOrEqual(2);
    expect(completed?.result?.qa?.integrityPassed).toBe(true);

    const assembled = loadJobOutputTextFn(job.id);
    expect(assembled).toContain('وەرگێڕانی بەشی 1');
    expect(assembled).toContain('وەرگێڕانی بەشی 2');
  });

  it('pauses mid-job and resumes from the exact saved checkpoint without retranslating chunk 0', async () => {
    const repo = new JobsRepositoryClass('file');
    const sourceText = [
      'Chunk alpha sentence about philosophy in 1888 [1].'.repeat(12),
      'Chunk beta sentence about literature in 1999 [2].'.repeat(12),
    ].join('\n\n');

    const job = await repo.createJob({
      userId: 'resume_user',
      type: 'DOCX',
      priority: 'high',
      maxAttempts: 3,
      metadata: { title: 'Pause Resume Test', chunkSize: 500 },
    });
    saveJobSourceTextFn(job.id, sourceText);

    const seenIndices: number[] = [];
    const worker = new LongFormJobWorkerClass({
      repo,
      translateChunk: async (input) => {
        seenIndices.push(input.chunkIndex);
        // Simulate user pausing right after chunk 0 finishes
        if (input.chunkIndex === 0) {
          await repo.transitionJob(job.id, 'resume_user', 'pause');
        }
        return {
          translatedText: `دەقی بەشی ${input.chunkIndex + 1} (1888, 1999, [1], [2])`,
          modelUsed: 'mock-model',
        };
      },
    });

    const pausedJob = await worker.processJob(job.id, 'resume_user');
    expect(pausedJob?.status).toBe('paused');
    expect(seenIndices).toEqual([0]);

    const cp = await repo.getCheckpoint(job.id, 'resume_user');
    expect(cp?.completedSegments).toEqual(['seg_0']);

    await repo.transitionJob(job.id, 'resume_user', 'resume');
    const resumedJob = await worker.processJob(job.id, 'resume_user');
    expect(resumedJob?.status).toBe('completed');
    // Chunk 0 must NOT be translated a second time
    expect(seenIndices.filter((i) => i === 0)).toHaveLength(1);
    expect(seenIndices.length).toBeGreaterThanOrEqual(2);
  });

  it('detects missing numbers and citations in long-form integrity report', () => {
    const report = verifyLongFormIntegrityFn(
      'Study in 1995 showed 78% gain [3] and [4].',
      'لێکۆڵینەوەکە ئەنجامی باشی پیشان دا [3].',
      2,
      2
    );
    expect(report.integrityPassed).toBe(false);
    expect(report.missingNumbers).toContain('1995');
    expect(report.missingNumbers).toContain('78%');
    expect(report.missingCitations).toContain('[4]');
  });
});

describe('Phase 3: Publication-Grade DOCX & Safe PDF Export', () => {
  it('parses headings, inline formatting, lists, blockquotes, code, and tables', () => {
    const md = [
      '# سەرناوی سەرەکی',
      '',
      'ئەمە **گرنگە** و *ئەدەبی* و `code` لەگەڵ 2 * 3.',
      '',
      '> وتەیەکی فەلسەفی گرنگ',
      '',
      '- خاڵی یەکەم',
      '- خاڵی دووەم',
      '',
      '| زاراوە | واتا |',
      '| --- | --- |',
      '| Ontology | بوونناسی |',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'paragraph',
      'blockquote',
      'list',
      'table',
    ]);

    const inline = parseInlineMarkdown('ئەمە **گرنگ** و 2 * 3');
    expect(inline.some((r) => r.bold && r.text === 'گرنگ')).toBe(true);
    expect(inline.some((r) => r.text.includes('2 * 3'))).toBe(true);
  });

  it('generates valid RTL OOXML .docx binary with headings, tables, and page numbers', async () => {
    const md = [
      '# بابەتی یەکەم',
      '',
      'دەقێکی **ئەکادیمی** بە کوردیی سۆرانی.',
      '',
      '| سەرچاوە | ساڵ |',
      '| --- | --- |',
      '| کتێبی یەکەم | 2024 |',
    ].join('\n');

    const doc = buildWordDocument(md, {
      title: 'تاقیکردنەوەی وۆرد',
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      qaScore: 98,
    });
    const buffer = await Packer.toBuffer(doc);
    expect(buffer.length).toBeGreaterThan(1500);

    const zip = await JSZip.loadAsync(buffer);
    const xml = await zip.file('word/document.xml')?.async('string');
    expect(xml).toBeTruthy();
    expect(xml).toContain('بابەتی یەکەم');
    expect(xml).toContain('w:bidi');
    expect(xml).toContain('w:tbl');
    expect(xml).toContain('QA: 98/100');

    const bilingualDoc = buildBilingualWordDocument({
      sourceContent: 'First paragraph.',
      translatedContent: 'بڕگەی یەکەم.',
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      title: 'دووستوونی',
    });
    const biBuffer = await Packer.toBuffer(bilingualDoc);
    expect(biBuffer.length).toBeGreaterThan(1500);
  });

  it('escapes untrusted HTML/scripts completely when rendering PDF print HTML', () => {
    const malicious = '# Title <script>alert(1)</script>\n\nText with <img src=x onerror=alert(2)>';
    const html = renderSafeMarkdownToHtml(malicious, 'rtl');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img ');
    expect(html).toContain('&lt;script&gt;');

    const fullPdf = buildPdfPrintHtml({
      translatedContent: malicious,
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
      title: 'Safe <PDF>',
      qaScore: 96,
    });
    expect(fullPdf).toContain('counter(page)');
    expect(fullPdf).toContain('Safe &lt;PDF&gt;');
    expect(sanitizeExportFileName('../bad:file?.docx', 'docx')).toBe('bad_file.docx');
  });
});
