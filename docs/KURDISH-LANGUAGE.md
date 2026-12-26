# MAM WERGÊR - Kurdish Computational Linguistics Engine

## Overview
The `KurdishEngine` module (`services/kurdishEngine.ts`) provides specialized NLP processing for Kurdish dialects, orthography, and script conventions.

## Supported Dialects
- **Sorani** (سۆرانی): Central Kurdish (Standard academic dialect)
- **Kurmanji** (کورمانجی / Kurmancî): Northern Kurdish (Latin & Arabic scripts)
- **Badini** (بادینی): Regional Northern variant
- **Hewleri** (هەولێری): Capital sub-dialect
- **Mukryani** (موکریانی): Southern/Eastern sub-dialect

## Linguistic Normalization Rules

### 1. Orthographic Normalization
- Converts non-Kurdish Arabic characters to standard Kurdish characters:
  - `ك` → `ک` (Arabic Kaf to Kurdish Kaf)
  - `ي` → `ی` (Arabic Yeh to Kurdish Yeh)
  - `ى` → `ی` (Alef Maksura to Kurdish Yeh)

### 2. Diacritic & Punctuation Processing
- Preserves Kurdish double-letter representations (`ڕ`, `ڵ`, `ێ`, `ۆ`).
- Enforces RTL (Right-to-Left) direction metadata for UI rendering.

### 3. Contextual Preservation
- Meaningful historical or Arabic quotes are protected from blind normalization where context requires exact script preservation.
