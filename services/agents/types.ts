export interface AgentRequest {
  requestId: string;
  jobId: string;
  payload: any;
  context?: any;
}

export interface AgentResponse<T> {
  requestId: string;
  agentId: string;
  success: boolean;
  data?: T;
  error?: string;
  confidenceScore: number;
  auditLog: AuditEvent[];
}

export interface AuditEvent {
  timestamp: string;
  event: string;
  details?: any;
}

export interface IntakePayload {
  rawText: string;
  fileName?: string;
  mimeType?: string;
}

export interface IntakeResult {
  normalizedText: string;
  detectedLanguage: string;
  documentType: string;
  wordCount: number;
}

export interface StructurePayload {
  normalizedText: string;
}

export interface StructureResult {
  chunks: Array<{
    id: string;
    text: string;
    type: 'paragraph' | 'heading' | 'list' | 'table';
  }>;
  hasTables: boolean;
  hasLists: boolean;
}

export interface TranslationPayload {
  sourceChunk: string;
  sourceLang: string;
  targetLang: string;
  context?: string;
}

export interface TranslationResult {
  translatedText: string;
  modelUsed: string;
  latencyMs: number;
}

export interface QAPayload {
  sourceChunk: string;
  translatedChunk: string;
}

export interface QAResult {
  passed: boolean;
  issues: string[];
  score: number;
}