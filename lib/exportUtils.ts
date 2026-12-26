import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  AlignmentType,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  HeadingLevel,
  Header,
  Footer,
  PageNumber,
  ShadingType,
} from 'docx';
import { saveAs } from 'file-saver';
import { Language, SourceLanguage, getLanguageDirection } from '../types';
import {
  InlineRun,
  MarkdownBlock,
  sanitizeExportFileName,
  splitParagraphs,
  countWords,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  stripMarkdownMarks,
  renderSafeMarkdownToHtml,
} from './exportMarkdown';

export type { InlineRun, MarkdownBlock };
export {
  sanitizeExportFileName,
  parseInlineMarkdown,
  parseMarkdownBlocks,
  renderSafeMarkdownToHtml,
};
export type { PdfExportOptions } from './exportPdf';
export { buildPdfPrintHtml, exportToPdf } from './exportPdf';

export interface ExportMetadata {
  title?: string;
  sourceLang?: SourceLanguage | Language | string;
  targetLang?: Language | string;
  qaScore?: number;
  wordCount?: number;
  fileName?: string;
}

const WORD_TAHOMA_FONT = {
  ascii: 'Tahoma',
  hAnsi: 'Tahoma',
  cs: 'Tahoma',
  hint: 'cs' as const,
};

const WORD_CODE_FONT = {
  ascii: 'Consolas',
  hAnsi: 'Consolas',
  cs: 'Tahoma',
};

const CELL_BORDER = {
  top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
};

function buildTextRuns(
  text: string,
  options: { size: number; color?: string; bold?: boolean; isRtl: boolean }
): TextRun[] {
  const lines = text.split('\n');
  const runs: TextRun[] = [];
  lines.forEach((line, lineIdx) => {
    const inline = parseInlineMarkdown(line);
    inline.forEach((part, partIdx) => {
      runs.push(
        new TextRun({
          text: part.text,
          break: lineIdx > 0 && partIdx === 0 ? 1 : undefined,
          font: part.code ? WORD_CODE_FONT : WORD_TAHOMA_FONT,
          size: options.size,
          bold: Boolean(options.bold || part.bold),
          italics: Boolean(part.italic),
          color: part.code ? '7F1D1D' : options.color,
          rightToLeft: part.code ? false : options.isRtl,
        })
      );
    });
  });
  return runs;
}

function buildDocxHeaderFooter(title: string, isRtl: boolean): { header: Header; footer: Footer } {
  const header = new Header({
    children: [
      new Paragraph({
        alignment: isRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
        bidirectional: isRtl,
        border: {
          bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0', space: 4 },
        },
        children: [
          new TextRun({
            text: title,
            font: WORD_TAHOMA_FONT,
            size: 16,
            color: '64748B',
            rightToLeft: isRtl,
          }),
        ],
      }),
    ],
  });

  const footer = new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        border: {
          top: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0', space: 4 },
        },
        children: [
          new TextRun({
            text: 'MAM WERGÊR  ·  ',
            font: WORD_TAHOMA_FONT,
            size: 16,
            color: '64748B',
          }),
          new TextRun({
            children: [PageNumber.CURRENT],
            font: WORD_TAHOMA_FONT,
            size: 16,
            color: '7F1D1D',
            bold: true,
          }),
          new TextRun({
            text: ' / ',
            font: WORD_TAHOMA_FONT,
            size: 16,
            color: '94A3B8',
          }),
          new TextRun({
            children: [PageNumber.TOTAL_PAGES],
            font: WORD_TAHOMA_FONT,
            size: 16,
            color: '64748B',
          }),
        ],
      }),
    ],
  });

  return { header, footer };
}

function buildCoverHeaderBlock(
  meta: ExportMetadata,
  wordCount: number,
  isRtl: boolean
): Paragraph[] {
  const title = meta.title || 'Mam Wergêr — وەرگێڕان';
  const details: string[] = [];
  if (meta.sourceLang || meta.targetLang) {
    details.push(`${meta.sourceLang || 'Auto'} → ${meta.targetLang || 'Kurdish'}`);
  }
  details.push(`${wordCount.toLocaleString()} وشە`);
  details.push(new Date().toLocaleDateString());
  if (typeof meta.qaScore === 'number' && Number.isFinite(meta.qaScore)) {
    details.push(`QA: ${Math.round(meta.qaScore)}/100`);
  }

  return [
    new Paragraph({
      alignment: isRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
      bidirectional: isRtl,
      spacing: { after: 80 },
      children: [
        new TextRun({
          text: title,
          bold: true,
          font: WORD_TAHOMA_FONT,
          size: 32,
          color: '7F1D1D',
          rightToLeft: isRtl,
        }),
      ],
    }),
    new Paragraph({
      alignment: isRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
      bidirectional: isRtl,
      spacing: { after: 240 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 12, color: '7F1D1D', space: 8 },
      },
      children: [
        new TextRun({
          text: details.join('   ·   '),
          font: WORD_TAHOMA_FONT,
          size: 18,
          color: '475569',
          rightToLeft: isRtl,
        }),
      ],
    }),
  ];
}

function blocksToDocxChildren(blocks: MarkdownBlock[], isRtl: boolean): (Paragraph | Table)[] {
  const children: (Paragraph | Table)[] = [];
  const align = isRtl ? AlignmentType.RIGHT : AlignmentType.LEFT;

  const headingMap: Record<1 | 2 | 3 | 4, { level: typeof HeadingLevel[keyof typeof HeadingLevel]; size: number }> = {
    1: { level: HeadingLevel.HEADING_1, size: 30 },
    2: { level: HeadingLevel.HEADING_2, size: 26 },
    3: { level: HeadingLevel.HEADING_3, size: 24 },
    4: { level: HeadingLevel.HEADING_4, size: 22 },
  };

  for (const block of blocks) {
    if (block.type === 'hr') {
      children.push(
        new Paragraph({
          spacing: { before: 120, after: 120 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 2 },
          },
          children: [],
        })
      );
      continue;
    }

    if (block.type === 'heading') {
      const cfg = headingMap[block.level];
      children.push(
        new Paragraph({
          heading: cfg.level,
          alignment: align,
          bidirectional: isRtl,
          keepNext: true,
          spacing: { before: block.level === 1 ? 260 : 200, after: 100 },
          children: buildTextRuns(block.text, {
            size: cfg.size,
            color: block.level === 1 ? '7F1D1D' : '0F172A',
            bold: true,
            isRtl,
          }),
        })
      );
      continue;
    }

    if (block.type === 'blockquote') {
      children.push(
        new Paragraph({
          alignment: align,
          bidirectional: isRtl,
          indent: isRtl ? { right: 320 } : { left: 320 },
          spacing: { before: 120, after: 120 },
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' },
          border: isRtl
            ? { right: { style: BorderStyle.SINGLE, size: 18, color: '7F1D1D', space: 10 } }
            : { left: { style: BorderStyle.SINGLE, size: 18, color: '7F1D1D', space: 10 } },
          children: buildTextRuns(block.text, {
            size: 21,
            color: '334155',
            isRtl,
          }),
        })
      );
      continue;
    }

    if (block.type === 'code') {
      children.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          bidirectional: false,
          spacing: { before: 100, after: 120 },
          shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F1F5F9' },
          children: [
            new TextRun({
              text: block.text,
              font: WORD_CODE_FONT,
              size: 18,
              color: '0F172A',
            }),
          ],
        })
      );
      continue;
    }

    if (block.type === 'list') {
      block.items.forEach((item, idx) => {
        const prefix = block.ordered ? `${idx + 1}. ` : '• ';
        children.push(
          new Paragraph({
            alignment: align,
            bidirectional: isRtl,
            indent: isRtl ? { right: 280 } : { left: 280 },
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: prefix,
                font: WORD_TAHOMA_FONT,
                size: 22,
                bold: true,
                color: '7F1D1D',
                rightToLeft: isRtl,
              }),
              ...buildTextRuns(item, { size: 22, color: '0F172A', isRtl }),
            ],
          })
        );
      });
      continue;
    }

    if (block.type === 'table') {
      const colCount = Math.max(
        block.headers.length,
        ...block.rows.map((r) => r.length),
        1
      );
      const colPct = Math.floor(100 / colCount);
      const headerRow = new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: Array.from({ length: colCount }, (_, cIdx) => {
          return new TableCell({
            width: { size: colPct, type: WidthType.PERCENTAGE },
            borders: CELL_BORDER,
            shading: { fill: 'F1F5F9' },
            children: [
              new Paragraph({
                alignment: align,
                bidirectional: isRtl,
                spacing: { before: 60, after: 60 },
                children: buildTextRuns(block.headers[cIdx] || '', {
                  size: 20,
                  color: '0F172A',
                  bold: true,
                  isRtl,
                }),
              }),
            ],
          });
        }),
      });
      const bodyRows = block.rows.map(
        (row, rIdx) =>
          new TableRow({
            cantSplit: true,
            children: Array.from({ length: colCount }, (_, cIdx) => {
              return new TableCell({
                width: { size: colPct, type: WidthType.PERCENTAGE },
                borders: CELL_BORDER,
                shading: rIdx % 2 === 1 ? { fill: 'FAFAFA' } : undefined,
                children: [
                  new Paragraph({
                    alignment: align,
                    bidirectional: isRtl,
                    spacing: { before: 50, after: 50 },
                    children: buildTextRuns(row[cIdx] || '', {
                      size: 20,
                      color: '1E293B',
                      isRtl,
                    }),
                  }),
                ],
              });
            }),
          })
      );

      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          visuallyRightToLeft: isRtl,
          rows: [headerRow, ...bodyRows],
        })
      );
      children.push(new Paragraph({ spacing: { after: 100 }, children: [] }));
      continue;
    }

    // Regular paragraph
    children.push(
      new Paragraph({
        alignment: align,
        bidirectional: isRtl,
        spacing: { after: 130, line: 340 },
        children: buildTextRuns(block.text, { size: 22, color: '0F172A', isRtl }),
      })
    );
  }

  return children;
}

/**
 * Builds a publication-grade OOXML Word Document object (reusable in tests and browser export).
 */
export function buildWordDocument(
  content: string,
  meta: ExportMetadata = {}
): Document {
  const targetLang = meta.targetLang;
  const dir = targetLang ? getLanguageDirection(targetLang as Language) : 'rtl';
  const isRtl = dir === 'rtl';
  const blocks = parseMarkdownBlocks(content);
  const words = meta.wordCount ?? countWords(content);
  const title = meta.title || 'Mam Wergêr — وەرگێڕان';
  const { header, footer } = buildDocxHeaderFooter(title, isRtl);

  return new Document({
    title,
    creator: 'MAM WERGÊR',
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 }, // 2cm
          },
        },
        headers: { default: header },
        footers: { default: footer },
        children: [
          ...buildCoverHeaderBlock({ ...meta, title }, words, isRtl),
          ...blocksToDocxChildren(blocks, isRtl),
        ],
      },
    ],
  });
}

export const exportToWord = async (
  content: string,
  fileNameOrLang?: string | Language,
  fileName: string = 'translated_document.docx',
  meta: ExportMetadata = {}
) => {
  let targetLang: Language | string | undefined = meta.targetLang;
  let finalFileName = meta.fileName || fileName;

  if (typeof fileNameOrLang === 'string' && fileNameOrLang.endsWith('.docx')) {
    finalFileName = fileNameOrLang;
  } else if (typeof fileNameOrLang === 'string' && !fileNameOrLang.includes('(')) {
    finalFileName = `${fileNameOrLang}.docx`;
  } else if (fileNameOrLang) {
    targetLang = fileNameOrLang as Language;
  }

  const doc = buildWordDocument(content, {
    ...meta,
    targetLang,
    title: meta.title || finalFileName.replace(/\.docx$/i, '').replace(/_/g, ' '),
  });
  const blob = await Packer.toBlob(doc);
  saveAs(blob, sanitizeExportFileName(finalFileName, 'docx'));
};

export interface BilingualExportOptions {
  sourceContent: string;
  translatedContent: string;
  sourceLang?: SourceLanguage | Language | string;
  targetLang?: Language | string;
  title?: string;
  fileName?: string;
  qaScore?: number;
}

export function buildBilingualWordDocument({
  sourceContent,
  translatedContent,
  sourceLang,
  targetLang,
  title = 'Mam Wergêr — وەرگێڕانی دووستوونی',
  qaScore,
}: BilingualExportOptions): Document {
  const srcParas = splitParagraphs(stripMarkdownMarks(sourceContent));
  const tgtParas = splitParagraphs(stripMarkdownMarks(translatedContent));
  const rowCount = Math.max(srcParas.length, tgtParas.length, 1);

  const srcDir = sourceLang ? getLanguageDirection(sourceLang as Language) : 'ltr';
  const tgtDir = targetLang ? getLanguageDirection(targetLang as Language) : 'rtl';
  const srcIsRtl = srcDir === 'rtl';
  const tgtIsRtl = tgtDir === 'rtl';

  const { header, footer } = buildDocxHeaderFooter(title, true);

  const headerRow = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [
      new TableCell({
        width: { size: 50, type: WidthType.PERCENTAGE },
        borders: CELL_BORDER,
        shading: { fill: 'F1F5F9' },
        children: [
          new Paragraph({
            alignment: tgtIsRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
            bidirectional: tgtIsRtl,
            children: [
              new TextRun({
                text: `وەرگێڕان${targetLang ? ` (${targetLang})` : ''}`,
                bold: true,
                font: WORD_TAHOMA_FONT,
                size: 22,
                color: '7F1D1D',
                rightToLeft: tgtIsRtl,
              }),
            ],
          }),
        ],
      }),
      new TableCell({
        width: { size: 50, type: WidthType.PERCENTAGE },
        borders: CELL_BORDER,
        shading: { fill: 'F1F5F9' },
        children: [
          new Paragraph({
            alignment: srcIsRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
            bidirectional: srcIsRtl,
            children: [
              new TextRun({
                text: `دەقی سەرچاوە${sourceLang ? ` (${sourceLang})` : ''}`,
                bold: true,
                font: WORD_TAHOMA_FONT,
                size: 22,
                color: '0F172A',
                rightToLeft: srcIsRtl,
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const bodyRows = Array.from({ length: rowCount }, (_, i) => {
    const srcText = srcParas[i] || '';
    const tgtText = tgtParas[i] || '';
    const shade = i % 2 === 1 ? { fill: 'FAFAFA' } : undefined;
    return new TableRow({
      cantSplit: true,
      children: [
        new TableCell({
          width: { size: 50, type: WidthType.PERCENTAGE },
          borders: CELL_BORDER,
          shading: shade,
          children: [
            new Paragraph({
              alignment: tgtIsRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
              bidirectional: tgtIsRtl,
              spacing: { before: 80, after: 80, line: 300 },
              children: [
                new TextRun({
                  text: tgtText,
                  font: WORD_TAHOMA_FONT,
                  size: 21,
                  rightToLeft: tgtIsRtl,
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 50, type: WidthType.PERCENTAGE },
          borders: CELL_BORDER,
          shading: shade,
          children: [
            new Paragraph({
              alignment: srcIsRtl ? AlignmentType.RIGHT : AlignmentType.LEFT,
              bidirectional: srcIsRtl,
              spacing: { before: 80, after: 80, line: 300 },
              children: [
                new TextRun({
                  text: srcText,
                  font: WORD_TAHOMA_FONT,
                  size: 21,
                  color: '334155',
                  rightToLeft: srcIsRtl,
                }),
              ],
            }),
          ],
        }),
      ],
    });
  });

  return new Document({
    title,
    creator: 'MAM WERGÊR',
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 1000, bottom: 1000, left: 900, right: 900 },
          },
        },
        headers: { default: header },
        footers: { default: footer },
        children: [
          ...buildCoverHeaderBlock(
            { title, sourceLang, targetLang, qaScore },
            countWords(translatedContent),
            true
          ),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            visuallyRightToLeft: true,
            rows: [headerRow, ...bodyRows],
          }),
        ],
      },
    ],
  });
}

/**
 * Exports a side-by-side two-column bilingual Microsoft Word (.docx) document
 * preserving paragraph alignment, alternating row shading, page numbers, and RTL/LTR direction.
 */
export const exportBilingualToWord = async (options: BilingualExportOptions) => {
  const doc = buildBilingualWordDocument(options);
  const blob = await Packer.toBlob(doc);
  saveAs(blob, sanitizeExportFileName(options.fileName || 'bilingual_translation.docx', 'docx'));
};
