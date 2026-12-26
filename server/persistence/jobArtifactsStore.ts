import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { adminDb } from "../firebaseAdmin";
import type { JobsStoreMode } from "./jobsRepository";

export interface QueueRef {
  jobId: string;
  userId: string;
}

interface FirestoreQueueDoc extends QueueRef {
  status: "queued" | "leased";
  enqueuedAt: string;
  leaseOwner?: string | null;
  leaseExpiresAtMs?: number;
}

const SAFE_JOB_ID_REGEX = /^[a-zA-Z0-9_-]{4,120}$/;
const MAX_CHUNK_BYTES = 700_000; // Safely below Firestore's 1 MiB document size limit
const DEFAULT_LEASE_MS = 5 * 60 * 1000; // 5 minutes per active claim

const WORKER_QUEUE_COLLECTION = "server_worker_queue";
const JOB_SOURCES_COLLECTION = "server_job_sources";
const JOB_OUTPUTS_COLLECTION = "server_job_outputs";

function resolveDefaultStoreMode(): JobsStoreMode {
  const configured = process.env.JOBS_STORE?.trim().toLowerCase();
  if (configured === "firestore" || configured === "file") {
    return configured;
  }
  return process.env.NODE_ENV === "production" ? "firestore" : "file";
}

function isFirestoreCredentialOrAvailabilityError(err: any): boolean {
  const code = err?.code;
  const msg = String(err?.message || "").toLowerCase();
  if (
    code === 7 ||
    code === 14 ||
    code === 16 ||
    code === "PERMISSION_DENIED" ||
    code === "UNAVAILABLE" ||
    code === "UNAUTHENTICATED"
  ) {
    return true;
  }
  return (
    msg.includes("could not load the default credentials") ||
    msg.includes("permission_denied") ||
    msg.includes("permission denied") ||
    msg.includes("unauthenticated") ||
    msg.includes("metadata server") ||
    msg.includes("unable to detect a project id") ||
    msg.includes("failed to fetch") ||
    msg.includes("default credentials")
  );
}

export function getJobDataDir(): string {
  return path.resolve(process.env.JOBS_DATA_DIR || path.join(process.cwd(), ".data"));
}

export function getSourcesDir(): string {
  return path.join(getJobDataDir(), "job-sources");
}

export function getWorkerQueueFile(): string {
  return path.join(getJobDataDir(), "worker-queue.json");
}

export function sanitizeJobIdForPath(jobId: string): string {
  const cleaned = String(jobId || "").trim();
  if (!SAFE_JOB_ID_REGEX.test(cleaned)) {
    throw new Error("Invalid job identifier.");
  }
  return cleaned;
}

export function resolveArtifactFilePath(jobId: string, ext: ".txt" | ".out.txt"): string {
  const safeId = sanitizeJobIdForPath(jobId);
  const baseDir = path.resolve(getSourcesDir());
  const resolved = path.resolve(baseDir, `${safeId}${ext}`);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error("Path traversal blocked for job artifact file.");
  }
  return resolved;
}

/**
 * Splits a UTF-8 string into bounded chunks without corrupting multi-byte characters.
 */
export function splitUtf8IntoChunks(text: string, maxBytes = MAX_CHUNK_BYTES): string[] {
  if (!text) return [""];
  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(text.length, start + Math.floor(maxBytes / 2));
    // Expand optimistically while UTF-8 byte length remains under maxBytes
    if (end < text.length) {
      let step = Math.floor(maxBytes / 4);
      while (step > 0 && end < text.length) {
        const candidate = Math.min(text.length, end + step);
        if (Buffer.byteLength(text.slice(start, candidate), "utf8") <= maxBytes) {
          end = candidate;
        }
        step = Math.floor(step / 2);
      }
    }
    // Avoid splitting surrogate pairs
    if (end < text.length) {
      const code = text.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) {
        end -= 1;
      }
    }
    // Fallback safety for unusually wide characters
    if (end <= start) {
      end = Math.min(text.length, start + 1);
    }
    while (end > start + 1 && Buffer.byteLength(text.slice(start, end), "utf8") > maxBytes) {
      end = Math.max(start + 1, Math.floor((start + end) / 2));
    }

    chunks.push(text.slice(start, end));
    start = end;
  }

  return chunks;
}

export class JobArtifactsStore {
  private mode: JobsStoreMode;
  private workerId: string;
  private fallbackWarned = false;

  constructor(modeOverride?: JobsStoreMode, workerId?: string) {
    this.mode = modeOverride ?? resolveDefaultStoreMode();
    this.workerId = workerId || `worker_${process.pid}_${randomUUID().slice(0, 8)}`;
  }

  public getMode(): JobsStoreMode {
    return this.mode;
  }

  public getWorkerId(): string {
    return this.workerId;
  }

  private async runWithFallback<T>(
    firestoreOp: () => Promise<T>,
    fileOp: () => T | Promise<T>
  ): Promise<T> {
    if (this.mode === "file") {
      return await fileOp();
    }

    try {
      return await firestoreOp();
    } catch (err: any) {
      if (isFirestoreCredentialOrAvailabilityError(err)) {
        if (process.env.NODE_ENV === "production") {
          console.error(
            "[JobArtifactsStore] Firestore failed in production; refusing silent fallback to ephemeral local disk:",
            err?.message || err
          );
          throw err;
        }
        if (!this.fallbackWarned) {
          this.fallbackWarned = true;
          console.warn(
            "[JobArtifactsStore] Firestore unavailable or lacking credentials; falling back to local .data/ files:",
            err?.message || err
          );
        }
        this.mode = "file";
        return await fileOp();
      }
      throw err;
    }
  }

  // ---------- Artifact persistence (chunked Firestore or atomic local files) ----------

  private async writeChunkedArtifact(
    collectionName: string,
    jobId: string,
    content: string
  ): Promise<string> {
    const safeId = sanitizeJobIdForPath(jobId);
    const sha256 = createHash("sha256").update(content, "utf8").digest("hex");
    const chunks = splitUtf8IntoChunks(content, MAX_CHUNK_BYTES);
    const parentRef = adminDb.collection(collectionName).doc(safeId);

    // Delete any stale trailing parts if overwriting with fewer chunks
    const existingSnap = await parentRef.get();
    const prevCount = existingSnap.exists ? Number(existingSnap.data()?.chunkCount || 0) : 0;

    for (let i = 0; i < chunks.length; i++) {
      await parentRef.collection("parts").doc(String(i)).set({
        index: i,
        content: chunks[i],
        updatedAt: new Date().toISOString(),
      });
    }

    await parentRef.set({
      jobId: safeId,
      sha256,
      chunkCount: chunks.length,
      totalChars: content.length,
      totalBytes: Buffer.byteLength(content, "utf8"),
      updatedAt: new Date().toISOString(),
    });

    for (let i = chunks.length; i < prevCount; i++) {
      await parentRef.collection("parts").doc(String(i)).delete().catch(() => {});
    }

    return sha256;
  }

  private async readChunkedArtifact(
    collectionName: string,
    jobId: string
  ): Promise<string | null> {
    const safeId = sanitizeJobIdForPath(jobId);
    const parentRef = adminDb.collection(collectionName).doc(safeId);
    const parentSnap = await parentRef.get();
    if (!parentSnap.exists) return null;

    const chunkCount = Number(parentSnap.data()?.chunkCount || 0);
    if (!Number.isFinite(chunkCount) || chunkCount <= 0) return "";

    const parts: string[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const partSnap = await parentRef.collection("parts").doc(String(i)).get();
      if (!partSnap.exists) {
        throw new Error(`Missing artifact chunk ${i} for job ${safeId} in ${collectionName}.`);
      }
      parts.push(String(partSnap.data()?.content || ""));
    }
    return parts.join("");
  }

  private async deleteChunkedArtifact(collectionName: string, jobId: string): Promise<void> {
    const safeId = sanitizeJobIdForPath(jobId);
    const parentRef = adminDb.collection(collectionName).doc(safeId);
    const parentSnap = await parentRef.get();
    if (!parentSnap.exists) return;

    const chunkCount = Number(parentSnap.data()?.chunkCount || 0);
    for (let i = 0; i < chunkCount; i++) {
      await parentRef.collection("parts").doc(String(i)).delete().catch(() => {});
    }
    await parentRef.delete();
  }

  public saveSourceTextSync(jobId: string, content: string): string {
    const baseDir = path.resolve(getSourcesDir());
    mkdirSync(baseDir, { recursive: true });
    const filePath = resolveArtifactFilePath(jobId, ".txt");
    const tmpPath = `${filePath}.tmp`;
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, filePath);
    return createHash("sha256").update(content, "utf8").digest("hex");
  }

  public loadSourceTextSync(jobId: string): string | null {
    const filePath = resolveArtifactFilePath(jobId, ".txt");
    if (!existsSync(filePath)) return null;
    return readFileSync(filePath, "utf8");
  }

  public deleteSourceTextSync(jobId: string): void {
    try {
      const filePath = resolveArtifactFilePath(jobId, ".txt");
      if (existsSync(filePath)) unlinkSync(filePath);
    } catch {
      // Ignore cleanup errors
    }
  }

  public saveOutputTextSync(jobId: string, content: string): string {
    const baseDir = path.resolve(getSourcesDir());
    mkdirSync(baseDir, { recursive: true });
    const filePath = resolveArtifactFilePath(jobId, ".out.txt");
    const tmpPath = `${filePath}.tmp`;
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, filePath);
    return createHash("sha256").update(content, "utf8").digest("hex");
  }

  public loadOutputTextSync(jobId: string): string | null {
    const filePath = resolveArtifactFilePath(jobId, ".out.txt");
    if (!existsSync(filePath)) return null;
    return readFileSync(filePath, "utf8");
  }

  public async saveSourceText(jobId: string, content: string): Promise<string> {
    return this.runWithFallback(
      () => this.writeChunkedArtifact(JOB_SOURCES_COLLECTION, jobId, content),
      () => this.saveSourceTextSync(jobId, content)
    );
  }

  public async loadSourceText(jobId: string): Promise<string | null> {
    return this.runWithFallback(
      () => this.readChunkedArtifact(JOB_SOURCES_COLLECTION, jobId),
      () => this.loadSourceTextSync(jobId)
    );
  }

  public async deleteSourceText(jobId: string): Promise<void> {
    return this.runWithFallback(
      () => this.deleteChunkedArtifact(JOB_SOURCES_COLLECTION, jobId),
      () => this.deleteSourceTextSync(jobId)
    );
  }

  public async saveOutputText(jobId: string, content: string): Promise<string> {
    return this.runWithFallback(
      () => this.writeChunkedArtifact(JOB_OUTPUTS_COLLECTION, jobId, content),
      () => this.saveOutputTextSync(jobId, content)
    );
  }

  public async loadOutputText(jobId: string): Promise<string | null> {
    return this.runWithFallback(
      () => this.readChunkedArtifact(JOB_OUTPUTS_COLLECTION, jobId),
      () => this.loadOutputTextSync(jobId)
    );
  }

  // ---------- Durable queue with transactional lease claiming in Firestore ----------

  public loadLocalQueue(): QueueRef[] {
    try {
      const file = getWorkerQueueFile();
      if (!existsSync(file)) return [];
      const raw = JSON.parse(readFileSync(file, "utf8"));
      if (!Array.isArray(raw)) return [];
      return raw.filter(
        (item): item is QueueRef =>
          item &&
          typeof item.jobId === "string" &&
          typeof item.userId === "string" &&
          SAFE_JOB_ID_REGEX.test(item.jobId)
      );
    } catch {
      return [];
    }
  }

  public saveLocalQueue(refs: QueueRef[]): void {
    try {
      const dir = getJobDataDir();
      mkdirSync(dir, { recursive: true });
      const file = getWorkerQueueFile();
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(refs, null, 2), "utf8");
      renameSync(tmp, file);
    } catch {
      // Non-fatal in local dev
    }
  }

  public async enqueueDurable(ref: QueueRef): Promise<void> {
    if (!SAFE_JOB_ID_REGEX.test(ref.jobId)) return;
    await this.runWithFallback(
      async () => {
        const docRef = adminDb.collection(WORKER_QUEUE_COLLECTION).doc(ref.jobId);
        const now = new Date().toISOString();
        const entry: FirestoreQueueDoc = {
          jobId: ref.jobId,
          userId: ref.userId,
          status: "queued",
          enqueuedAt: now,
          leaseOwner: null,
          leaseExpiresAtMs: 0,
        };
        await docRef.set(entry, { merge: false });
      },
      () => {
        const current = this.loadLocalQueue();
        if (!current.some((item) => item.jobId === ref.jobId)) {
          current.push(ref);
          this.saveLocalQueue(current);
        }
      }
    );
  }

  public async listRecoverableQueue(): Promise<QueueRef[]> {
    return this.runWithFallback(
      async () => {
        const snap = await adminDb.collection(WORKER_QUEUE_COLLECTION).limit(200).get();
        const nowMs = Date.now();
        const recoverable: QueueRef[] = [];
        for (const doc of snap.docs) {
          const data = doc.data() as Partial<FirestoreQueueDoc>;
          if (typeof data.jobId !== "string" || typeof data.userId !== "string") continue;
          if (!SAFE_JOB_ID_REGEX.test(data.jobId)) continue;
          const leaseExpired = !data.leaseExpiresAtMs || data.leaseExpiresAtMs <= nowMs;
          if (data.status === "queued" || leaseExpired) {
            recoverable.push({ jobId: data.jobId, userId: data.userId });
          }
        }
        return recoverable;
      },
      () => this.loadLocalQueue()
    );
  }

  /**
   * Atomically claims a queue item in Firestore so multiple Cloud Run instances
   * cannot process the same job concurrently. In file mode, returns true directly.
   */
  public async claimLease(jobId: string, leaseMs = DEFAULT_LEASE_MS): Promise<boolean> {
    if (!SAFE_JOB_ID_REGEX.test(jobId)) return false;
    return this.runWithFallback(
      async () => {
        const docRef = adminDb.collection(WORKER_QUEUE_COLLECTION).doc(jobId);
        return adminDb.runTransaction(async (tx) => {
          const snap = await tx.get(docRef);
          if (!snap.exists) return false;
          const data = snap.data() as Partial<FirestoreQueueDoc>;
          const nowMs = Date.now();
          const alreadyLeasedByOther =
            data.status === "leased" &&
            data.leaseOwner &&
            data.leaseOwner !== this.workerId &&
            typeof data.leaseExpiresAtMs === "number" &&
            data.leaseExpiresAtMs > nowMs;
          if (alreadyLeasedByOther) return false;

          tx.update(docRef, {
            status: "leased",
            leaseOwner: this.workerId,
            leaseExpiresAtMs: nowMs + leaseMs,
          });
          return true;
        });
      },
      () => true
    );
  }

  public async releaseQueueEntry(jobId: string, requeue: boolean): Promise<void> {
    if (!SAFE_JOB_ID_REGEX.test(jobId)) return;
    await this.runWithFallback(
      async () => {
        const docRef = adminDb.collection(WORKER_QUEUE_COLLECTION).doc(jobId);
        if (requeue) {
          await docRef
            .update({
              status: "queued",
              leaseOwner: null,
              leaseExpiresAtMs: 0,
            })
            .catch(() => {});
        } else {
          await docRef.delete().catch(() => {});
        }
      },
      () => {
        // File mode queue array persistence is managed directly by LongFormJobWorker
      }
    );
  }
}

export const jobArtifactsStore = new JobArtifactsStore();
