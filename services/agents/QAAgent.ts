import { BaseAgent } from './BaseAgent';
import { QAPayload, QAResult } from './types';
import { TranslationQAEngine } from '../translationQAEngine';

export class QAAgent extends BaseAgent<QAPayload, QAResult> {
  constructor() {
    super('QAAgent');
  }

  protected async process(payload: QAPayload): Promise<{ data: QAResult; confidenceScore: number }> {
    const report = TranslationQAEngine.inspectTranslation(payload.sourceChunk, payload.translatedChunk);
    
    // Convert report format to agent output
    const passed = report.overallScore > 85 && report.issues.length === 0;
    let issues: string[] = report.issues.map((i: any) => `${i.type}: ${i.message}`);

    const score = report.overallScore / 100; // Normalize 0-1

    return {
      data: {
        passed,
        issues,
        score
      },
      confidenceScore: score > 0.8 ? 0.9 : 0.7
    };
  }
}
