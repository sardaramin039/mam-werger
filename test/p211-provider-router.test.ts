import { IntelligentModelRouter } from '../services/providerAbstraction';

async function testP211ProviderRouter() {
  console.log("=== P211: MULTI-PROVIDER AI ROUTER TEST ===");
  const modelAcademic = IntelligentModelRouter.selectModel({ domain: 'academic', textLength: 15000 });
  const modelFast = IntelligentModelRouter.selectModel({ domain: 'general', textLength: 100, isQuotaLimited: true });
  
  if (!modelAcademic.id || !modelFast.id) {
    throw new Error("Intelligent Model Router failed model resolution");
  }
  console.log("✅ P211 Multi-Provider AI Router Test PASSED");
}

testP211ProviderRouter().catch(e => { console.error(e); process.exit(1); });
