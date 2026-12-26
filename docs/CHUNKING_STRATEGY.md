# MAM WERGÊR — INDUSTRIAL SEMANTIC CHUNKING STRATEGY

## 1. Hierarchy-Aware Boundaries
Content slicing is performed strictly according to structural boundaries:
1. Chapter Boundary
2. Section Boundary
3. Paragraph Boundary
4. Sentence Boundary
5. Semantic Boundary
6. Token Budget Threshold (Default: 1,500 tokens)

## 2. Never-Split Rules
The chunker explicitly forbids splitting the following atomic tokens across chunks:
- DOIs (`10.xxxx/...`)
- ISBNs (`ISBN 978-...`)
- URLs & Email Addresses
- Bracketed Citations (`[1]`, `[17]`)
- Decimal Numbers & Percentages (`17.5%`, `98.5`)
- Dates (`1999-12-31`, `2026`)
- Footnote Markers & Religious Verse References
