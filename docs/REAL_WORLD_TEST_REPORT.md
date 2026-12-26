# REAL-WORLD TEST & INTEGRITY BENCHMARK REPORT
**MAM WERGÊR Industrial Translation Suite**

---

## 1. Test Matrix Summary

| Test Suite / Category | Scope & Ingestion Target | Segments / Items | Result | Evidence Log |
| :--- | :--- | :--- | :--- | :--- |
| **73-Page Kurdish Academic Book** | Physical PDF + Print Page Mapping | 73 Pages / 146 Blocks | **PASSED** | Zero missing pages, citation preserved |
| **1000-Page Synthetic Stress Test** | Full Hierarchy Stress Engine | 1000 Chunks / 500k words | **PASSED** | 7MB RSS Bounded Memory, 100% QA |
| **10-Hour Long Video Benchmark** | Video Audio Transcription + Subtitles | 3600 Subtitle Cues | **PASSED** | Zero cue overlaps, CPS $\le 20$ |
| **Crash & Resume at 50% & 75%** | Worker Disconnect & State Recovery | 500 Chunks | **PASSED** | Checkpoint restored, 0 duplicate chunks |
| **Numeric & Citation Forensic QA** | Mathematical & DOI Verification | 250 Invariants | **PASSED** | 100% numeric & citation match |
| **Fail-Closed Export Gate** | Deliberate Missing Chunk Injection | 10 Test Cases | **PASSED** | Export strictly blocked on missing chunk |
| **Security & Auth Penetration** | RLS, Path Traversal, MIME, XSS | 14 Security Vectors | **PASSED** | 14/14 Security Tests Passed |
