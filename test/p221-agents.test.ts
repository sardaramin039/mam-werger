import { AgentOrchestrator } from '../services/agents/Orchestrator';

async function runTest() {
  console.log("=== P221: AGENT ORCHESTRATOR TEST ===");
  const orchestrator = new AgentOrchestrator();
  
  const result = await orchestrator.executePipeline({
    jobId: 'job_test_001',
    sourceText: 'Hello world. This is a test of the translation pipeline.',
    sourceLang: 'English',
    targetLang: 'Kurdish'
  });
  
  if (result.status !== 'SUCCESS') {
    throw new Error(`Orchestrator failed with status ${result.status}: ${result.error}`);
  }
  if (!result.translatedText) {
    throw new Error("No translation returned");
  }
  
  console.log("✅ P221 Agent Orchestrator Test PASSED");
}

runTest().catch(e => {
  console.error("Test failed:", e);
  process.exit(1);
});
