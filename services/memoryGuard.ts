// Phase 101+: Bounded Memory Guard for 1000+ Page & Multi-Hour Video Processing

export class MemoryGuard {
  private static maxMemoryMb = 512;

  static checkMemoryPressure(): { isHighPressure: boolean; isSafe: boolean; heapUsedMb: number } {
    if (typeof process !== 'undefined' && process.memoryUsage) {
      const heapUsedMb = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
      return {
        isHighPressure: heapUsedMb > this.maxMemoryMb,
        isSafe: heapUsedMb <= this.maxMemoryMb,
        heapUsedMb
      };
    }
    return { isHighPressure: false, isSafe: true, heapUsedMb: 0 };
  }

  static async enforceBoundedQueue<T>(
    items: T[],
    concurrency: number,
    processor: (item: T) => Promise<void>
  ): Promise<void> {
    for (let i = 0; i < items.length; i += concurrency) {
      const batch = items.slice(i, i + concurrency);
      
      const pressure = this.checkMemoryPressure();
      if (pressure.isHighPressure) {
        console.warn(`[MemoryGuard] Memory pressure high (${pressure.heapUsedMb}MB). Cooldown active...`);
        await new Promise((res) => setTimeout(res, 200));
      }

      await Promise.all(batch.map((item) => processor(item)));
    }
  }
}
