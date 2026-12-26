# TRANSLATION JOB & ORCHESTRATION ARCHITECTURE
**MAM WERGÊR Industrial Translation Suite**

---

## 1. Asynchronous Job State Machine

Long translations (e.g. 500-2000 page books or 10-50 hour videos) are orchestrated as durable, stateful background jobs.

```
       [CREATED]
           │
           ▼
        [QUEUED]
           │
           ▼
      [INGESTING]
           │
           ▼
    [OCR_PROCESSING] ──(if scanned)
           │
           ▼
       [CHUNKING]
           │
           ▼
     [TRANSLATING] ◄───► [CHECKPOINT SAVED]
           │
           ▼
          [QA]
           │
           ▼
      [ASSEMBLING]
           │
           ▼
      [COMPLETED]
```

### Valid Job States & Transitions
- `CREATED`: Initial metadata initialized.
- `QUEUED`: Allocated worker slot in bounded queue.
- `INGESTING`: Text and layout extraction active.
- `OCR_PROCESSING`: Optical recognition of scanned pages.
- `CHUNKING`: Generating hierarchy-aware semantic chunks.
- `TRANSLATING`: Concurrent worker processing with streaming checkpoints.
- `QA`: 5-level forensic verification (Citations, Numbers, Terminology, Entities, Coverage).
- `ASSEMBLING`: Stitching validated output into canonical layout.
- `COMPLETED`: Certified for export.
- `PAUSED` / `CANCELLED` / `FAILED` / `NEEDS_REVIEW`: Safe interrupted states.

## 2. API Endpoints
- `POST /api/translation/jobs` - Initialize a new long-form translation job
- `GET /api/translation/jobs/:id` - Fetch job metadata and current state
- `GET /api/translation/jobs/:id/progress` - Live progress, completed segments, ETA, memory metrics
- `POST /api/translation/jobs/:id/pause` - Pause job processing at last checkpoint
- `POST /api/translation/jobs/:id/resume` - Resume job from last completed checkpoint
- `POST /api/translation/jobs/:id/cancel` - Gracefully terminate active worker pool
- `POST /api/translation/jobs/:id/retry` - Re-enqueue dead-letter / failed chunks
