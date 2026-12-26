# MAM WERGÊR - Long-Form Book & Video Translation Architecture (P101 → P160)

## Overview
MAM WERGÊR's Long-Form Translation Intelligence Engine is designed for large-scale book documents (PDF, DOCX, EPUB, TXT) and long media recordings (MP4, MKV, MOV, 1–10+ hour video lectures, courses, interviews, documentaries).

## Key Architectural Principles
1. **Hierarchical Long-Context Engine (8 Levels):**
   - Level 0: Global Book Context
   - Level 1: Chapter Context
   - Level 2: Section Context
   - Level 3: Local Paragraph Context
   - Level 4: Immediate Sentence Context
   - Level 5: Translation Memory (TM) Matches
   - Level 6: Mandatory Terminology Glossary
   - Level 7: Entity & Character Profiles
2. **Adaptive Semantic Chunking:** Splits along paragraph and sentence boundaries while preserving citations (`[1]`), DOIs (`10.1000/182`), formulas, and footnotes.
3. **Multi-Pass QA & Targeted Repair:** Evaluates numeric integrity and citation preservation. Repairs missing items without retranslating entire chapters.
4. **Speaker Diarization & Subtitle Engine V2:** Tracks multi-hour speaker identities (`SPEAKER_01` -> Lecturer) and adjusts subtitle line wraps for reading speed.
5. **Crash Recovery & Checkpointing:** State is continuously persisted into Supabase RLS tables (`document_checkpoints`, `video_translation_checkpoints`).
