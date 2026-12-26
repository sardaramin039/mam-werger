// Phase 14, 28, 29: Production Translation Job Manager & Progress Engine
import { TranslationJob } from './jobManager';

export class TranslationJobManager {
  private static jobs: Map<string, TranslationJob> = new Map();

  static createLongFormJob(params: {
    userId: string;
    documentId: string;
    type: 'TRANSLATION' | 'PDF' | 'OCR' | 'DOCX' | 'AUDIO' | 'VIDEO' | 'SUBTITLE' | 'YOUTUBE' | 'EXPORT';
    totalSegments: number;
    metadata?: Record<string, any>;
  }): TranslationJob {
    const id = `job_lf_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const job: TranslationJob = {
      id,
      userId: params.userId,
      documentId: params.documentId,
      type: params.type,
      status: 'queued',
      priority: 'normal',
      progress: 0,
      attempts: 0,
      maxAttempts: 3,
      createdAt: new Date().toISOString(),
      metadata: {
        totalSegments: params.totalSegments,
        completedSegments: 0,
        failedSegments: 0,
        retryingSegments: 0,
        ...params.metadata
      }
    };
    this.jobs.set(id, job);
    return job;
  }

  static getJob(id: string, userId: string): TranslationJob | null {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (job.userId !== userId) {
      throw new Error("Forbidden: Access denied to translation job.");
    }
    return job;
  }

  static updateJobProgress(id: string, userId: string, completedSegments: number, totalSegments: number): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) throw new Error("Job not found.");

    const progress = Math.min(100, Math.round((completedSegments / Math.max(1, totalSegments)) * 100));
    job.progress = progress;
    if (job.status === 'queued') job.status = 'processing';
    if (progress === 100) job.status = 'completed';

    job.metadata = {
      ...job.metadata,
      completedSegments,
      totalSegments
    };

    this.jobs.set(id, job);
    return job;
  }

  static pauseJob(id: string, userId: string): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) throw new Error("Job not found.");
    job.status = 'paused';
    this.jobs.set(id, job);
    return job;
  }

  static resumeJob(id: string, userId: string): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) throw new Error("Job not found.");
    job.status = 'processing';
    this.jobs.set(id, job);
    return job;
  }

  static cancelJob(id: string, userId: string): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) throw new Error("Job not found.");
    job.status = 'cancelled';
    this.jobs.set(id, job);
    return job;
  }
}
