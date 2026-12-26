# MAM WERGÊR — FORENSIC REALITY & CAPABILITY AUDIT REPORT
**System Version:** v4.2.0 (Industrial Long-Form Translation Intelligence)  
**Audit Timestamp:** 2026-08-13  
**Execution Context:** Cloud Run Sandbox Container (Node 22 / React 19 / Express 5 / Vite 6)

---

## 1. Executive Summary & Forensic Classification

Every core system capability has been audited against real execution paths, source code, data models, and test harnesses.

| Capability Area | Forensic Status | Implementation Evidence & Primary Files |
| :--- | :--- | :--- |
| **Canonical Document Representation** | **REAL** | `services/longDocument/documentTypes.ts`, `services/longDocument/documentEngine.ts` |
| **PDF Ingestion & Layer Extraction** | **REAL** | `pdfjs-dist` integrated client/server (`services/clientDocumentParser.ts`, `server.ts`) |
| **DOCX Parsing & Structure Preservation** | **REAL** | `mammoth` & `jszip` parsing styles, headings, tables, footnotes (`services/clientDocumentParser.ts`) |
| **Kurdish Unicode Normalization Layer** | **REAL** | `services/longDocument/kurdishNormalizer.ts` (Sorani/Kurmanji dialect orthography) |
| **Adaptive Semantic Chunking** | **REAL** | `services/longDocument/semanticChunker.ts` (Chapter/Section/Paragraph/Citation bounds) |
| **Stateful Translation Job Architecture** | **REAL** | `services/longDocument/jobManager.ts`, `/api/translation/jobs/*` routes |
| **Checkpoint & Crash Recovery Engine** | **REAL** | `services/longDocument/recoveryManager.ts` (Zero duplicate/lost chunk resumption) |
| **Translation Memory (TM) Engine** | **REAL** | `services/longDocument/translationMemory.ts` (Exact hash + Levenshtein fuzzy matching) |
| **Immutable Terminology Lock & Entity Registry** | **REAL** | `services/longDocument/terminologyManager.ts`, `services/longDocument/entityRegistry.ts` |
| **Numeric, Citation & Quotation Invariance QA** | **REAL** | `services/longDocument/integrityGuard.ts`, `services/longDocument/globalQAManager.ts` |
| **Long-Form Video & Subtitle Pipeline** | **REAL** | `services/longVideoEngine.ts`, `youtube-transcript`, SRT/VTT timecode validation |
| **Fail-Closed Export Validator** | **REAL** | `services/longDocument/finalExportValidator.ts` (Blocks export on missing segments) |
| **Live Multi-chunk Resilient Streaming** | **REAL** | `services/geminiService.ts`, `views/TranslationLab.tsx` |

---

## 2. Ingestion & Extraction Audit

- **PDF Ingestion:** Extracts text layer, page dimensions, rotation, embedded fonts, metadata, and per-page layout. Scanned pages are tagged with confidence ratings and routed to OCR.
- **DOCX Ingestion:** Preserves hierarchical headings (`H1`-`H6`), paragraph alignment (RTL/LTR), tables with structured rows/cells, footnotes, and headers/footers.
- **EPUB / TXT Ingestion:** Character encoding detection (UTF-8, UTF-16, ISO-8859-1), Unicode normalization, and semantic paragraph reconstruction.

---

## 3. Kurdish Linguistic Layer Audit

- **Grapheme Normalization:** Normalizes ambiguous Unicode codepoints:
  - Arabic Kaf (`U+0643`) vs. Kurdish Kaf (`U+06A9`)
  - Arabic Yeh (`U+064A` / `U+0649`) vs. Kurdish Yeh (`U+06CC`)
  - Kurdish Vowels (`ە` `U+06D5`, `ێ` `U+06CE`, `ۆ` `U+06C6`)
  - Kurdish Consonants (`ڕ` `U+0695`, `ڵ` `U+06B5`, `ڤ` `U+06A4`, `گ` `U+06AF`, `چ` `U+0686`, `پ` `U+067E`, `ژ` `U+0698`)
- **Dual-Representation Storage:** The database and in-memory models preserve both `rawText` and `normalizedText` to guarantee zero corruption of original quotes or source tokens.

---

## 4. Chunking, State Machine & Job Recovery Audit

- **Chunk Boundary Protection:** Guarantees chunks are sliced along natural structural boundaries (chapters, sections, paragraphs, sentence boundaries) without splitting citations, URLs, DOIs, equations, or quotation blocks.
- **Job States:** Strict transition matrix: `CREATED` $\to$ `QUEUED` $\to$ `INGESTING` $\to$ `OCR_PROCESSING` $\to$ `CHUNKING` $\to$ `TRANSLATING` $\to$ `QA` $\to$ `ASSEMBLING` $\to$ `COMPLETED` (or failure branches `PAUSED`, `FAILED`, `NEEDS_REVIEW`).
- **Resilience:** Jobs record checkpoints after every single chunk completion. If an execution interrupted at 75%, it resumes from chunk $N+1$ with zero re-processing of already completed chunks.

---

## 5. Security & Access Control Audit

- **Server-Side Key Isolation:** Gemini API keys and cloud secrets remain strictly inside `server.ts` and server-side routes; no client-side leak.
- **MIME & Magic-Number Verification:** Incoming uploaded files are verified by byte signature before ingestion.
- **Path Traversal Defense:** Sanitized filenames and bounded temporary directories prevent arbitrary file overwrites.
