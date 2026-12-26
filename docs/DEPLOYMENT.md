# MAM WERGÊR — Deployment Guide (Cloud Run)

## 1. Architecture Overview

MAM WERGÊR runs as a single hardened Node.js 24 container serving both the compiled React/Vite frontend (`dist/`) and the Express 5 API backend (`dist/server.cjs`) on port `8080`.

- **Base image**: `node:24-slim` (multi-stage `Dockerfile`, non-root `node` user, zero `devDependencies` in runner stage)
- **Database**: Named Firebase Firestore database `ai-studio-mamwergr-50fc326b-5195-447f-bc2c-0704e6196aae` (configured in `firebase-applet-config.json` and read by `server/firebaseAdmin.ts`)
- **Server-only collections**: `server_jobs`, `translation_checkpoints`, `server_worker_queue`, `server_job_sources` (chunked `parts/` subcollection, ≤700 KB UTF-8 per doc), and `server_job_outputs` (accessed exclusively via `firebase-admin`, denied to clients by `firestore.rules` default-deny)
- **Built-in Kurdish (Sorani) lexicon**: Bundled across 7 domains (`academic`, `legal`, `religious`, `medical`, `technology`, `economics`, `literary`) with English & Arabic matching and authenticated lookup routes (`/api/dictionary/stats`, `/api/dictionary/search`)
- **AI provider**: Server-side `@google/genai` SDK via `server/geminiKeyPool.ts` (never exposed to the browser)

## 2. Cloud Run Environment Variables & Secrets

### Runtime Environment Variables
```env
PORT=8080
NODE_ENV=production
JOBS_STORE=firestore
ALLOWED_ORIGINS=https://your-service-domain.run.app
ENFORCE_DAILY_COST_LIMIT=false
```

### Secret Manager (Never commit or bake into Docker images)
Mount `GEMINI_API_KEYS` (comma-, semicolon-, or newline-separated pool) from **Google Cloud Secret Manager** into Cloud Run. A single key via `GEMINI_API_KEY` is also supported as a fallback.

### Optional Model Overrides (`server/modelConfig.ts`)
```env
TRANSLATION_FAST_MODEL=gemini-2.5-flash
TRANSLATION_BALANCED_MODEL=gemini-helium
TRANSLATION_PRO_MODEL=gemini-helium
TRANSCRIBE_MODEL=gemini-3.5-transcribe
TTS_MODEL=gemini-3.8-flash-lite-tts
FIREBASE_DATABASE_ID=ai-studio-mamwergr-50fc326b-5195-447f-bc2c-0704e6196aae
```

### Local / Preview Notes
- Set `JOBS_STORE=file` locally (default in non-production) to use atomic file-backed persistence under `.data/`.
- `firebase-applet-config.json` is copied into the container image because it holds only public Firebase client identifiers (`projectId`, `firestoreDatabaseId`) and contains no private keys.

## 3. IAM Roles & Firebase Console Setup

Grant the Cloud Run runtime service account:
- `roles/datastore.user` — read/write access to the named Firestore database for `server_jobs` and `translation_checkpoints`
- `roles/secretmanager.secretAccessor` — read `GEMINI_API_KEYS` from Secret Manager

In **Firebase Console → Authentication → Settings → Authorized domains**, add your deployed Cloud Run domain so Google Sign-In popups work properly.

## 4. Build, Container & Launch Commands

```bash
# Local typecheck, unit tests, security suite, and production build
npm run test:ci

# Start compiled production server
npm run start

# Build container image locally
docker build -t mam-werger:local .

# Run container locally (pass secrets at runtime only)
docker run --rm -p 8080:8080 \
  -e NODE_ENV=production \
  -e JOBS_STORE=file \
  -e GEMINI_API_KEYS="your_key_here" \
  mam-werger:local
```

## 5. CI/CD Workflows

- **`.github/workflows/ci.yml`**: Runs automatically on pushes/PRs to `main` using Node 24 actions (`actions/checkout@v7`, `actions/setup-node@v7`), executing `npm run lint`, `npm run test:unit`, `npm run test:security`, `npm run build`, static secret boundary checks, and a Docker build sanity check.
- **`.github/workflows/deploy-cloudrun.yml`**: Manual `workflow_dispatch` deployment using Workload Identity Federation (`google-github-actions/auth@v3` + `google-github-actions/deploy-cloudrun@v3`) with `env_vars_update_strategy: merge` so Secret Manager bindings remain intact.
