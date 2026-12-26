import fs from 'fs';

async function testP201Baseline() {
  console.log("=== P201: FORENSIC BASELINE & REALITY AUDIT TEST ===");
  if (!fs.existsSync('docs/P201_FORENSIC_BASELINE.md')) {
    throw new Error("P201 Audit document missing!");
  }
  console.log("✅ P201 Baseline Audit Test PASSED");
}

testP201Baseline().catch(e => { console.error(e); process.exit(1); });
