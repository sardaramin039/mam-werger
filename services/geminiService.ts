import { Language, SourceLanguage, InputType, QualityMode, TranslationStyle } from '../types';
import type { PoetryOptions } from './translationStyleRules';
import { ApiHttpError, parseApiErrorFromResponse } from '../lib/apiErrors';
import { getFirebaseAuthHeaders } from '../lib/authHeaders';
import { extractLinesBiDiSafe } from './clientDocumentParser';
import {
  chunkTextMultilingual,
  extractContextTail,
  extractTextFromEpubBuffer,
  extractTextFromRtfString,
  htmlToStructuredMarkdown,
} from '../lib/documentExtractors';
import mammoth from "mammoth";
import JSZip from 'jszip';
import { needsVisionOcr } from '../lib/pdfQuality';

export interface TranslationResult {
  translation: string;
  phonetics?: string;
  sourceContent?: string;
  failedChunks?: number[];
}

// Helper to convert File to Base64 in a memory-efficient streaming manner
export const fileToGenerativePart = async (file: File): Promise<{ inlineData: { data: string; mimeType: string } }> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const result = reader.result as string;
        const base64Data = result.split(',')[1];
        if (!base64Data) throw new Error("Failed to extract base64 data.");
        
        resolve({
          inlineData: {
            data: base64Data,
            mimeType: file.type || 'application/octet-stream',
          },
        });
      } catch (e) {
        console.error("Base64 conversion error:", e);
        reject(new Error("هەڵەیەک ڕوویدا لە کاتی ئامادەکردنی فایلەکە."));
      }
    };
    reader.onerror = () => reject(new Error("نەتوانرا فایلەکە بخوێندرێتەوە."));
    reader.readAsDataURL(file);
  });
};

import * as pdfjsLib from 'pdfjs-dist';

// Bundle PDF.js worker locally for reliability and CSP/offline compatibility
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

const MAX_OCR_PAGES = 100;
const OCR_CONCURRENCY = 3;
const NATIVE_PDF_MAX_BYTES = 10 * 1024 * 1024;
const NATIVE_PDF_MAX_PAGES = 60;

// Sends a whole scanned/font-corrupted PDF natively so Gemini reads columns, tables, footnotes & RTL across pages
const extractPdfNatively = async (
  file: File,
  onProgress?: (current: number, total: number, status?: string) => void,
  signal?: AbortSignal
): Promise<string | null> => {
  if (signal?.aborted) {
    throw new DOMException('Translation cancelled', 'AbortError');
  }
  const attemptController = new AbortController();
  const onParentAbort = () => attemptController.abort();
  if (signal) signal.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => attemptController.abort(), 52_000);

  try {
    if (onProgress) onProgress(52, 100, "خوێندنەوەی زیرەکی PDF بە شێوازی ڕاستەوخۆ (Native PDF)...");
    const filePart = await fileToGenerativePart(file);
    const body = JSON.stringify({
      content: 'Extract all visible text verbatim from every page of this PDF.',
      inputType: 'file',
      sourceLang: SourceLanguage.AUTO,
      targetLang: Language.ENGLISH,
      instructions: 'VERBATIM NATIVE PDF EXTRACTION.',
      quality: QualityMode.STANDARD,
      style: TranslationStyle.AUTOMATIC,
      taskMode: 'ocr',
      fileData: filePart.inlineData.data,
      mimeType: 'application/pdf',
      fileName: file.name,
    });

    let headers = await getFirebaseAuthHeaders(false);
    let response = await fetch('/api/translate', {
      method: 'POST',
      headers,
      signal: attemptController.signal,
      body,
    });

    if (response.status === 401) {
      headers = await getFirebaseAuthHeaders(true);
      response = await fetch('/api/translate', {
        method: 'POST',
        headers,
        signal: attemptController.signal,
        body,
      });
    }

    if (!response.ok) {
      return null;
    }
    const data = await response.json();
    const extracted = String(data?.translation || data?.sourceContent || '').trim();
    return extracted.length >= 20 ? extracted : null;
  } catch (err: any) {
    if (signal?.aborted) {
      throw new DOMException('Translation cancelled', 'AbortError');
    }
    console.warn('Native PDF extraction fell back to parallel page OCR:', err?.message || err);
    return null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
};

// Hybrid PDF Extractor:
// 1. Clean digital text layer -> instant PDF.js BiDi-safe extraction
// 2. Scanned or font-corrupted (PUA/mojibake) PDFs <=10MB/<=60p -> Native Gemini PDF extraction
// 3. Fallback / mixed / oversized PDFs -> Parallel batched Vision OCR (concurrency=3)
export const extractTextFromPDF = async (
  file: File,
  onProgress?: (current: number, total: number, status?: string) => void,
  password?: string,
  signal?: AbortSignal
): Promise<{ text: string; isScanned: boolean }> => {
  try {
    if (signal?.aborted) {
      throw new DOMException('Translation cancelled', 'AbortError');
    }

    const arrayBuffer = await file.arrayBuffer();

    if (onProgress) onProgress(0, 100, "ئامادەکردنی فایل...");

    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer,
      disableFontFace: false,
      password: password,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      verbosity: 0,
    });

    loadingTask.onPassword = () => {
      throw new Error("PASSWORD_REQUIRED");
    };

    let pdf;
    try {
      pdf = await loadingTask.promise;
    } catch (err: any) {
      console.error("PDF Loading Error:", err);
      const msg = err.message || "";
      if (err.name === 'PasswordException' || msg.includes('password') || msg === "PASSWORD_REQUIRED") {
        throw new Error("PASSWORD_PROTECTED");
      }
      if (msg.includes("Invalid PDF structure") || msg.includes("corrupted") || msg.includes("Bad PDF header") || msg.includes("Missing PDF header")) {
        throw new Error("فایلەکە تێکچووە یان شێوازەکەی دروست نییە (Corrupted PDF). تکایە هەوڵ بدە دووبارە پاشەکەوتی بکەیتەوە بۆ سەر شێوازی PDF یان فایلێکی تر تاقی بکەرەوە.");
      }
      throw err;
    }

    const pageTexts = new Map<number, string>();
    const pagesNeedingOcr: number[] = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      if (signal?.aborted) {
        throw new DOMException('Translation cancelled', 'AbortError');
      }
      try {
        const page = await pdf.getPage(i);
        const textContent = await page.getTextContent();
        const lines = extractLinesBiDiSafe(textContent.items as any[]);
        const pageText = lines.join('\n').trim();

        if (needsVisionOcr(pageText)) {
          pagesNeedingOcr.push(i);
        } else {
          pageTexts.set(i, `### PAGE_${i} ###\n${pageText}`);
        }

        if (onProgress) onProgress(i, pdf.numPages, `پشکنینی لاپەڕەی ${i} لە ${pdf.numPages}...`);
      } catch (err: any) {
        if (err?.name === 'AbortError') throw err;
        console.warn(`Error reading PDF page ${i}:`, err);
        pagesNeedingOcr.push(i);
      }
    }

    const isScanned =
      pagesNeedingOcr.length > 0 &&
      (pagesNeedingOcr.length >= pdf.numPages / 2 || pageTexts.size === 0);

    // Fast Path: Native PDF extraction for predominantly scanned / legacy-corrupted PDFs
    if (
      isScanned &&
      file.size > 0 &&
      file.size <= NATIVE_PDF_MAX_BYTES &&
      pdf.numPages <= NATIVE_PDF_MAX_PAGES
    ) {
      const nativeText = await extractPdfNatively(file, onProgress, signal);
      if (nativeText) {
        if (onProgress) onProgress(98, 100, "دەرهێنانی ڕاستەوخۆی PDF سەرکەوتوو بوو");
        return { text: nativeText + '\n\n', isScanned: true };
      }
    }

    let ocrTruncated = false;
    const failedOcrPages: number[] = [];

    if (pagesNeedingOcr.length > 0) {
      const ocrTargets = pagesNeedingOcr.slice(0, MAX_OCR_PAGES);
      ocrTruncated = pagesNeedingOcr.length > MAX_OCR_PAGES;

      if (onProgress) {
        onProgress(
          50,
          100,
          `خوێندنەوەی هاوتەریبی ${ocrTargets.length} لاپەڕەی سکێنکراو/ناڕوون بە Gemini Vision...`
        );
      }

      let completedOcr = 0;
      for (let start = 0; start < ocrTargets.length; start += OCR_CONCURRENCY) {
        if (signal?.aborted) {
          throw new DOMException('Translation cancelled', 'AbortError');
        }
        const batch = ocrTargets.slice(start, start + OCR_CONCURRENCY);

        await Promise.all(
          batch.map(async (pageNum) => {
            try {
              const page = await pdf.getPage(pageNum);
              const baseViewport = page.getViewport({ scale: 1.45 });
              const maxPdfDim = 1500;
              const dimScale = Math.min(
                1,
                maxPdfDim / Math.max(baseViewport.width || 1, baseViewport.height || 1)
              );
              const viewport =
                dimScale < 1 ? page.getViewport({ scale: 1.45 * dimScale }) : baseViewport;
              const canvas = document.createElement('canvas');
              const context = canvas.getContext('2d');
              canvas.height = Math.round(viewport.height);
              canvas.width = Math.round(viewport.width);

              if (context) {
                await page.render({ canvas, canvasContext: context, viewport }).promise;
                const blobObj = await new Promise<Blob | null>((r) =>
                  canvas.toBlob(r, 'image/jpeg', 0.82)
                );
                canvas.width = 0;
                canvas.height = 0;

                if (blobObj) {
                  const pageFile = new File([blobObj], `page_${pageNum}.jpg`, { type: 'image/jpeg' });
                  const ocrText = await extractTextFromImage(pageFile, undefined, signal);
                  if (ocrText && ocrText.trim().length > 2) {
                    pageTexts.set(pageNum, `### PAGE_${pageNum} (OCR) ###\n${ocrText.trim()}`);
                  } else {
                    failedOcrPages.push(pageNum);
                    pageTexts.set(
                      pageNum,
                      `### PAGE_${pageNum} (OCR_EMPTY) ###\n[⚠️ هیچ دەقێکی ڕوون لە لاپەڕەی ${pageNum} نەدۆزرایەوە]`
                    );
                  }
                }
              }
            } catch (pageErr: any) {
              if (pageErr?.name === 'AbortError' || signal?.aborted) {
                throw new DOMException('Translation cancelled', 'AbortError');
              }
              if (pageErr instanceof ApiHttpError && pageErr.status === 401) {
                throw pageErr;
              }
              failedOcrPages.push(pageNum);
              pageTexts.set(
                pageNum,
                `### PAGE_${pageNum} (OCR_FAILED) ###\n[⚠️ نەتوانرا لاپەڕەی ${pageNum} بە OCR بخوێندرێتەوە — تکایە ئەم لاپەڕەیە بە دەستی بپشکنە]`
              );
              console.error(`Gemini OCR failed on page ${pageNum}:`, pageErr);
            } finally {
              completedOcr += 1;
              if (onProgress) {
                onProgress(
                  50 + Math.floor((completedOcr / ocrTargets.length) * 45),
                  100,
                  `خوێندنەوەی لاپەڕەی ${pageNum} (${completedOcr}/${ocrTargets.length}) بە Gemini OCR...`
                );
              }
            }
          })
        );
      }
    }

    const orderedBlocks: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const block = pageTexts.get(i);
      if (block) orderedBlocks.push(block);
    }

    let fullText = orderedBlocks.join('\n\n');
    if (failedOcrPages.length > 0) {
      fullText += `\n\n⚠️ ئاگاداری: نەتوانرا OCR بۆ ${failedOcrPages.length} لاپەڕە ئەنجام بدرێت (لاپەڕەکان: ${failedOcrPages.join(', ')}).`;
    }
    if (ocrTruncated) {
      fullText += `\n\n⚠️ تێبینی: ئەم PDFـە ${pagesNeedingOcr.length} لاپەڕەی سکێنکراوی تێدایە، بۆ پاراستنی سنوور و خێرایی تەنها یەکەم ${MAX_OCR_PAGES} لاپەڕە بە OCR خوێندرایەوە.`;
    }
    if (fullText) fullText += '\n\n';

    return { text: fullText, isScanned };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    if (err instanceof ApiHttpError) {
      throw err;
    }
    if (err.message === "PASSWORD_PROTECTED" || err.message === "PASSWORD_REQUIRED") {
      throw err;
    }
    console.error("PDF Extraction Failed:", err);
    throw new Error("نەتوانرا دەقەکان لەم فایلە PDF-ە دەربهێنرێت.");
  }
};

// Helper for Image OCR via Gemini Vision (server-side /api/translate)
export const extractTextFromImage = async (
  file: File,
  onProgress?: (progress: number, status?: string) => void,
  signal?: AbortSignal
): Promise<string> => {
  try {
    if (signal?.aborted) {
      throw new DOMException('Translation cancelled', 'AbortError');
    }
    if (onProgress) onProgress(15, "ئامادەکردنی وێنە بۆ Gemini Vision OCR...");

    // Resize large images slightly to keep upload fast and crisp
    let imageToProcess: File | Blob = file;
    let outputMime = file.type || 'image/jpeg';
    let previewUrl: string | null = null;
    try {
      const img = new Image();
      const url = URL.createObjectURL(file);
      previewUrl = url;
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = url;
      });

      const maxDim = 2048;
      if (img.width > maxDim || img.height > maxDim) {
        const canvas = document.createElement('canvas');
        let w = img.width;
        let h = img.height;
        if (w > h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.88));
          if (blob) {
            imageToProcess = blob;
            outputMime = 'image/jpeg';
          }
        }
      }
    } catch (resizeErr) {
      console.warn("Image resize preprocessing ignored:", resizeErr);
    } finally {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    }

    if (onProgress) onProgress(45, "خوێندنەوەی دەقی وێنەکە بە Gemini Vision...");

    const preparedFile =
      imageToProcess instanceof File
        ? imageToProcess
        : new File([imageToProcess], 'ocr_image.jpg', { type: outputMime });

    const filePart = await fileToGenerativePart(preparedFile);

    const requestBody = JSON.stringify({
      content: 'Extract visible text from this image.',
      inputType: 'file',
      sourceLang: SourceLanguage.AUTO,
      targetLang: Language.ENGLISH,
      instructions: 'VERBATIM OCR EXTRACTION ONLY.',
      quality: QualityMode.STANDARD,
      style: TranslationStyle.AUTOMATIC,
      taskMode: 'ocr',
      fileData: filePart.inlineData.data,
      mimeType: filePart.inlineData.mimeType,
      fileName: preparedFile.name,
    });

    let response: Response | null = null;
    let lastOcrErr: any = null;
    let forceTokenRefresh = false;
    let refreshedOn401 = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) {
        throw new DOMException('Translation cancelled', 'AbortError');
      }
      const attemptController = new AbortController();
      const onParentAbort = () => attemptController.abort();
      if (signal) {
        signal.addEventListener('abort', onParentAbort, { once: true });
      }
      const attemptTimer = setTimeout(() => attemptController.abort(), 52_000);

      try {
        const headers = await getFirebaseAuthHeaders(forceTokenRefresh);
        forceTokenRefresh = false;

        response = await fetch('/api/translate', {
          method: 'POST',
          headers,
          signal: attemptController.signal,
          body: requestBody,
        });

        if (response.ok) {
          break;
        }

        if (response.status === 401 && !refreshedOn401) {
          refreshedOn401 = true;
          forceTokenRefresh = true;
          continue;
        }

        const apiErr = await parseApiErrorFromResponse(
          response,
          `سێرڤەر نەیتوانی دەقی وێنەکە دەربهێنێت (${response.status}).`
        );
        lastOcrErr = apiErr;

        const nonRetryable =
          response.status === 400 ||
          response.status === 401 ||
          response.status === 413 ||
          response.status === 422 ||
          response.status === 429;
        if (nonRetryable) {
          throw apiErr;
        }

        if (attempt < 1) {
          if (onProgress) onProgress(55, "هەوڵدانەوە بۆ خوێندنەوەی OCR...");
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }
        throw apiErr;
      } catch (attemptErr: any) {
        if (signal?.aborted) {
          throw new DOMException('Translation cancelled', 'AbortError');
        }
        const isTimeoutAbort = attemptErr?.name === 'AbortError' && !signal?.aborted;
        lastOcrErr = isTimeoutAbort
          ? new Error('داواکاریی OCR لە کاتی خۆیدا وەڵامی نەبوو (Timeout).')
          : attemptErr;
        if (attemptErr instanceof ApiHttpError && (attemptErr.status === 400 || attemptErr.status === 401 || attemptErr.status === 413 || attemptErr.status === 422 || attemptErr.status === 429)) {
          throw attemptErr;
        }
        if (attempt < 1) {
          if (onProgress) onProgress(55, "پەیوەندی OCR پچڕا. هەوڵدانەوە...");
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }
        throw lastOcrErr;
      } finally {
        clearTimeout(attemptTimer);
        if (signal) {
          signal.removeEventListener('abort', onParentAbort);
        }
      }
    }

    if (!response || !response.ok) {
      throw lastOcrErr || new Error('سێرڤەر نەیتوانی دەقی وێنەکە دەربهێنێت.');
    }

    const data = await response.json();
    if (onProgress) onProgress(100, "سەرکەوتوو بوو");
    return (data.translation || data.sourceContent || '').trim();
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    console.error("Gemini Image OCR Error:", err);
    if (err instanceof ApiHttpError) {
      throw err;
    }
    throw new Error(`نەتوانرا دەقی وێنەکە دەربهێنرێت: ${err.message || "هەڵە لە پڕۆسێسکردن"}`);
  }
};

// Multilingual, paragraph- and poetry-aware text chunker
export const chunkText = (text: string, maxChars = 7000): string[] =>
  chunkTextMultilingual(text, maxChars);

// Translate Content via Server API Route
export const translateContent = async (
  content: string | File,
  inputType: InputType,
  sourceLang: SourceLanguage,
  targetLang: Language,
  instructions: string = "",
  useThinking: boolean = false,
  useMaps: boolean = false,
  quality: QualityMode = QualityMode.HIGH_FIDELITY,
  style: TranslationStyle = TranslationStyle.AUTOMATIC,
  showInsights: boolean = false,
  onProgress?: (progress: number, status?: string) => void,
  password?: string,
  smartGrammar: boolean = true,
  culturalInsights: boolean = false,
  signal?: AbortSignal,
  domain?: string,
  poetryOptions?: PoetryOptions,
  taskMode: 'translate' | 'ocr' | 'describe' | 'transcribe' = 'translate',
  maxAttempts: number = 3
): Promise<TranslationResult> => {
  let textToSend = "";
  let fileData: string | undefined = undefined;
  let mimeType: string | undefined = undefined;
  let fileNameToSend: string | undefined = undefined;

  if (content instanceof File) {
    const fileName = content.name.toLowerCase();
    fileNameToSend = content.name;

    if (content.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || fileName.endsWith(".docx")) {
      if (onProgress) onProgress(20, "خوێندنەوەی فایلی Word...");
      const arrayBuffer = await content.arrayBuffer();
      const htmlResult = await mammoth.convertToHtml({ arrayBuffer }).catch(() => null);
      let extracted = htmlResult?.value ? htmlToStructuredMarkdown(htmlResult.value) : "";
      if (!extracted.trim()) {
        const rawResult = await mammoth.extractRawText({ arrayBuffer });
        extracted = rawResult.value;
      }

      if (!extracted || extracted.trim().length === 0) {
        if (onProgress) onProgress(35, "دەق نەدۆزرایەوە. گەڕان بۆ وێنەکان (OCR)...");
        const zip = await JSZip.loadAsync(arrayBuffer);
        const mediaFolder = zip.folder("word/media");
        if (mediaFolder) {
          const images = Object.keys(mediaFolder.files).filter(f => f.match(/\.(png|jpe?g|bmp|gif|tiff)$/i));
          if (images.length > 0) {
            let extractedOcrText = "";
            for (let i = 0; i < images.length; i++) {
              if (signal?.aborted) {
                throw new DOMException('Translation cancelled', 'AbortError');
              }
              if (onProgress) onProgress(35 + Math.floor((i / images.length) * 40), `پشکنینی وێنەی ${i+1}/${images.length}...`);
              const imgData = await mediaFolder.file(images[i])?.async("blob");
              if (imgData) {
                const imgFile = new File([imgData], "extracted.jpg", { type: "image/jpeg" });
                const ocrText = await extractTextFromImage(imgFile, undefined, signal);
                if (ocrText.trim()) {
                  extractedOcrText += ocrText.trim() + "\n";
                }
              }
            }
            extracted = extractedOcrText;
          }
        }
      }

      if (!extracted || extracted.trim().length === 0) {
        throw new Error("ئەم فایلە وۆردە چۆڵە یان دەقی ئاسایی تێدا نییە.");
      }
      textToSend = extracted;
    } else if (content.type === "text/plain" || fileName.endsWith(".txt")) {
      if (onProgress) onProgress(20, "خوێندنەوەی فایلی نووسین...");
      textToSend = await content.text();
    } else if (content.type === "application/pdf" || fileName.endsWith(".pdf")) {
      if (onProgress) onProgress(20, "خوێندنەوەی فایلی PDF...");
      const pdfData = await extractTextFromPDF(content, (curr, total, status) => {
        if (onProgress) onProgress(Math.floor(20 + (curr / total) * 55), status);
      }, password, signal);
      textToSend = pdfData.text;
    } else {
      // For images, videos, audios: send base64 to server
      if (onProgress) onProgress(40, "ئامادەکردنی بڵاوکراوەی میدیا...");
      const filePart = await fileToGenerativePart(content);
      fileData = filePart.inlineData.data;
      mimeType = filePart.inlineData.mimeType;
      textToSend = "[FILE ATTACHED]";
    }
  } else {
    textToSend = content;
  }

  if (onProgress) onProgress(80, "وەرگێڕانی وورد و ناردنی پەیام بۆ سێرڤەر...");

  let response: Response | null = null;
  let lastErr: any;
  let forceTokenRefresh = false;
  let refreshedOn401 = false;
  let retriedShort429 = false;

  const resolvedMaxAttempts = Math.max(1, Math.min(3, Math.floor(maxAttempts)));
  for (let attempt = 0; attempt < resolvedMaxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Translation cancelled', 'AbortError');
    }
    const attemptController = new AbortController();
    const onParentAbort = () => attemptController.abort();
    if (signal) {
      if (signal.aborted) {
        throw new DOMException('Translation cancelled', 'AbortError');
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const attemptTimer = setTimeout(() => attemptController.abort(), 52_000);

    try {
      const headers = await getFirebaseAuthHeaders(forceTokenRefresh);
      forceTokenRefresh = false;

      response = await fetch("/api/translate", {
        method: "POST",
        signal: attemptController.signal,
        headers,
        body: JSON.stringify({
          content: textToSend,
          inputType,
          sourceLang,
          targetLang,
          instructions,
          useThinking: attempt > 0 ? false : useThinking,
          useMaps,
          quality: attempt > 0 ? QualityMode.STANDARD : quality,
          style,
          domain,
          poetryOptions,
          showInsights,
          password,
          smartGrammar,
          culturalInsights,
          fileData,
          mimeType,
          fileName: fileNameToSend,
          taskMode
        })
      });

      if (response.ok) {
        break;
      }

      // On HTTP 401, force-refresh Firebase ID token ONCE and retry
      if (response.status === 401 && !refreshedOn401) {
        refreshedOn401 = true;
        forceTokenRefresh = true;
        continue;
      }

      const apiErr = await parseApiErrorFromResponse(
        response,
        `سێرڤەر وەڵامی نەدایەوە (${response.status})`
      );
      lastErr = apiErr;

      // Auto-retry ONCE on a very brief 429 cooldown (<=5s) so transient bursts don't multiply calls
      if (
        response.status === 429 &&
        !retriedShort429 &&
        apiErr.retryAfterSeconds > 0 &&
        apiErr.retryAfterSeconds <= 5 &&
        attempt < resolvedMaxAttempts - 1
      ) {
        retriedShort429 = true;
        const waitMs = apiErr.retryAfterSeconds * 1000 + 300;
        if (onProgress) onProgress(80 + attempt * 5, `چاوەڕوانیی کاتی (${apiErr.retryAfterSeconds} چرکە) و هەوڵدانەوە...`);
        await new Promise((res) => setTimeout(res, waitMs));
        continue;
      }

      // Do not hammer server when unauthorized (after refresh) or rate-limited/invalid payload
      const nonRetryableStatus =
        response.status === 400 ||
        response.status === 401 ||
        response.status === 413 ||
        response.status === 422 ||
        response.status === 429 ||
        response.status === 503;

      if (nonRetryableStatus) {
        break;
      }

      if (attempt < resolvedMaxAttempts - 1) {
        console.warn(`Translation attempt ${attempt + 1} returned status ${response.status}. Retrying...`);
        if (onProgress) onProgress(80 + attempt * 5, `هەوڵدانەوە (${attempt + 1}/${resolvedMaxAttempts})...`);
        await new Promise(res => setTimeout(res, 1500 * (attempt + 1)));
        continue;
      }
      break;
    } catch (err: any) {
      if (signal?.aborted) {
        throw new DOMException('Translation cancelled', 'AbortError');
      }
      const isTimeoutAbort = err?.name === 'AbortError' && !signal?.aborted;
      lastErr = isTimeoutAbort
        ? new Error("داواکارییەکە لە کاتی خۆیدا وەڵامی نەبوو (Timeout). دووبارە هەوڵ دەدرێتەوە...")
        : err;
      if (err instanceof ApiHttpError && err.status === 401) {
        break;
      }
      if (attempt < resolvedMaxAttempts - 1) {
        console.warn(`Fetch attempt ${attempt + 1} failed (${isTimeoutAbort ? 'timeout' : err?.message}). Retrying...`);
        if (onProgress) onProgress(80 + attempt * 5, `پەیوەندی پچڕا. هەوڵدانەوە (${attempt + 1}/${resolvedMaxAttempts})...`);
        await new Promise(res => setTimeout(res, 1800 * (attempt + 1)));
        continue;
      }
      break;
    } finally {
      clearTimeout(attemptTimer);
      if (signal) {
        signal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  try {
    if (!response) {
      throw lastErr || new Error("پەیوەندی لەگەڵ سێرڤەر سەرنەکەوت.");
    }

    if (!response.ok) {
      throw lastErr || new Error("سێرڤەر نەیتوانی ئەم بەشە وەربگێڕێت.");
    }

    if (onProgress) onProgress(100, "تەواو بوو");
    return await response.json();
  } catch (err: any) {
    console.error("Translate fetch error:", err);
    if (err instanceof ApiHttpError) {
      throw err;
    }
    throw new Error(err.message || "پەیوەندی لەگەڵ سێرڤەر سەرنەکەوت.");
  }
};

// Translate Large Content (Batch/Chunk processing)
export const translateLargeContent = async (
  content: string | File,
  inputType: InputType,
  sourceLang: SourceLanguage,
  targetLang: Language,
  instructions: string = "",
  onProgress: (progress: number, status?: string) => void = () => {},
  useThinking: boolean = false,
  useMaps: boolean = false,
  quality: QualityMode = QualityMode.HIGH_FIDELITY,
  style: TranslationStyle = TranslationStyle.AUTOMATIC,
  password?: string,
  showInsights: boolean = false,
  smartGrammar: boolean = true,
  culturalInsights: boolean = false,
  onPartialResult?: (partialTranslation: string, currentChunkIndex: number, totalChunks: number) => void,
  signal?: AbortSignal,
  domain?: string,
  poetryOptions?: PoetryOptions
): Promise<TranslationResult> => {
  let textToTranslate = "";

  if (content instanceof File) {
    const fileName = content.name.toLowerCase();
    if (content.type === "application/pdf" || fileName.endsWith(".pdf")) {
      onProgress(5, "پشکنینی لاپەڕەکانی دەقی فایلی PDF...");
      const pdfData = await extractTextFromPDF(content, (curr, total, status) => {
        onProgress(Math.floor(5 + (curr / total) * 10), status);
      }, password, signal);
      textToTranslate = pdfData.text;
    } else if (content.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" || fileName.endsWith(".docx")) {
      onProgress(5, "خوێندنەوەی فایلی Word...");
      const arrayBuffer = await content.arrayBuffer();
      const htmlResult = await mammoth.convertToHtml({ arrayBuffer }).catch(() => null);
      let extracted = htmlResult?.value ? htmlToStructuredMarkdown(htmlResult.value) : "";
      if (!extracted.trim()) {
        const rawResult = await mammoth.extractRawText({ arrayBuffer });
        extracted = rawResult.value;
      }

      if (!extracted || extracted.trim().length === 0) {
        onProgress(10, "دەق نەدۆزرایەوە. گەڕان بۆ وێنەکان (OCR)...");
        const zip = await JSZip.loadAsync(arrayBuffer);
        const mediaFolder = zip.folder("word/media");
        if (mediaFolder) {
          const images = Object.keys(mediaFolder.files).filter(f => f.match(/\.(png|jpe?g|bmp|gif|tiff)$/i));
          if (images.length > 0) {
            let extractedOcrText = "";
            for (let i = 0; i < images.length; i++) {
              if (signal?.aborted) {
                throw new DOMException('Translation cancelled', 'AbortError');
              }
              onProgress(10 + Math.floor((i / images.length) * 40), `پشکنینی وێنەی ${i+1}/${images.length}...`);
              const imgData = await mediaFolder.file(images[i])?.async("blob");
              if (imgData) {
                const imgFile = new File([imgData], "extracted.jpg", { type: "image/jpeg" });
                const ocrText = await extractTextFromImage(imgFile, undefined, signal);
                if (ocrText.trim()) {
                  extractedOcrText += ocrText.trim() + "\n";
                }
              }
            }
            extracted = extractedOcrText;
          }
        }
      }
      textToTranslate = extracted;
    } else if (content.type === "application/epub+zip" || fileName.endsWith(".epub")) {
      onProgress(5, "خوێندنەوەی فایلی کتێبی EPUB...");
      const arrayBuffer = await content.arrayBuffer();
      textToTranslate = await extractTextFromEpubBuffer(arrayBuffer);
    } else if (content.type === "application/rtf" || content.type === "text/rtf" || fileName.endsWith(".rtf")) {
      onProgress(5, "خوێندنەوەی فایلی RTF...");
      const rawRtf = await content.text();
      textToTranslate = extractTextFromRtfString(rawRtf);
    } else {
      textToTranslate = await content.text();
    }
  } else {
    textToTranslate = content;
  }

  const trimmedText = textToTranslate.trim();
  if (!trimmedText || trimmedText.length < 5) {
    throw new Error("ببورە، نەمانتوانی دەق بۆ وەرگێڕان بدۆزینەوە.");
  }

  const isYouTube = instructions.includes("[YOUTUBE TRANSCRIPT]");
  // Keep chunks ~2800 chars so every request returns well under the 60s reverse-proxy cutoff
  const chunkSize = isYouTube ? 3000 : 2800;
  const chunks = chunkText(trimmedText, chunkSize);
  let completeTranslation = "";
  let completePhonetics = "";
  const failedChunks: number[] = [];

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) {
      throw new DOMException('Translation cancelled', 'AbortError');
    }
    const chunkProgress = Math.floor(15 + ((i / chunks.length) * 85));
    onProgress(chunkProgress, `وەرگێڕانی بەشی ${i + 1} لە ${chunks.length}...`);

    const chunkContent = chunks[i];
    const previousContext = i > 0 ? extractContextTail(chunks[i - 1], 320) : "";
    const contextBlock = previousContext
      ? `\n[PREVIOUS CONTEXT — REFERENCE ONLY FOR NAMES, PRONOUNS & TERMINOLOGY; DO NOT RE-TRANSLATE]\n${previousContext}\n[/PREVIOUS CONTEXT]\n`
      : "";
    let chunkInstructions = instructions;
    if (isYouTube) {
      chunkInstructions = `
      [YOUTUBE FULL TRANSLATION PROTOCOL - SEGMENT ${i+1}/${chunks.length}]
      - ABSOLUTE FIDELITY REQUIRED.
      - ZERO SUMMARIZATION POLICY.
      ${instructions.replace("[YOUTUBE TRANSCRIPT]", "").trim()}${contextBlock}
      `;
    } else {
      chunkInstructions = instructions
        ? `[SEGMENT ${i+1}/${chunks.length}]${contextBlock}\nDIRECTIVES: ${instructions}`
        : `[SEGMENT ${i+1}/${chunks.length}]${contextBlock}Complete and faithful translation.`;
    }

    let chunkResult: TranslationResult | null = null;
    let lastChunkError: any = null;

    // Resilient per-chunk retry loop with backoff and automatic model fallback
    for (let chunkAttempt = 0; chunkAttempt < 4; chunkAttempt++) {
      if (signal?.aborted) {
        throw new DOMException('Translation cancelled', 'AbortError');
      }
      try {
        const attemptQuality = chunkAttempt > 0 ? QualityMode.STANDARD : quality;
        const attemptThinking = chunkAttempt > 1 ? false : useThinking;

        chunkResult = await translateContent(
          chunkContent,
          inputType,
          sourceLang,
          targetLang,
          chunkInstructions,
          attemptThinking,
          useMaps,
          attemptQuality,
          style,
          showInsights,
          undefined,
          password,
          smartGrammar,
          culturalInsights,
          signal,
          domain,
          poetryOptions,
          'translate',
          1
        );

        if (chunkResult && chunkResult.translation) {
          break; // Chunk translated successfully
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted) {
          throw new DOMException('Translation cancelled', 'AbortError');
        }
        lastChunkError = err;
        console.warn(`[Chunk ${i+1}/${chunks.length}] Attempt ${chunkAttempt + 1} encountered issue:`, err.message);

        // Immediately propagate 401 authentication errors instead of continuing chunks
        if (err instanceof ApiHttpError && err.status === 401) {
          throw err;
        }

        // If all server keys are exhausted/disabled or rate limited for >15s, fail fast on chunk 0 so UI displays live countdown
        if (err instanceof ApiHttpError && (err.status === 503 || (err.status === 429 && err.retryAfterSeconds > 15))) {
          if (i === 0) {
            throw err;
          }
          break;
        }

        if (chunkAttempt < 3) {
          const serverWaitMs =
            err instanceof ApiHttpError && err.retryAfterSeconds > 0
              ? err.retryAfterSeconds * 1000 + 500
              : 1500 * (chunkAttempt + 1) + Math.round(Math.random() * 500);
          onProgress(chunkProgress, `هەوڵدانەوە بۆ بەشی ${i + 1} (${chunkAttempt + 1}/4)...`);
          await new Promise(res => setTimeout(res, serverWaitMs));
        }
      }
    }

    if (chunkResult && chunkResult.translation) {
      completeTranslation += chunkResult.translation.trim() + "\n\n";
      if (chunkResult.phonetics) {
        completePhonetics += chunkResult.phonetics + " | ";
      }
    } else {
      // Preserve FULL source chunk inside clear Kurdish markers so zero book content is ever dropped
      failedChunks.push(i + 1);
      console.error(`[Chunk ${i+1}/${chunks.length}] Failed after retries:`, lastChunkError?.message);
      const fallbackNotice = `\n\n--- [⚠️ ئاگاداری: وەرگێڕانی ئۆتۆماتیکی بۆ بەشی ${i + 1} لە کاتی پڕۆسێسکردندا وەرنەگێڕدرا، دەقی سەرەکی بە تەواوی پارێزراوە] ---\n${chunkContent}\n--- [کۆتایی دەقی سەرەکی بەشی ${i + 1}] ---\n\n`;
      completeTranslation += fallbackNotice;
    }

    // Stream live partial output to UI callback
    if (onPartialResult) {
      onPartialResult(completeTranslation.trim(), i + 1, chunks.length);
    }

    // Pacing delay between chunks to respect API rate limits and avoid socket exhaustion
    if (i < chunks.length - 1) {
      await new Promise(res => setTimeout(res, 650));
    }
  }

  return {
    translation: completeTranslation.trim(),
    phonetics: completePhonetics ? completePhonetics.replace(/\s\|\s$/, "") : undefined,
    sourceContent: trimmedText,
    ...(failedChunks.length > 0 ? { failedChunks } : {})
  };
};

// Generate Speech via Server API Route
export const generateSpeech = async (text: string, language: Language, voice?: string): Promise<string> => {
  try {
    const payload = JSON.stringify({ text, language, voice });
    let headers = await getFirebaseAuthHeaders(false);
    let response = await fetch("/api/generate-speech", {
      method: "POST",
      headers,
      body: payload
    });

    if (response.status === 401) {
      headers = await getFirebaseAuthHeaders(true);
      response = await fetch("/api/generate-speech", {
        method: "POST",
        headers,
        body: payload
      });
    }

    if (!response.ok) {
      throw await parseApiErrorFromResponse(
        response,
        "سێرڤەر نەیتوانی دەنگ دروست بکات."
      );
    }

    const data = await response.json();
    const base64Audio: string = data.audioBase64;
    const mimeType: string = data.mimeType || 'audio/wav';

    const binaryStr = atob(base64Audio);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    // Check if the response is already a complete WAV container (starts with "RIFF")
    const isCompleteWav =
      mimeType.includes('wav') ||
      (bytes.length > 4 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46);

    if (isCompleteWav) {
      const blob = new Blob([bytes], { type: 'audio/wav' });
      return URL.createObjectURL(blob);
    }

    // Fallback: wrap headerless 24kHz 16-bit mono L16 PCM into WAV
    const sampleRate = 24000;
    const numChannels = 1;
    const bitsPerSample = 16;
    const dataSize = bytes.length;
    const header = new ArrayBuffer(44);
    const view = new DataView(header);

    view.setUint32(0, 0x52494646, false);
    view.setUint32(4, 36 + dataSize, true);
    view.setUint32(8, 0x57415645, false);
    view.setUint32(12, 0x666d7420, false);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, (sampleRate * numChannels * bitsPerSample) / 8, true);
    view.setUint16(32, (numChannels * bitsPerSample) / 8, true);
    view.setUint16(34, bitsPerSample, true);
    view.setUint32(36, 0x64617461, false);
    view.setUint32(40, dataSize, true);

    const wavBuffer = new Uint8Array(44 + dataSize);
    wavBuffer.set(new Uint8Array(header), 0);
    wavBuffer.set(bytes, 44);

    const blob = new Blob([wavBuffer], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  } catch (err: any) {
    console.error("Speech generation fetch error:", err);
    if (err instanceof ApiHttpError) {
      throw err;
    }
    throw new Error(err.message || "پەیوەندی لەگەڵ سێرڤەر سەرنەکەوت بۆ دروستکردنی دەنگ.");
  }
};
