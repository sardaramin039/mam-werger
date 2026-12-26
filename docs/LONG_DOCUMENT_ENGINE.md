# MAM WERGÊR - Long Document Engine Specification (Engine A)

## Pipeline
1. **Ingestion & Canonical Parsing (`documentIngestionService.ts`):** Parses raw document text into chapters, sections, paragraphs, tables, and footnotes. Automatically routes scanned PDFs or image data to the OCR pipeline.
2. **Adaptive Semantic Chunking (`documentChunkingService.ts`):** Groups nodes up to `maxTokensPerChunk` without splitting citation brackets (`[1]`), DOIs, or numbers.
3. **Hierarchical Context Engine (`documentContextService.ts`):** Merges Global Book Topic, Domain, Approved Terminology, Translation Memory matches, and Entity mappings into a structured system prompt section.
4. **Targeted Segment Repair (`documentTranslationService.ts`):** Detects missing numeric or citation tokens and repairs specific segments dynamically without retranslating full chapters.
5. **Deterministic Reassembly & Checkpointing:** Rebuilds translated document preserving chapter hierarchy and persists progress to Supabase `document_checkpoints`.
