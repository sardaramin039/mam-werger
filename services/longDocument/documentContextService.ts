// Phase P107 - P108: Hierarchical Context Engine & Global Memory Management
import { HierarchicalContext, AdaptiveChunk } from './documentTypes';
import { TerminologyManager } from '../terminologyManager';
import { TranslationMemory } from '../translationMemory';

export class DocumentContextService {
  /**
   * Builds 8-level hierarchical context snapshot for current translation chunk
   */
  static async buildContextSnapshot(params: {
    documentTitle: string;
    domain?: string;
    chapterTitle?: string;
    chunk: AdaptiveChunk;
    previousChunkText?: string;
    targetDialect?: string;
  }): Promise<HierarchicalContext> {
    const { documentTitle, domain = 'academic', chapterTitle, chunk, previousChunkText, targetDialect = 'Sorani' } = params;

    // 1. Terminology Retrieval
    const terms = TerminologyManager.getMatchingTerms(chunk.sourceText, domain);
    const terminologyMap: Record<string, string> = {};
    for (const term of terms) {
      terminologyMap[term.sourceTerm] = term.targetTerm;
    }

    // 2. Translation Memory Retrieval
    const tmMatch = TranslationMemory.findMatch(chunk.sourceText, 'English' as any, 'Kurdish' as any);
    const translationMemoryMatches = tmMatch ? [{
      source: tmMatch.sourceSegment,
      target: tmMatch.targetSegment,
      score: tmMatch.quality || 100
    }] : [];

    // 3. Entity Memory Detection
    const entities = chunk.sourceText.match(/\b[A-Z][a-z]{2,}\b/g) || [];
    const entityMap: Record<string, string> = {};
    for (const entity of entities) {
      entityMap[entity] = entity; // Transliterated/Preserved entity reference
    }

    return {
      globalContext: {
        title: documentTitle,
        topic: `${domain} domain scholarly text`,
        authorVoice: 'Academic & Formal Tone',
        targetDialect,
        domain
      },
      chapterContext: chapterTitle ? {
        chapterTitle,
        summary: `Section covering ${chapterTitle}`
      } : undefined,
      previousChunkSummary: previousChunkText ? previousChunkText.substring(0, 200) + '...' : undefined,
      terminologyMap,
      translationMemoryMatches,
      entityMap
    };
  }

  /**
   * Formats hierarchical context into structured system prompt section
   */
  static formatContextForPrompt(context: HierarchicalContext): string {
    let prompt = `=== GLOBAL BOOK CONTEXT ===\n`;
    prompt += `Document Title: ${context.globalContext.title}\n`;
    prompt += `Domain: ${context.globalContext.domain}\n`;
    prompt += `Target Kurdish Dialect: ${context.globalContext.targetDialect}\n`;

    if (context.chapterContext) {
      prompt += `Chapter: ${context.chapterContext.chapterTitle}\n`;
    }

    if (Object.keys(context.terminologyMap).length > 0) {
      prompt += `\n=== MANDATORY TERMINOLOGY MAPPINGS ===\n`;
      for (const [src, tgt] of Object.entries(context.terminologyMap)) {
        prompt += `- ${src} => ${tgt}\n`;
      }
    }

    if (context.translationMemoryMatches.length > 0) {
      prompt += `\n=== APPROVED TRANSLATION MEMORY MATCHES ===\n`;
      for (const tm of context.translationMemoryMatches) {
        prompt += `- [Score: ${tm.score}] Source: "${tm.source}" => Target: "${tm.target}"\n`;
      }
    }

    return prompt;
  }
}
