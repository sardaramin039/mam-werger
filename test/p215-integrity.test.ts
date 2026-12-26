import { CitationRegistry } from '../services/citationRegistry';

async function testP215Integrity() {
  console.log("=== P215: NUMERIC & CITATION IMMUTABILITY TEST ===");
  const sourceText = "Research in 2026 reached 98.5% accuracy with citation [12]. DOI: 10.1000/182";
  const targetValid = "توێژینەوە لە ساڵی 2026 گەیشتە ووردکاریی 98.5% لەگەڵ سەرچاوەی [12]. DOI: 10.1000/182";
  const targetInvalid = "توێژینەوە گەیشتە ووردکاریی 90% لەگەڵ سەرچاوەی [12].";

  const anchors = CitationRegistry.extractAnchors(sourceText);
  const auditValid = CitationRegistry.verifyAnchors(anchors, targetValid);
  const auditInvalid = CitationRegistry.verifyAnchors(anchors, targetInvalid);

  if (!auditValid.isVerified || auditInvalid.isVerified) {
    throw new Error("Numeric and citation immutability verification failed");
  }
  console.log("✅ P215 Numeric & Citation Immutability Test PASSED");
}

testP215Integrity().catch(e => { console.error(e); process.exit(1); });
