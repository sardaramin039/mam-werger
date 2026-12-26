import { LongFormTranslationEngine } from '../services/longFormTranslationEngine';
import { EntityRegistry } from '../services/entityRegistry';
import { CitationRegistry } from '../services/citationRegistry';

async function runLongFormTranslationTests() {
  console.log("=== RUNNING LONG-FORM TRANSLATION INTEGRATION TESTS ===");

  EntityRegistry.registerEntity({
    type: 'person',
    canonical: 'Ibn Taymiyyah',
    targetText: 'ئیبن تەیمییە'
  });

  const sampleRawBook = `Chapter 1: Principles of Academic Translation
According to Smith et al. [1], AI translation accuracy is 98.5%.
Ibn Taymiyyah wrote extensively on logic.

Chapter 2: Dialectical Nuances
Kurdish dialects include Sorani and Kurmanji.`;

  const result = await LongFormTranslationEngine.executeLongFormWorkflow({
    userId: 'user-a-123',
    title: 'Academic Translation Guide',
    fileType: 'pdf',
    rawText: sampleRawBook,
    targetLanguage: 'ku'
  });

  if (!result.jobId) throw new Error("Job ID missing");
  if (result.totalSegments === 0) throw new Error("No segments processed");
  if (!result.qaReport.passed) throw new Error("Global QA failed unexpectedly");

  console.log("✅ Long-Form Translation Workflow Test PASSED");
}

runLongFormTranslationTests().catch((e) => {
  console.error("❌ Long-Form Translation Test Failed:", e);
  process.exit(1);
});
