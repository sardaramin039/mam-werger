# MAM WERGÊR — GLOBAL 5-LEVEL QA & AUDIT MODEL

## 1. Quality Audit Levels
- **Level 1 (Segment)**: Source-target length ratio, empty output detection, untranslated fragment detection.
- **Level 2 (Paragraph)**: Flow, orthography, dialect consistency.
- **Level 3 (Section)**: Terminology consistency against glossary.
- **Level 4 (Chapter)**: Named entity registry consistency.
- **Level 5 (Global Document)**: Segment count completeness, numeric immutability, citation immutability.

## 2. Fail-Closed Export Policy
Export is strictly prohibited if:
- Source segment count != translated segment count.
- Numeric mismatch detected (e.g. `17.5%` present in source but missing in target).
- Citation mismatch detected (e.g. `[1]` missing or modified).
- Overall QA score < 85%.
