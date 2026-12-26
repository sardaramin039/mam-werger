# MAM WERGÊR Architecture Documentation

## Overview
MAM WERGÊR is an enterprise-grade AI Translation Intelligence Platform built with React, TypeScript, Express, and Google Gemini API. It provides secure, multilingual, Kurdish-aware, document-aware, and terminology-aware translation services.

## High-Level System Architecture
```
┌─────────────────────────────────────────────────────────────┐
│                    Web Client (React)                       │
│  - TranslationLab (Modular UI)                             │
│  - LibraryView (Archive & Management)                      │
│  - Translation Editor & QA Reports                        │
└──────────────────────────────┬──────────────────────────────┘
                               │ Authenticated API
┌──────────────────────────────▼──────────────────────────────┐
│                    Express Backend Gateway                  │
│  - Rate Limiter & Security Headers                          │
│  - File Upload & MIME Validator                             │
│  - Translation Orchestrator                                 │
└──────────────────────────────┬──────────────────────────────┘
                               │
       ┌───────────────────────┼───────────────────────┐
       │                       │                       │
┌──────▼────────┐       ┌──────▼────────┐       ┌──────▼────────┐
│ Model Gateway │       │ Document      │       │ Kurdish NLP   │
│ - Gemini Pro  │       │ Processing    │       │ Engine        │
│ - Gemini Flash│       │ - PDF/OCR/DOCX│       │ - Dialects    │
└───────────────┘       └───────────────┘       └───────────────┘
```

## Key Components
1. **Model Gateway**: Server-side abstraction for model selection, retries, quota management, and failover.
2. **Translation Orchestrator**: Manages workflow execution from analysis to translation, QA, and export.
3. **Kurdish Language Engine**: Normalizes Unicode variants, handles Sorani, Kurmanji, Badini, Hewleri, and Mukryani dialects, and enforces RTL rules.
4. **Long Document Engine**: Semantic chunking with context overlap and structure preservation.
5. **Quality Assurance Engine**: Automated checks for completeness, numbers, names, citations, and terminology.
