import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

let tempDir: string;
let JobsRepositoryClass: typeof import('../server/persistence/jobsRepository').JobsRepository;
let JobForbiddenErrorClass: typeof import('../server/persistence/jobsRepository').JobForbiddenError;
let JobNotFoundErrorClass: typeof import('../server/persistence/jobsRepository').JobNotFoundError;
let JobTransitionErrorClass: typeof import('../server/persistence/jobsRepository').JobTransitionError;

describe('P2: JobsRepository (file fallback & lifecycle enforcement)', () => {
  const originalJobsDir = process.env.JOBS_DATA_DIR;
  const originalCheckpointDir = process.env.CHECKPOINT_DIR;
  const originalJobsStore = process.env.JOBS_STORE;

  beforeAll(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'mam-werger-jobs-repo-'));
    process.env.JOBS_DATA_DIR = tempDir;
    process.env.CHECKPOINT_DIR = tempDir;
    process.env.JOBS_STORE = 'file';

    const mod = await import('../server/persistence/jobsRepository');
    JobsRepositoryClass = mod.JobsRepository;
    JobForbiddenErrorClass = mod.JobForbiddenError;
    JobNotFoundErrorClass = mod.JobNotFoundError;
    JobTransitionErrorClass = mod.JobTransitionError;
  });

  afterAll(() => {
    if (originalJobsDir === undefined) delete process.env.JOBS_DATA_DIR;
    else process.env.JOBS_DATA_DIR = originalJobsDir;

    if (originalCheckpointDir === undefined) delete process.env.CHECKPOINT_DIR;
    else process.env.CHECKPOINT_DIR = originalCheckpointDir;

    if (originalJobsStore === undefined) delete process.env.JOBS_STORE;
    else process.env.JOBS_STORE = originalJobsStore;

    rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates, fetches, and lists jobs scoped per userId', async () => {
    const repo = new JobsRepositoryClass('file');
    expect(repo.getMode()).toBe('file');

    const jobA = await repo.createJob({
      userId: 'user_a',
      type: 'DOCX',
      priority: 'high',
      maxAttempts: 3,
      metadata: { title: 'Book A' },
    });
    const jobB = await repo.createJob({
      userId: 'user_b',
      type: 'VIDEO',
      priority: 'normal',
      maxAttempts: 3,
      metadata: { title: 'Lecture B' },
    });

    expect(jobA.status).toBe('queued');
    expect(jobA.progress).toBe(0);

    const fetchedA = await repo.getJob(jobA.id, 'user_a');
    expect(fetchedA?.metadata?.title).toBe('Book A');

    const userAJobs = await repo.listUserJobs('user_a');
    expect(userAJobs.some((j) => j.id === jobA.id)).toBe(true);
    expect(userAJobs.some((j) => j.id === jobB.id)).toBe(false);
  });

  it('enforces cross-user JobForbiddenError on read and transitions', async () => {
    const repo = new JobsRepositoryClass('file');
    const job = await repo.createJob({
      userId: 'owner_user',
      type: 'TRANSLATION',
      priority: 'normal',
      maxAttempts: 3,
    });

    await expect(repo.getJob(job.id, 'other_user')).rejects.toBeInstanceOf(JobForbiddenErrorClass);
    await expect(repo.transitionJob(job.id, 'other_user', 'pause')).rejects.toBeInstanceOf(
      JobForbiddenErrorClass
    );
    await expect(repo.getJob('nonexistent_job_id', 'owner_user')).resolves.toBeNull();
    await expect(repo.transitionJob('nonexistent_job_id', 'owner_user', 'pause')).rejects.toBeInstanceOf(
      JobNotFoundErrorClass
    );
  });

  it('supports valid pause -> resume -> cancel -> retry lifecycle and rejects invalid transitions with JobTransitionError (409)', async () => {
    const repo = new JobsRepositoryClass('file');
    const job = await repo.createJob({
      userId: 'lifecycle_user',
      type: 'PDF',
      priority: 'high',
      maxAttempts: 3,
    });

    // Cannot resume or retry a queued job
    await expect(repo.transitionJob(job.id, 'lifecycle_user', 'resume')).rejects.toBeInstanceOf(
      JobTransitionErrorClass
    );
    await expect(repo.transitionJob(job.id, 'lifecycle_user', 'retry')).rejects.toBeInstanceOf(
      JobTransitionErrorClass
    );

    // Pause queued job
    const paused = await repo.transitionJob(job.id, 'lifecycle_user', 'pause');
    expect(paused.status).toBe('paused');

    // Cannot pause an already paused job
    try {
      await repo.transitionJob(job.id, 'lifecycle_user', 'pause');
      expect.unreachable('Expected JobTransitionError when pausing a paused job');
    } catch (err: any) {
      expect(err).toBeInstanceOf(JobTransitionErrorClass);
      expect(err.statusCode).toBe(409);
      expect(err.currentStatus).toBe('paused');
      expect(err.action).toBe('pause');
    }

    // Resume paused job -> processing
    const resumed = await repo.transitionJob(job.id, 'lifecycle_user', 'resume');
    expect(resumed.status).toBe('processing');
    expect(resumed.startedAt).toBeTruthy();

    // Cancel processing job -> cancelled
    const cancelled = await repo.transitionJob(job.id, 'lifecycle_user', 'cancel');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelledAt).toBeTruthy();

    // Retry cancelled job -> queued
    const retried = await repo.transitionJob(job.id, 'lifecycle_user', 'retry');
    expect(retried.status).toBe('queued');
    expect(retried.attempts).toBe(0);
    expect(retried.cancelledAt).toBeUndefined();

    // Complete job -> cannot cancel completed job
    const completed = await repo.completeJob(job.id, 'lifecycle_user', { ok: true });
    expect(completed.status).toBe('completed');
    expect(completed.progress).toBe(100);

    await expect(repo.transitionJob(job.id, 'lifecycle_user', 'cancel')).rejects.toBeInstanceOf(
      JobTransitionErrorClass
    );
  });

  it('persists progress updates, failures, and user-scoped checkpoints', async () => {
    const repo = new JobsRepositoryClass('file');
    const job = await repo.createJob({
      userId: 'cp_user',
      type: 'DOCX',
      priority: 'normal',
      maxAttempts: 2,
    });

    const progressed = await repo.updateProgress(job.id, 'cp_user', 42, { stage: 'translation' });
    expect(progressed.status).toBe('processing');
    expect(progressed.progress).toBe(42);
    expect(progressed.metadata?.stage).toBe('translation');

    const fail1 = await repo.failJob(job.id, 'cp_user', 'E_TMP', 'Transient failure');
    expect(fail1.status).toBe('queued');
    expect(fail1.attempts).toBe(1);

    const fail2 = await repo.failJob(job.id, 'cp_user', 'E_PERM', 'Permanent failure');
    expect(fail2.status).toBe('failed');
    expect(fail2.attempts).toBe(2);

    await repo.saveCheckpoint({
      jobId: job.id,
      documentId: 'doc_1',
      userId: 'cp_user',
      idempotencyKey: 'hash_seg_v1',
      lastCompletedSegmentIndex: 3,
      completedSegments: ['seg_1', 'seg_2', 'seg_3'],
      translatedNodes: { seg_1: 'دەقی یەکەم' },
      checksum: 'abc123',
      status: 'in_progress',
      updatedAt: new Date().toISOString(),
    });

    const loaded = await repo.getCheckpoint(job.id, 'cp_user');
    expect(loaded?.completedSegments).toEqual(['seg_1', 'seg_2', 'seg_3']);
    await expect(repo.getCheckpoint(job.id, 'intruder')).rejects.toThrow(/Forbidden/i);
  });

  it('fails loudly in production instead of silently falling back to file mode', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const { adminDb } = await import('../server/firebaseAdmin');
    const unavailableErr = Object.assign(
      new Error('Could not load the default credentials.'),
      { code: 14 }
    );
    const collectionSpy = vi.spyOn(adminDb, 'collection').mockImplementation(() => {
      throw unavailableErr;
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      process.env.NODE_ENV = 'production';
      const repo = new JobsRepositoryClass('firestore');
      await expect(repo.getJob('any_job_id', 'prod_user')).rejects.toThrow(
        /Could not load the default credentials/i
      );
      expect(repo.getMode()).toBe('firestore');
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('refusing silent fallback'),
        expect.anything()
      );
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      collectionSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
