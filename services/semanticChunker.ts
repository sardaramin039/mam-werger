// Phase 5 & P226: Hierarchy-Aware Semantic Chunking Engine
import { BookNode, AdaptiveChunk } from './longDocument/documentTypes';

export class SemanticChunker {
  static chunkDocumentNodes(
    chapterId: string,
    nodes: BookNode[],
    maxTokens = 1500
  ): AdaptiveChunk[] {
    const chunks: AdaptiveChunk[] = [];
    let currentBatch: BookNode[] = [];
    let currentTokens = 0;
    let sequence = 0;

    for (const node of nodes) {
      const nodeTokens = Math.ceil(node.sourceText.length / 4);

      if (currentTokens + nodeTokens > maxTokens && currentBatch.length > 0) {
        sequence++;
        chunks.push(this.createChunk(chapterId, sequence, currentBatch));
        currentBatch = [node];
        currentTokens = nodeTokens;
      } else {
        currentBatch.push(node);
        currentTokens += nodeTokens;
      }
    }

    if (currentBatch.length > 0) {
      sequence++;
      chunks.push(this.createChunk(chapterId, sequence, currentBatch));
    }

    return chunks;
  }

  private static createChunk(chapterId: string, sequence: number, nodes: BookNode[]): AdaptiveChunk {
    const sourceText = nodes.map((n) => n.sourceText).join('\n\n');
    
    // Extract page information across nodes
    const physicalPages = nodes.map(n => n.physicalPageIndex).filter((p): p is number => p !== undefined);
    const printedPages = nodes.map(n => n.printedPageNumber).filter((p): p is string => Boolean(p));

    const pageStart = physicalPages.length > 0 ? Math.min(...physicalPages) : undefined;
    const hasCitations = /\[\d+\]|DOI:\s*10\.\d+|ISBN[\d-]{10,17}|\b\d+(?:\.\d+)?%/i.test(sourceText);
    
    // Very strict detection of Bibliography/References blocks. 
    // Usually defined by a header "References" followed by dense citations, or almost purely composed of URLs/DOIs/Years.
    const isBibliography = /^\s*(?:references?|bibliography|works cited|لیستی سەرچاوەکان|سەرچاوەکان)\s*$/im.test(sourceText) ||
                           (sourceText.match(/10\.\d{4,9}\/[-._;()/:a-zA-Z0-9]+|https?:\/\//g)?.length || 0) > 3;

    return {
      id: `chunk_${chapterId}_${sequence}`,
      chapterId,
      sequenceIndex: sequence,
      nodes,
      sourceText,
      tokenCount: Math.ceil(sourceText.length / 4),
      hasCitations,
      hasTables: false,
      isBibliography,
      status: 'pending',
      pageStart,
      pageEnd: physicalPages.length > 0 ? Math.max(...physicalPages) : undefined,
      physicalPageIndex: pageStart,
      printedPageNumber: printedPages.length > 0 ? printedPages[0] : undefined
    };
  }
}

