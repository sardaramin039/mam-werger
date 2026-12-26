// Phase 62: Background Job & Queue Engine
// Manages asynchronous long-running document/translation processing jobs with atomic disk persistence.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export interface TranslationJob {
  id: string;
  userId: string;
  projectId?: string;
  documentId?: string;
  type: 'TRANSLATION' | 'PDF' | 'OCR' | 'DOCX' | 'AUDIO' | 'VIDEO' | 'SUBTITLE' | 'YOUTUBE' | 'EXPORT';
  status: 'queued' | 'processing' | 'paused' | 'completed' | 'failed' | 'cancelled';
  pipelineState?: 'ingestion' | 'structure_detection' | 'chunking' | 'translation' | 'context_verification' | 'citation_numeric_verification' | 'qa' | 'repair' | 'global_qa' | 'export';
  priority: 'low' | 'normal' | 'high' | 'urgent';
  progress: number; // 0 to 100
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  errorCode?: string;
  errorMessage?: string;
  metadata?: Record<string, any>;
  result?: any;
}

export type JobTransitionAction = 'pause' | 'resume' | 'cancel' | 'retry';

export class JobNotFoundError extends Error {
  public readonly statusCode = 404;
  constructor(id: string) {
    super(`Job not found: ${id}`);
    this.name = 'JobNotFoundError';
  }
}

export class JobForbiddenError extends Error {
  public readonly statusCode = 403;
  constructor() {
    super('Forbidden: Access denied to job.');
    this.name = 'JobForbiddenError';
  }
}

export class JobTransitionError extends Error {
  public readonly statusCode = 409;
  public readonly currentStatus: TranslationJob['status'];
  public readonly action: JobTransitionAction;

  constructor(currentStatus: TranslationJob['status'], action: JobTransitionAction) {
    super(`Invalid job transition: cannot '${action}' job in '${currentStatus}' state.`);
    this.name = 'JobTransitionError';
    this.currentStatus = currentStatus;
    this.action = action;
  }
}

const MAX_JOBS = 2000;
const TERMINAL_STATUSES = new Set<TranslationJob['status']>(['completed', 'cancelled', 'failed']);

function getJobsDir(): string {
  return process.env.JOBS_DATA_DIR || join(process.cwd(), '.data');
}

function getJobsFile(): string {
  return join(getJobsDir(), 'jobs.json');
}

function loadJobsFromDisk(): Map<string, TranslationJob> {
  const filePath = getJobsFile();
  try {
    if (!existsSync(filePath)) {
      return new Map();
    }
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const map = new Map<string, TranslationJob>();

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item.id === 'string' && typeof item.userId === 'string') {
          map.set(item.id, item as TranslationJob);
        }
      }
      return map;
    }

    if (parsed && typeof parsed === 'object') {
      for (const [id, item] of Object.entries(parsed)) {
        if (item && typeof item === 'object' && typeof (item as any).userId === 'string') {
          map.set(id, item as TranslationJob);
        }
      }
      return map;
    }

    console.warn('[JobManager] Invalid jobs.json structure; starting with empty job store.');
    return new Map();
  } catch (err: any) {
    console.warn('[JobManager] Failed to load jobs.json; falling back to empty store:', err?.message || err);
    return new Map();
  }
}

function persistJobsToDisk(jobs: Map<string, TranslationJob>): void {
  const dir = getJobsDir();
  const filePath = getJobsFile();
  mkdirSync(dir, { recursive: true });

  const temporaryFile = `${filePath}.tmp`;
  const payload = Object.fromEntries(jobs.entries());
  writeFileSync(temporaryFile, JSON.stringify(payload, null, 2), 'utf8');
  renameSync(temporaryFile, filePath);
}

class JobQueueManager {
  private jobs: Map<string, TranslationJob> = loadJobsFromDisk();

  private enforceBoundedCap(): void {
    if (this.jobs.size <= MAX_JOBS) return;

    const entries = Array.from(this.jobs.values()).sort((a, b) =>
      String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    );

    // 1. Prune oldest terminal jobs (completed / cancelled / failed) first
    for (const job of entries) {
      if (this.jobs.size <= MAX_JOBS) break;
      if (TERMINAL_STATUSES.has(job.status)) {
        this.jobs.delete(job.id);
      }
    }

    // 2. If still over cap, prune oldest remaining jobs
    if (this.jobs.size > MAX_JOBS) {
      for (const job of entries) {
        if (this.jobs.size <= MAX_JOBS) break;
        this.jobs.delete(job.id);
      }
    }
  }

  private save(): void {
    this.enforceBoundedCap();
    persistJobsToDisk(this.jobs);
  }

  createJob(params: Omit<TranslationJob, 'id' | 'status' | 'progress' | 'attempts' | 'createdAt'>): TranslationJob {
    const id = `job_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const job: TranslationJob = {
      ...params,
      id,
      status: 'queued',
      progress: 0,
      attempts: 0,
      createdAt: new Date().toISOString(),
      maxAttempts: params.maxAttempts || 3,
    };
    this.jobs.set(id, job);
    this.save();
    return job;
  }

  getJob(id: string, userId: string): TranslationJob | null {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (job.userId !== userId) {
      throw new JobForbiddenError();
    }
    return job;
  }

  updateProgress(id: string, userId: string, progress: number, metadata?: Record<string, any>): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) throw new JobNotFoundError(id);

    job.progress = Math.min(100, Math.max(0, progress));
    if (progress > 0 && job.status === 'queued') {
      job.status = 'processing';
      job.startedAt = new Date().toISOString();
    }
    if (progress === 100) {
      job.status = 'completed';
      job.completedAt = new Date().toISOString();
    }
    if (metadata) {
      job.metadata = { ...job.metadata, ...metadata };
    }
    this.jobs.set(id, job);
    this.save();
    return job;
  }

  completeJob(id: string, userId: string, result: any): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) throw new JobNotFoundError(id);

    job.status = 'completed';
    job.progress = 100;
    job.completedAt = new Date().toISOString();
    job.result = result;
    this.jobs.set(id, job);
    this.save();
    return job;
  }

  failJob(id: string, userId: string, errorCode: string, errorMessage: string): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) throw new JobNotFoundError(id);

    job.attempts += 1;
    if (job.attempts < job.maxAttempts) {
      job.status = 'queued';
    } else {
      job.status = 'failed';
    }
    job.errorCode = errorCode;
    job.errorMessage = errorMessage;
    this.jobs.set(id, job);
    this.save();
    return job;
  }

  transitionJob(id: string, userId: string, action: JobTransitionAction): TranslationJob {
    const job = this.getJob(id, userId);
    if (!job) {
      throw new JobNotFoundError(id);
    }

    switch (action) {
      case 'pause': {
        if (job.status !== 'queued' && job.status !== 'processing') {
          throw new JobTransitionError(job.status, action);
        }
        job.status = 'paused';
        break;
      }
      case 'resume': {
        if (job.status !== 'paused') {
          throw new JobTransitionError(job.status, action);
        }
        job.status = 'processing';
        if (!job.startedAt) {
          job.startedAt = new Date().toISOString();
        }
        break;
      }
      case 'cancel': {
        if (job.status !== 'queued' && job.status !== 'processing' && job.status !== 'paused') {
          throw new JobTransitionError(job.status, action);
        }
        job.status = 'cancelled';
        job.cancelledAt = new Date().toISOString();
        break;
      }
      case 'retry': {
        if (job.status !== 'failed' && job.status !== 'cancelled') {
          throw new JobTransitionError(job.status, action);
        }
        job.status = 'queued';
        job.attempts = 0;
        job.errorCode = undefined;
        job.errorMessage = undefined;
        job.cancelledAt = undefined;
        break;
      }
    }

    this.jobs.set(id, job);
    this.save();
    return job;
  }

  cancelJob(id: string, userId: string): TranslationJob {
    return this.transitionJob(id, userId, 'cancel');
  }

  listUserJobs(userId: string): TranslationJob[] {
    return Array.from(this.jobs.values()).filter((j) => j.userId === userId);
  }
}

export const jobManager = new JobQueueManager();
