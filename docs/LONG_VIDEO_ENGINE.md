# MAM WERGÊR - Long Video Translation Engine Specification (Engine B)

## Pipeline
1. **Audio Extraction & Voice Activity Detection (`speechToTextService.ts`):** Segments multi-hour video/audio streams into discrete timestamped speech chunks (e.g. 10-second bounded windows).
2. **Speaker Diarization & Speaker Memory (`speechToTextService.ts`):** Detects multi-speaker streams (`SPEAKER_01`, `SPEAKER_02`) and tracks assigned speaker identities (`Lecturer`, `Student`, `Moderator`).
3. **Subtitle Line Wrap & Reading Speed Guard (`videoTranslationPipeline.ts`):** Ensures generated target text fits standard subtitle reading speeds (under 25 characters/sec) without truncating meaning.
4. **SRT / VTT Formatting & Timestamp Alignment:** Formats timestamps as `00:00:00,000` with zero overlap.
5. **Crash Recovery & Checkpointing:** Persists progress to Supabase `video_translation_checkpoints` for state restoration on connection drops.
