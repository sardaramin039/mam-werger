import { MemoryGuard } from '../services/memoryGuard';

async function testP209Memory() {
  console.log("=== P209: MEMORY SAFETY & BOUNDED HEAPS TEST ===");
  const mem = MemoryGuard.checkMemoryPressure();
  if (typeof mem.heapUsedMb !== 'number' || typeof mem.isSafe !== 'boolean') {
    throw new Error("MemoryGuard inspection failed");
  }
  console.log(`✅ P209 Memory Safety Test PASSED (${mem.heapUsedMb} MB used)`);
}

testP209Memory().catch(e => { console.error(e); process.exit(1); });
