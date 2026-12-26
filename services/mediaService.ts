import {
  Language,
  MediaSegment,
  MediaTranslationResponse,
  QualityMode,
  SourceLanguage,
  TranslationStyle,
} from '../types';
import { translateContent } from './geminiService';
import type { SubtitleItem } from './subtitleEngine';
import { normalizeRegister, PoetryOptions } from './translationStyleRules';
import { parseApiErrorFromResponse } from '../lib/apiErrors';
import { getFirebaseAuthHeaders } from '../lib/authHeaders';

const fetchWithFirebaseAuth = async (url: string, init: RequestInit): Promise<Response> => {
  const headers = await getFirebaseAuthHeaders(false);
  let response = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers || {}),
      ...headers,
    },
  });

  if (response.status === 401) {
    const refreshedHeaders = await getFirebaseAuthHeaders(true);
    response = await fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        ...refreshedHeaders,
      },
    });
  }

  return response;
};

export const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64 = result?.split(',')[1];
      if (!base64) {
        reject(new Error('نەتوانرا فایلە میدیاکە بخوێندرێتەوە.'));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('هەڵەیەک ڕوویدا لە کاتی خوێندنەوەی فایلە میدیاکە.'));
    reader.readAsDataURL(blob);
  });
};

export const parseTimestampToSeconds = (ts: string): number => {
  if (!ts) return 0;
  const clean = ts.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    const h = parseFloat(parts[0]) || 0;
    const m = parseFloat(parts[1]) || 0;
    const s = parseFloat(parts[2]) || 0;
    return h * 3600 + m * 60 + s;
  }
  if (parts.length === 2) {
    const m = parseFloat(parts[0]) || 0;
    const s = parseFloat(parts[1]) || 0;
    return m * 60 + s;
  }
  return parseFloat(clean) || 0;
};

export const formatSecondsShort = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const buildSRT = (segments: MediaSegment[], useTranslation: boolean): string => {
  return segments
    .map((seg, i) => {
      const text = (useTranslation ? seg.translatedText : seg.sourceText) || seg.sourceText || '';
      const speakerPrefix = seg.speaker ? `[${seg.speaker}] ` : '';
      return `${i + 1}\n${seg.start} --> ${seg.end}\n${speakerPrefix}${text.trim()}`;
    })
    .join('\n\n');
};

export const buildVTT = (segments: MediaSegment[], useTranslation: boolean): string => {
  const body = segments
    .map((seg, i) => {
      const start = seg.start.replace(',', '.');
      const end = seg.end.replace(',', '.');
      const text = (useTranslation ? seg.translatedText : seg.sourceText) || seg.sourceText || '';
      const speakerPrefix = seg.speaker ? `<v ${seg.speaker}>` : '';
      return `${i + 1}\n${start} --> ${end}\n${speakerPrefix}${text.trim()}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
};

export const buildBilingualSRT = (segments: MediaSegment[]): string => {
  return segments
    .map((seg, i) => {
      const speakerPrefix = seg.speaker ? `[${seg.speaker}] ` : '';
      const src = (seg.sourceText || '').trim();
      const tgt = (seg.translatedText || '').trim();
      const lines = [tgt ? `${speakerPrefix}${tgt}` : '', src && src !== tgt ? src : ''].filter(Boolean);
      return `${i + 1}\n${seg.start} --> ${seg.end}\n${lines.join('\n')}`;
    })
    .join('\n\n');
};

export const buildBilingualVTT = (segments: MediaSegment[]): string => {
  const body = segments
    .map((seg, i) => {
      const start = seg.start.replace(',', '.');
      const end = seg.end.replace(',', '.');
      const speakerPrefix = seg.speaker ? `<v ${seg.speaker}>` : '';
      const src = (seg.sourceText || '').trim();
      const tgt = (seg.translatedText || '').trim();
      const lines = [tgt ? `${speakerPrefix}${tgt}` : '', src && src !== tgt ? src : ''].filter(Boolean);
      return `${i + 1}\n${start} --> ${end}\n${lines.join('\n')}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}`;
};

export const downloadTextFile = (content: string, filename: string, mimeType = 'text/plain;charset=utf-8') => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export interface MediaTranslateOptions {
  file: File | Blob;
  fileName: string;
  mimeType: string;
  sourceLang: SourceLanguage;
  targetLang: Language;
  mode: 'translate' | 'transcribe';
  identifySpeakers: boolean;
  style: TranslationStyle;
  domain?: string;
  poetryOptions?: PoetryOptions;
  instructions?: string;
  signal?: AbortSignal;
  onStatus?: (stage: string) => void;
}

const readMediaDurationSeconds = (file: File | Blob): Promise<number | undefined> =>
  new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof URL === 'undefined') {
      resolve(undefined);
      return;
    }
    const isVideo = (file.type || '').startsWith('video/');
    const el = document.createElement(isVideo ? 'video' : 'audio');
    el.preload = 'metadata';
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (val: number | undefined) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      el.removeAttribute('src');
      el.load();
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(undefined), 2500);
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const d = el.duration;
      finish(Number.isFinite(d) && d > 0 && d <= 86_400 ? Math.round(d * 1000) / 1000 : undefined);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      finish(undefined);
    };
    el.src = url;
  });

export const SAFE_MEDIA_UPLOAD_MAX_BYTES = 100 * 1024 * 1024; // 100 MB raw media (~134 MB base64 JSON)
const MEDIA_START_TIMEOUT_MS = 120_000;
const MEDIA_POLL_TIMEOUT_MS = 20_000;
const MEDIA_POLL_INTERVAL_MS = 2_000;
const MEDIA_POLL_MAX_DURATION_MS = 360_000; // 6 minutes (longer than server's 300s pipeline cap)
const MEDIA_POLL_MAX_TRANSIENT_ERRORS = 5;
const MEDIA_MAX_ATTEMPTS = 2;

const isTransientNetworkError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as any).message || '');
  return err instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg);
};

const toReadableMediaError = (err: unknown, fileSizeBytes?: number): Error => {
  if (err && typeof err === 'object' && (err as any).name === 'ApiHttpError') {
    return err as Error;
  }
  const sizeMb = typeof fileSizeBytes === 'number' ? (fileSizeBytes / (1024 * 1024)).toFixed(1) : '';
  const sizeHint =
    typeof fileSizeBytes === 'number' && fileSizeBytes > 12 * 1024 * 1024
      ? ` فایلەکەت قەبارەی (${sizeMb} MB)ـە؛ لەوانەیە بەهۆی سنووری گواستنەوەی پرۆکسیی دەرەکی پەیوەندییەکە پچڕابێت.`
      : ' تکایە هێڵی ئینتەرنێت یان قەبارەی فایلەکە بپشکنە و دووبارە هەوڵ بدەرەوە.';
  return new Error(`پەیوەندی لەگەڵ سێرڤەر لە کاتی پرۆسێسکردنی میدیا پچڕا یان کاتەکەی بەسەرچوو.${sizeHint}`);
};

const waitWithSignal = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

const pollMediaJob = async (
  jobId: string,
  fileSizeBytes: number,
  signal?: AbortSignal,
  onStatus?: (stage: string) => void
): Promise<MediaTranslationResponse> => {
  const deadline = Date.now() + MEDIA_POLL_MAX_DURATION_MS;
  let transientErrors = 0;

  while (Date.now() < deadline) {
    await waitWithSignal(MEDIA_POLL_INTERVAL_MS, signal);

    const pollController = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => {
      pollController.abort();
      fetchWithFirebaseAuth(`/api/media/jobs/${encodeURIComponent(jobId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    };
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = window.setTimeout(() => {
      timedOut = true;
      pollController.abort();
    }, MEDIA_POLL_TIMEOUT_MS);

    try {
      const pollRes = await fetchWithFirebaseAuth(
        `/api/media/jobs/${encodeURIComponent(jobId)}`,
        {
          method: 'GET',
          signal: pollController.signal,
        }
      );

      if (!pollRes.ok) {
        if (
          (pollRes.status === 502 || pollRes.status === 503 || pollRes.status === 504) &&
          transientErrors < MEDIA_POLL_MAX_TRANSIENT_ERRORS
        ) {
          transientErrors += 1;
          continue;
        }
        throw await parseApiErrorFromResponse(
          pollRes,
          'نەتوانرا دۆخی پرۆسێسکردنی میدیا وەربگیرێت.'
        );
      }

      transientErrors = 0;
      const jobData = await pollRes.json();

      if (typeof jobData?.stage === 'string' && jobData.stage.trim()) {
        onStatus?.(jobData.stage.trim());
      }

      if (jobData?.status === 'completed' && jobData.result) {
        return jobData.result as MediaTranslationResponse;
      }

      if (jobData?.status === 'failed') {
        throw new Error(
          String(jobData.error || 'هەڵەیەک ڕوویدا لە کاتی پرۆسێسکردنی میدیا.')
        );
      }

      if (jobData?.status === 'cancelled') {
        throw new DOMException('Aborted', 'AbortError');
      }
    } catch (err: any) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (
        (timedOut || isTransientNetworkError(err)) &&
        transientErrors < MEDIA_POLL_MAX_TRANSIENT_ERRORS
      ) {
        transientErrors += 1;
        continue;
      }
      if (timedOut || isTransientNetworkError(err)) {
        throw toReadableMediaError(err, fileSizeBytes);
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  throw new Error('کاتە گشتییەکەی پرۆسێسکردنی میدیا (6 خولەک) بەسەرچوو. تکایە دووبارە هەوڵ بدەرەوە.');
};

export const transcribeAndTranslateMedia = async (
  options: MediaTranslateOptions
): Promise<MediaTranslationResponse> => {
  const {
    file,
    fileName,
    mimeType,
    sourceLang,
    targetLang,
    mode,
    identifySpeakers,
    style,
    domain,
    poetryOptions,
    instructions = '',
    signal,
    onStatus,
  } = options;

  if (file.size > SAFE_MEDIA_UPLOAD_MAX_BYTES) {
    throw new Error(
      `قەبارەی فایلەکە (${(file.size / (1024 * 1024)).toFixed(1)} MB) لە سنووری ڕێگەپێدراوی 100 MB زیاترە. تکایە فایلی کورتتر یان بچووکتر هەڵبژێرە.`
    );
  }

  const [mediaData, durationSeconds] = await Promise.all([
    blobToBase64(file),
    readMediaDurationSeconds(file),
  ]);

  const payload = JSON.stringify({
    mediaData,
    mimeType: mimeType || file.type || 'audio/webm',
    fileName,
    sourceLang,
    targetLang,
    mode,
    identifySpeakers,
    style,
    domain,
    poetryOptions,
    instructions,
    async: true,
    ...(typeof durationSeconds === 'number' ? { durationSeconds } : {}),
  });

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= MEDIA_MAX_ATTEMPTS; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const attemptController = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => attemptController.abort();
    signal?.addEventListener('abort', onCallerAbort, { once: true });
    const timer = window.setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, MEDIA_START_TIMEOUT_MS);

    try {
      const response = await fetchWithFirebaseAuth('/api/media/translate', {
        method: 'POST',
        headers: {
          'x-media-async': '1',
        },
        signal: attemptController.signal,
        body: payload,
      });

      if (response.status === 202) {
        const queued = await response.json();
        if (typeof queued?.stage === 'string' && queued.stage.trim()) {
          onStatus?.(queued.stage.trim());
        }
        if (queued?.jobId) {
          window.clearTimeout(timer);
          signal?.removeEventListener('abort', onCallerAbort);
          return await pollMediaJob(queued.jobId, file.size, signal, onStatus);
        }
      }

      if (response.ok) {
        return (await response.json()) as MediaTranslationResponse;
      }

      const apiErr = await parseApiErrorFromResponse(
        response,
        `سێرڤەر نەیتوانی فایلە میدیاکە وەربگێڕێت (${response.status}).`
      );
      lastError = apiErr;

      const isRetryableStatus =
        response.status === 502 || response.status === 503 || response.status === 504;
      if (isRetryableStatus && attempt < MEDIA_MAX_ATTEMPTS && !signal?.aborted) {
        await waitWithSignal(1200, signal);
        continue;
      }

      throw apiErr;
    } catch (err: any) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      lastError = err;

      if ((timedOut || isTransientNetworkError(err)) && attempt < MEDIA_MAX_ATTEMPTS) {
        await waitWithSignal(1200, signal);
        continue;
      }

      if (timedOut || isTransientNetworkError(err)) {
        throw toReadableMediaError(err, file.size);
      }

      throw err;
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onCallerAbort);
    }
  }

  throw toReadableMediaError(lastError, file.size);
};

export interface YouTubeTranscriptResult {
  text: string;
  segments?: MediaSegment[];
  detectedLanguage?: string;
  durationEstimate?: string;
}

export const fetchYouTubeTranscriptWithSegments = async (
  url: string,
  includeSegments = true,
  signal?: AbortSignal
): Promise<YouTubeTranscriptResult> => {
  try {
    const response = await fetchWithFirebaseAuth('/api/youtube-transcript', {
      method: 'POST',
      signal,
      body: JSON.stringify({ url, includeSegments }),
    });

    if (!response.ok) {
      throw await parseApiErrorFromResponse(
        response,
        'نەتوانرا دەقی ڤیدیۆی یوتیوبەکە دەربهێنرێت.'
      );
    }

    const data = await response.json();
    return {
      text: (data.text || '').trim(),
      segments: Array.isArray(data.segments) && data.segments.length > 0 ? data.segments : undefined,
      detectedLanguage: typeof data.detectedLanguage === 'string' ? data.detectedLanguage : undefined,
      durationEstimate: typeof data.durationEstimate === 'string' ? data.durationEstimate : undefined,
    };
  } catch (err: any) {
    if (signal?.aborted || err?.name === 'AbortError') {
      throw err;
    }
    if (isTransientNetworkError(err)) {
      throw toReadableMediaError(err);
    }
    throw err;
  }
};

export const fetchYouTubeTranscript = async (url: string, signal?: AbortSignal): Promise<string> => {
  const res = await fetchYouTubeTranscriptWithSegments(url, false, signal);
  return res.text;
};

export interface TranslateSubtitleCuesOptions {
  items: SubtitleItem[];
  sourceLang: SourceLanguage;
  targetLang: Language;
  style: TranslationStyle;
  domain?: string;
  poetryOptions?: PoetryOptions;
  instructions?: string;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
}

const parseMarkedCues = (raw: string, expectedCount: number): Map<number, string> => {
  const map = new Map<number, string>();
  const regex = /<<<CUE_(\d+)>>>\s*([\s\S]*?)\s*(?:<<<END_\1>>>|(?=<<<CUE_\d+>>>)|$)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const idx = parseInt(match[1], 10);
    if (Number.isFinite(idx) && idx >= 0 && idx < expectedCount) {
      const cleaned = match[2].replace(/<<<END_\d+>>>/g, '').trim();
      if (cleaned) map.set(idx, cleaned);
    }
  }
  return map;
};

const isRetryableBatchError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { name?: string; status?: number; message?: string };
  if (anyErr.name === 'AbortError') return false;
  const status = anyErr.status;
  if (status === 400 || status === 401 || status === 413 || status === 422 || status === 429) {
    return false;
  }
  if (status === 502 || status === 503 || status === 504 || status === 408) {
    return true;
  }
  const msg = String(anyErr.message || '').toLowerCase();
  return (
    anyErr.name === 'TypeError' ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('etimedout') ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('كاتەكەی بەسەرچوو') ||
    msg.includes('کاتەکەی بەسەرچوو') ||
    msg.includes('پەیوەندی پچڕا')
  );
};

interface CueSliceOptions {
  slice: SubtitleItem[];
  sourceLang: SourceLanguage;
  targetLang: Language;
  style: TranslationStyle;
  isPoetic: boolean;
  domain?: string;
  poetryOptions?: PoetryOptions;
  instructions: string;
  signal?: AbortSignal;
}

const translateCueSliceWithSplit = async (opts: CueSliceOptions): Promise<string[]> => {
  const {
    slice,
    sourceLang,
    targetLang,
    style,
    isPoetic,
    domain,
    poetryOptions,
    instructions,
    signal,
  } = opts;

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (slice.length === 1) {
    const singleRes = await translateContent(
      slice[0].text,
      'text',
      sourceLang,
      targetLang,
      ['Translate ONLY this single subtitle cue faithfully. Do not add notes.', instructions]
        .filter(Boolean)
        .join('\n'),
      false,
      false,
      QualityMode.HIGH_FIDELITY,
      style,
      false,
      undefined,
      undefined,
      true,
      false,
      signal,
      domain,
      poetryOptions,
      'translate',
      2
    );
    return [(singleRes.translation || '').trim() || slice[0].text];
  }

  const payload = slice
    .map((item, localIdx) => `<<<CUE_${localIdx}>>>\n${item.text}\n<<<END_${localIdx}>>>`)
    .join('\n\n');

  const cueDirective = [
    '[SUBTITLE CUE INTEGRITY PROTOCOL]',
    'Translate EACH cue individually into the target language.',
    'STRICT RULES:',
    '- Preserve every <<<CUE_N>>> and <<<END_N>>> marker verbatim with the exact same N.',
    '- Do NOT merge, skip, reorder, or split cues.',
    '- Keep numbers, proper nouns, and line breaks accurate.',
    isPoetic
      ? '- Keep ONE unified rhyme scheme (سەروا), exact refrain (ڕەدیف), balanced meter (کێش), wit, and poetic musicality across ALL cues together!'
      : '- Keep subtitle lines concise and natural for reading speed (under ~42 chars per line when natural).',
    '- Output ONLY the marked cues, nothing else.',
    instructions,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const batchRes = await translateContent(
      payload,
      'text',
      sourceLang,
      targetLang,
      cueDirective,
      isPoetic && slice.length >= 4,
      false,
      QualityMode.HIGH_FIDELITY,
      style,
      false,
      undefined,
      undefined,
      true,
      false,
      signal,
      domain,
      poetryOptions,
      'translate',
      1
    );

    const parsed = parseMarkedCues(batchRes.translation || '', slice.length);
    const missingIndices: number[] = [];
    for (let localIdx = 0; localIdx < slice.length; localIdx++) {
      if (!parsed.get(localIdx)) {
        missingIndices.push(localIdx);
      }
    }

    // Recover multiple missing cues in ONE compact batched retry instead of N sequential single-cue calls
    if (missingIndices.length > 1) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const retryPayload = missingIndices
        .map((origIdx, retryIdx) => `<<<CUE_${retryIdx}>>>\n${slice[origIdx].text}\n<<<END_${retryIdx}>>>`)
        .join('\n\n');
      try {
        const retryRes = await translateContent(
          retryPayload,
          'text',
          sourceLang,
          targetLang,
          cueDirective,
          false,
          false,
          QualityMode.HIGH_FIDELITY,
          style,
          false,
          undefined,
          undefined,
          true,
          false,
          signal,
          domain,
          poetryOptions,
          'translate',
          1
        );
        const retryParsed = parseMarkedCues(retryRes.translation || '', missingIndices.length);
        missingIndices.forEach((origIdx, retryIdx) => {
          const recovered = retryParsed.get(retryIdx);
          if (recovered) parsed.set(origIdx, recovered);
        });
      } catch (retryErr) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (!isRetryableBatchError(retryErr)) {
          throw retryErr;
        }
      }
    }

    const out: string[] = [];
    for (let localIdx = 0; localIdx < slice.length; localIdx++) {
      let translated = parsed.get(localIdx);
      if (!translated) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const singleRes = await translateContent(
          slice[localIdx].text,
          'text',
          sourceLang,
          targetLang,
          ['Translate ONLY this single subtitle cue faithfully. Do not add notes.', instructions]
            .filter(Boolean)
            .join('\n'),
          false,
          false,
          QualityMode.HIGH_FIDELITY,
          style,
          false,
          undefined,
          undefined,
          true,
          false,
          signal,
          domain,
          poetryOptions,
          'translate',
          2
        );
        translated = (singleRes.translation || '').trim() || slice[localIdx].text;
      }
      out.push(translated);
    }

    return out;
  } catch (err) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (!isRetryableBatchError(err)) {
      throw err;
    }

    const mid = Math.ceil(slice.length / 2);
    console.warn(
      `[MediaService] Subtitle batch of ${slice.length} failed (${(err as Error)?.message || 'timeout'}). Splitting into ${mid} + ${slice.length - mid}.`
    );
    const left = await translateCueSliceWithSplit({ ...opts, slice: slice.slice(0, mid) });
    const right = await translateCueSliceWithSplit({ ...opts, slice: slice.slice(mid) });
    return [...left, ...right];
  }
};

interface CueBatch {
  start: number;
  slice: SubtitleItem[];
}

const buildAdaptiveCueBatches = (
  items: SubtitleItem[],
  maxCues: number,
  maxChars: number
): CueBatch[] => {
  const batches: CueBatch[] = [];
  let start = 0;
  while (start < items.length) {
    const slice: SubtitleItem[] = [];
    let charCount = 0;
    while (start + slice.length < items.length && slice.length < maxCues) {
      const candidate = items[start + slice.length];
      const nextLen = (candidate.text || '').length + 24;
      if (slice.length > 0 && charCount + nextLen > maxChars) {
        break;
      }
      slice.push(candidate);
      charCount += nextLen;
    }
    batches.push({ start, slice });
    start += slice.length;
  }
  return batches;
};

/**
 * Translates imported SRT/VTT or YouTube cues in adaptive character-budgeted batches
 * while strictly preserving exact timestamps, cue ordering, and speaker tags (1:1 cue-marker integrity).
 * Uses bounded concurrency (2x for non-poetic, 1x for poetic rhyme continuity), automatically
 * downshifts to sequential mode on transient 429s, and splits failing batches in half on timeout/network errors.
 */
export const translateSubtitleCues = async (
  options: TranslateSubtitleCuesOptions
): Promise<MediaSegment[]> => {
  const {
    items,
    sourceLang,
    targetLang,
    style,
    domain,
    poetryOptions,
    instructions = '',
    signal,
    onProgress,
  } = options;

  const isPoetic = normalizeRegister(style) === 'POETIC';
  const maxCues = isPoetic ? 28 : 24;
  const maxChars = isPoetic ? 3200 : 2200;
  const total = items.length;
  const results: MediaSegment[] = items.map((item, idx) => ({
    index: item.id || idx + 1,
    start: item.startTime,
    end: item.endTime,
    speaker: item.speaker || '',
    sourceText: item.text,
    translatedText: '',
  }));

  if (total === 0) {
    return results;
  }

  const batches = buildAdaptiveCueBatches(items, maxCues, maxChars);
  let targetConcurrency = isPoetic ? 1 : Math.min(2, batches.length);
  let nextBatchIdx = 0;
  let completedCues = 0;
  let fatalError: unknown = null;
  let activeWorkers = 0;

  const runBatchWith429Guard = async (batch: CueBatch): Promise<string[]> => {
    try {
      return await translateCueSliceWithSplit({
        slice: batch.slice,
        sourceLang,
        targetLang,
        style,
        isPoetic,
        domain,
        poetryOptions,
        instructions,
        signal,
      });
    } catch (err: any) {
      if (signal?.aborted || err?.name === 'AbortError') {
        throw err;
      }
      const status = err?.status;
      const retrySec = Number(err?.retryAfterSeconds || 0);
      if (status === 429 && retrySec > 0 && retrySec <= 15) {
        // Downshift to single worker and wait cleanly once instead of aborting the whole video
        targetConcurrency = 1;
        await waitWithSignal(retrySec * 1000 + 400, signal);
        return await translateCueSliceWithSplit({
          slice: batch.slice,
          sourceLang,
          targetLang,
          style,
          isPoetic,
          domain,
          poetryOptions,
          instructions,
          signal,
        });
      }
      throw err;
    }
  };

  await new Promise<void>((resolve, reject) => {
    const launch = () => {
      if (fatalError) {
        if (activeWorkers === 0) reject(fatalError);
        return;
      }
      if (nextBatchIdx >= batches.length) {
        if (activeWorkers === 0) resolve();
        return;
      }
      while (!fatalError && activeWorkers < targetConcurrency && nextBatchIdx < batches.length) {
        if (signal?.aborted) {
          fatalError = new DOMException('Aborted', 'AbortError');
          if (activeWorkers === 0) reject(fatalError);
          return;
        }
        const batch = batches[nextBatchIdx++];
        activeWorkers++;
        runBatchWith429Guard(batch)
          .then((translatedSlice) => {
            for (let localIdx = 0; localIdx < batch.slice.length; localIdx++) {
              const globalIdx = batch.start + localIdx;
              results[globalIdx] = {
                ...results[globalIdx],
                translatedText: translatedSlice[localIdx],
              };
            }
            completedCues = Math.min(completedCues + batch.slice.length, total);
            onProgress?.(completedCues, total);
          })
          .catch((err) => {
            if (!fatalError) fatalError = err;
          })
          .finally(() => {
            activeWorkers--;
            launch();
          });
      }
    };
    launch();
  });

  return results;
};
