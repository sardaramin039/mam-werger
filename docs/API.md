# MAM WERGÊR — API Reference

All `/api/*` endpoints are served by Express 5 (`dist/server.cjs`), protected by `middleware/rateLimiter.ts` (100 requests/min/IP), and return JSON. Unknown `/api/*` routes return HTTP `404` JSON (`{ "error": "API route not found." }`).

Protected routes require a verified Firebase ID token header:
```http
Authorization: Bearer <firebase-id-token>
```

---

## Public Endpoints

### `GET /api/health`
Minimal liveness probe used by Cloud Run and Docker `HEALTHCHECK`.
```json
{ "status": "ok" }
```

### `GET /api/gemini-health`
Returns aggregate-only key pool metrics (no keys, prefixes, or suffixes).
```json
{
  "totalKeys": 4,
  "healthyKeys": 4,
  "coolingDownKeys": 0,
  "disabledKeys": 0,
  "earliestRetryInSeconds": 0
}
```

---

## Protected Endpoints

### `GET /api/usage/summary`
Returns the authenticated user's daily request/token usage summary from `server/usageLogger.ts`.

### `POST /api/translate`
Timeout: **180s** (returns `504` on expiry). Validated by `zod` and `validateFileUpload()`.
Supports plain text, document files, images (OCR / description), links, and 2-pass poetic transcreation.

**Request Body:**
```json
{
  "content": "Text string",
  "inputType": "text | file | link | document | live | audio | video",
  "sourceLang": "Auto-Detect",
  "targetLang": "Kurdish Sorani",
  "instructions": "Optional directives",
  "style": "Auto-Detect | Simple/Easy | Formal/Standard | Academic/Formal | Poetic/Literary",
  "domain": "general",
  "taskMode": "translate | ocr | describe | transcribe",
  "useThinking": false,
  "useMaps": false,
  "fileData": "<optional base64>",
  "mimeType": "<optional mime>",
  "fileName": "<optional filename>"
}
```

**Response:**
```json
{
  "translation": "Translated output text",
  "phonetics": "Optional prosodic note",
  "sourceContent": "Optional source text",
  "modelUsed": "gemini-helium"
}
```

### `POST /api/media/translate`
Body limit: **72mb** (max ~50 MB raw audio/video). Timeout: **240s**.
Transcribes and/or translates audio/video with timestamps, speaker diarization, SRT/VTT generation, and optional 2-pass poetic transcreation across all segments.

**Response:** `detectedLanguage`, `durationEstimate`, `mediaType`, `mode`, `fullSourceTranscript`, `fullTranslation`, `segments[]`, `srt`, `vtt`, `modelUsed`.

### `POST /api/youtube-transcript`
Timeout: **90s**. Body: `{ "url": "https://youtube.com/..." }`.
Returns `{ "text": "<retrieved transcript>" }`.

### `POST /api/generate-speech`
Timeout: **180s**. Body: `{ "text": "...", "language": "...", "voice": "Puck | Charon | Kore | Fenrir | Zephyr" }`.
Returns `{ "audioBase64": "...", "mimeType": "audio/wav", "modelUsed": "..." }`.

### `POST /api/extract-terms`
Timeout: **90s**. Body: `{ "text": "...", "sourceLang": "...", "targetLang": "..." }`.
Returns `{ "terms": [{ "source": "...", "target": "...", "category": "...", "note": "..." }], "modelUsed": "..." }`.

---

## Translation Jobs Endpoints (`server/routes/jobsRoutes.ts`)

Backed by `server/persistence/jobsRepository.ts` (`server_jobs` in Firestore when `JOBS_STORE=firestore`, or atomic file-backed `jobManager` in `file` mode). Every operation verifies `job.userId === req.user.id` (`403` on cross-user access, `404` when missing).

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/translation/jobs` | Create a new translation job |
| `GET` | `/api/translation/jobs` | List the current user's jobs |
| `GET` | `/api/translation/jobs/:id` | Fetch single job details |
| `GET` | `/api/translation/jobs/:id/progress` | Fetch job progress and `pipelineState` |
| `POST` | `/api/translation/jobs/:id/pause` | Pause `queued`/`processing` job (`409` if invalid state) |
| `POST` | `/api/translation/jobs/:id/resume` | Resume `paused` job (`409` if invalid state) |
| `POST` | `/api/translation/jobs/:id/cancel` | Cancel active/paused job (`409` if invalid state) |
| `POST` | `/api/translation/jobs/:id/retry` | Retry `failed`/`cancelled` job (`409` if invalid state) |
| `POST` | `/api/long-form/submit-book` | Submit a long-form document job |
| `POST` | `/api/long-form/submit-video` | Submit a long-form video job |
| `GET` | `/api/long-form/job-status/:id` | Check status of a long-form job |
