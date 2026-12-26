# SUBTITLE QA & TIMECODE VALIDATION SPECIFICATION
**MAM WERGÊR Industrial Translation Suite**

---

## 1. Subtitle Timing & Reading-Speed Guardrails

To prevent illegible or corrupt subtitles on long-form video translations (up to 50+ hours), every cue is validated against strict broadcast standards:

### Mathematical Invariants
1. **Time Invariance:** `startMs < endMs` for all cues.
2. **Sequential Invariance:** `cue[i].startMs >= cue[i-1].endMs` (Zero negative gap or illegal overlap).
3. **Minimum Duration:** $\ge 800\text{ ms}$ (to guarantee human visual capture).
4. **Maximum Duration:** $\le 7000\text{ ms}$ (to prevent persistent stagnant subtitles).
5. **Reading Speed (CPS):** Target $\le 20-25\text{ characters/second}$.
6. **Line Length:** Maximum 42 characters per line; maximum 2 lines per subtitle block.

```typescript
export interface SubtitleValidationReport {
  totalCues: number;
  validCues: number;
  invalidCues: number;
  overlapsDetected: number;
  speedViolations: number;
  untranslatedCues: number;
  isCompliant: boolean;
}
```
