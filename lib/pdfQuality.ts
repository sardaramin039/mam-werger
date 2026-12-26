/**
 * Detects whether text extracted from a PDF page via PDF.js is clean enough to keep
 * or corrupted (scanned image, broken legacy Kurdish/Arabic font, PUA glyphs, mojibake)
 * and should be routed to multimodal Vision/PDF OCR instead.
 */
export interface PageOcrDecision {
  needsOcr: boolean;
  reason: 'ok' | 'empty' | 'replacement_chars' | 'private_use_glyphs' | 'mojibake' | 'control_chars';
}

export function inspectPdfPageTextQuality(rawText: string): PageOcrDecision {
  const text = (rawText || '').trim();
  if (text.length < 20) {
    return { needsOcr: true, reason: 'empty' };
  }

  const len = text.length;

  // Unicode replacement characters () from broken CMap / font encodings
  const replacementCount = (text.match(/\uFFFD/g) || []).length;
  if (replacementCount >= 3 || replacementCount / len > 0.015) {
    return { needsOcr: true, reason: 'replacement_chars' };
  }

  // Private Use Area glyphs (very common in legacy Kurdish/Arabic Ali-K / Zarnegar / broken PDFs)
  const puaCount = (text.match(/[\uE000-\uF8FF]/g) || []).length;
  if (puaCount >= 4 || puaCount / len > 0.02) {
    return { needsOcr: true, reason: 'private_use_glyphs' };
  }

  // Non-printable control characters (excluding normal whitespace)
  const controlCount = (text.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g) || []).length;
  if (controlCount >= 4 || controlCount / len > 0.02) {
    return { needsOcr: true, reason: 'control_chars' };
  }

  // Classic UTF-8-as-Latin1 mojibake patterns (often seen in broken Arabic/Kurdish/French PDFs)
  const mojibakeCount = (text.match(/(?:Ã.|Â.|Ø.|Ù.|Ú.|Û.|â€|ï¿½)/g) || []).length;
  if (mojibakeCount >= 5 && mojibakeCount / len > 0.03) {
    return { needsOcr: true, reason: 'mojibake' };
  }

  return { needsOcr: false, reason: 'ok' };
}

export function needsVisionOcr(rawText: string): boolean {
  return inspectPdfPageTextQuality(rawText).needsOcr;
}
