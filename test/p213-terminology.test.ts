import { TerminologyManager } from '../services/terminologyManager';

async function testP213Terminology() {
  console.log("=== P213: TERMINOLOGY LOCK TEST ===");
  TerminologyManager.addTerm({
    sourceTerm: 'Machine Learning',
    targetTerm: 'فێربوونی ماشێن',
    domain: 'computer_science',
    dialect: 'Sorani'
  });

  const matches = TerminologyManager.getGlossaryForPrompt('Machine Learning in healthcare');
  if (!matches.includes('فێربوونی ماشێن')) {
    throw new Error("Terminology lock lookup failed");
  }
  console.log("✅ P213 Terminology Lock Test PASSED");
}

testP213Terminology().catch(e => { console.error(e); process.exit(1); });
