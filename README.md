# MAM WERGÊR — Academic & Multimodal Translation Suite

**MAM WERGÊR** (مام وەرگێڕ) is a Kurdish-first, RTL academic and long-form translation workbench built with React 19, Vite, Express, TypeScript, Firebase Auth/Firestore, and the **Google Gemini Interactions API** (`@google/genai`).

## Core Capabilities

- **Text, Document & Link Studio**
  - Translate plain text, PDFs, DOCX, TXT, Markdown, and web links with structure inspection, citations, and numeric integrity QA (`TranslationQAEngine`).
  - Quality selector (**Fast Direct** vs **Deep Academic Thinking**), `AbortController` cancel support, `Ctrl/Cmd+Enter` submit shortcut, and toast feedback.
- **Image & Scanned OCR Studio**
  - Extract and translate text from images, scanned PDFs, and diagrams powered strictly by Gemini Vision (server-side proxy).
- **Media Studio Pro (Audio, Video, YouTube & Subtitles)**
  - Upload audio/video (up to 50 MB), record live microphone audio with waveform visualizer, extract YouTube transcripts via Gemini (`google_search` + `url_context`), or **import `.SRT`/`.VTT` subtitle files** with 1:1 timestamp and speaker preservation.
  - Rename speakers globally across all cues, search & filter segments, inspect real-time **CPS reading speed**, **42 CPL line length**, and timestamp overlap warnings, and export `.SRT`, `.VTT`, or `.DOCX`.
- **Kurdish Sorani Linguistics & Terminology Lock**
  - Persistent **Glossary Lock** drawer (search, toggle, delete, JSON import/export) injected into text, document, image, media, and subtitle translations.
  - One-click **Kurdish Sorani orthography normalizer** (`ك` → `ک`, `ي` → `ی`, etc.) for input, output, and subtitle cues.
- **Google Sign-In & Hardened Cloud Sync (Firebase)**
  - Works offline via `localStorage`, and automatically syncs **Library**, **Glossary**, and **Projects** to Firestore when signed in with a verified Google account.
  - Zero-trust `firestore.rules` enforcing `email_verified`, `ownerId` isolation, schema/size/enum validation synced with `firebase-blueprint.json`, immutable fields, server timestamps, and terminal state locking.
  - Server-only Gemini API access, strict `jwt.verify` auth middleware (production fails closed), rate limiting, and CORS enforcement.

## Getting Started

### Prerequisites

- Node.js 24+ (LTS)
- `GEMINI_API_KEYS` (or `GEMINI_API_KEY`) configured in `.env` (see `.env.example`)
- `firebase-applet-config.json` configured for cloud sync & Google Sign-In

### Commands

```bash
npm install
npm run dev          # Start Express + Vite dev server on port 3000
npm run lint         # TypeScript check (tsc --noEmit)
npm run build        # Build frontend + server bundle (dist/)
npm run start        # Run production server (dist/server.cjs)
```

## CI/CD & Production Commands

```bash
npm run test:ci      # Full CI gate: lint + Vitest unit/smoke + security + build
npm run test:unit    # Vitest suites (P1, P2 JobsRepository, Kurdish, KeyPool, P3 API smoke)
docker build -t mam-werger:local .   # Multi-stage node:24-slim Cloud Run image
```

- **`.github/workflows/ci.yml`**: Automatic verification on pushes/PRs to `main` (Node 24, zero live secrets).
- **`.github/workflows/deploy-cloudrun.yml`**: Manual Cloud Run deployment via Workload Identity Federation.
- See `docs/DEPLOYMENT.md`, `docs/SECURITY.md`, and `docs/API.md` for full operational details.

## Verification & Test Suites

```bash
npm run test:security       # 16-point automated security audit
npm run test:doc-structure  # PDF, DOCX & spatial PageBlock checks (17 tests)
npm run test:real-world     # P221–P240 forensic verification suite
npm run test:integration    # Long-form & media integration suite (16 tests)
npm run test:industrial     # Recovery, 1000-page stress, video & 5-level QA
npm run test:synthetic      # P201–P227 synthetic baseline suite
npx eslint firestore.rules  # Security rules lint audit
```
