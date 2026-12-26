# MAM WERGÊR — FAIL-CLOSED MULTI-FORMAT EXPORT MODEL

## 1. Supported Export Formats
1. **DOCX**: Rich document export with chapter headings, bold terms, and preserved footnotes using `docx`.
2. **PDF**: Page-formatted PDF generation using `jspdf`.
3. **TXT**: UTF-8 plain text export with preserved paragraph breaks.
4. **MD**: Markdown document with heading hierarchy (`#`, `##`, `###`).
5. **EPUB**: eBook archive formatting using `jszip`.
6. **SRT**: Subtitle format with precise millisecond timestamps.
7. **VTT**: WebVTT subtitle format with cue headers.
8. **JSON**: Structured JSON payload containing full document provenance and segment trees.

## 2. Integrity Certification Before Export
Before writing export bytes:
- `validateExportIntegrity()` verifies 100% segment coverage.
- Validates structural ordering (`sequenceIndex` continuity).
- Checks SHA-256 source content checksums.
