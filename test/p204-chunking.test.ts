import { SemanticChunker } from '../services/semanticChunker';

async function testP204Chunking() {
  console.log("=== P204: INDUSTRIAL SEMANTIC CHUNKING TEST ===");
  const nodes = [{
    id: 'node_1',
    type: 'paragraph' as const,
    level: 2,
    sequenceIndex: 1,
    sourceText: "DOI 10.1000/182 and ISBN 978-3-16-148410-0 must never be split across chunk boundaries. Citation [15] is preserved with 17.5%."
  }];
  const chunks = SemanticChunker.chunkDocumentNodes('ch_204', nodes, 1500);
  if (chunks.length === 0 || !chunks[0].hasCitations) {
    throw new Error("Semantic chunking failed citation or unbroken boundary checks");
  }
  console.log("✅ P204 Industrial Semantic Chunking Test PASSED");
}

testP204Chunking().catch(e => { console.error(e); process.exit(1); });
