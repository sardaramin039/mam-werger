import { ExportEngine } from '../services/exportEngine';

async function testP220FinalExport() {
  console.log("=== P220: FAIL-CLOSED FINAL ASSEMBLY & EXPORT TEST ===");
  const doc = {
    title: 'Certified Translation',
    chunks: [
      { id: 'c1', sequenceIndex: 1, text: 'Chapter 1', checksum: 'a1' },
      { id: 'c2', sequenceIndex: 2, text: 'Content paragraph with 100% accuracy.', checksum: 'a2' }
    ]
  };

  const certified = ExportEngine.certifyDocumentForExport(doc);
  if (!certified.canExport || !certified.checksum) {
    throw new Error("Export certification fail-closed gate failed");
  }

  const txtBuffer = await ExportEngine.exportToFormat('txt', doc);
  if (!txtBuffer || txtBuffer.length === 0) {
    throw new Error("TXT format export failed");
  }
  console.log("✅ P220 Fail-Closed Final Assembly & Export Test PASSED");
}

testP220FinalExport().catch(e => { console.error(e); process.exit(1); });
