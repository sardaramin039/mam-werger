import { TranslationAgent } from '../services/agents/TranslationAgent';
import { AgentRequest } from '../services/agents/types';

async function testAgentMetrics() {
  console.log("=== P224: AGENT METRICS COLLECTION TEST ===");
  const agent = new TranslationAgent();
  
  const req: AgentRequest = {
    requestId: 'req_001',
    jobId: 'job_001',
    payload: { sourceChunk: 'Hello', sourceLang: 'English', targetLang: 'Kurdish' }
  };
  
  const result = await agent.execute(req);
  
  if (!result.auditLog || result.auditLog.length === 0) {
    throw new Error("Audit log not collected");
  }
  
  if (typeof result.confidenceScore !== 'number') {
    throw new Error("Confidence score missing");
  }
  
  console.log("✅ P224 Agent Metrics Test PASSED");
}

testAgentMetrics().catch(e => {
  console.error("Test failed:", e);
  process.exit(1);
});
