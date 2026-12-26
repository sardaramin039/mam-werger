import { AgentOrchestrator } from '../services/agents/Orchestrator';

async function testAgentFailureHandling() {
  console.log("=== P227: AGENT FAILURE HANDLING TEST ===");
  const orchestrator = new AgentOrchestrator();

  const result = await orchestrator.executePipeline({
    jobId: 'job_fail_001',
    sourceText: 'Some extremely corrupted text that causes parsing to crash',
    sourceLang: 'English',
    targetLang: 'Kurdish'
  });

  // We expect this to either succeed or fail gracefully, but not throw uncaught exceptions
  if (result.status === 'SYSTEM_ERROR') {
    console.log("Caught system error as expected:", result.error);
  } else if (result.status === 'FAILED_QA') {
    console.log("Failed QA as expected");
  }

  if (!result.auditTrail) {
    throw new Error("Audit trail missing even on failure");
  }

  console.log("✅ P227 Agent Failure Handling Test PASSED");
}

testAgentFailureHandling().catch(e => {
  console.error("Test failed:", e);
  process.exit(1);
});
