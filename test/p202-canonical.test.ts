import { CanonicalDocumentEngine } from '../services/canonicalDocumentModel';

async function testP202Canonical() {
  console.log("=== P202: CANONICAL DOCUMENT MODEL 2.0 TEST ===");
  const entityResult = CanonicalDocumentEngine.checkEntityPreservation("Ibn Taymiyyah wrote logic.", "ئیبن تەیمییە لۆژیکی نووسی.");
  const numResult = CanonicalDocumentEngine.checkNumericIntegrity("98.5% accuracy in 2026.", "ووردکاری 98.5% لە 2026.");
  const citResult = CanonicalDocumentEngine.checkCitationPreservation("Ref [1] DOI 10.1000/182", "سەرچاوەی [1] DOI 10.1000/182");

  if (!entityResult.passed || !numResult.passed || !citResult.passed) {
    throw new Error("Canonical Document Engine verification failed");
  }
  console.log("✅ P202 Canonical Document Model 2.0 Test PASSED");
}

testP202Canonical().catch(e => { console.error(e); process.exit(1); });
