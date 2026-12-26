// Phase 101+: Backpressure Manager for Concurrent Ingestion and Queue Control

export class BackpressureManager {
  private isPaused = false;
  private activeJobsCount = 0;
  private maxConcurrentJobs = 5;

  static instance = new BackpressureManager();

  static getSystemStatus() {
    return {
      isPaused: this.instance.isPaused,
      activeWorkerCount: this.instance.activeJobsCount,
      maxConcurrentWorkers: this.instance.maxConcurrentJobs
    };
  }

  static registerWorkerStart(): void {
    this.instance.jobStarted();
  }

  static registerWorkerEnd(): void {
    this.instance.jobFinished();
  }

  canAcceptJob(): boolean {
    return !this.isPaused && this.activeJobsCount < this.maxConcurrentJobs;
  }

  jobStarted(): void {
    this.activeJobsCount++;
  }

  jobFinished(): void {
    this.activeJobsCount = Math.max(0, this.activeJobsCount - 1);
    if (this.isPaused && this.activeJobsCount === 0) {
      this.isPaused = false;
      console.log("[BackpressureManager] Pressure relieved. Resuming job queue ingestion.");
    }
  }

  triggerPause(): void {
    this.isPaused = true;
    console.warn("[BackpressureManager] Queue backpressure triggered! Pausing ingestion.");
  }

  getStatus() {
    return {
      isPaused: this.isPaused,
      activeJobsCount: this.activeJobsCount,
      maxConcurrentJobs: this.maxConcurrentJobs
    };
  }
}
