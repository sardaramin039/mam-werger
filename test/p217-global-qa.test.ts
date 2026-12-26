import { GlobalDocumentQAEngine } from '../services/globalDocumentQAEngine';

async function testP217GlobalQA() {
  console.log("=== P217: GLOBAL 5-LEVEL QA TEST ===");
  const sourceChunks = [{ id: 'c1', text: 'Section 1 with 98.5% and citation [1].' }];
  const translatedChunks = [{ id: 'c1', text: 'بەشی ١ لەگەڵ 98.5% و سەرچاوەی [1].' }];

  const report = GlobalDocumentQAEngine.auditDocument({ sourceChunks, translatedChunks });
  if (!report.passed || report.overallScore !== 100) {
    throw new Error("Global QA audit score verification failed");
  }
  console.log("✅ P217 Global 5-Level QA Test PASSED");
}

testP217GlobalQA().catch(e => { console.error(e); process.exit(1); });
