import { adminDb } from '../firebaseAdmin';
import {
  jobManager,
  JobForbiddenError,
  JobNotFoundError,
  JobTransitionAction,
  JobTransitionError,
  TranslationJob,
} from '../../services/jobManager';
import {
  CheckpointManager,
  TranslationCheckpointData,
} from '../../services/checkpointManager';

export type JobsStoreMode = 'firestore' | 'file';

const SERVER_JOBS_COLLECTION = 'server_jobs';
const CHECKPOINTS_COLLECTION = 'translation_checkpoints';

function resolveDefaultStoreMode(): JobsStoreMode {
  const configured = process.env.JOBS_STORE?.trim().toLowerCase();
  if (configured === 'firestore' || configured === 'file') {
    return configured;
  }
  return process.env.NODE_ENV === 'production' ? 'firestore' : 'file';
}

function stripUndefined<T extends Record<string, any>>(obj: T): T {
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean as T;
}

function isFirestoreCredentialOrAvailabilityError(err: any): boolean {
  const code = err?.code;
  const msg = String(err?.message || '').toLowerCase();
  if (code === 7 || code === 14 || code === 16 || code === 'PERMISSION_DENIED' || code === 'UNAVAILABLE' || code === 'UNAUTHENTICATED') {
    return true;
  }
  return (
    msg.includes('could not load the default credentials') ||
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('unauthenticated') ||
    msg.includes('metadata server') ||
    msg.includes('unable to detect a project id') ||
    msg.includes('failed to fetch') ||
    msg.includes('default credentials')
  );
}

export class JobsRepository {
  private mode: JobsStoreMode;
  private fallbackWarned = false;

  constructor(modeOverride?: JobsStoreMode) {
    this.mode = modeOverride ?? resolveDefaultStoreMode();
  }

  public getMode(): JobsStoreMode {
    return this.mode;
  }

  private async runWithFallback<T>(
    firestoreOp: () => Promise<T>,
    fileOp: () => T | Promise<T>
  ): Promise<T> {
    if (this.mode === 'file') {
      return await fileOp();
    }

    try {
      return await firestoreOp();
    } catch (err: any) {
      if (
        err instanceof JobNotFoundError ||
        err instanceof JobForbiddenError ||
        err instanceof JobTransitionError
      ) {
        throw err;
      }

      if (isFirestoreCredentialOrAvailabilityError(err)) {
        if (process.env.NODE_ENV === 'production') {
          console.error(
            '[JobsRepository] Firestore failed in production; refusing silent fallback to ephemeral local disk:',
            err?.message || err
          );
          throw err;
        }
        if (!this.fallbackWarned) {
          this.fallbackWarned = true;
          console.warn(
            '[JobsRepository] Firestore unavailable or lacking credentials; falling back to local file-backed jobManager:',
            err?.message || err
          );
        }
        this.mode = 'file';
        return await fileOp();
      }

      throw err;
    }
  }

  async createJob(
    params: Omit<TranslationJob, 'id' | 'status' | 'progress' | 'attempts' | 'createdAt'>
  ): Promise<TranslationJob> {
    return this.runWithFallback(
      async () => {
        const id = `job_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const job: TranslationJob = stripUndefined({
          ...params,
          id,
          status: 'queued',
          progress: 0,
          attempts: 0,
          createdAt: new Date().toISOString(),
          maxAttempts: params.maxAttempts || 3,
        });
        await adminDb.collection(SERVER_JOBS_COLLECTION).doc(id).set(job);
        return job;
      },
      () => jobManager.createJob(params)
    );
  }

  async getJob(id: string, userId: string): Promise<TranslationJob | null> {
    return this.runWithFallback(
      async () => {
        const snap = await adminDb.collection(SERVER_JOBS_COLLECTION).doc(id).get();
        if (!snap.exists) return null;
        const job = snap.data() as TranslationJob;
        if (job.userId !== userId) {
          throw new JobForbiddenError();
        }
        return job;
      },
      () => jobManager.getJob(id, userId)
    );
  }

  async listUserJobs(userId: string): Promise<TranslationJob[]> {
    return this.runWithFallback(
      async () => {
        const snap = await adminDb
          .collection(SERVER_JOBS_COLLECTION)
          .where('userId', '==', userId)
          .get();
        return snap.docs.map((doc) => doc.data() as TranslationJob);
      },
      () => jobManager.listUserJobs(userId)
    );
  }

  async transitionJob(
    id: string,
    userId: string,
    action: JobTransitionAction
  ): Promise<TranslationJob> {
    return this.runWithFallback(
      async () => {
        const docRef = adminDb.collection(SERVER_JOBS_COLLECTION).doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          throw new JobNotFoundError(id);
        }

        const job = { ...(snap.data() as TranslationJob) };
        if (job.userId !== userId) {
          throw new JobForbiddenError();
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
            delete job.errorCode;
            delete job.errorMessage;
            delete job.cancelledAt;
            break;
          }
        }

        const cleanJob = stripUndefined(job);
        await docRef.set(cleanJob);
        return cleanJob;
      },
      () => jobManager.transitionJob(id, userId, action)
    );
  }

  async updateProgress(
    id: string,
    userId: string,
    progress: number,
    metadata?: Record<string, any>
  ): Promise<TranslationJob> {
    return this.runWithFallback(
      async () => {
        const docRef = adminDb.collection(SERVER_JOBS_COLLECTION).doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          throw new JobNotFoundError(id);
        }

        const job = { ...(snap.data() as TranslationJob) };
        if (job.userId !== userId) {
          throw new JobForbiddenError();
        }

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

        const cleanJob = stripUndefined(job);
        await docRef.set(cleanJob);
        return cleanJob;
      },
      () => jobManager.updateProgress(id, userId, progress, metadata)
    );
  }

  async completeJob(
    id: string,
    userId: string,
    result: any
  ): Promise<TranslationJob> {
    return this.runWithFallback(
      async () => {
        const docRef = adminDb.collection(SERVER_JOBS_COLLECTION).doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          throw new JobNotFoundError(id);
        }

        const job = { ...(snap.data() as TranslationJob) };
        if (job.userId !== userId) {
          throw new JobForbiddenError();
        }

        job.status = 'completed';
        job.progress = 100;
        job.completedAt = new Date().toISOString();
        job.result = result;

        const cleanJob = stripUndefined(job);
        await docRef.set(cleanJob);
        return cleanJob;
      },
      () => jobManager.completeJob(id, userId, result)
    );
  }

  async failJob(
    id: string,
    userId: string,
    errorCode: string,
    errorMessage: string
  ): Promise<TranslationJob> {
    return this.runWithFallback(
      async () => {
        const docRef = adminDb.collection(SERVER_JOBS_COLLECTION).doc(id);
        const snap = await docRef.get();
        if (!snap.exists) {
          throw new JobNotFoundError(id);
        }

        const job = { ...(snap.data() as TranslationJob) };
        if (job.userId !== userId) {
          throw new JobForbiddenError();
        }

        job.attempts += 1;
        job.status = job.attempts < job.maxAttempts ? 'queued' : 'failed';
        job.errorCode = errorCode;
        job.errorMessage = errorMessage;

        const cleanJob = stripUndefined(job);
        await docRef.set(cleanJob);
        return cleanJob;
      },
      () => jobManager.failJob(id, userId, errorCode, errorMessage)
    );
  }

  async saveCheckpoint(checkpoint: TranslationCheckpointData): Promise<void> {
    return this.runWithFallback(
      async () => {
        const normalized: TranslationCheckpointData = stripUndefined({
          ...checkpoint,
          completedSegments: [...new Set(checkpoint.completedSegments)],
          updatedAt: new Date().toISOString(),
        });
        await adminDb
          .collection(CHECKPOINTS_COLLECTION)
          .doc(checkpoint.jobId)
          .set(normalized);
      },
      () => CheckpointManager.saveCheckpoint(checkpoint)
    );
  }

  async getCheckpoint(
    jobId: string,
    userId: string
  ): Promise<TranslationCheckpointData | null> {
    return this.runWithFallback(
      async () => {
        const snap = await adminDb
          .collection(CHECKPOINTS_COLLECTION)
          .doc(jobId)
          .get();
        if (!snap.exists) return null;
        const checkpoint = snap.data() as TranslationCheckpointData;
        if (checkpoint.userId !== userId) {
          throw new JobForbiddenError();
        }
        return { ...checkpoint };
      },
      () => CheckpointManager.getCheckpoint(jobId, userId)
    );
  }
}

export const jobsRepository = new JobsRepository();

export {
  JobForbiddenError,
  JobNotFoundError,
  JobTransitionError,
};
export type { JobTransitionAction, TranslationJob };
