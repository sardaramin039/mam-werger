import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  geminiKeyPool,
  withGeminiRotation,
  getGeminiPoolHealth,
  parseGeminiApiKeys,
  AllKeysUnavailableError,
} from '../server/geminiKeyPool';

describe('P223: Gemini Key Pool Rotation & Failover', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.GEMINI_API_KEYS;
    delete process.env.GEMINI_API_KEY;
    delete process.env.API_KEY;
    geminiKeyPool.resetForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    geminiKeyPool.resetForTests();
  });

  it('parses mixed legacy AIza and Auth AQ keys across ASCII/Arabic separators without duplicates', () => {
    const parsed = parseGeminiApiKeys(
      '"AIzaSyTestKeyOne12345" ، AQ.AbcDefGhIjKlMnOpQr ; \'AIzaSyTestKeyOne12345\'\nAIzaSyTestKeyTwo67890'
    );
    expect(parsed).toEqual([
      'AIzaSyTestKeyOne12345',
      'AQ.AbcDefGhIjKlMnOpQr',
      'AIzaSyTestKeyTwo67890',
    ]);
  });

  it('rotates to the next healthy key on 429 quota limit and puts the rate-limited key on cooldown', async () => {
    process.env.GEMINI_API_KEYS = 'key-one-111111,key-two-222222';
    geminiKeyPool.resetForTests();

    let attempts = 0;
    const result = await withGeminiRotation(async () => {
      attempts++;
      if (attempts === 1) {
        const err: any = new Error('RESOURCE_EXHAUSTED: quota exceeded, retry in 12s');
        err.status = 429;
        throw err;
      }
      return 'rotated-success';
    });

    expect(result).toBe('rotated-success');
    expect(attempts).toBe(2);

    const health = getGeminiPoolHealth();
    expect(health.totalKeys).toBe(2);
    expect(health.coolingDownKeys).toBe(1);
    expect(health.healthyKeys).toBe(1);
    expect(health.disabledKeys).toBe(0);
  });

  it('disables an invalid key permanently and fails over to a healthy key', async () => {
    process.env.GEMINI_API_KEYS = 'bad-key-111111,good-key-222222';
    geminiKeyPool.resetForTests();

    let attempts = 0;
    const result = await withGeminiRotation(async () => {
      attempts++;
      if (attempts === 1) {
        const err: any = new Error('API key not valid. Please pass a valid API key.');
        err.status = 400;
        throw err;
      }
      return 'recovered-from-invalid-key';
    });

    expect(result).toBe('recovered-from-invalid-key');
    expect(attempts).toBe(2);

    const health = getGeminiPoolHealth();
    expect(health.disabledKeys).toBe(1);
    expect(health.healthyKeys).toBe(1);
  });

  it('does not rotate or penalize keys on client_error (400 bad payload)', async () => {
    process.env.GEMINI_API_KEYS = 'key-one-111111,key-two-222222';
    geminiKeyPool.resetForTests();

    let attempts = 0;
    await expect(
      withGeminiRotation(async () => {
        attempts++;
        const err: any = new Error('Invalid argument: malformed prompt schema');
        err.status = 400;
        throw err;
      })
    ).rejects.toThrow('Invalid argument');

    expect(attempts).toBe(1);
    const health = getGeminiPoolHealth();
    expect(health.healthyKeys).toBe(2);
    expect(health.coolingDownKeys).toBe(0);
    expect(health.disabledKeys).toBe(0);
  });

  it('throws AllKeysUnavailableError with retryAfterSeconds when all keys enter cooldown', async () => {
    process.env.GEMINI_API_KEYS = 'key-one-111111,key-two-222222';
    geminiKeyPool.resetForTests();

    let caught: unknown;
    try {
      await withGeminiRotation(async () => {
        const err: any = new Error('429 RESOURCE_EXHAUSTED retryDelay: 30s');
        err.status = 429;
        throw err;
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AllKeysUnavailableError);
    const unavailable = caught as AllKeysUnavailableError;
    expect(unavailable.statusCode).toBe(429);
    expect(unavailable.retryAfterSeconds).toBeGreaterThan(0);

    const health = getGeminiPoolHealth();
    expect(health.healthyKeys).toBe(0);
    expect(health.coolingDownKeys).toBe(2);
  });

  it('does not retry across keys on ETIMEDOUT when retryOnTimeout is false', async () => {
    process.env.GEMINI_API_KEYS = 'key-one-111111,key-two-222222';
    geminiKeyPool.resetForTests();

    let attempts = 0;
    await expect(
      withGeminiRotation(
        async () => {
          attempts++;
          const err: any = new Error('Request timeout after 25s');
          err.status = 504;
          err.code = 'ETIMEDOUT';
          throw err;
        },
        { maxAttempts: 2, retryOnTimeout: false }
      )
    ).rejects.toThrow('Request timeout');

    expect(attempts).toBe(1);
    const health = getGeminiPoolHealth();
    expect(health.healthyKeys).toBe(2);
  });

  it('uses short cooldown (not 60s) on bare 429 and rotates across more than 16 keys', async () => {
    const keys = Array.from({ length: 25 }, (_, i) => `key-rot-${String(i + 1).padStart(2, '0')}-abcdef`);
    process.env.GEMINI_API_KEYS = keys.join(',');
    geminiKeyPool.resetForTests();

    let attempts = 0;
    const result = await withGeminiRotation(async () => {
      attempts++;
      if (attempts <= 21) {
        const err: any = new Error('RESOURCE_EXHAUSTED: quota exceeded');
        err.status = 429;
        throw err;
      }
      return 'rotated-past-21';
    });

    expect(result).toBe('rotated-past-21');
    expect(attempts).toBe(22);

    const health = getGeminiPoolHealth();
    expect(health.totalKeys).toBe(25);
    expect(health.coolingDownKeys).toBe(21);
    expect(health.healthyKeys).toBe(4);
    expect(health.earliestRetryInSeconds).toBeLessThanOrEqual(15);
  });

  it('returns a short retryAfterSeconds (<=15s, never 60s) when all keys hit bare 429', async () => {
    process.env.GEMINI_API_KEYS = 'key-a-111111,key-b-222222';
    geminiKeyPool.resetForTests();

    let caught: any;
    try {
      await withGeminiRotation(async () => {
        const err: any = new Error('429 RESOURCE_EXHAUSTED');
        err.status = 429;
        throw err;
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AllKeysUnavailableError);
    expect(caught.retryAfterSeconds).toBeGreaterThan(0);
    expect(caught.retryAfterSeconds).toBeLessThanOrEqual(5);
  });

  it('decodes @google/genai v2 GoogleGenAiError body so HTTP 400 API_KEY_INVALID rotates cleanly', async () => {
    process.env.GEMINI_API_KEYS = 'bad-v2-key-111111,good-v2-key-222222';
    geminiKeyPool.resetForTests();

    let attempts = 0;
    const result = await withGeminiRotation(async () => {
      attempts++;
      if (attempts === 1) {
        const err: any = new Error('API error occurred: {"httpMeta":{"response":{},"request":{}}}');
        err.name = 'CreateInteractionClientError';
        err.statusCode = 400;
        err.body = JSON.stringify({
          error: {
            code: 400,
            message: 'API key not valid. Please pass a valid API key.',
            status: 'INVALID_ARGUMENT',
            details: [{ reason: 'API_KEY_INVALID' }],
          },
        });
        throw err;
      }
      return 'rotated-after-v2-400';
    });

    expect(result).toBe('rotated-after-v2-400');
    expect(attempts).toBe(2);
    const health = getGeminiPoolHealth();
    expect(health.disabledKeys).toBe(1);
    expect(health.healthyKeys).toBe(1);
  });

  it('extracts readable error messages and strips raw httpMeta noise while redacting keys', async () => {
    const { extractReadableGeminiError } = await import('../server/geminiKeyPool');

    const withBody: any = new Error('API error occurred: {"httpMeta":{"response":{},"request":{}}}');
    withBody.statusCode = 400;
    withBody.body = JSON.stringify({
      error: {
        status: 'INVALID_ARGUMENT',
        message: 'Bad key AQ.SecretToken1234567890 on request',
      },
    });
    expect(extractReadableGeminiError(withBody)).toBe(
      'INVALID_ARGUMENT: Bad key [REDACTED_KEY] on request'
    );

    const emptyBody: any = new Error('API error occurred: {"httpMeta":{"response":{},"request":{}}}');
    emptyBody.statusCode = 400;
    emptyBody.body = '';
    expect(extractReadableGeminiError(emptyBody)).not.toContain('httpMeta');
    expect(extractReadableGeminiError(emptyBody)).toContain('HTTP 400');
  });
});
