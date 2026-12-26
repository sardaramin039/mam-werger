# GLOBAL 5-LEVEL QA ARCHITECTURE & ZERO-LOSS AUDIT
**MAM WERGÊR Industrial Translation Suite**

---

## 1. Five-Tier Forensic QA Hierarchy

Academic and long-form translations undergo a 5-level forensic audit before assembly:

### Level 1: Segment Integrity
- Character & token ratio boundary checks ($\text{Ratio} \in [0.4, 2.5]$).
- Empty/whitespace detection.
- Untranslated source string leak detection.

### Level 2: Paragraph & Structural Continuity
- Formatting continuity (headings, bullets, numbered lists).
- Bidirectional text markers (RTL vs. LTR isolation).

### Level 3: Section & Chapter Semantics
- Terminology locking fidelity ($100\%$ preservation of locked glossary terms).
- Entity Registry cross-referencing (Historical figures, geographic locations, organizations).

### Level 4: Invariant Forensics
- **Numeric Invariance:** Dates, percentages, page counts, math formulas must match source hashes.
- **Citation Invariance:** `[1]`, `(Author, Year)`, DOI links, ISBNs must be fully preserved.
- **Quotation Invariance:** Source quotation boundaries must not blur into commentary.

### Level 5: Whole-Document Coverage
- $\text{Coverage} = \frac{\text{Translated Segments}}{\text{Total Source Segments}} \times 100\%$
- **Mandate:** If coverage $< 100\%$ or any missing segment exists, the job CANNOT be marked `COMPLETED` and fail-closed export prevents corrupt file generation.
