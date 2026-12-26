import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSystemInstruction } from '../server/prompts';
import { getModelForTask, getThinkingLevel, MODEL_CONFIG } from '../server/modelConfig';
import { parseJsonObject, parseJsonArray, stripCodeFences } from '../server/jsonParser';
import { withTimeout, RequestTimeoutError } from '../server/timeout';
import { logUsage, getUsageSummary, extractSdkTokens } from '../server/usageLogger';
import {
  jobManager,
  JobTransitionError,
  JobNotFoundError,
  JobForbiddenError,
} from '../services/jobManager';

describe('P1 Refactor Modules', () => {
  it('composes compact system instructions well under 3,500 chars', () => {
    const standard = buildSystemInstruction({
      taskMode: 'translate',
      register: 'Formal/Standard',
      targetLang: 'Kurdish Sorani',
    });
    const ocr = buildSystemInstruction({ taskMode: 'ocr' });
    const media = buildSystemInstruction({
      taskMode: 'translate',
      register: 'Simple/Easy',
      targetLang: 'Kurdish Sorani',
      isMedia: true,
    });
    const academic = buildSystemInstruction({
      taskMode: 'translate',
      register: 'Academic/Formal',
      domain: 'Medicine & Biology',
      targetLang: 'Kurdish Sorani',
    });

    expect(standard.length).toBeLessThan(3500);
    expect(ocr.length).toBeLessThan(1500);
    expect(media.length).toBeLessThan(3500);
    expect(academic).toContain('ACADEMIC & SCIENTIFIC MODE');
    expect(ocr).toContain('Forensic OCR Engine');
    expect(media).toContain('AUDIO / VIDEO SUBTITLE INTEGRITY');
  });

  it('routes models and thinking levels cleanly via modelConfig', () => {
    expect(getModelForTask('ocr')).toBe(MODEL_CONFIG.fast);
    expect(getModelForTask('translate_standard')).toBe(MODEL_CONFIG.balanced);
    expect(getModelForTask('translate_academic')).toBe(MODEL_CONFIG.pro);
    expect(getModelForTask('audio_transcribe')).toBe(MODEL_CONFIG.transcribe);
    expect(getModelForTask('tts')).toBe(MODEL_CONFIG.tts);

    expect(getThinkingLevel('translate_standard', false)).toBe('minimal');
    expect(getThinkingLevel('translate_standard', true)).toBe('high');
    expect(getThinkingLevel('translate_academic', false)).toBe('minimal');
    expect(getThinkingLevel('translate_poetic', false)).toBe('minimal');
  });

  it('parses fenced and inline JSON objects and arrays safely', () => {
    expect(stripCodeFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(parseJsonObject<{ translation: string }>('Here:\n```json\n{"translation":"سڵاو"}\n```')).toEqual({
      translation: 'سڵاو',
    });
    expect(parseJsonArray<{ source: string }>('Output: [{"source":"term"}] trailing')).toEqual([
      { source: 'term' },
    ]);
    expect(parseJsonObject('not valid json')).toBeNull();
    expect(parseJsonArray('not valid array')).toBeNull();
  });

  it('enforces server-side timeouts with RequestTimeoutError (504)', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 500, 'test')).resolves.toBe('ok');
    await expect(
      withTimeout(new Promise((resolve) => setTimeout(resolve, 200)), 20, 'slow-call')
    ).rejects.toBeInstanceOf(RequestTimeoutError);

    try {
      await withTimeout(new Promise((resolve) => setTimeout(resolve, 200)), 20, 'slow-call');
    } catch (err: any) {
      expect(err.statusCode).toBe(504);
    }
  });

  describe('usageLogger', () => {
    const prevLimitFlag = process.env.ENFORCE_DAILY_COST_LIMIT;

    afterEach(() => {
      if (prevLimitFlag === undefined) delete process.env.ENFORCE_DAILY_COST_LIMIT;
      else process.env.ENFORCE_DAILY_COST_LIMIT = prevLimitFlag;
    });

    it('extracts real SDK tokens or estimates cleanly and logs summary', () => {
      const real = extractSdkTokens({ total_input_tokens: 120, total_output_tokens: 45 }, 1000, 1000);
      expect(real).toEqual({ inputTokens: 120, outputTokens: 45, estimated: false });

      const est = extractSdkTokens(undefined, 400, 100);
      expect(est).toEqual({ inputTokens: 100, outputTokens: 25, estimated: true });

      delete process.env.ENFORCE_DAILY_COST_LIMIT;
      const uid = `usage-user-${Date.now()}`;
      logUsage({
        userId: uid,
        route: '/api/translate',
        taskMode: 'translate',
        model: 'gemini-helium',
        inputChars: 800,
        outputChars: 400,
        latencyMs: 123,
        status: 'success',
      });

      const summary = getUsageSummary(uid);
      expect(summary.requestCount).toBe(1);
      expect(summary.totalTokens).toBe(300);
      expect(summary.estimatedCostUSD).toBeGreaterThan(0);
    });
  });

  describe('jobManager transitions and persistence', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mamwerger-jobs-'));
    const prevJobsDir = process.env.JOBS_DATA_DIR;

    beforeEach(() => {
      process.env.JOBS_DATA_DIR = tempDir;
    });

    afterEach(() => {
      if (prevJobsDir === undefined) delete process.env.JOBS_DATA_DIR;
      else process.env.JOBS_DATA_DIR = prevJobsDir;
    });

    it('validates pause, resume, cancel, and retry transitions and blocks invalid ones with 409', () => {
      const uid = `job-user-${Date.now()}`;
      const job = jobManager.createJob({
        userId: uid,
        type: 'TRANSLATION',
        priority: 'normal',
        maxAttempts: 3,
      });

      expect(job.status).toBe('queued');
      expect(() => jobManager.transitionJob(job.id, uid, 'resume')).toThrowError(JobTransitionError);
      expect(() => jobManager.transitionJob(job.id, uid, 'retry')).toThrowError(JobTransitionError);

      const paused = jobManager.transitionJob(job.id, uid, 'pause');
      expect(paused.status).toBe('paused');

      const resumed = jobManager.transitionJob(job.id, uid, 'resume');
      expect(resumed.status).toBe('processing');

      const cancelled = jobManager.transitionJob(job.id, uid, 'cancel');
      expect(cancelled.status).toBe('cancelled');
      expect(() => jobManager.transitionJob(job.id, uid, 'pause')).toThrowError(JobTransitionError);

      const retried = jobManager.transitionJob(job.id, uid, 'retry');
      expect(retried.status).toBe('queued');
      expect(retried.attempts).toBe(0);

      expect(() => jobManager.transitionJob('missing-id', uid, 'pause')).toThrowError(JobNotFoundError);
      expect(() => jobManager.transitionJob(job.id, 'other-user', 'pause')).toThrowError(JobForbiddenError);

      const persistedPath = path.join(tempDir, 'jobs.json');
      expect(fs.existsSync(persistedPath)).toBe(true);
    });
  });
});
