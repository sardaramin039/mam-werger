// Service: Provider Router (Phase P201-P240 Section 17 & 52)
// Decides optimal AI Provider & Model dynamically based on task risk, context size, rate limits, and verification requirements.

import { AIProviderName, MODEL_REGISTRY, ModelCapability, IntelligentModelRouter } from './providerAbstraction';

export type TaskType = 
  | 'OCR_VERIFICATION'
  | 'ACADEMIC_TRANSLATION_PRO'
  | 'HIGH_RISK_RELIGIOUS_OR_LEGAL'
  | 'STANDARD_BATCH_TRANSLATION'
  | 'TWO_PASS_VERIFICATION'
  | 'SUBTITLE_ALIGNMENT'
  | 'GLOBAL_QA_AUDIT';

export interface RoutingDecision {
  provider: AIProviderName;
  model: string;
  reason: string;
  maxTokens: number;
  expectedLatencyMs: number;
  qualityTier: 'fast' | 'balanced' | 'pro';
}

export class ProviderRouter {
  /**
   * Evaluates task context and returns the optimal model route
   */
  public static selectRoute(
    task: TaskType,
    options?: {
      tokenCount?: number;
      isHighRisk?: boolean;
      forceProvider?: AIProviderName;
    }
  ): RoutingDecision {
    const tokens = options?.tokenCount || 1000;
    const isHighRisk = options?.isHighRisk || false;

    if (task === 'OCR_VERIFICATION') {
      return {
        provider: 'gemini',
        model: MODEL_REGISTRY['fast'].id,
        reason: 'Multimodal vision capabilities with high OCR extraction fidelity.',
        maxTokens: 1000000,
        expectedLatencyMs: 1200,
        qualityTier: 'fast'
      };
    }

    if (task === 'ACADEMIC_TRANSLATION_PRO' || task === 'HIGH_RISK_RELIGIOUS_OR_LEGAL' || isHighRisk) {
      return {
        provider: 'gemini',
        model: MODEL_REGISTRY['pro'].id,
        reason: 'Highest deep reasoning and nuanced Kurdish terminology/citation preservation.',
        maxTokens: 2000000,
        expectedLatencyMs: 2500,
        qualityTier: 'pro'
      };
    }

    if (task === 'TWO_PASS_VERIFICATION' || task === 'GLOBAL_QA_AUDIT') {
      return {
        provider: 'gemini',
        model: MODEL_REGISTRY['pro'].id,
        reason: 'Independent verification pass to guarantee citation/numeric fidelity.',
        maxTokens: 2000000,
        expectedLatencyMs: 2000,
        qualityTier: 'pro'
      };
    }

    // Default standard batch translation
    return {
      provider: 'gemini',
      model: MODEL_REGISTRY['balanced'].id,
      reason: 'Cost-effective high-throughput translation with low latency.',
      maxTokens: 1000000,
      expectedLatencyMs: 800,
      qualityTier: 'balanced'
    };
  }

  /**
   * Executes execution with retry fallback and rate-limit mitigation
   */
  public static async executeWithRouter<T>(
    task: TaskType,
    context: { jobId: string; segmentId: string; sourceText: string; maxAttempts?: number },
    executor: (model: string) => Promise<T>
  ): Promise<T> {
    const route = this.selectRoute(task);
    return IntelligentModelRouter.executeWithRetry(async () => {
      return await executor(route.model);
    }, context);
  }
}
