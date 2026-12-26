// Phase P101 - P110 & Forensic Document Structures: Long Document / Book Translation Engine - Types & Interfaces

export interface PageBlock {
  type:
    | "heading"
    | "paragraph"
    | "footnote"
    | "citation"
    | "header"
    | "footer"
    | "table"
    | "figure";

  text: string;
  pageNumber: number;
  bbox: [number, number, number, number];
  confidence: number;
}

// ----------------------------------------------------
// PDF Structural Forensic Tree
// ----------------------------------------------------
export interface PDFPageDimensions {
  pageIndex: number;
  width: number;
  height: number;
  unit: 'pt' | 'mm' | 'in' | 'px';
  orientation: 'portrait' | 'landscape';
  mediaBox?: [number, number, number, number];
  cropBox?: [number, number, number, number];
  bleedBox?: [number, number, number, number];
  trimBox?: [number, number, number, number];
}

export interface PDFTextLayer {
  pageIndex: number;
  text: string;
  charCount: number;
  wordCount: number;
  direction: 'ltr' | 'rtl' | 'mixed';
  readingOrder: number;
  hasCoordinates: boolean;
  boundingBoxes?: Array<{ text: string; x: number; y: number; width: number; height: number }>;
}

export interface PDFImage {
  id: string;
  pageIndex: number;
  width: number;
  height: number;
  dpi?: number;
  colorSpace: 'RGB' | 'CMYK' | 'Grayscale' | 'Indexed';
  format: 'JPEG' | 'PNG' | 'JBIG2' | 'CCITT' | 'Raw';
  isScannedPageImage: boolean;
  ocrExtractedText?: string;
}

export interface PDFFont {
  id: string;
  fontName: string;
  family?: string;
  type: 'TrueType' | 'Type1' | 'Type0' | 'CIDFont' | 'OpenType' | 'Unknown';
  isEmbedded: boolean;
  isSubset: boolean;
  encoding: string;
}

export interface PDFMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string[];
  creator?: string;
  producer?: string;
  creationDate?: string;
  modificationDate?: string;
  pdfVersion: string;
  isEncrypted: boolean;
  isTagged: boolean;
  isPDFACompliance?: boolean;
}

export interface PDFEmbeddedObject {
  id: string;
  type: 'annotation' | 'link' | 'bookmark' | 'form_field' | 'attachment' | 'color_profile' | 'javascript';
  name?: string;
  pageIndex?: number;
  uri?: string;
  dataSize?: number;
}

export interface PDFStructureProfile {
  pageCount: number;
  pageDimensions: PDFPageDimensions[];
  textLayer: PDFTextLayer[];
  images: PDFImage[];
  fonts: PDFFont[];
  metadata: PDFMetadata;
  embeddedObjects: PDFEmbeddedObject[];
  pageBlocks?: PageBlock[];
}

// ----------------------------------------------------
// DOCX Structural Forensic Tree
// ----------------------------------------------------
export interface DOCXParagraph {
  id: string;
  text: string;
  runsCount: number;
  styleName?: string;
  alignment: 'left' | 'center' | 'right' | 'justify' | 'both';
  isListItem: boolean;
  listLevel?: number;
  bulletType?: string;
  dropCap?: boolean;
  lineSpacing?: number;
  sequenceIndex: number;
}

export interface DOCXHeading {
  id: string;
  level: number; // 1 to 6
  text: string;
  styleName: string;
  sequenceIndex: number;
  paragraphId: string;
  bookmarkName?: string;
  collapsedByDefault?: boolean;
}

export interface DOCXTable {
  id: string;
  rowsCount: number;
  colsCount: number;
  hasHeaderRow: boolean;
  caption?: string;
  rows: Array<{
    rowIndex: number;
    cells: Array<{
      colIndex: number;
      text: string;
      colSpan?: number;
      rowSpan?: number;
      background?: string;
    }>;
  }>;
  isNested?: boolean;
}

export interface DOCXFootnote {
  id: string;
  footnoteId: number | string;
  anchorNumber: number | string;
  bodyText: string;
  referenceParagraphId?: string;
  sequenceIndex: number;
}

export interface DOCXEndnote {
  id: string;
  endnoteId: number | string;
  anchorNumber: number | string;
  bodyText: string;
  referenceParagraphId?: string;
  sequenceIndex: number;
}

export interface DOCXHeader {
  id: string;
  type: 'default' | 'first_page' | 'even_pages' | 'odd_pages';
  sectionIndex: number;
  text: string;
  hasImages: boolean;
  hasTable: boolean;
}

export interface DOCXFooter {
  id: string;
  type: 'default' | 'first_page' | 'even_pages' | 'odd_pages';
  sectionIndex: number;
  text: string;
  pageNumberFieldDetected: boolean;
  totalPagesFieldDetected: boolean;
}

export interface DOCXStructureProfile {
  paragraphs: DOCXParagraph[];
  headings: DOCXHeading[];
  tables: DOCXTable[];
  footnotes: DOCXFootnote[];
  endnotes: DOCXEndnote[];
  headers: DOCXHeader[];
  footers: DOCXFooter[];
}

export interface IngestedDocument {
  id: string;
  userId: string;
  projectId?: string;
  title: string;
  fileType: 'pdf' | 'scanned_pdf' | 'docx' | 'epub' | 'txt' | 'html' | 'markdown';
  totalPages?: number;
  wordCount: number;
  characterCount: number;
  language: string;
  canonicalModel: CanonicalBookModel;
  pdfStructure?: PDFStructureProfile;
  docxStructure?: DOCXStructureProfile;
  pageBlocks?: PageBlock[];
  createdAt: string;
}

export interface BookNode {
  id: string;
  type: 'book' | 'frontmatter' | 'chapter' | 'section' | 'paragraph' | 'sentence' | 'table' | 'footnote' | 'citation';
  level: number;
  sequenceIndex: number;
  title?: string;
  sourceText: string;
  targetText?: string;
  parentId?: string;
  childrenIds?: string[];
  entities?: string[];
  numbers?: string[];
  citations?: string[];
  isSplitBoundary?: boolean;
  // Forensic Page Tracking (73-page & 500+ page real PDF integrity)
  physicalPageIndex?: number;
  printedPageNumber?: string;
  sourcePageNumber?: number;
  ocrPageNumber?: number;
  canonicalPageId?: string;
}

export interface CanonicalBookModel {
  id: string;
  title: string;
  author?: string;
  genre?: string;
  frontMatter: BookNode[];
  chapters: BookNode[];
  footnotes: BookNode[];
  references: BookNode[];
  backMatter: BookNode[];
  pageMap?: Array<{
    physicalPageIndex: number;
    printedPageNumber: string;
    canonicalPageId: string;
    isScanned: boolean;
    ocrConfidence?: number;
  }>;
}

export interface AdaptiveChunk {
  id: string;
  chapterId: string;
  sequenceIndex: number;
  nodes: BookNode[];
  sourceText: string;
  targetText?: string;
  tokenCount: number;
  hasCitations: boolean;
  hasTables: boolean;
  isBibliography?: boolean;
  status: 'pending' | 'translating' | 'qa_passed' | 'qa_failed' | 'repaired';
  // Forensic Page Tracking
  pageStart?: number;
  pageEnd?: number;
  physicalPageIndex?: number;
  printedPageNumber?: string;
  qaFindings?: Array<{
    severity: 'CRITICAL' | 'MAJOR' | 'MODERATE' | 'MINOR';
    message: string;
  }>;
}

export interface HierarchicalContext {
  globalContext: {
    title: string;
    topic: string;
    authorVoice?: string;
    targetDialect: string;
    domain: string;
  };
  chapterContext?: {
    chapterTitle: string;
    summary: string;
  };
  sectionContext?: {
    sectionTitle: string;
  };
  previousChunkSummary?: string;
  terminologyMap: Record<string, string>;
  translationMemoryMatches: Array<{ source: string; target: string; score: number }>;
  entityMap: Record<string, string>;
}
