import { ContextManager } from '../services/contextManager';

async function testP205Context() {
  console.log("=== P205: CONTEXT WINDOW RECONSTRUCTION TEST ===");
  const prompt = ContextManager.buildContextPrompt({
    documentTitle: 'Academic Translation Guide',
    chapterSummary: 'Principles of translation',
    terminologyMap: { 'AI': 'ژیریی دەستکرد' },
    entities: [{ canonical: 'Ibn Taymiyyah', targetText: 'ئیبن تەیمییە' }],
    currentSegment: 'AI translation in modern academic research.'
  });

  if (!prompt.includes('ژیریی دەستکرد') || !prompt.includes('ئیبن تەیمییە')) {
    throw new Error("Context window reconstruction failed prompt formatting");
  }
  console.log("✅ P205 Context Window Reconstruction Test PASSED");
}

testP205Context().catch(e => { console.error(e); process.exit(1); });
