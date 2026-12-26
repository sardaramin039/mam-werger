export interface TranslationProject {
  id: string;
  name: string;
  description?: string;
  sourceLanguage: string;
  targetLanguage: string;
  createdAt: string;
  updatedAt: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
  totalSegments: number;
  completedSegments: number;
  failedSegments: number;
  qualityScore?: number;
  metadata?: any;
}

export interface GlossaryTerm {
  id: string;
  projectId: string;
  sourceTerm: string;
  targetTerm: string;
  context?: string;
  status: 'PROPOSED' | 'APPROVED' | 'LOCKED' | 'REJECTED';
  createdAt: string;
  updatedAt: string;
}

export interface JobQueueItem {
  id: string;
  projectId: string;
  type: 'DOCUMENT_INGESTION' | 'TRANSLATION' | 'QA_CHECK' | 'EXPORT';
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  priority: number;
  payload: any;
  result?: any;
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  retryCount: number;
}

export interface TranslationSegment {
  id: string;
  projectId: string;
  jobId: string;
  sequence: number;
  sourceText: string;
  translatedText?: string;
  status: 'PENDING' | 'TRANSLATED' | 'QA_FAILED' | 'VERIFIED' | 'NEEDS_REVIEW';
  confidenceScore?: number;
  modelUsed?: string;
  qaIssues?: any[];
  createdAt: string;
  updatedAt: string;
}
