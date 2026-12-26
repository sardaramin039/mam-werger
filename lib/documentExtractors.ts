import JSZip from 'jszip';

const decodeXmlEntities = (str: string): string =>
  str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });

/**
 * Converts HTML (from DOCX mammoth.convertToHtml or EPUB XHTML chapters)
 * into clean Markdown-preserving text so headings, lists, tables, bold/italic,
 * and paragraph breaks survive extraction.
 */
export function htmlToStructuredMarkdown(html: string): string {
  if (!html) return '';
  let out = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '');

  // Preserve headings
  out = out.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, inner) => {
    const hashes = '#'.repeat(Number(lvl));
    return `\n\n${hashes} ${inner.replace(/<[^>]+>/g, '').trim()}\n\n`;
  });

  // Preserve bold / italic emphasis
  out = out
    .replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, inner) => `**${inner}**`)
    .replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, (_, _t, inner) => `*${inner}*`);

  // Preserve simple tables as pipe-separated rows
  out = out.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, rowInner) => {
    const cells: string[] = [];
    const cellRegex = /<(td|th)[^>]*>([\s\S]*?)<\/\1>/gi;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowInner)) !== null) {
      cells.push(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    }
    return cells.length > 0 ? `\n| ${cells.join(' | ')} |` : '\n';
  });

  // Preserve list items and block boundaries
  out = out
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|blockquote|table|ul|ol)>/gi, '\n\n')
    .replace(/<(p|div|section|article|blockquote|table|ul|ol)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  out = decodeXmlEntities(out);

  return out
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Extracts readable text from an EPUB (ZIP archive) respecting OPF spine order.
 */
export async function extractTextFromEpubBuffer(arrayBuffer: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(arrayBuffer);

  let chapterPaths: string[] = [];
  const containerXml = await zip.file('META-INF/container.xml')?.async('string');

  if (containerXml) {
    const rootfileMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
    const opfPath = rootfileMatch?.[1];
    if (opfPath) {
      const opfXml = await zip.file(opfPath)?.async('string');
      if (opfXml) {
        const baseDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
        const manifest = new Map<string, string>();
        const itemRegex = /<item\b[^>]*>/gi;
        let itemMatch: RegExpExecArray | null;
        while ((itemMatch = itemRegex.exec(opfXml)) !== null) {
          const tag = itemMatch[0];
          const id = tag.match(/\bid=["']([^"']+)["']/i)?.[1];
          const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
          const mediaType = tag.match(/\bmedia-type=["']([^"']+)["']/i)?.[1] || '';
          if (id && href && (/html|xml/i.test(mediaType) || /\.(xhtml|html?|xml)$/i.test(href))) {
            manifest.set(id, decodeURIComponent(href.split('#')[0]));
          }
        }

        const spineRegex = /<itemref\b[^>]*idref=["']([^"']+)["'][^>]*>/gi;
        let spineMatch: RegExpExecArray | null;
        while ((spineMatch = spineRegex.exec(opfXml)) !== null) {
          const href = manifest.get(spineMatch[1]);
          if (href) {
            chapterPaths.push(`${baseDir}${href}`);
          }
        }
      }
    }
  }

  // Fallback: collect all HTML/XHTML files in deterministic alphabetical order
  if (chapterPaths.length === 0) {
    chapterPaths = Object.keys(zip.files)
      .filter((name) => !zip.files[name].dir && /\.(xhtml|html?)$/i.test(name))
      .sort();
  }

  const sections: string[] = [];
  for (const rawPath of chapterPaths) {
    const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
    const file = zip.file(normalized) || zip.file(rawPath);
    if (!file) continue;
    const html = await file.async('string');
    const text = htmlToStructuredMarkdown(html);
    if (text.trim()) {
      sections.push(text.trim());
    }
  }

  return sections.join('\n\n').trim();
}

/**
 * Decodes RTF text cleanly including Unicode (\uN?) escapes used by Kurdish, Arabic, and Persian RTFs.
 */
export function extractTextFromRtfString(rtf: string): string {
  if (!rtf) return '';
  let text = rtf;

  // Drop common non-body metadata groups
  text = text.replace(/\{\\\*(?:\\fonttbl|\\colortbl|\\stylesheet|\\info|\\generator)?[^{}]*\}/g, '');
  text = text.replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|header|footer|object)(?:[^{}]|\{[^{}]*\})*\}/gi, '');

  // Paragraph and line breaks
  text = text.replace(/\\(?:par|sect|page)\b[ ]?/gi, '\n\n');
  text = text.replace(/\\line\b[ ]?/gi, '\n');
  text = text.replace(/\\tab\b[ ]?/gi, '\t');

  // Unicode escapes: \u1705? (signed 16-bit integer per RTF spec)
  text = text.replace(/\\u(-?\d+)(?:\\'[0-9a-fA-F]{2}|.)?/g, (_, rawCode) => {
    let code = parseInt(rawCode, 10);
    if (code < 0) code += 65536;
    if (code > 0 && code <= 0x10ffff) {
      return String.fromCodePoint(code);
    }
    return '';
  });

  // Escaped literals
  text = text
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\\\/g, '\\')
    .replace(/\\~/g, ' ')
    .replace(/\\-/g, '')
    .replace(/\\_/g, '-');

  // Windows-1252 single-byte hex fallback for remaining \'xx escapes
  text = text.replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => {
    const code = parseInt(hex, 16);
    return Number.isFinite(code) ? String.fromCharCode(code) : '';
  });

  // Remove remaining RTF control words and stray braces
  text = text.replace(/\\[a-zA-Z]+-?\d*[ ]?/g, '');
  text = text.replace(/[{}]/g, '');

  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const splitOversizedSegment = (segment: string, maxChars: number): string[] => {
  if (segment.length <= maxChars) return [segment];

  // Try multilingual sentence boundaries (ASCII + Arabic/Kurdish/Persian + CJK)
  const sentenceParts =
    segment.match(/[^.!?؟۔。！？\n]+(?:[.!?؟۔。！？]+[\])"»”'’]*(?:\s+|$)|\n+|$)/g) || [segment];

  const out: string[] = [];
  let buf = '';

  for (const part of sentenceParts) {
    if (part.length > maxChars) {
      if (buf.trim()) {
        out.push(buf.trim());
        buf = '';
      }
      // Split oversized line by word boundaries without breaking words/URLs
      const words = part.split(/(\s+)/);
      let wordBuf = '';
      for (const token of words) {
        if ((wordBuf + token).length > maxChars && wordBuf.trim()) {
          out.push(wordBuf.trim());
          wordBuf = token.trimStart();
        } else {
          wordBuf += token;
        }
      }
      if (wordBuf.trim()) {
        out.push(wordBuf.trim());
      }
      continue;
    }

    if ((buf + part).length > maxChars && buf.trim()) {
      out.push(buf.trim());
      buf = part;
    } else {
      buf += part;
    }
  }

  if (buf.trim()) {
    out.push(buf.trim());
  }
  return out;
};

/**
 * Multilingual, paragraph- and poetry-aware chunker.
 * Preserves paragraph boundaries (\n\n) and poetic line breaks (\n), supports
 * Arabic/Kurdish/Persian punctuation (؟ ۔), and never cuts mid-word or mid-citation.
 */
export const chunkTextMultilingual = (text: string, maxChars = 4800): string[] => {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const paragraphs = normalized.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  for (const rawPara of paragraphs) {
    const para = rawPara.trim();
    if (!para) continue;

    if (para.length > maxChars) {
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
      const pieces = splitOversizedSegment(para, maxChars);
      for (const piece of pieces) {
        chunks.push(piece);
      }
      continue;
    }

    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length > maxChars && current.trim()) {
      chunks.push(current.trim());
      current = para;
    } else {
      current = candidate;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
};

/**
 * Extracts a short trailing context snippet from the previous chunk so long-form
 * translations maintain pronoun, entity, and terminology continuity across chunks.
 */
export const extractContextTail = (previousChunk: string, maxChars = 320): string => {
  const clean = (previousChunk || '').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(-maxChars);
  const firstBreak = slice.search(/[\s\n]/);
  return firstBreak > 0 && firstBreak < 80 ? slice.slice(firstBreak).trim() : slice.trim();
};

/**
 * Truncates text cleanly at the last sentence/newline/space boundary inside maxChars.
 */
export const truncateAtSentenceBoundary = (
  text: string,
  maxChars: number
): { text: string; truncated: boolean } => {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  const window = text.slice(0, maxChars);
  const lastSentence = Math.max(
    window.lastIndexOf('. '),
    window.lastIndexOf('.\n'),
    window.lastIndexOf('؟'),
    window.lastIndexOf('۔'),
    window.lastIndexOf('!'),
    window.lastIndexOf('?'),
    window.lastIndexOf('\n')
  );
  if (lastSentence > maxChars * 0.5) {
    return { text: window.slice(0, lastSentence + 1).trim(), truncated: true };
  }
  const lastSpace = window.lastIndexOf(' ');
  return {
    text: (lastSpace > maxChars * 0.7 ? window.slice(0, lastSpace) : window).trim(),
    truncated: true,
  };
};
