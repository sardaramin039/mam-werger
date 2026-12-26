# ADAPTIVE SEMANTIC CHUNKING SPECIFICATION
**MAM WERGÊR Industrial Translation Suite**

---

## 1. Chunking Philosophy & Boundaries
Never split long-form text by raw character counts alone. Slicing across sentences, citations, or formulas destroys semantic continuity.

### Chunk Boundary Preference Hierarchy
1. **Document Level:** High-level chapters (`Chapter 1`, `Chapter 2`)
2. **Section Level:** Structural headings (`H1`, `H2`, `H3`)
3. **Paragraph Level:** Natural line breaks and narrative paragraphs
4. **Sentence Level:** Natural punctuation (`.`, `!`, `؟`, `؛`, `\n`)

### Immutability & Entity Protection
The chunker extracts and preserves contiguous blocks for:
- Academic Citations (`[1]`, `(Smith et al., 2024)`, `doi:10.1000/182`)
- URLs, DOIs, ISBNs
- Mathematical equations and numeric tables
- Quotations (`«...»`, `“...”`, `(...)`)

```typescript
export interface DocumentChunk {
  chunkId: string;
  documentId: string;
  pageId: number;
  chapterId?: string;
  sectionId?: string;
  paragraphId?: string;
  sequenceIndex: number;
  sourceStart: number;
  sourceEnd: number;
  rawText: string;
  normalizedText: string;
  metadata: {
    hasCitations: boolean;
    hasEquations: boolean;
    hasQuotes: boolean;
  };
}
```
