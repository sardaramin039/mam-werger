import { TranslationJob } from './jobManager';

export type QueuePriority = 'low' | 'normal' | 'high' | 'urgent';

type QueueEntry = {
  jobId: string;
  userId: string;
  priority: QueuePriority;
  enqueuedAt: number;
  availableAt: number;
};

const PRIORITY_WEIGHT: Record<QueuePriority, number> = {
  low: 1,
  normal: 2,
  high: 3,
  urgent: 4
};

export class TranslationQueue {
  private entries: QueueEntry[] = [];
  private claimed = new Set<string>();

  enqueue(job: TranslationJob): void {
    if (this.entries.some((entry) => entry.jobId === job.id) || this.claimed.has(job.id)) {
      return;
    }

    this.entries.push({
      jobId: job.id,
      userId: job.userId,
      priority: job.priority,
      enqueuedAt: Date.now(),
      availableAt: Date.now()
    });
  }

  enqueueDelayed(job: TranslationJob, delayMs: number): void {
    if (this.entries.some((entry) => entry.jobId === job.id) || this.claimed.has(job.id)) {
      return;
    }

    this.entries.push({
      jobId: job.id,
      userId: job.userId,
      priority: job.priority,
      enqueuedAt: Date.now(),
      availableAt: Date.now() + Math.max(0, delayMs)
    });
  }

  dequeueNext(): QueueEntry | null {
    const now = Date.now();
    const available = this.entries.filter((entry) => entry.availableAt <= now);

    if (available.length === 0) return null;

    available.sort((a, b) => {
      const priorityDifference = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
      if (priorityDifference !== 0) return priorityDifference;
      return a.enqueuedAt - b.enqueuedAt;
    });

    const selected = available[0];
    this.entries = this.entries.filter((entry) => entry.jobId !== selected.jobId);
    this.claimed.add(selected.jobId);
    return selected;
  }

  acknowledge(jobId: string): void {
    this.claimed.delete(jobId);
  }

  requeue(job: TranslationJob, delayMs = 0): void {
    this.claimed.delete(job.id);
    this.enqueueDelayed(job, delayMs);
  }

  remove(jobId: string): void {
    this.entries = this.entries.filter((entry) => entry.jobId !== jobId);
    this.claimed.delete(jobId);
  }

  size(): number {
    return this.entries.length;
  }

  isClaimed(jobId: string): boolean {
    return this.claimed.has(jobId);
  }

  clear(): void {
    this.entries = [];
    this.claimed.clear();
  }
}

export const translationQueue = new TranslationQueue();
