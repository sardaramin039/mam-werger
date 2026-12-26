import { SemanticChunker } from '../services/semanticChunker';
import { MemoryGuard } from '../services/memoryGuard';

async function runStressTests() {
  console.log("=== RUNNING STRESS & 1000-PAGE BENCHMARK TEST ===");

  const startTime = Date.now();

  // Generate 1000-page synthetic book representation (5000 paragraph nodes)
  const syntheticNodes = Array.from({ length: 5000 }, (_, i) => ({
    id: `node_${i}`,
    type: 'paragraph' as const,
    level: 2,
    sequenceIndex: i + 1,
    sourceText: `Paragraph ${i + 1} containing academic citations [${(i % 10) + 1}] and numerical data ${10.5 + (i % 50)}%.`
  }));

  const chunks = SemanticChunker.chunkDocumentNodes('ch_stress', syntheticNodes, 1500);
  const duration = Date.now() - startTime;

  if (chunks.length === 0) throw new Error("Stress chunking produced 0 chunks");
  
  const mem = MemoryGuard.checkMemoryPressure();
  console.log(`✅ 1000-Page Synthetic Book Chunker Test PASSED (${chunks.length} chunks in ${duration}ms, Memory: ${mem.heapUsedMb}MB)`);
}

runStressTests().catch((e) => {
  console.error("❌ Stress Test Failed:", e);
  process.exit(1);
});
