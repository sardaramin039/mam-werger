import { BaseAgent } from './BaseAgent';
import { TranslationPayload, TranslationResult } from './types';
import { ProviderRouter } from '../providerRouter';
import { MODEL_REGISTRY } from '../providerAbstraction';
import { withGeminiRotation } from '../../server/geminiKeyPool';

export class TranslationAgent extends BaseAgent<TranslationPayload, TranslationResult> {
  constructor() {
    super('TranslationAgent');
  }

  protected async process(payload: TranslationPayload, context?: any): Promise<{ data: TranslationResult; confidenceScore: number }> {
    const startTime = Date.now();

    const prompt = `You are MAM WERGÊR high-fidelity translation engine. Translate the following text faithfully from ${payload.sourceLang} to ${payload.targetLang}.
CRITICAL REQUIREMENTS:
1. Output ONLY the translated text without conversational intro, footnotes, numbering lists, or explanations.
2. Preserve all numbers, units, and citation markers with 100% exactness.
Context: ${payload.context || 'None provided'}
Source Text:
${payload.sourceChunk}`;

    const translationResult = await ProviderRouter.executeWithRouter<{ text: string; model: string }>(
      'STANDARD_BATCH_TRANSLATION',
      { jobId: context?.jobId || 'temp', segmentId: 'temp', sourceText: payload.sourceChunk },
      async (modelName) => {
        return withGeminiRotation(async (ai) => {
          const resolvedModel = modelName || MODEL_REGISTRY.balanced.id;
          const interaction = await ai.interactions.create({
            model: resolvedModel,
            input: prompt,
            generation_config: {
              temperature: 0.0,
            },
            store: false,
          });
          const rawText = (interaction.output_text || '').trim();
          const cleanedText = rawText.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();
          return {
            text: cleanedText,
            model: resolvedModel,
          };
        });
      }
    );

    return {
      data: {
        translatedText: translationResult.text,
        modelUsed: translationResult.model,
        latencyMs: Date.now() - startTime,
      },
      confidenceScore: 0.85,
    };
  }
}