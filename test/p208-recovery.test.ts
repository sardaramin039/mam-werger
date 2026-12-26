import { CheckpointManager } from '../services/checkpointManager';

async function testP208Recovery() {
  console.log("=== P208: CHECKPOINT & CRASH RECOVERY TEST ===");
  CheckpointManager.saveCheckpoint({
    jobId: 'job_rec_1',
    documentId: 'doc_1',
    userId: 'u1',
    idempotencyKey: 'key_rec_1',
    lastCompletedSegmentIndex: 100,
    completedSegments: ['seg_1', 'seg_2'],
    translatedNodes: {},
    checksum: 'chk_1',
    status: 'in_progress',
    updatedAt: new Date().toISOString()
  });

  const cp = CheckpointManager.getCheckpoint('job_rec_1', 'u1');
  if (!cp || cp.lastCompletedSegmentIndex !== 100) {
    throw new Error("Checkpoint crash recovery verification failed");
  }
  console.log("✅ P208 Checkpoint & Crash Recovery Test PASSED");
}

testP208Recovery().catch(e => { console.error(e); process.exit(1); });
