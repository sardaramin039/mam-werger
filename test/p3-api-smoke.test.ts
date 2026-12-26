import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn, ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { validateFileUpload } from '../middleware/fileValidator';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        srv.close((err) => (err ? reject(err) : resolve(port)));
      } else {
        srv.close(() => reject(new Error('Could not resolve ephemeral port')));
      }
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

function invokeFileValidator(body: Record<string, any>, options?: Parameters<typeof validateFileUpload>[0]) {
  const mw = validateFileUpload(options);
  let nextCalled = false;
  let statusCode = 200;
  let jsonPayload: any = null;

  const req: any = { body };
  const res: any = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      jsonPayload = payload;
      return res;
    },
  };

  mw(req, res, () => {
    nextCalled = true;
  });

  return { nextCalled, statusCode, jsonPayload };
}

describe('P3: Production Server API Smoke & Contract Tests', () => {
  let child: ChildProcess | null = null;
  let baseUrl = '';
  let exitPromise: Promise<number | null> | null = null;
  let serverStderr = '';

  beforeAll(async () => {
    const serverBundle = join(process.cwd(), 'dist', 'server.cjs');
    if (!existsSync(serverBundle)) {
      execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
        stdio: 'pipe',
      });
    }

    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;

    child = spawn(process.execPath, [serverBundle], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port),
        JOBS_STORE: 'file',
        ALLOW_DEV_TEST_TOKENS: 'false',
        ALLOWED_ORIGINS: 'https://trusted.mam-werger.app',
        GEMINI_API_KEYS: 'dummy_key_1,dummy_key_2',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stderr?.on('data', (chunk) => {
      serverStderr += chunk.toString();
    });

    exitPromise = new Promise<number | null>((resolve) => {
      child!.once('exit', (code) => resolve(code));
    });

    await waitForHealth(baseUrl);
  }, 60_000);

  afterAll(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      if (exitPromise) {
        const code = await Promise.race([
          exitPromise,
          new Promise<number | null>((r) => setTimeout(() => r(null), 5_000)),
        ]);
        if (code === null && child.exitCode === null) {
          child.kill('SIGKILL');
        }
      }
    }
  });

  it('GET /api/health returns 200 { status: "ok" } with Preview-safe security headers and no x-powered-by', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });

    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('permissions-policy')).toContain('microphone=(self)');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('GET /api/gemini-health returns ONLY aggregate numeric fields without exposing keys', async () => {
    const res = await fetch(`${baseUrl}/api/gemini-health`);
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('dummy_key');

    const data = JSON.parse(bodyText);
    const expectedKeys = [
      'coolingDownKeys',
      'disabledKeys',
      'earliestRetryInSeconds',
      'healthyKeys',
      'totalKeys',
    ];
    expect(Object.keys(data).sort()).toEqual(expectedKeys);
    for (const key of expectedKeys) {
      expect(typeof data[key]).toBe('number');
    }
    expect(data.totalKeys).toBe(2);
    expect(data.healthyKeys).toBe(2);
  });

  it('returns 404 JSON (not index.html) for unknown /api/* routes', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type') || '').toContain('application/json');
    const data = await res.json();
    expect(data).toHaveProperty('error');
  });

  it('rejects unauthenticated requests to protected routes with 401 JSON', async () => {
    const translateRes = await fetch(`${baseUrl}/api/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'hello' }),
    });
    expect(translateRes.status).toBe(401);
    expect(translateRes.headers.get('content-type') || '').toContain('application/json');

    const usageRes = await fetch(`${baseUrl}/api/usage/summary`);
    expect(usageRes.status).toBe(401);
    expect(usageRes.headers.get('content-type') || '').toContain('application/json');

    const mediaRes = await fetch(`${baseUrl}/api/media/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaData: 'AAAA', mimeType: 'audio/mp3' }),
    });
    expect(mediaRes.status).toBe(401);
    expect(mediaRes.headers.get('content-type') || '').toContain('application/json');
  });

  it('rejects untrusted cross-origin requests via CORS', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('exits cleanly with code 0 on SIGTERM', async () => {
    expect(child).not.toBeNull();
    child!.kill('SIGTERM');
    const code = await exitPromise;
    expect(code, `Server stderr:\n${serverStderr}`).toBe(0);
  });
});

describe('P3: fileValidator edge cases', () => {
  it('rejects mismatched magic bytes disguised with .pdf or .mp3 extension', () => {
    const fakePayload = Buffer.from('NOT_A_REAL_BINARY_HEADER_PAYLOAD').toString('base64');

    const pdfRes = invokeFileValidator({
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      fileData: fakePayload,
    });
    expect(pdfRes.nextCalled).toBe(false);
    expect(pdfRes.statusCode).toBe(400);
    expect(pdfRes.jsonPayload?.error).toMatch(/signature validation failed/i);

    const mp3Res = invokeFileValidator({
      fileName: 'audio.mp3',
      mimeType: 'audio/mpeg',
      fileData: fakePayload,
    });
    expect(mp3Res.nextCalled).toBe(false);
    expect(mp3Res.statusCode).toBe(400);
    expect(mp3Res.jsonPayload?.error).toMatch(/signature validation failed/i);
  });

  it('rejects fileData exceeding size cap even when client-supplied fileSize lies', () => {
    const oversizedPdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x41)]);
    const res = invokeFileValidator(
      {
        fileName: 'big.pdf',
        mimeType: 'application/pdf',
        fileSize: 10,
        fileData: oversizedPdf.toString('base64'),
      },
      { maxSizeBytes: 512 }
    );
    expect(res.nextCalled).toBe(false);
    expect(res.statusCode).toBe(400);
    expect(res.jsonPayload?.error).toMatch(/exceeds maximum allowed limit/i);
  });

  it('accepts valid minimal PDF and PNG header signatures', () => {
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF').toString('base64');
    const pdfRes = invokeFileValidator({
      fileName: 'valid.pdf',
      mimeType: 'application/pdf',
      fileData: validPdf,
    });
    expect(pdfRes.nextCalled).toBe(true);
    expect(pdfRes.statusCode).toBe(200);

    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]).toString('base64');
    const pngRes = invokeFileValidator({
      fileName: 'pixel.png',
      mimeType: 'image/png',
      fileData: validPng,
    });
    expect(pngRes.nextCalled).toBe(true);
    expect(pngRes.statusCode).toBe(200);
  });
});
