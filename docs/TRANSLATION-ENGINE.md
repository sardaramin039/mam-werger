# MAM WERGÊR Translation Engine Specifications

## Engine Core Pipeline

```
Input -> Input Analyzer -> Language Detector -> Document Analyzer -> Translation Planner -> Context Manager -> Model Gateway -> Translation QA Engine -> Document Reassembler -> Output Exporter
```

## Supported Modes & Styles
1. **General**: Standard high-accuracy neural translation.
2. **Academic**: Preserves citations `(Author, 2024, p. 12)`, footnotes, DOIs, ISBNs, and scholarly terminology.
3. **Legal**: High-precision formal translation with strict terminology adherence.
4. **Technical**: Preserves code blocks, variables, unit measures, and specifications.
5. **Literary/Poetic**: Preserves artistic tone, rhythm, and cultural nuances.
6. **Journalistic**: News reporting style.
7. **Conversational**: Natural dialogue translation.

## Kurdish Language Specifications
- **Dialects Supported**: Sorani, Kurmanji, Badini, Hewleri, Mukryani.
- **Normalization Rules**: Context-aware Unicode normalization (ك -> ک, ي -> ی, ى -> ی).
- **RTL Support**: Bi-directional text rendering and document exports.
