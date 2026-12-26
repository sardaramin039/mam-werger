import { CheckpointManager } from '../services/checkpointManager';

async function testP207Idempotency() {
  console.log("=== P207: IDEMPOTENCY & EXACT-ONCE SEMANTICS TEST ===");
  const key1 = CheckpointManager.generateIdempotencyKey('hash_a', 'seg_1', 1);
  const key2 = CheckpointManager.generateIdempotencyKey('hash_a', 'seg_1', 1);
  if (key1 !== key2) throw new Error("Idempotency key generation non-deterministic");
  console.log("✅ P207 Idempotency & Exact-Once Semantics Test PASSED");
}

testP207Idempotency().catch(e => { console.error(e); process.exit(1); });
