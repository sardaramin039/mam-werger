import { DocumentIngestionEngine } from '../services/documentIngestionEngine';

async function testP203Ingestion() {
  console.log("=== P203: PAGE-PRESERVING INGESTION TEST ===");
  const rawText = "Chapter 1: Ingestion\nPage 1 text [1].\nChapter 2: Conclusion\nPage 2 text.";
  const doc = await DocumentIngestionEngine.ingest({
    userId: 'user_1',
    title: 'Book Sample',
    fileType: 'pdf',
    rawTextOrBase64: rawText
  });

  if (!doc.id || !doc.canonicalModel || doc.canonicalModel.chapters.length === 0) {
    throw new Error("Ingestion failed to parse canonical pages and chapters");
  }
  console.log("✅ P203 Page-Preserving Ingestion Test PASSED");
}

testP203Ingestion().catch(e => { console.error(e); process.exit(1); });
