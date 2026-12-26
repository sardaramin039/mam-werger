export interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'blockquote'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'code'; text: string }
  | { type: 'hr' };

export const escapeHtml = (str: string): string =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const sanitizeExportFileName = (raw: string, ext = 'docx'): string => {
  const cleanExt = ext.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'docx';
  const stripped = String(raw || 'translated_document')
    .replace(/\.docx$/i, '')
    .replace(/\.pdf$/i, '')
    .replace(/[\r\n\0/\\:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 90);
  return `${stripped || 'translated_document'}.${cleanExt}`;
};

export const splitParagraphs = (text: string): string[] =>
  text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

export const countWords = (text: string): number =>
  text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;

/**
 * Parses inline Markdown (**bold**, *italic*, `code`) into structured runs
 * without mangling math expressions like 2 * 3.
 */
export function parseInlineMarkdown(text: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const tokenRegex =
    /(\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`|(?<![\w*])\*([^*\s\n][^*\n]*?[^*\s\n]|[^*\s\n])\*(?![\w*]))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: text.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined || match[3] !== undefined) {
      runs.push({ text: match[2] ?? match[3], bold: true });
    } else if (match[4] !== undefined) {
      runs.push({ text: match[4], code: true });
    } else if (match[5] !== undefined) {
      runs.push({ text: match[5], italic: true });
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex) });
  }

  return runs.length > 0 ? runs : [{ text }];
}

const isTableRowLine = (line: string): boolean => {
  const t = line.trim();
  return t.startsWith('|') && t.endsWith('|') && t.split('|').length >= 3;
};

const isTableSeparatorLine = (line: string): boolean =>
  /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line.trim()) && line.includes('-');

const splitTableCells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/**
 * Parses structured Markdown blocks (headings, paragraphs, blockquotes, lists,
 * fenced code, tables, horizontal rules) for both OOXML DOCX and safe print HTML/PDF.
 */
export function parseMarkdownBlocks(rawText: string): MarkdownBlock[] {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ type: 'code', text: codeLines.join('\n') });
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const lvl = Math.min(4, Math.max(1, headingMatch[1].length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level: lvl, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    if (isTableRowLine(trimmed)) {
      const tableLines: string[] = [];
      while (i < lines.length && isTableRowLine(lines[i])) {
        tableLines.push(lines[i]);
        i++;
      }
      if (tableLines.length >= 2 && isTableSeparatorLine(tableLines[1])) {
        blocks.push({
          type: 'table',
          headers: splitTableCells(tableLines[0]),
          rows: tableLines.slice(2).map(splitTableCells),
        });
      } else {
        blocks.push({
          type: 'table',
          headers: splitTableCells(tableLines[0]),
          rows: tableLines.slice(1).map(splitTableCells),
        });
      }
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'blockquote', text: quoteLines.join('\n').trim() });
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !isTableRowLine(lines[i]) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim()) &&
      !/^(?:-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'paragraph', text: paraLines.join('\n').trim() });
  }

  return blocks;
}

export const stripMarkdownMarks = (text: string): string => {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .replace(/^```[a-zA-Z0-9_-]*[ \t]*$/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/(^|[^\w*])\*([^*\s\n][^*\n]*?[^*\s\n]|[^*\s\n])\*(?=[^\w*]|$)/g, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .trim();
};

const renderInlineSafeHtml = (text: string): string =>
  parseInlineMarkdown(text)
    .map((part) => {
      const safe = escapeHtml(part.text);
      if (part.code) return `<code>${safe}</code>`;
      if (part.bold) return `<strong>${safe}</strong>`;
      if (part.italic) return `<em>${safe}</em>`;
      return safe;
    })
    .join('');

/**
 * Converts structured Markdown into strictly HTML-escaped, print-ready semantic HTML.
 */
export function renderSafeMarkdownToHtml(rawText: string, dir: 'rtl' | 'ltr' = 'rtl'): string {
  const blocks = parseMarkdownBlocks(rawText);
  return blocks
    .map((block) => {
      if (block.type === 'hr') return '<hr />';
      if (block.type === 'heading') {
        const tag = `h${block.level}`;
        return `<${tag} dir="${dir}">${renderInlineSafeHtml(block.text)}</${tag}>`;
      }
      if (block.type === 'blockquote') {
        return `<blockquote dir="${dir}">${renderInlineSafeHtml(block.text).replace(/\n/g, '<br/>')}</blockquote>`;
      }
      if (block.type === 'code') {
        return `<pre dir="ltr"><code>${escapeHtml(block.text)}</code></pre>`;
      }
      if (block.type === 'list') {
        const tag = block.ordered ? 'ol' : 'ul';
        const items = block.items
          .map((item) => `<li dir="${dir}">${renderInlineSafeHtml(item)}</li>`)
          .join('');
        return `<${tag} dir="${dir}">${items}</${tag}>`;
      }
      if (block.type === 'table') {
        const ths = block.headers
          .map((h) => `<th dir="${dir}">${renderInlineSafeHtml(h)}</th>`)
          .join('');
        const trs = block.rows
          .map(
            (r) =>
              `<tr>${r
                .map((c) => `<td dir="${dir}">${renderInlineSafeHtml(c)}</td>`)
                .join('')}</tr>`
          )
          .join('');
        return `<table class="data-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
      }
      return `<p dir="${dir}">${renderInlineSafeHtml(block.text).replace(/\n/g, '<br/>')}</p>`;
    })
    .join('\n');
}
