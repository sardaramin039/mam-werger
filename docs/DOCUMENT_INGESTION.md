# DOCUMENT INGESTION ENGINE SPECIFICATION
**MAM WERGÊR Industrial Translation Suite**

---

## 1. Supported Ingestion Formats & Processing Pipelines

### A. PDF Documents (Text-native & Hybrid Scanned)
- **Library:** `pdfjs-dist` (Server & Client execution paths)
- **Extraction Capabilities:**
  - Page-by-page bounding box and coordinate geometry.
  - Font subset analysis (TrueType, Type 1, OpenType CID fonts).
  - RTL vs. LTR direction detection per line/paragraph.
  - Page dimension capture (`mediaBox`, `cropBox`, orientation).
  - Scanned page detection via image-to-text density ratio thresholding ($\text{chars}/\text{area} < 0.05$).

### B. Microsoft Word Documents (.DOCX)
- **Libraries:** `mammoth` & `jszip`
- **Extraction Capabilities:**
  - Semantic Heading Hierarchies (`Heading 1` through `Heading 6`).
  - Table schemas including cell rows, columns, and header rows.
  - Paragraph formatting, bullet/ordered lists, and alignment.
  - Footnotes and Endnotes extracted directly from OpenXML relationship packages.

### C. EPUB & Plain Text (.TXT, .MD)
- Encoding auto-detection (UTF-8, UTF-16LE, UTF-16BE, Windows-1256, ISO-8859-1).
- Paragraph reconstruction via double-newline and markdown AST parsers.

---

## 2. Ingestion Flowchart

```
[Raw File Upload]
       │
       ▼
[MIME / Magic-Byte Validation]
       │
       ├──► [PDF]  ──► Check Text Layer ──► If Scanned ──► [OCR Engine]
       │                                     │
       │                                     └──► If Digital ──► [Layout & Text Extraction]
       │
       ├──► [DOCX] ──► [XML AST Parsing] ──► Headings / Tables / Footnotes / Text
       │
       └──► [TXT/MD] ──► [Encoding Normalizer] ──► Paragraph AST
       │
       ▼
[Canonical Document Model Construction]
```
