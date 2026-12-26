import { parseApiErrorFromResponse } from '../lib/apiErrors';
import { getFirebaseAuthHeaders } from '../lib/authHeaders';

export interface ServerJobQaSummary {
  sourceWordCount: number;
  translatedWordCount: number;
  totalChunks: number;
  completedChunks: number;
  missingNumbers: string[];
  missingCitations: string[];
  missingGlossaryTerms?: string[];
  repairedChunks?: number;
  integrityPassed: boolean;
}

export interface ServerTranslationJob {
  id: string;
  userId?: string;
  projectId?: string;
  type: string;
  status: 'queued' | 'processing' | 'paused' | 'completed' | 'failed' | 'cancelled';
  pipelineState?: string;
  priority: string;
  progress: number;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  errorMessage?: string;
  metadata?: Record<string, any>;
  result?: {
    title?: string;
    sourceLang?: string;
    targetLang?: string;
    style?: string;
    domain?: string;
    modelUsed?: string;
    qa?: ServerJobQaSummary;
    preview?: string;
    hasOutputFile?: boolean;
  };
}

export interface ServerJobResultResponse {
  jobId: string;
  status: string;
  translatedText: string;
  partial: boolean;
  sourceText?: string;
  qa: ServerJobQaSummary | null;
  title: string;
  sourceLang: string;
  targetLang: string;
}

export interface ExtractedTermSuggestion {
  source: string;
  target: string;
  category: string;
  note: string;
}

const fetchWithFirebaseAuth = async (url: string, init: RequestInit = {}): Promise<Response> => {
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

export const listServerJobs = async (): Promise<ServerTranslationJob[]> => {
  const res = await fetchWithFirebaseAuth('/api/translation/jobs');
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا لیستی کارە درێژەکان بار بکرێت.');
  }
  const data = await res.json();
  return Array.isArray(data?.jobs) ? data.jobs : [];
};

export const createServerJob = async (params: {
  type: 'TRANSLATION' | 'PDF' | 'DOCX' | 'VIDEO' | 'AUDIO';
  metadata: Record<string, any>;
  priority?: 'low' | 'normal' | 'high';
}): Promise<{ jobId: string; status: string }> => {
  const res = await fetchWithFirebaseAuth('/api/translation/jobs', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا کارە نوێیەکە دروست بکرێت.');
  }
  return res.json();
};

export const submitLongFormBook = async (params: {
  title: string;
  content: string;
  fileType?: string;
  projectId?: string;
  sourceLang?: string;
  targetLang?: string;
  style?: string;
  domain?: string;
  instructions?: string;
  glossary?: Array<{ source: string; target: string; context?: string }>;
  entities?: Array<{ source: string; target: string; type?: string }>;
  deepAudit?: boolean;
}): Promise<{ jobId: string; status: string; sourceChars: number }> => {
  const res = await fetchWithFirebaseAuth('/api/long-form/submit-book', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا کتێبەکە بۆ سێرڤەر بنێردرێت.');
  }
  return res.json();
};

export const getServerJobResult = async (
  jobId: string,
  includeSource = false
): Promise<ServerJobResultResponse> => {
  const query = includeSource ? '?includeSource=1' : '';
  const res = await fetchWithFirebaseAuth(
    `/api/translation/jobs/${encodeURIComponent(jobId)}/result${query}`
  );
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا ئەنجامی کارەکە بار بکرێت.');
  }
  return res.json();
};

export const downloadServerJobText = async (
  jobId: string,
  format: 'txt' | 'md',
  fallbackTitle: string
): Promise<void> => {
  const res = await fetchWithFirebaseAuth(
    `/api/translation/jobs/${encodeURIComponent(jobId)}/export?format=${format}`
  );
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا فایلەکە دابگیرێت.');
  }
  const text = await res.text();
  const blob = new Blob([text], {
    type: format === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fallbackTitle.replace(/[/\\:*?"<>|]+/g, '_').slice(0, 60) || 'translation'}.${format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export const controlServerJob = async (
  jobId: string,
  action: 'pause' | 'resume' | 'cancel' | 'retry'
): Promise<ServerTranslationJob> => {
  const res = await fetchWithFirebaseAuth(
    `/api/translation/jobs/${encodeURIComponent(jobId)}/${action}`,
    { method: 'POST' }
  );
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا دۆخی کارەکە بگۆڕدرێت.');
  }
  const data = await res.json();
  return data.job;
};

export const extractTermsFromSource = async (
  text: string,
  sourceLang: string,
  targetLang: string,
  signal?: AbortSignal
): Promise<ExtractedTermSuggestion[]> => {
  const res = await fetchWithFirebaseAuth('/api/extract-terms', {
    method: 'POST',
    body: JSON.stringify({ text, sourceLang, targetLang }),
    signal,
  });
  if (!res.ok) {
    throw await parseApiErrorFromResponse(res, 'نەتوانرا زاراوەکان دەربێنرێن.');
  }
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data?.terms) ? data.terms : [];
};
