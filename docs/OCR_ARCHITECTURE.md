# OCR ARCHITECTURE & FORENSIC PIPELINE
**MAM WERGÊR Industrial Translation Suite**

---

## 1. Overview
The OCR Engine handles non-extractable text, scanned pages, historical manuscripts, and embedded raster images.

## 2. OCR Architecture & Provider Abstraction

```typescript
export interface IOCRProvider {
  name: string;
  isAvailable(): Promise<boolean>;
  recognizePage(imageBuffer: Buffer | ArrayBuffer, options?: OCROptions): Promise<OCRResult>;
}

export interface OCRResult {
  text: string;
  confidence: number; // 0.0 - 1.0
  language: string;
  words: {
    text: string;
    confidence: number;
    bbox: [number, number, number, number];
  }[];
  status: 'SUCCESS' | 'NEEDS_REVIEW' | 'FAILED';
}
```

## 3. Reliability & Review Thresholding
- **High Confidence ($\ge 85\%$):** Automatically normalized and passed to the Semantic Chunker.
- **Moderate Confidence ($60\% - 84\%$):** Tagged with `STATUS = NEEDS_REVIEW`; translator commentary flag added.
- **Low Confidence ($< 60\%$):** Marked as `STATUS = NEEDS_REVIEW` and flagged to prevent hallucinated translations.
