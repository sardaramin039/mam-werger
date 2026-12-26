# MAM WERGÊR - Translation Memory (TM) Engine

## Overview
The `TranslationMemoryEngine` (`services/translationMemory.ts`) stores previously translated and user-approved sentence pairs to improve consistency, speed, and translation reuse across projects.

## Schema
```typescript
interface TranslationMemoryEntry {
  id: string;
  sourceSegment: string;
  targetSegment: string;
  sourceLanguage: string;
  targetLanguage: string;
  domain?: string;
  qualityScore?: number;
  approved: boolean;
  createdAt: number;
}
```

## Search & Matching Strategy
- **Exact Match**: Returns identical translated segments directly for review/reuse.
- **Semantic / Fuzzy Match**: Provides high-similarity reference segments to the `TranslationOrchestrator` to guide sentence structure and domain voice.
