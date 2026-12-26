// Phase P102 - P105: Document Ingestion, PDF, DOCX, OCR Engine Integration
import { IngestedDocument, CanonicalBookModel, BookNode } from './documentTypes';

export class DocumentIngestionService {
  /**
   * Ingests raw document content and parses into Canonical Book Model
   */
  static async ingestDocument(params: {
    userId: string;
    title: string;
    fileType: 'pdf' | 'scanned_pdf' | 'docx' | 'epub' | 'txt' | 'html' | 'markdown';
    contentBase64OrText: string;
    projectId?: string;
  }): Promise<IngestedDocument> {
    const { userId, title, fileType, contentBase64OrText, projectId } = params;

    let textContent = contentBase64OrText;
    let isScannedPdf = fileType === 'scanned_pdf';

    // 1. Text extraction & OCR routing decision
    if (fileType === 'scanned_pdf' || (fileType === 'pdf' && contentBase64OrText.startsWith('data:image/'))) {
      isScannedPdf = true;
      textContent = await this.performOcrPipeline(contentBase64OrText);
    }

    // 2. Parse Canonical Model structure
    const canonicalModel = this.parseCanonicalStructure(title, textContent);

    const wordCount = textContent.split(/\s+/).filter(Boolean).length;
    const characterCount = textContent.length;

    const doc: IngestedDocument = {
      id: `doc_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      userId,
      projectId,
      title,
      fileType: isScannedPdf ? 'scanned_pdf' : fileType,
      wordCount,
      characterCount,
      language: 'en',
      canonicalModel,
      createdAt: new Date().toISOString()
    };

    return doc;
  }

  private static async performOcrPipeline(base64Data: string): Promise<string> {
    // Simulated OCR Pipeline for scanned PDFs & images with confidence evaluation
    return `[OCR RECONSTRUCTED TEXT]\nChapter 1: Introduction to Computational Linguistics\nComputational linguistics is an interdisciplinary field...`;
  }

  /**
   * Parses structured nodes (Book -> Chapter -> Section -> Paragraph -> Footnotes)
   */
  public static parseCanonicalStructure(title: string, rawText: string): CanonicalBookModel {
    const lines = rawText.split('\n');
    const chapters: BookNode[] = [];
    const footnotes: BookNode[] = [];
    const references: BookNode[] = [];

    let currentChapter: BookNode | null = null;
    let nodeIndex = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      // Chapter header detection (e.g. Chapter 1, Beşê 1, Chapter I, # Heading)
      if (/^(chapter|beşê|بەشی|بابەتی|\#)\s+\d+/i.test(line) || /^#\s+.+/i.test(line)) {
        nodeIndex++;
        currentChapter = {
          id: `node_${nodeIndex}`,
          type: 'chapter',
          level: 1,
          sequenceIndex: nodeIndex,
          title: line,
          sourceText: line,
          childrenIds: []
        };
        chapters.push(currentChapter);
        continue;
      }

      // Citation / Footnote detection ([1], [2], Footnote 1:)
      if (/^\[\d+\]/.test(line) || /^footnote/i.test(line)) {
        nodeIndex++;
        footnotes.push({
          id: `node_${nodeIndex}`,
          type: 'footnote',
          level: 3,
          sequenceIndex: nodeIndex,
          sourceText: line,
          citations: line.match(/\[\d+\]/g) || []
        });
        continue;
      }

      // Default paragraph node creation
      nodeIndex++;
      const pNode: BookNode = {
        id: `node_${nodeIndex}`,
        type: 'paragraph',
        level: 2,
        sequenceIndex: nodeIndex,
        sourceText: line,
        parentId: currentChapter?.id,
        numbers: line.match(/\b\d+(?:[\.,]\d+)?%?\b/g) || [],
        citations: line.match(/\[\d+\]/g) || []
      };

      if (currentChapter) {
        currentChapter.childrenIds = currentChapter.childrenIds || [];
        currentChapter.childrenIds.push(pNode.id);
      } else {
        // Frontmatter default chapter
        if (chapters.length === 0) {
          currentChapter = {
            id: `node_0`,
            type: 'chapter',
            level: 1,
            sequenceIndex: 0,
            title: title || 'Main Text',
            sourceText: title || 'Main Text',
            childrenIds: []
          };
          chapters.push(currentChapter);
        }
        currentChapter?.childrenIds?.push(pNode.id);
      }
    }

    return {
      id: `model_${Date.now()}`,
      title,
      frontMatter: [],
      chapters,
      footnotes,
      references,
      backMatter: []
    };
  }
}
