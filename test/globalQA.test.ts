import { GlobalDocumentQAEngine } from '../services/globalDocumentQAEngine';

async function runGlobalQATests() {
  console.log("=== RUNNING GLOBAL 5-LEVEL DOCUMENT QA TEST SUITE ===");

  const sourceChunks = [
    { id: 'c1', text: 'Section 1 with figure 17.5% and citation [1].' },
    { id: 'c2', text: 'Section 2 with DOI 10.1000/182 and date 2026.' }
  ];

  const translatedChunks = [
    { id: 'c1', text: 'بەشی ١ لەگەڵ ڕێژەی 17.5% و سەرچاوەی [1].' },
    { id: 'c2', text: 'بەشی ٢ لەگەڵ DOI 10.1000/182 و بەرواری 2026.' }
  ];

  const report = GlobalDocumentQAEngine.auditDocument({
    sourceChunks,
    translatedChunks
  });

  if (!report.passed) throw new Error("Global QA audit failed unexpectedly");
  if (!report.completeness.isComplete) throw new Error("Completeness audit failed");

  console.log(`✅ Global 5-Level QA & Completeness Audit Test PASSED (Score: ${report.overallScore}%)`);
}

runGlobalQATests().catch((e) => {
  console.error("❌ Global QA Test Failed:", e);
  process.exit(1);
});
