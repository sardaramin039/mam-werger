# MAM WERGÊR — Security Architecture

## Overview
MAM WERGÊR enforces a server-only, defense-in-depth security model across authentication, AI key isolation, file validation, database access control, and HTTP hardening.

## Key Security Controls

### 1. Authentication & Authorization (`server/firebaseAdmin.ts`, `middleware/auth.ts`)
- Every protected `/api/*` route requires a verified Firebase ID token via `Authorization: Bearer <token>`.
- `server/firebaseAdmin.ts` validates tokens against the configured Firebase project using Application Default Credentials (Cloud Run) or explicit service account env vars.
- Development test tokens (`ALLOW_DEV_TEST_TOKENS`) are strictly disabled by default.
- Server-side job and checkpoint operations in `server/persistence/jobsRepository.ts` enforce strict `job.userId === req.user.id` ownership checks (`403 Forbidden` on cross-user access).

### 2. Zero-Trust Firestore Rules (`firestore.rules`)
- Default-deny security rules protect all client-owned collections (`/users`, `/translations`, `/glossary`, `/projects`, `/jobs`).
- Server-only collections (`server_jobs`, `translation_checkpoints`) remain inaccessible to browser clients and are accessed strictly via `firebase-admin`.

### 3. Server-Side Gemini Key Pool (`server/geminiKeyPool.ts`)
- `GEMINI_API_KEYS` and `GEMINI_API_KEY` are read exclusively inside the Node.js server runtime — never prefixed with `VITE_`, bundled, or returned in API responses.
- Automatic round-robin rotation, cooldown on `429` quota exhaustion, and permanent disabling of invalid keys.
- Runtime logs mask key identifiers (`#N (...xxxx)`); `GET /api/gemini-health` exposes only aggregate numeric counts.

### 4. Input, Payload & File Validation (`server.ts`, `middleware/fileValidator.ts`)
- Request bodies are validated with `zod` schemas (`translateRequestSchema`) with explicit length caps.
- Body limits are scoped: `15mb` global JSON, `72mb` strictly on `/api/media/translate`, and `1mb` URL-encoded.
- `validateFileUpload` computes real decoded base64 byte sizes (ignoring untrusted client `fileSize`), sanitizes filenames against path traversal, validates extensions and MIME types, and verifies 48-byte binary magic-number signatures (`%PDF`, `\x89PNG`, `RIFF/WAVE`, `ftyp`, `ID3`, `EBML`, etc.).

### 5. Rate Limiting, CORS & Preview-Safe Headers
- `middleware/rateLimiter.ts` enforces per-IP limits (100 req/min on `/api/*`) with bounded map pruning and clean shutdown (`stopRateLimiterCleanup()`).
- CORS validates exact origins against `ALLOWED_ORIGINS` and exact allowed hostnames (`localhost`, `127.0.0.1`, `.run.app`, `.ai.studio`, `.google.com`) via `new URL(origin).hostname`.
- Security headers disable `X-Powered-By` and set `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), geolocation=(), microphone=(self)`, and conditional HTTPS `Strict-Transport-Security` in production without breaking Preview iframes or Firebase Auth popups.

### 6. Prompt Injection Defense & Safe Error Handling
- Untrusted source excerpts and boundary tokens are neutralized via `sanitizeUntrustedPromptMarkers()` and wrapped inside explicit data delimiters.
- Production error responses suppress internal stack traces and raw SDK messages for `500` and `client_error` failures.
- Server routes wrap Gemini calls in bounded timeouts (`server/timeout.ts`: `90s` / `180s` / `240s`, returning HTTP `504`) and guard client disconnects via `res.on("close")`.
