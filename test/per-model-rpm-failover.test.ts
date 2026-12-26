import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockCreate = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: class FakeGoogleGenAI {
    public interactions = { create: (...args: any[]) => mockCreate(...args) };
    constructor(_opts: any) {}
  },
}));

import {
  classifyGeminiError,
  extractReadableGeminiError,
  withGeminiRotation,
  getGeminiPoolHealth,
  AllKeysUnavailableError,
} from '../server/geminiKeyPool';
import {
  clearUnavailableModelsForTests,
  isModelUnavailable,
  isPerModelQuotaError,
  markModelUnavailable,
} from '../server/modelConfig';
import { executeInteractionWithModelChain } from '../server/textPipeline';

describe('Per-model RPM 429 failover with single Free Tier API key', () => {
  const originalKey = process.env.GEMINI_API_KEY;
  const originalKeys = process.env.GEMINI_API_KEYS;

  beforeEach(() => {
    delete process.env.GEMINI_API_KEYS;
    process.env.GEMINI_API_KEY = 'AIzaSyFakeSingleFreeTierKeyForUnitTest1234';
    clearUnavailableModelsForTests();
    mockCreate.mockReset();
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    if (originalKeys === undefined) delete process.env.GEMINI_API_KEYS;
    else process.env.GEMINI_API_KEYS = originalKeys;
  });

  it('classifies modern per-model RPM 429 (model: gemini-...) without locking out the key', async () => {
    const rpmErr: any = new Error(
      'RESOURCE_EXHAUSTED: Quota exceeded for metric: generate_content_free_tier_requests, limit: 5, model: gemini-3-flash-preview. Please retry in 13s.'
    );
    rpmErr.status = 429;

    const cls = classifyGeminiError(rpmErr);
    expect(cls.category).toBe('quota');
    expect(cls.isPerModelQuota).toBe(true);
    expect(cls.isDailyQuota).toBe(false);
    expect(cls.retryAfterMs).toBe(13_000);
    expect(isPerModelQuotaError(rpmErr)).toBe(true);

    // Must throw the raw 429 (NOT AllKeysUnavailableError) and keep the single key healthy!
    let caught: any;
    try {
      await withGeminiRotation(async () => {
        throw rpmErr;
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe(rpmErr);
    expect(caught).not.toBeInstanceOf(AllKeysUnavailableError);
    expect(getGeminiPoolHealth().healthyKeys).toBe(1);
  });

  it('fails over seamlessly from rate-limited gemini-3-flash-preview to gemini-3.5-flash-lite', async () => {
    const rpmErr: any = new Error(
      'RESOURCE_EXHAUSTED: Quota exceeded for metric: generate_content_free_tier_requests, limit: 5, model: gemini-3-flash-preview. Please retry in 13s.'
    );
    rpmErr.status = 429;

    mockCreate
      .mockRejectedValueOnce(rpmErr)
      .mockResolvedValueOnce({ output_text: 'سڵاو، بەخێر بێن.' });

    const res = await executeInteractionWithModelChain({
      input: 'Hello, welcome.',
      models: ['gemini-3-flash-preview', 'gemini-3.5-flash-lite'],
      thinkingLevel: 'low',
    });

    expect(res.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(res.outputText).toBe('سڵاو، بەخێر بێن.');
    expect(isModelUnavailable('gemini-3-flash-preview')).toBe(true);
    expect(isModelUnavailable('gemini-3.5-flash-lite')).toBe(false);
    expect(getGeminiPoolHealth().healthyKeys).toBe(1);
  });

  it('supports short RPM cooldown TTLs in markModelUnavailable', () => {
    vi.useFakeTimers();
    try {
      markModelUnavailable('gemini-3-flash-preview', 15_000);
      expect(isModelUnavailable('gemini-3-flash-preview')).toBe(true);
      vi.advanceTimersByTime(16_000);
      expect(isModelUnavailable('gemini-3-flash-preview')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recognizes alternate per-model 429 wording without locking out the key', async () => {
    const err1: any = new Error(
      'Rate limit exceeded for gemini-3-flash (limit: 5 requests per minute on Free Tier).'
    );
    err1.status = 429;
    expect(classifyGeminiError(err1).isPerModelQuota).toBe(true);
    expect(isPerModelQuotaError(err1)).toBe(true);

    const err2: any = new Error('RESOURCE_EXHAUSTED: generate_content_free_tier_requests exceeded');
    err2.status = 429;
    expect(classifyGeminiError(err2).isPerModelQuota).toBe(true);
    expect(isPerModelQuotaError(err2)).toBe(true);
  });

  it('waits once and recovers on a single-key short non-model 429 cooldown instead of failing immediately', async () => {
    vi.useFakeTimers();
    try {
      const { geminiKeyPool } = await import('../server/geminiKeyPool');
      geminiKeyPool.resetForTests();

      let calls = 0;
      const promise = withGeminiRotation(
        async () => {
          calls++;
          if (calls === 1) {
            const err: any = new Error('RESOURCE_EXHAUSTED: burst limit');
            err.status = 429;
            throw err;
          }
          return 'recovered-after-short-cooldown';
        },
        { requestTimeoutMs: 20_000 }
      );

      await vi.advanceTimersByTimeAsync(2_500);
      const res = await promise;
      expect(res).toBe('recovered-after-short-cooldown');
      expect(calls).toBe(2);
      expect(getGeminiPoolHealth().healthyKeys).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits once in textPipeline when a brief AllKeysUnavailableError 429 cooldown is active', async () => {
    vi.useFakeTimers();
    try {
      const { geminiKeyPool } = await import('../server/geminiKeyPool');
      geminiKeyPool.resetForTests();

      // Put the single key into a brief 2s cooldown before executeInteractionWithModelChain runs
      await withGeminiRotation(
        async () => {
          const err: any = new Error('RESOURCE_EXHAUSTED: burst limit');
          err.status = 429;
          throw err;
        },
        { maxAttempts: 1 }
      ).catch(() => {});

      expect(getGeminiPoolHealth().coolingDownKeys).toBe(1);

      let attempts = 0;
      mockCreate.mockImplementation(async () => {
        attempts++;
        return { output_text: 'وەرگێڕانی سەرکەوتوو' };
      });

      const promise = executeInteractionWithModelChain({
        input: 'Successful translation',
        models: ['gemini-3-flash-preview', 'gemini-3.5-flash-lite'],
        totalBudgetMs: 40_000,
        perModelTimeoutMs: 20_000,
      });

      await vi.advanceTimersByTimeAsync(3_000);
      const res = await promise;
      expect(res.outputText).toBe('وەرگێڕانی سەرکەوتوو');
      expect(attempts).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not auto-launch startup benchmark probes unless AUTO_MODEL_OPTIMIZER_ON_STARTUP is true', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevStartup = process.env.AUTO_MODEL_OPTIMIZER_ON_STARTUP;
    const prevDisable = process.env.DISABLE_AUTO_MODEL_OPTIMIZER;
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    try {
      process.env.NODE_ENV = 'development';
      delete process.env.AUTO_MODEL_OPTIMIZER_ON_STARTUP;
      delete process.env.DISABLE_AUTO_MODEL_OPTIMIZER;

      const { startWeeklyModelOptimizer, stopWeeklyModelOptimizer } = await import(
        '../server/autoModelOptimizer'
      );
      setTimeoutSpy.mockClear();
      startWeeklyModelOptimizer();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      stopWeeklyModelOptimizer();
    } finally {
      setTimeoutSpy.mockRestore();
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevStartup === undefined) delete process.env.AUTO_MODEL_OPTIMIZER_ON_STARTUP;
      else process.env.AUTO_MODEL_OPTIMIZER_ON_STARTUP = prevStartup;
      if (prevDisable === undefined) delete process.env.DISABLE_AUTO_MODEL_OPTIMIZER;
      else process.env.DISABLE_AUTO_MODEL_OPTIMIZER = prevDisable;
    }
  });

  it('strips leading status from empty 429 httpMeta noise and decodes nested cause.body', async () => {
    const { extractReadableGeminiError } = await import('../server/geminiKeyPool');

    const opaque429: any = new Error(
      '429 API error occurred: {"httpMeta":{"response":{},"request":{}}}'
    );
    opaque429.statusCode = 429;
    opaque429.body = '';
    const opaqueReadable = extractReadableGeminiError(opaque429);
    expect(opaqueReadable).not.toContain('httpMeta');
    expect(opaqueReadable).toContain('HTTP 429');

    const nested429: any = new Error(
      '429 API error occurred: {"httpMeta":{"response":{},"request":{}}}'
    );
    nested429.statusCode = 429;
    nested429.body = '';
    nested429.cause = {
      body: JSON.stringify({
        error: {
          code: 'too_many_requests',
          message: 'Rate limit exceeded for model gemini-3-flash (limit: 5 requests per minute on Free Tier). Please retry in 12s.',
        },
      }),
    };
    const cls = classifyGeminiError(nested429);
    expect(cls.isPerModelQuota).toBe(true);
    expect(cls.retryAfterMs).toBe(12_000);
    expect(extractReadableGeminiError(nested429)).toContain('gemini-3-flash');
  });

  it('caps consecutive 429 key rotations at 3 on a large key pool and fails over to the next model', async () => {
    const { geminiKeyPool } = await import('../server/geminiKeyPool');
    const keys = Array.from({ length: 12 }, (_, i) => `AIzaSyPoolKey${String(i + 1).padStart(2, '0')}TestValueXYZ`);
    process.env.GEMINI_API_KEYS = keys.join(',');
    geminiKeyPool.resetForTests();

    const opaque429: any = new Error(
      '429 API error occurred: {"httpMeta":{"response":{},"request":{}}}'
    );
    opaque429.status = 429;
    opaque429.statusCode = 429;
    opaque429.body = '';

    let calls = 0;
    mockCreate.mockImplementation(async (req: any) => {
      calls++;
      if (req.model === 'gemini-3-flash-preview') {
        throw opaque429;
      }
      return { output_text: 'سڵاو لە مۆدێلی دووەم' };
    });

    const res = await executeInteractionWithModelChain({
      input: 'Hello from fallback model',
      models: ['gemini-3-flash-preview', 'gemini-3.5-flash-lite'],
      totalBudgetMs: 40_000,
      perModelTimeoutMs: 20_000,
    });

    expect(res.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(res.outputText).toBe('سڵاو لە مۆدێلی دووەم');
    // 3 attempts on gemini-3-flash-preview (capped!) + 1 success on gemini-3.5-flash-lite = 4 calls total
    expect(calls).toBe(4);
    const health = getGeminiPoolHealth();
    expect(health.totalKeys).toBe(12);
    expect(health.coolingDownKeys).toBe(3);
    expect(health.healthyKeys).toBe(9);
    expect(isModelUnavailable('gemini-3-flash-preview')).toBe(true);
    expect(isModelUnavailable('gemini-3.5-flash-lite')).toBe(false);
  });

  it('omits thinking_level on flash-lite/2.5-flash and cools down stalling models after timeout', async () => {
    const { geminiKeyPool } = await import('../server/geminiKeyPool');
    process.env.GEMINI_API_KEY = 'AIzaSyFakeSingleFreeTierKeyForUnitTest1234';
    delete process.env.GEMINI_API_KEYS;
    geminiKeyPool.resetForTests();

    const timeoutErr: any = new Error('Request timeout after 15s');
    timeoutErr.status = 504;
    timeoutErr.code = 'ETIMEDOUT';

    mockCreate
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({ output_text: 'سڵاو بە خێرایی' });

    const res = await executeInteractionWithModelChain({
      input: 'Fast hello',
      models: ['gemini-3-flash-preview', 'gemini-3.5-flash-lite'],
      thinkingLevel: 'low',
      totalBudgetMs: 40_000,
      perModelTimeoutMs: 15_000,
    });

    expect(mockCreate.mock.calls[0][0].generation_config).toEqual({ thinking_level: 'low' });
    expect(mockCreate.mock.calls[1][0].generation_config).toBeUndefined();
    expect(res.modelUsed).toBe('gemini-3.5-flash-lite');
    expect(isModelUnavailable('gemini-3-flash-preview')).toBe(true);
  });

  it('caps per-model RPM 429 rotation at 3 keys on a large pool instead of hammering all keys', async () => {
    const { geminiKeyPool } = await import('../server/geminiKeyPool');
    const keys = Array.from({ length: 12 }, (_, i) => `AIzaSyRpmPool${String(i + 1).padStart(2, '0')}TestKeyXYZ`);
    process.env.GEMINI_API_KEYS = keys.join(',');
    geminiKeyPool.resetForTests();

    const perModelRpmErr: any = new Error(
      'Rate limit exceeded for model gemini-3-flash (limit: 5 requests per minute on Free Tier). Please retry in 58s.'
    );
    perModelRpmErr.status = 429;

    let calls = 0;
    mockCreate.mockImplementation(async (req: any) => {
      calls++;
      if (req.model === 'gemini-3-flash-preview') {
        throw perModelRpmErr;
      }
      return { output_text: 'وەرگێڕان لە مۆدێلی جێگرەوە' };
    });

    const res = await executeInteractionWithModelChain({
      input: 'Translate me',
      models: ['gemini-3-flash-preview', 'gemini-3.5-flash-lite'],
      totalBudgetMs: 40_000,
      perModelTimeoutMs: 20_000,
    });

    expect(res.modelUsed).toBe('gemini-3.5-flash-lite');
    // 3 attempts on gemini-3-flash-preview (capped!) + 1 success on gemini-3.5-flash-lite = 4 calls total
    expect(calls).toBe(4);
    expect(getGeminiPoolHealth().healthyKeys).toBe(12);
    expect(isModelUnavailable('gemini-3-flash-preview')).toBe(true);
  });

  it('formats daily Free Tier quota distinctly from brief RPM rate limits', async () => {
    const { formatFriendlyGeminiError } = await import('../server/errorResponder');
    const dailyErr: any = new Error(
      'Rate limit exceeded for model gemini-3-flash (limit: 20 requests per day on Free Tier).'
    );
    dailyErr.status = 429;
    const formatted = formatFriendlyGeminiError(dailyErr);
    expect(formatted.status).toBe(429);
    expect(formatted.message).toContain('Daily Quota Limit');
  });

  it('extracts google.rpc.ErrorInfo reason and metadata from opaque 429 bodies', () => {
    const rpcErr: any = new Error(
      '429 API error occurred: {"httpMeta":{"response":{},"request":{}}}'
    );
    rpcErr.status = 429;
    rpcErr.statusCode = 429;
    rpcErr.body = JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded.',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'RATE_LIMIT_EXCEEDED',
            metadata: {
              model: 'gemini-3-flash-preview',
              quota_limit: 'GenerateContentRequestsPerMinute',
            },
          },
        ],
      },
    });
    const readable = extractReadableGeminiError(rpcErr);
    expect(readable).toContain('reason=RATE_LIMIT_EXCEEDED');
    expect(readable).toContain('model=gemini-3-flash-preview');
    expect(readable).toContain('quota_limit=GenerateContentRequestsPerMinute');
  });

  it('orders translate_academic and translate_thinking chains with high-quota models first by default', async () => {
    const origPro = process.env.TRANSLATION_PRO_MODEL;
    delete process.env.TRANSLATION_PRO_MODEL;
    try {
      const { getModelChainForTask } = await import('../server/modelConfig');
      expect(getModelChainForTask('translate_academic')).toEqual([
        'gemini-3.5-flash-lite',
        'gemini-2.5-flash',
        'gemini-3-flash-preview',
      ]);
      expect(getModelChainForTask('translate_thinking')).toEqual([
        'gemini-3.5-flash-lite',
        'gemini-2.5-flash',
        'gemini-3-flash-preview',
      ]);
    } finally {
      if (origPro === undefined) delete process.env.TRANSLATION_PRO_MODEL;
      else process.env.TRANSLATION_PRO_MODEL = origPro;
    }
  });

  it('falls back to a distinct backup GEMINI_API_KEY only after primary GEMINI_API_KEYS models fail with 429', async () => {
    const { geminiKeyPool } = await import('../server/geminiKeyPool');
    process.env.GEMINI_API_KEYS = 'AIzaSyPrimaryKeyOne11111,AIzaSyPrimaryKeyTwo22222';
    process.env.GEMINI_API_KEY = 'AIzaSyBackupHealthyKey99999';
    geminiKeyPool.resetForTests();

    const rateErr: any = new Error('Quota exceeded');
    rateErr.status = 429;
    let callCount = 0;
    mockCreate.mockImplementation(async () => {
      callCount++;
      // Fail both primary GEMINI_API_KEYS calls so AllKeysUnavailableError triggers backup key
      if (callCount <= 2) {
        throw rateErr;
      }
      return { output_text: 'سڵاو لە کلیلی پشتیوان' };
    });

    const res = await executeInteractionWithModelChain({
      input: 'Backup test',
      models: ['gemini-3.5-flash-lite', 'gemini-2.5-flash'],
      totalBudgetMs: 40_000,
      perModelTimeoutMs: 15_000,
    });

    expect(res.outputText).toBe('سڵاو لە کلیلی پشتیوان');
    expect(callCount).toBe(3);
  });
});
