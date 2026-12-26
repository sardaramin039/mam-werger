import { escapeHtml } from './exportMarkdown';

export interface CodePdfFile {
  path: string;
  folder: string;
  sizeBytes: number;
  lineCount: number;
  content: string;
  truncated?: boolean;
}

export interface CodebasePdfOptions {
  title?: string;
  subtitle?: string;
  files: CodePdfFile[];
  skippedCount?: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Builds print-ready HTML for exporting application source files to PDF.
 * Every path, metadata string, and code line is HTML-escaped.
 */
export function buildCodebasePdfHtml({
  title = 'MAM WERGÊR — کۆد و فایلەکانی ئەپ',
  subtitle = 'سەرچاوە کۆدی پارێزراوی ئەپڵیکەیشن (بێ فایلە نهێنییەکانی .env)',
  files,
  skippedCount = 0,
}: CodebasePdfOptions): string {
  const totalBytes = files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0);
  const totalLines = files.reduce((sum, f) => sum + (f.lineCount || 0), 0);
  const dateLabel = escapeHtml(new Date().toLocaleString());

  const tocRows = files
    .map(
      (f, idx) => `
      <tr>
        <td class="num">${idx + 1}</td>
        <td class="path" dir="ltr"><a href="#file-${idx}">${escapeHtml(f.path)}</a></td>
        <td class="folder" dir="ltr">${escapeHtml(f.folder)}</td>
        <td class="num">${(f.lineCount || 0).toLocaleString()}</td>
        <td class="num">${escapeHtml(formatBytes(f.sizeBytes || 0))}</td>
      </tr>`
    )
    .join('');

  const fileSections = files
    .map((f, idx) => {
      const safeCode = escapeHtml(f.content || '');
      const truncatedBadge = f.truncated
        ? '<span class="badge-trunc">کورتکراوەتەوە بەهۆی قەبارەی زۆر</span>'
        : '';
      return `
      <section class="file-section" id="file-${idx}">
        <div class="file-header" dir="ltr">
          <div class="file-title">${idx + 1}. ${escapeHtml(f.path)}</div>
          <div class="file-meta">${(f.lineCount || 0).toLocaleString()} lines · ${escapeHtml(formatBytes(f.sizeBytes || 0))} ${truncatedBadge}</div>
        </div>
        <pre class="code-block" dir="ltr"><code>${safeCode}</code></pre>
      </section>`;
    })
    .join('');

  const skippedNotice =
    skippedCount > 0
      ? `<p class="notice">تێبینی: ${skippedCount.toLocaleString()} فایل تێپەڕێنرا بەهۆی سنووری قەبارەی PDF (بۆ بینینی هەمووی دەتوانیت بە جیا فۆڵدەرەکان دابگریت).</p>`
      : '';

  return `<!doctype html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page {
      size: A4;
      margin: 14mm 12mm 16mm 12mm;
      @bottom-center {
        content: "MAM WERGÊR Source Archive  ·  " counter(page) " / " counter(pages);
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        font-size: 8pt;
        color: #64748b;
      }
    }
    * { box-sizing: border-box; }
    body {
      font-family: "Noto Naskh Arabic", "Vazirmatn", "Segoe UI", Tahoma, Arial, sans-serif;
      color: #0f172a;
      margin: 0;
      padding: 0;
      background: #ffffff;
      font-size: 10pt;
      line-height: 1.5;
    }
    .cover {
      border: 2px solid #7f1d1d;
      border-radius: 10px;
      padding: 28px 24px;
      margin-bottom: 20px;
      background: #fef2f2;
      break-after: page;
      page-break-after: always;
    }
    .cover h1 {
      margin: 0 0 8px 0;
      font-size: 20pt;
      color: #7f1d1d;
    }
    .cover p.sub {
      margin: 0 0 18px 0;
      color: #334155;
      font-size: 11pt;
    }
    .stats {
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
      margin-top: 12px;
    }
    .stat {
      background: #ffffff;
      border: 1px solid #fecaca;
      border-radius: 8px;
      padding: 10px 14px;
      min-width: 130px;
    }
    .stat-label { font-size: 8.5pt; color: #64748b; }
    .stat-value { font-size: 13pt; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; }
    .notice {
      margin-top: 14px;
      padding: 8px 12px;
      background: #fffbeb;
      border: 1px solid #fcd34d;
      border-radius: 6px;
      color: #92400e;
      font-size: 9pt;
    }
    h2.toc-title {
      font-size: 13pt;
      color: #7f1d1d;
      margin: 0 0 10px 0;
      border-bottom: 1.5px solid #cbd5e1;
      padding-bottom: 4px;
    }
    table.toc {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 18px;
      font-size: 8.2pt;
    }
    table.toc th, table.toc td {
      border: 1px solid #cbd5e1;
      padding: 4px 6px;
      text-align: right;
    }
    table.toc td.path, table.toc td.folder {
      text-align: left;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      word-break: break-all;
    }
    table.toc td.path a { color: #0f172a; text-decoration: none; }
    table.toc td.num {
      text-align: center;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      width: 56px;
    }
    table.toc th { background: #f1f5f9; font-weight: 700; }
    table.toc tbody tr:nth-child(even) td { background: #f8fafc; }
    .toc-wrap {
      break-after: page;
      page-break-after: always;
    }
    .file-section {
      margin-bottom: 18px;
      break-inside: auto;
    }
    .file-header {
      background: #0f172a;
      color: #ffffff;
      padding: 7px 10px;
      border-radius: 6px 6px 0 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      break-after: avoid;
      page-break-after: avoid;
    }
    .file-title {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 9pt;
      font-weight: 700;
      word-break: break-all;
    }
    .file-meta {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 7.5pt;
      color: #cbd5e1;
      white-space: nowrap;
    }
    .badge-trunc {
      background: #f59e0b;
      color: #0f172a;
      padding: 1px 5px;
      border-radius: 4px;
      font-family: "Noto Naskh Arabic", sans-serif;
      margin-inline-start: 4px;
    }
    pre.code-block {
      margin: 0;
      padding: 8px 10px;
      border: 1px solid #cbd5e1;
      border-top: 0;
      border-radius: 0 0 6px 6px;
      background: #f8fafc;
      color: #0f172a;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Courier New", monospace;
      font-size: 6.9pt;
      line-height: 1.42;
      white-space: pre-wrap;
      word-break: break-word;
      overflow-wrap: anywhere;
      tab-size: 2;
    }
  </style>
</head>
<body>
  <section class="cover">
    <h1>${escapeHtml(title)}</h1>
    <p class="sub">${escapeHtml(subtitle)}</p>
    <div class="stats">
      <div class="stat">
        <div class="stat-label">ژمارەی فایلەکان</div>
        <div class="stat-value">${files.length.toLocaleString()}</div>
      </div>
      <div class="stat">
        <div class="stat-label">کۆی دێڕەکان</div>
        <div class="stat-value">${totalLines.toLocaleString()}</div>
      </div>
      <div class="stat">
        <div class="stat-label">کۆی قەبارە</div>
        <div class="stat-value" dir="ltr">${escapeHtml(formatBytes(totalBytes))}</div>
      </div>
    </div>
    <p style="margin-top:16px;font-size:9pt;color:#475569;">بەرواری بەرهەمهێنان: <span dir="ltr">${dateLabel}</span></p>
    ${skippedNotice}
  </section>

  ${
    files.length > 1
      ? `<section class="toc-wrap">
          <h2 class="toc-title">پێرستی فایلەکان (${files.length.toLocaleString()})</h2>
          <table class="toc">
            <thead>
              <tr>
                <th>#</th>
                <th style="text-align:left">ڕێچکەی فایل (Path)</th>
                <th style="text-align:left">فۆڵدەر</th>
                <th>دێڕ</th>
                <th>قەبارە</th>
              </tr>
            </thead>
            <tbody>${tocRows}</tbody>
          </table>
        </section>`
      : ''
  }

  ${fileSections}
</body>
</html>`;
}

/**
 * Exports one or more workspace source files as a clean print-to-PDF document
 * using a hidden iframe (no popup blockers, safe escaped HTML).
 */
export function exportCodebaseToPdf(options: CodebasePdfOptions): void {
  if (typeof document === 'undefined' || options.files.length === 0) return;
  const html = buildCodebasePdfHtml(options);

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

  fallbackTimer = window.setTimeout(cleanup, 120_000);
  win.onafterprint = () => cleanup();

  window.setTimeout(() => {
    if (cleanedUp) return;
    try {
      win.focus();
      win.print();
    } catch {
      cleanup();
    }
  }, 400);
}
