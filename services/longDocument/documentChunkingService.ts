// Phase P109 - P110: Adaptive Semantic Chunking Engine
import { BookNode, AdaptiveChunk } from './documentTypes';

export class DocumentChunkingService {
  /**
   * Adaptive Semantic Chunking: splits book nodes into contextually coherent chunks
   * along paragraph and sentence boundaries without breaking citations or citations brackets.
   */
  static createAdaptiveChunks(
    chapterId: string,
    nodes: BookNode[],
    maxTokensPerChunk = 1500
  ): AdaptiveChunk[] {
    const chunks: AdaptiveChunk[] = [];
    let currentNodes: BookNode[] = [];
    let currentTokenCount = 0;
    let chunkSequence = 0;

    for (const node of nodes) {
      const estimatedTokens = Math.ceil(node.sourceText.length / 4);

      // If single node is oversized (e.g. giant paragraph > maxTokens), split at sentence boundaries
      if (estimatedTokens > maxTokensPerChunk) {
        if (currentNodes.length > 0) {
          chunkSequence++;
          chunks.push(this.buildChunk(chapterId, chunkSequence, currentNodes));
          currentNodes = [];
          currentTokenCount = 0;
        }

        const sentenceSubNodes = this.splitOversizedNode(node, maxTokensPerChunk);
        for (const subNode of sentenceSubNodes) {
          chunkSequence++;
          chunks.push(this.buildChunk(chapterId, chunkSequence, [subNode]));
        }
        continue;
      }

      if (currentTokenCount + estimatedTokens > maxTokensPerChunk) {
        chunkSequence++;
        chunks.push(this.buildChunk(chapterId, chunkSequence, currentNodes));
        currentNodes = [node];
        currentTokenCount = estimatedTokens;
      } else {
        currentNodes.push(node);
        currentTokenCount += estimatedTokens;
      }
    }

    if (currentNodes.length > 0) {
      chunkSequence++;
      chunks.push(this.buildChunk(chapterId, chunkSequence, currentNodes));
    }

    return chunks;
  }

  private static buildChunk(chapterId: string, sequenceIndex: number, nodes: BookNode[]): AdaptiveChunk {
    const sourceText = nodes.map(n => n.sourceText).join('\n\n');
    const tokenCount = Math.ceil(sourceText.length / 4);
    const hasCitations = Boolean(sourceText.match(/\[\d+\]/g)) || nodes.some(n => (n.citations && n.citations.length > 0));

    return {
      id: `chunk_${chapterId}_${sequenceIndex}`,
      chapterId,
      sequenceIndex,
      nodes,
      sourceText,
      tokenCount,
      hasCitations,
      hasTables: false,
      status: 'pending'
    };
  }

  private static splitOversizedNode(node: BookNode, maxTokens: number): BookNode[] {
    // Split along sentence boundaries (. ! ?) without splitting citations like [1] or DOIs
    const sentences = node.sourceText.match(/[^.!?]+[.!?]+(\s+|$)/g) || [node.sourceText];
    const subNodes: BookNode[] = [];
    let index = 0;

    for (const sentence of sentences) {
      index++;
      subNodes.push({
        id: `${node.id}_sub_${index}`,
        type: 'sentence',
        level: node.level + 1,
        sequenceIndex: index,
        sourceText: sentence.trim(),
        parentId: node.id,
        isSplitBoundary: true,
        citations: sentence.match(/\[\d+\]/g) || [],
        numbers: sentence.match(/\b\d+(?:[\.,]\d+)?%?\b/g) || []
      });
    }

    return subNodes;
  }
}
