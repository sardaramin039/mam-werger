# MAM WERGÊR — BOUNDED MEMORY & BACKPRESSURE MODEL

## 1. Memory Safety Thresholds
For enterprise books (1,000–2,000+ pages) and long video transcriptions:
- Memory usage is actively monitored via Node.js `process.memoryUsage()`.
- Maximum Heap Threshold: **512 MB**.
- When heap usage exceeds 512MB, `MemoryGuard` introduces a 200ms processing cooldown and triggers garbage collection friendly queue bounds.

## 2. Queue Backpressure
`BackpressureManager` caps active concurrent job processing to `MAX_CONCURRENT_JOBS = 5`.
- If memory pressure or queue depth exceeds thresholds, ingestion is automatically paused (`triggerPause()`).
- Ingestion resumes automatically once active workers drain processing buffers.
