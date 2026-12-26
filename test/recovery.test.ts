import { TranslationRecovery } from '../services/translationRecovery';
import { CheckpointManager } from '../services/checkpointManager';

async function runRecoveryTests() {
  console.log("=== RUNNING RECOVERY & CRASH TEST SUITE ===");

  // Test 1: Exponential Backoff
  let callCount = 0;
  const result = await TranslationRecovery.retryWithExponentialBackoff(async () => {
    callCount++;
    if (callCount < 3) throw new Error("Transient network error");
    return "SUCCESS";
  }, 5, 10);

  if (result !== "SUCCESS" || callCount !== 3) {
    throw new Error(`Exponential backoff failed. Attempts: ${callCount}`);
  }
  console.log("✅ Exponential Backoff Retry Test PASSED");

  // Test 2: Checkpoint Crash Recovery
  CheckpointManager.saveCheckpoint({
    jobId: 'job_crash_1',
    documentId: 'doc_1',
    userId: 'user-a-123',
    idempotencyKey: 'key_1',
    lastCompletedSegmentIndex: 42,
    completedSegments: ['seg_1', 'seg_2'],
    translatedNodes: {},
    checksum: 'abc',
    status: 'in_progress',
    updatedAt: new Date().toISOString()
  });

  const cp = CheckpointManager.getCheckpoint('job_crash_1', 'user-a-123');
  if (!cp || cp.lastCompletedSegmentIndex !== 42) {
    throw new Error("Checkpoint crash recovery failed.");
  }
  console.log("✅ Checkpoint Crash Recovery Test PASSED");
}

runRecoveryTests().catch((e) => {
  console.error("❌ Recovery Test Failed:", e);
  process.exit(1);
});
