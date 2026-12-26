import { AgentOrchestrator } from '../services/agents/Orchestrator';

async function testPipelineMetrics() {
  console.log("=== P226: PIPELINE METRICS & LATENCY TEST ===");
  const orchestrator = new AgentOrchestrator();

  const startTime = Date.now();
  const result = await orchestrator.executePipeline({
    jobId: 'job_metrics_001',
    sourceText: 'Performance testing block. Should resolve in <5000ms.',
    sourceLang: 'English',
    targetLang: 'Kurdish'
  });
  const duration = Date.now() - startTime;

  if (result.status !== 'SUCCESS') {
    throw new Error(`Pipeline failed during metrics test with status ${result.status}: ${result.error}`);
  }

  console.log(`Pipeline duration: ${duration}ms, reported latency: ${result.totalLatencyMs}ms`);
  
  if (result.totalLatencyMs <= 0) {
    throw new Error("Latency metrics not recorded properly.");
  }

  console.log("✅ P226 Pipeline Metrics Test PASSED");
}

testPipelineMetrics().catch(e => {
  console.error("Test failed:", e);
  process.exit(1);
});
