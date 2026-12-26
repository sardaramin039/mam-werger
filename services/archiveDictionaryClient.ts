import { parseApiErrorFromResponse } from '../lib/apiErrors';
import { getFirebaseAuthHeaders } from '../lib/authHeaders';

export interface ArchiveSearchItem {
  identifier: string;
  title: string;
  creator?: string;
  year?: string;
  downloads: number;
  mediatype: string;
  hasTextFile: boolean;
  archiveUrl: string;
}

export interface ArchiveSearchResponse {
  query: string;
  page: number;
  numFound: number;
  items: ArchiveSearchItem[];
  archiveSearchUrl: string;
}

export interface ArchiveFileEntry {
  name: string;
  format: string;
  sizeBytes: number;
  isInspectableText: boolean;
  downloadUrl: string;
}

export interface ArchiveItemDetails {
  identifier: string;
  title: string;
  creator?: string;
  year?: string;
  description?: string;
  licenseUrl?: string;
  downloads: number;
  archiveUrl: string;
  files: ArchiveFileEntry[];
}

export type OcrQualityVerdict =
  | 'USABLE_OCR'
  | 'LOW_QUALITY_OCR'
  | 'UNUSABLE_MOJIBAKE'
  | 'EMPTY';

export interface ExtractedDictionaryCandidate {
  source: string;
  target: string;
  rawLine: string;
  normalized: boolean;
}

export interface ArchivePreviewExtractResult {
  identifier: string;
  fileName: string;
  offsetBytes: number;
  bytesRead: number;
  totalBytes: number | null;
  nextOffsetBytes: number | null;
  quality: OcrQualityVerdict;
  qualityMessageKu: string;
  stats: {
    arabicKurdishChars: number;
    latinChars: number;
    symbolNoiseChars: number;
    arabicRatio: number;
    noiseRatio: number;
    parsedCount: number;
  };
  entries: ExtractedDictionaryCandidate[];
}

export interface BuiltinDictionaryStats {
  totalEntries: number;
  byDomain: Record<string, number>;
  bySourceLang: Record<string, number>;
}

export interface BuiltinDictionaryEntry {
  source: string;
  target: string;
  domain: string;
  sourceLang: 'en' | 'ar';
  note?: string;
  forbidden?: string[];
}

const fetchAuthed = async (url: string, init: RequestInit = {}): Promise<Response> => {
  const headers = await getFirebaseAuthHeaders(false);
  let res = await fetch(url, {
    ...init,
    headers: {
      ...(init.headers || {}),
      ...headers,
    },
  });

  if (res.status === 401) {
    const refreshed = await getFirebaseAuthHeaders(true);
    res = await fetch(url, {
      ...init,
      headers: {
        ...(init.headers || {}),
        ...refreshed,
      },
    });
  }
  return res;
};

export const searchArchiveKurdishDictionaries = async (
  query = 'فەرهەنگ',
  page = 1,
  rows = 15
): Promise<ArchiveSearchResponse> => {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    rows: String(rows),
  });
  const res = await fetchAuthed(`/api/archive/search?${params.toString()}`);
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا گەڕان لە ئارکایڤدا بکرێت.');
  }
  return res.json();
};

export const fetchArchiveItemDetails = async (
  identifier: string
): Promise<ArchiveItemDetails> => {
  const res = await fetchAuthed(`/api/archive/item/${encodeURIComponent(identifier)}`);
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا فایله‌کانی ئەم فەرهەنگە بار بکرێن.');
  }
  return res.json();
};

export const previewExtractArchiveDictionary = async (
  identifier: string,
  fileName: string,
  offsetBytes = 0
): Promise<ArchivePreviewExtractResult> => {
  const res = await fetchAuthed('/api/archive/preview-extract', {
    method: 'POST',
    body: JSON.stringify({ identifier, fileName, offsetBytes }),
  });
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا دەقی ئەم فایلە بپشکنرێت.');
  }
  return res.json();
};

export const extractFullArchiveDictionary = async (
  identifier: string,
  fileName: string
): Promise<ArchivePreviewExtractResult> => {
  const res = await fetchAuthed('/api/archive/extract-full', {
    method: 'POST',
    body: JSON.stringify({ identifier, fileName }),
  });
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا هەموو فەرهەنگەکە دابگیرێت.');
  }
  return res.json();
};

export const fetchBuiltinDictionaryStats = async (): Promise<BuiltinDictionaryStats> => {
  const res = await fetchAuthed('/api/dictionary/stats');
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا ئاماری فەرهەنگ بار بکرێت.');
  }
  return res.json();
};

export const searchBuiltinDictionary = async (
  query: string,
  domain = 'all',
  limit = 60
): Promise<BuiltinDictionaryEntry[]> => {
  const params = new URLSearchParams({
    q: query,
    domain,
    limit: String(limit),
  });
  const res = await fetchAuthed(`/api/dictionary/search?${params.toString()}`);
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا لە فەرهەنگی ناوخۆیی بگەڕێیت.');
  }
  const data = await res.json();
  return Array.isArray(data?.entries) ? data.entries : [];
};
