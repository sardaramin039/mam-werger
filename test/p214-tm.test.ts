import { TranslationMemory } from '../services/translationMemory';

async function testP214TM() {
  console.log("=== P214: TRANSLATION MEMORY ENGINE TEST ===");
  TranslationMemory.store('Artificial Intelligence is transforming world research.', 'ژیریی دەستکرد بەرهەمی توێژینەوەکانی جیهان دەگۆڕێت.', 'en-ku');
  const match = TranslationMemory.lookup('Artificial Intelligence is transforming world research.', 'en-ku');
  if (!match || !match.includes('ژیریی دەستکرد')) {
    throw new Error("Translation memory exact hash lookup failed");
  }
  console.log("✅ P214 Translation Memory Test PASSED");
}

testP214TM().catch(e => { console.error(e); process.exit(1); });
