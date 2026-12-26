# MAM WERGÊR - Terminology Manager

## Overview
The `TerminologyManager` (`services/terminologyManager.ts`) enforces domain-specific, approved term pairs (e.g. Academic, Medical, Legal) during model prompt construction and translation QA checks.

## Term Entry Schema
```typescript
interface TerminologyEntry {
  id: string;
  sourceTerm: string;
  targetTerm: string;
  languagePair: string; // e.g. "en-ckb"
  domain: string;       // e.g. "Academic", "Legal", "Medical"
  definition?: string;
  status: 'approved' | 'pending' | 'rejected';
  approvedByUser: boolean;
  createdAt: number;
  updatedAt: number;
}
```

## Priority Workflow
Approved terms take precedence over default model improvisation. During translation prompt generation, matched terms are dynamically injected into the system prompt as binding constraints.
