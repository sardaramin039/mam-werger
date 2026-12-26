import { BaseAgent } from './BaseAgent';
import { IntakePayload, IntakeResult } from './types';
import { UnicodeNormalizationEngine } from '../unicodeNormalizationEngine';

export class IntakeAgent extends BaseAgent<IntakePayload, IntakeResult> {
  constructor() {
    super('IntakeAgent');
  }

  protected async process(payload: IntakePayload): Promise<{ data: IntakeResult; confidenceScore: number }> {
    // Basic normalization and ingestion logic
    const normResult = UnicodeNormalizationEngine.normalizeText(payload.rawText || '');
    const normalizedText = normResult.normalizedText;
    
    // Simple heuristic for detection (in real app, call a fast model or language detector)
    const isArabicScript = /[\u0600-\u06FF]/.test(normalizedText);
    const detectedLanguage = isArabicScript ? 'Kurdish/Arabic' : 'Unknown/English';
    const wordCount = normalizedText.split(/\s+/).filter(w => w.length > 0).length;
    
    let documentType = 'text/plain';
    if (payload.mimeType) {
      documentType = payload.mimeType;
    }

    return {
      data: {
        normalizedText,
        detectedLanguage,
        documentType,
        wordCount
      },
      confidenceScore: 0.95 // High confidence for basic intake
    };
  }
}
