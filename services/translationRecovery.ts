// Phase 15 & 23: Exponential Backoff, Dead Letter Queue & Automatic Segment Repair Engine

export interface FailedSegmentRecord {
  jobId: string;
  segmentId: string;
  sourceText: string;
  attempts: number;
  lastError: string;
  timestamp: string;
}

export class TranslationRecovery {
  private static deadLetterQueue: FailedSegmentRecord[] = [];

  static async retryWithExponentialBackoff<T>(
    operation: () => Promise<T>,
    maxAttempts = 5,
    initialDelayMs = 1000
  ): Promise<T> {
    let lastErr: any;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await operation();
      } catch (err) {
        lastErr = err;
        if (attempt === maxAttempts) break;
        const delay = initialDelayMs * Math.pow(2, attempt - 1);
        await new Promise((res) => setTimeout(res, delay));
      }
    }
    throw lastErr;
  }

  static addToDeadLetterQueue(record: FailedSegmentRecord): void {
    this.deadLetterQueue.push(record);
    console.error(`[DeadLetterQueue] Segment ${record.segmentId} moved to DLQ after ${record.attempts} attempts.`);
  }

  static getDeadLetterQueue(): FailedSegmentRecord[] {
    return [...this.deadLetterQueue];
  }

  static autoRepairSegment(sourceText: string, currentText: string, missingItems: string[]): string {
    let repaired = currentText;
    for (const item of missingItems) {
      if (!repaired.includes(item)) {
        repaired += ` ${item}`;
      }
    }
    return repaired;
  }
}
