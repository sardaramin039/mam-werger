# MAM WERGÊR — LONG-FORM VIDEO & SUBTITLE PIPELINE

## 1. Video Processing Lifecycle
For 10-hour to 50-hour video and audio assets:
1. Ingestion & Duration Normalization (Supports MP4, MKV, WebM, MP3, WAV, YouTube transcripts)
2. Speech-to-Text & Segment Chunking (Default 10-second audio windows)
3. Multi-Hour Speaker Diarization (`SpeakerIdentityRegistry`)
4. Kurdish Contextual Translation
5. Subtitle Timing & Reading Speed Audit (Max 21 Characters Per Second, line break wrapping)
6. Subtitle Export (SRT & VTT)

## 2. Timing Integrity
- Checks that `startMs < endMs`.
- Validates zero negative or overlapping timestamps.
- Formats SRT timestamps accurately: `00:00:00,000 --> 00:00:10,000`.
