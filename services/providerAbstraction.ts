// Phase 66, 67, 68 & P227/P228: AI Provider Abstraction, Retry & Intelligent Router

export type AIProviderName = 'gemini';

export interface ModelCapability {
  id: string;
  providerName: AIProviderName;
  fallbackId?: string;
  supportsVision: boolean;
  supportsAudio: boolean;
  quality: 'fast' | 'balanced' | 'pro';
}

export const MODEL_REGISTRY: Record<string, ModelCapability> = {
  fast: {
    id: process.env.TRANSLATION_FAST_MODEL ?? 'gemini-helium',
    providerName: 'gemini',
    fallbackId: 'balanced',
    supportsVision: true,
    supportsAudio: true,
    quality: 'fast'
  },
  balanced: {
    id: process.env.TRANSLATION_BALANCED_MODEL ?? 'gemini-helium',
    providerName: 'gemini',
    fallbackId: 'fast',
    supportsVision: true,
    supportsAudio: true,
    quality: 'balanced'
  },
  pro: {
    id: process.env.TRANSLATION_PRO_MODEL ?? 'gemini-helium',
    providerName: 'gemini',
    fallbackId: 'fast',
    supportsVision: true,
    supportsAudio: true,
    quality: 'pro'
  }
};

export interface DLQEntry {
  jobId: string;
  segmentId: string;
  error: string;
  statusCode?: number;
  attempts: number;
  timestamp: string;
  sourceText: string;
}

export class IntelligentModelRouter {
  private static dlq: DLQEntry[] = [];

  static selectModel(options: {
    domain?: string;
    textLength: number;
    hasImages?: boolean;
    hasAudio?: boolean;
    isQuotaLimited?: boolean;
  }): ModelCapability {
    const { domain, textLength, hasImages, hasAudio, isQuotaLimited } = options;

    if (isQuotaLimited) {
      return MODEL_REGISTRY['fast'];
    }

    if (hasImages || hasAudio) {
      return MODEL_REGISTRY['balanced'];
    }

    if (domain === 'academic' || domain === 'legal' || textLength > 10000) {
      return MODEL_REGISTRY['pro'];
    }

    return MODEL_REGISTRY['balanced'];
  }

  /**
   * Executes AI request with Exponential Backoff + Jitter and Retry Classification.
   */
  static async executeWithRetry<T>(
    operation: () => Promise<T>,
    context: { jobId: string; segmentId: string; sourceText: string; maxAttempts?: number }
  ): Promise<T> {
    const maxAttempts = context.maxAttempts || 4;
    let attempt = 0;
    let delayMs = 500;

    while (attempt < maxAttempts) {
      attempt++;
      try {
        const result = await operation();
        if (!result) {
          throw new Error('NULL_RESPONSE_RECEIVED');
        }
        return result;
      } catch (error: any) {
        const status = error.status || error.statusCode || 500;
        const isTransient = [429, 408, 409, 500, 502, 503, 504].includes(status) || 
                            /timeout|network|econnreset/i.test(error.message);

        if (!isTransient || attempt >= maxAttempts) {
          // Push to Dead-Letter Queue on permanent or exhausted error
          this.dlq.push({
            jobId: context.jobId,
            segmentId: context.segmentId,
            error: error.message || String(error),
            statusCode: status,
            attempts: attempt,
            timestamp: new Date().toISOString(),
            sourceText: context.sourceText
          });
          throw new Error(`PERMANENT_TRANSLATION_FAILURE (Attempt ${attempt}/${maxAttempts}): ${error.message}`);
        }

        // Exponential backoff + full jitter
        const jitter = Math.random() * 200;
        await new Promise((resolve) => setTimeout(resolve, delayMs + jitter));
        delayMs *= 2;
      }
    }

    throw new Error(`EXHAUSTED_RETRY_LIMIT for segment ${context.segmentId}`);
  }

  static getDLQEntries(): DLQEntry[] {
    return [...this.dlq];
  }

  static clearDLQ(): void {
    this.dlq = [];
  }
}
