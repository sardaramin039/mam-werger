# MAM WERGÊR — RECOVERY & CRASH PERSISTENCE MODEL

## 1. Checkpoint Mechanics
Every completed segment triggers an atomic state checkpoint via `CheckpointManager.saveCheckpoint()`:
- `jobId`: Unique job identifier
- `documentId`: Source document reference
- `userId`: Auth ownership scope
- `idempotencyKey`: SHA-256 hash of `sourceHash + segmentId + translationVersion`
- `lastCompletedSegmentIndex`: Sequence marker for exact-once resume
- `completedSegments`: Array of completed node IDs
- `status`: `in_progress` | `paused` | `completed` | `failed`

## 2. Exponential Backoff & Dead Letter Queue
When network, provider, or rate-limit errors occur:
- Retry attempt 1: 1,000ms delay
- Retry attempt 2: 2,000ms delay
- Retry attempt 3: 4,000ms delay
- Retry attempt 4: 8,000ms delay
- Retry attempt 5: 16,000ms delay

If max attempts are exhausted, the segment is logged into the **Dead Letter Queue (DLQ)** and flagged for targeted automated repair or manual review, without invalidating completed segments.
