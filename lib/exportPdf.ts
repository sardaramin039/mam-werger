import { Language, SourceLanguage, getLanguageDirection } from '../types';
import {
  escapeHtml,
  splitParagraphs,
  countWords,
  stripMarkdownMarks,
  renderSafeMarkdownToHtml,
} from './exportMarkdown';

export interface PdfExportOptions {
  translatedContent: string;
  sourceContent?: string;
  sourceLang?: SourceLanguage | Language | string;
  targetLang?: Language | string;
  bilingual?: boolean;
  title?: string;
  qaScore?: number;
}

export function buildPdfPrintHtml({
  translatedContent,
  sourceContent = '',
  sourceLang,
  targetLang,
  bilingual = false,
  title = 'Mam Wergêr — وەرگێڕان',
  qaScore,
}: PdfExportOptions): string {
  const srcDir = sourceLang ? getLanguageDirection(sourceLang as Language) : 'ltr';
  const tgtDir = targetLang ? getLanguageDirection(targetLang as Language) : 'rtl';
  const wordCount = countWords(translatedContent);

  let bodyHtml = '';
  if (bilingual && sourceContent.trim()) {
    const srcParas = splitParagraphs(stripMarkdownMarks(sourceContent));
    const tgtParas = splitParagraphs(stripMarkdownMarks(translatedContent));
    const rowCount = Math.max(srcParas.length, tgtParas.length, 1);

    const rows = Array.from({ length: rowCount }, (_, i) => {
      const s = escapeHtml(srcParas[i] || '').replace(/\n/g, '<br/>');
      const t = escapeHtml(tgtParas[i] || '').replace(/\n/g, '<br/>');
      return `
        <tr>
          <td dir="${tgtDir}" class="col-tgt">${t}</td>
          <td dir="${srcDir}" class="col-src">${s}</td>
        </tr>`;
    }).join('');

    bodyHtml = `
      <table class="bilingual">
        <thead>
          <tr>
            <th dir="rtl">وەرگێڕان${targetLang ? ` (${escapeHtml(String(targetLang))})` : ''}</th>
            <th dir="rtl">دەقی سەرچاوە${sourceLang ? ` (${escapeHtml(String(sourceLang))})` : ''}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  } else {
    bodyHtml = `<article class="single" dir="${tgtDir}">${renderSafeMarkdownToHtml(
      translatedContent,
      tgtDir
    )}</article>`;
  }

  const metaParts = [
    sourceLang || targetLang
      ? `${escapeHtml(String(sourceLang || 'Auto'))} → ${escapeHtml(String(targetLang || 'Kurdish'))}`
      : '',
    `${wordCount.toLocaleString()} وشە`,
    escapeHtml(new Date().toLocaleDateString()),
    typeof qaScore === 'number' && Number.isFinite(qaScore)
      ? `QA: ${Math.round(qaScore)}/100`
      : '',
  ].filter(Boolean);

  return `<!doctype html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;600;700&display=swap" />
  <style>
    @page {
      size: A4;
      margin: 18mm 16mm 20mm 16mm;
      @bottom-center {
        content: "MAM WERGÊR  ·  " counter(page) " / " counter(pages);
        font-family: "Noto Naskh Arabic", Tahoma, sans-serif;
        font-size: 8.5pt;
        color: #64748b;
      }
    }
    * { box-sizing: border-box; }
    body {
      font-family: "Noto Naskh Arabic", "Vazirmatn", "Segoe UI", Tahoma, Arial, sans-serif;
      color: #0f172a;
      line-height: 1.85;
      font-size: 11.5pt;
      margin: 0;
      padding: 0;
    }
    header {
      border-bottom: 2px solid #7f1d1d;
      padding-bottom: 10px;
      margin-bottom: 20px;
    }
    header h1 {
      font-size: 16pt;
      margin: 0 0 4px 0;
      color: #7f1d1d;
    }
    header .meta {
      font-size: 9pt;
      color: #64748b;
    }
    article.single h1, article.single h2, article.single h3, article.single h4 {
      color: #0f172a;
      break-after: avoid;
      page-break-after: avoid;
      margin: 18px 0 8px 0;
      line-height: 1.45;
    }
    article.single h1 { font-size: 15pt; color: #7f1d1d; }
    article.single h2 { font-size: 13pt; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    article.single h3 { font-size: 11.5pt; }
    article.single p {
      margin: 0 0 11px 0;
      orphans: 3;
      widows: 3;
    }
    article.single blockquote {
      margin: 12px 0;
      padding: 8px 14px;
      border-right: 4px solid #7f1d1d;
      background: #f8fafc;
      color: #334155;
      break-inside: avoid;
    }
    article.single ul, article.single ol {
      margin: 8px 0 12px 0;
      padding-inline-start: 22px;
    }
    article.single li { margin-bottom: 4px; }
    article.single code {
      font-family: Consolas, monospace;
      font-size: 9.5pt;
      background: #f1f5f9;
      padding: 1px 4px;
      border-radius: 3px;
      color: #7f1d1d;
    }
    article.single pre {
      background: #f1f5f9;
      padding: 10px 12px;
      border-radius: 4px;
      font-size: 9pt;
      overflow-x: auto;
      break-inside: avoid;
    }
    article.single pre code { background: none; padding: 0; color: #0f172a; }
    article.single hr {
      border: 0;
      border-top: 1px solid #cbd5e1;
      margin: 18px 0;
    }
    table.bilingual, table.data-table {
      width: 100%;
      border-collapse: collapse;
      margin: 12px 0 16px 0;
      break-inside: auto;
    }
    table.bilingual { table-layout: fixed; }
    table.bilingual th, table.bilingual td,
    table.data-table th, table.data-table td {
      border: 1px solid #cbd5e1;
      padding: 8px 10px;
      vertical-align: top;
      font-size: 10.2pt;
      line-height: 1.7;
      word-wrap: break-word;
    }
    table.bilingual th, table.data-table th {
      background: #f1f5f9;
      color: #0f172a;
      font-weight: 700;
      text-align: right;
    }
    table.bilingual tr, table.data-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table.bilingual tbody tr:nth-child(even) td,
    table.data-table tbody tr:nth-child(even) td {
      background: #fafafa;
    }
    table.bilingual td.col-src { color: #334155; }
    footer {
      margin-top: 24px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      font-size: 8.5pt;
      color: #64748b;
      text-align: center;
    }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta">${metaParts.join(' · ')}</div>
  </header>
  ${bodyHtml}
  <footer>بەرهەمهێنراو لەلایەن MAM WERGÊR</footer>
</body>
</html>`;
}

/**
 * Generates a print-ready RTL/LTR Kurdish PDF using native browser vector shaping
 * via a hidden iframe (no window.open popup, full Unicode ligature fidelity, safe escaped HTML).
 */
export const exportToPdf = (options: PdfExportOptions) => {
  if (typeof document === 'undefined') return;
  const html = buildPdfPrintHtml(options);

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument || win?.document;
  if (!doc || !win) {
    document.body.removeChild(iframe);
    return;
  }

  let cleanedUp = false;
  let fallbackTimer: number | undefined;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (fallbackTimer !== undefined) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
    }
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  try {
    doc.open();
    doc.write(html);
    doc.close();
  } catch {
    cleanup();
    return;
  }

  fallbackTimer = window.setTimeout(cleanup, 60_000);

  win.onafterprint = () => {
    cleanup();
  };

  const triggerPrint = () => {
    if (cleanedUp) return;
    try {
      win.focus();
      win.print();
    } catch {
      cleanup();
    }
  };

  if (doc.fonts?.ready) {
    Promise.race([
      doc.fonts.ready.catch(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 2500)),
    ]).then(triggerPrint, triggerPrint);
  } else {
    window.setTimeout(triggerPrint, 350);
  }
};
