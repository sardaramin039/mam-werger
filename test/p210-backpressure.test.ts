import { BackpressureManager } from '../services/backpressureManager';

async function testP210Backpressure() {
  console.log("=== P210: BACKPRESSURE & INGESTION CONTROL TEST ===");
  const statusBefore = BackpressureManager.getSystemStatus();
  BackpressureManager.registerWorkerStart();
  const statusActive = BackpressureManager.getSystemStatus();
  BackpressureManager.registerWorkerEnd();
  if (statusActive.activeWorkerCount <= statusBefore.activeWorkerCount) {
    throw new Error("Backpressure worker accounting failed");
  }
  console.log("✅ P210 Backpressure & Ingestion Control Test PASSED");
}

testP210Backpressure().catch(e => { console.error(e); process.exit(1); });
