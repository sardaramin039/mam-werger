// Phase 6: Hierarchical Context Reconstruction Manager

export interface ContextBundle {
  documentTitle: string;
  previousContext?: string;
  currentSegment: string;
  nextContext?: string;
  chapterSummary?: string;
  documentSummary?: string;
  terminologyMap?: Record<string, string>;
  translationMemoryHits?: Array<{ source: string; target: string }>;
  entities?: Array<{ canonical: string; targetText: string }>;
  styleGuide?: string;
}

export class ContextManager {
  static buildContextPrompt(bundle: ContextBundle): string {
    let prompt = `=== CONTEXT BUNDLE FOR ACCURATE TRANSLATION ===\n`;
    prompt += `Document Title: ${bundle.documentTitle}\n`;

    if (bundle.chapterSummary) {
      prompt += `Chapter Summary: ${bundle.chapterSummary}\n`;
    }

    if (bundle.terminologyMap && Object.keys(bundle.terminologyMap).length > 0) {
      prompt += `Terminology Lock:\n${JSON.stringify(bundle.terminologyMap, null, 2)}\n`;
    }

    if (bundle.entities && bundle.entities.length > 0) {
      prompt += `Entity Lock:\n${bundle.entities.map(e => `${e.canonical} -> ${e.targetText}`).join('\n')}\n`;
    }

    if (bundle.previousContext) {
      prompt += `\nPrevious Segment Context:\n"${bundle.previousContext}"\n`;
    }

    prompt += `\nCURRENT SEGMENT TO TRANSLATE (TRANSLATE THIS ONLY WITH 100% FIDELITY):\n"${bundle.currentSegment}"\n`;

    if (bundle.nextContext) {
      prompt += `\nNext Segment Preview:\n"${bundle.nextContext}"\n`;
    }

    return prompt;
  }
}
