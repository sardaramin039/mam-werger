# MAM WERGÊR - Translation Quality Assurance (QA) Engine

## Overview
The `TranslationQAEngine` provides automated, objective quality checks and diagnostic scoring for translations produced across all input channels.

## Key Inspection Modules

1. **Completeness & Omissions**:
   - Detects missing paragraphs or truncated segments between source and target text.

2. **Unsupported Additions**:
   - Flags hallucinations or unrequested commentary introduced during translation.

3. **Number & Date Verification**:
   - Compares numeric tokens (arabic & eastern digits) to ensure exact numerical fidelity.

4. **Name & Entity Preservation**:
   - Ensures proper nouns and acronyms are preserved or transliterated consistently.

5. **Citation & Reference Checks**:
   - Verifies DOIs, URLs, brackets `[1]`, and academic footnotes remain intact.

6. **Terminology Consistency**:
   - Cross-references approved terms from `TerminologyManager`.

## Quality Scoring Framework

Scoring is transparent and diagnostic across 9 core metrics:
- **Accuracy**: Alignment of semantic intent
- **Completeness**: Coverage without omissions
- **Terminology**: Approved term adherence
- **Grammar**: Orthographic and syntactic structure
- **Style**: Contextual register (Academic, Literary, Legal, etc.)
- **Names**: Proper noun integrity
- **Numbers**: Numeric token equality
- **Citations**: Academic reference preservation
- **Formatting**: Preservation of structural markdown/layout
