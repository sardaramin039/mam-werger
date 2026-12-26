import { BaseAgent } from './BaseAgent';
import { StructurePayload, StructureResult } from './types';

export class StructureAgent extends BaseAgent<StructurePayload, StructureResult> {
  constructor() {
    super('StructureAgent');
  }

  protected async process(payload: StructurePayload): Promise<{ data: StructureResult; confidenceScore: number }> {
    // Simple fallback string chunker for text processing
    const paragraphs = payload.normalizedText.split(/\n\n+/).filter(p => p.trim().length > 0);
    const chunksRaw: string[] = [];
    
    let current = "";
    for (const p of paragraphs) {
      if (current.length + p.length > 3000) {
        chunksRaw.push(current);
        current = p;
      } else {
        current = current ? current + "\n\n" + p : p;
      }
    }
    if (current) chunksRaw.push(current);
    
    const chunks = chunksRaw.map((text, i) => {
      // Very basic type detection
      let type: 'paragraph' | 'heading' | 'list' | 'table' = 'paragraph';
      if (text.length < 100 && !text.includes('.')) type = 'heading';
      if (text.includes('|') && text.includes('-')) type = 'table';
      if (text.startsWith('- ') || text.startsWith('* ') || /^\d+\./.test(text)) type = 'list';

      return {
        id: `chunk_${i}`,
        text,
        type
      };
    });

    const hasTables = chunks.some(c => c.type === 'table');
    const hasLists = chunks.some(c => c.type === 'list');

    return {
      data: {
        chunks,
        hasTables,
        hasLists
      },
      confidenceScore: 0.90
    };
  }
}
