# MAM WERGÊR - Testing Suite & Guidelines

## Verification Steps

### 1. Static Typechecking & Linting
Run TypeScript compiler check across the entire codebase:
```bash
npm run lint
```

### 2. Production Build Verification
Verify production bundling with Vite and esbuild:
```bash
npm run build
```

### 3. Regression Testing Matrix
Ensure existing user workflows remain fully operational:
- Text input translation with quality modes and style selection
- Document translation (DOCX, PDF, TXT)
- Image OCR extraction
- Audio recording and transcription
- YouTube transcript extraction
- Word (.docx) export
- Library persistence & history drawer
