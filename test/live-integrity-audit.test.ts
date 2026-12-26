import { describe, it, expect } from 'vitest';
import {
  buildBilingualMarkdown,
  buildContentDisposition,
  buildSafeCsvExport,
  computeLiveIntegrity,
  countArabicKurdishIssues,
  detectSubtitleFormat,
  escapeCsvCell,
  formatEtaKu,
  sanitizeExternalUrl,
} from '../lib/liveIntegrity';

describe('liveIntegrity & audit safeguards', () => {
  it('detects missing numbers, citations, URLs, and Arabic letters', () => {
    const src = 'According to [1] in 2024, growth reached 15.5% at https://example.com/report.';
    const good = 'بەپێی [1] لە ساڵی ٢٠٢٤، گەشە گەیشتە ١٥.٥% لە https://example.com/report.';
    const clean = computeLiveIntegrity(src, good, true);
    expect(clean.missingNumbers).toEqual([]);
    expect(clean.missingCitations).toEqual([]);
    expect(clean.missingUrls).toEqual([]);
    expect(clean.arabicCharIssues).toBe(0);
    expect(clean.isClean).toBe(true);

    const bad = 'بەپێی ڕاپۆرتەکە، گەشە گەیشتە 20% بۆ كوردى.';
    const check = computeLiveIntegrity(src, bad, true);
    expect(check.missingNumbers).toContain('2024');
    expect(check.missingNumbers).toContain('15.5%');
    expect(check.missingCitations).toEqual(['[1]']);
    expect(check.missingUrls).toEqual(['https://example.com/report']);
    expect(check.arabicCharIssues).toBe(2); // ك and ى
    expect(check.isClean).toBe(false);
  });

  it('detects both SRT and WebVTT subtitle formats', () => {
    const srt = '1\n00:00:01,000 --> 00:00:04,500\nسڵاو';
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.500\nسڵاو';
    const bareVtt = '00:01.200 --> 00:05.400\nسڵاو';
    expect(detectSubtitleFormat(srt)).toBe('srt');
    expect(detectSubtitleFormat(vtt)).toBe('vtt');
    expect(detectSubtitleFormat(bareVtt)).toBe('vtt');
    expect(detectSubtitleFormat('تەنها دەقێکی ئاسایی')).toBeNull();
  });

  it('exports Excel-safe UTF-8 BOM CSV and neutralizes formulas', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(escapeCsvCell('+123')).toBe('"\'+123"');
    const csv = buildSafeCsvExport('| Term | Meaning |\n| --- | --- |\n| =cmd | کوردی |');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"\'=cmd"');
    expect(csv).toContain('"کوردی"');

    const pairCsv = buildSafeCsvExport('سڵاو\n\nماڵئاوا', 'Hello\n\nGoodbye');
    expect(pairCsv.startsWith('\uFEFF')).toBe(true);
    expect(pairCsv).toContain('segment,source_text,translated_text');
    expect(pairCsv).toContain('1,"Hello","سڵاو"');
  });

  it('builds bilingual Markdown cleanly', () => {
    const md = buildBilingualMarkdown('First paragraph.', 'بڕگەی یەکەم.', {
      sourceLang: 'English',
      targetLang: 'Kurdish (Sorani)',
    });
    expect(md).toContain('English → Kurdish (Sorani)');
    expect(md).toContain('> First paragraph.');
    expect(md).toContain('بڕگەی یەکەم.');
  });

  it('restricts external metadata URLs to http/https', () => {
    expect(sanitizeExternalUrl('https://creativecommons.org/licenses/by/4.0/')).toBe(
      'https://creativecommons.org/licenses/by/4.0/'
    );
    expect(sanitizeExternalUrl('http://example.org')).toBe('http://example.org/');
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeExternalUrl('data:text/html,hi')).toBe('');
    expect(sanitizeExternalUrl('not-a-url')).toBe('');
  });

  it('builds RFC-5987 Content-Disposition preserving Kurdish filenames', () => {
    const header = buildContentDisposition('کتێبی_مێژوو.txt');
    expect(header).toContain('attachment; filename="');
    expect(header).toContain("filename*=UTF-8''");
    expect(header).toContain(encodeURIComponent('کتێبی_مێژوو.txt'));
    expect(header).not.toContain('\n');
    expect(header).not.toContain('\r');
  });

  it('formats Kurdish ETA and counts Arabic orthography letters', () => {
    expect(formatEtaKu(24.2)).toBe('~25 چرکە ماوە');
    expect(formatEtaKu(125)).toBe('~2 خولەک و 5 چرکە ماوە');
    expect(countArabicKurdishIssues('كتاب جميل على')).toBe(3);
  });
});
