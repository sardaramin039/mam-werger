import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs';
import { join } from 'node:path';

export interface TranslationCheckpointData {
  jobId: string;
  documentId: string;
  userId: string;
  idempotencyKey: string;
  lastCompletedSegmentIndex: number;
  completedSegments: string[];
  translatedNodes: Record<string, string>;
  checksum: string;
  status: 'in_progress' | 'paused' | 'completed' | 'failed';
  updatedAt: string;
}

const CHECKPOINT_DIR = process.env.CHECKPOINT_DIR || join(process.cwd(), '.data');
const CHECKPOINT_FILE = join(CHECKPOINT_DIR, 'translation-checkpoints.json');

type CheckpointStore = Record<string, TranslationCheckpointData>;

function loadStore(): CheckpointStore {
  try {
    if (!existsSync(CHECKPOINT_FILE)) return {};
    const raw = readFileSync(CHECKPOINT_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (error) {
    console.error('Checkpoint store could not be loaded:', error);
    return {};
  }
}

function persistStore(store: CheckpointStore): void {
  mkdirSync(CHECKPOINT_DIR, { recursive: true });

  const temporaryFile = `${CHECKPOINT_FILE}.tmp`;
  writeFileSync(temporaryFile, JSON.stringify(store, null, 2), 'utf8');
  renameSync(temporaryFile, CHECKPOINT_FILE);
}

export class CheckpointManager {
  private static checkpoints: CheckpointStore = loadStore();

  static generateIdempotencyKey(
    sourceHash: string,
    segmentId: string,
    translationVersion = 1
  ): string {
    return `${sourceHash}_${segmentId}_v${translationVersion}`;
  }

  static saveCheckpoint(checkpoint: TranslationCheckpointData): void {
    const normalized: TranslationCheckpointData = {
      ...checkpoint,
      completedSegments: [...new Set(checkpoint.completedSegments)],
      updatedAt: new Date().toISOString()
    };

    this.checkpoints[checkpoint.jobId] = normalized;
    persistStore(this.checkpoints);
  }

  static getCheckpoint(
    jobId: string,
    userId: string
  ): TranslationCheckpointData | null {
    const checkpoint = this.checkpoints[jobId];
    if (!checkpoint) return null;

    if (checkpoint.userId !== userId) {
      throw new Error('Forbidden: Security scoping violation for checkpoint.');
    }

    return { ...checkpoint };
  }

  static getCheckpointByIdempotencyKey(
    key: string,
    userId: string
  ): TranslationCheckpointData | null {
    const checkpoint = Object.values(this.checkpoints).find(
      (item) => item.idempotencyKey === key && item.userId === userId
    );

    return checkpoint ? { ...checkpoint } : null;
  }

  static markCompleted(jobId: string, userId: string): TranslationCheckpointData {
    const checkpoint = this.getCheckpoint(jobId, userId);
    if (!checkpoint) throw new Error('Checkpoint not found.');

    const completed: TranslationCheckpointData = {
      ...checkpoint,
      status: 'completed',
      updatedAt: new Date().toISOString()
    };

    this.checkpoints[jobId] = completed;
    persistStore(this.checkpoints);
    return { ...completed };
  }

  static clearJob(jobId: string, userId: string): void {
    const checkpoint = this.getCheckpoint(jobId, userId);
    if (!checkpoint) return;

    delete this.checkpoints[jobId];
    persistStore(this.checkpoints);
  }

  static clear(): void {
    this.checkpoints = {};
    persistStore(this.checkpoints);
  }
}
