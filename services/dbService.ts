import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  query,
  where,
  limit,
  updateDoc,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, isVerifiedCloudUser, OperationType } from '../lib/firebase';
import {
  TranslationProject,
  GlossaryTerm,
  JobQueueItem,
  TranslationSegment,
} from '../src/types/database';

const PROJECTS_LOCAL_KEY = 'mam_werger_projects';

const ALLOWED_DOMAINS = new Set(['academic', 'religious', 'legal', 'literary', 'general']);

const safeId = (prefix: string, raw?: string): string => {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  if (cleaned) return cleaned;
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
};

const toIsoString = (val: unknown): string => {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
};

const readLocalProjects = (): TranslationProject[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PROJECTS_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeLocalProjects = (items: TranslationProject[]): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PROJECTS_LOCAL_KEY, JSON.stringify(items.slice(0, 100)));
  } catch {
    // Ignore storage quota errors
  }
};

const mapCloudProject = (id: string, data: Record<string, any>): TranslationProject => ({
  id: data.id || id,
  name: data.name || 'Untitled Project',
  description: data.description,
  sourceLanguage: data.sourceLanguage || 'English',
  targetLanguage: data.targetLanguage || 'Kurdish (Sorani)',
  status: data.status || 'PENDING',
  totalSegments: Number(data.totalSegments) || 0,
  completedSegments: Number(data.completedSegments) || 0,
  failedSegments: Number(data.failedSegments) || 0,
  qualityScore: typeof data.qualityScore === 'number' ? data.qualityScore : undefined,
  createdAt: toIsoString(data.createdAt),
  updatedAt: toIsoString(data.updatedAt),
});

export class DatabaseService {
  static async createProject(
    project: Partial<TranslationProject> & { domain?: string }
  ): Promise<string> {
    const projectId = safeId('proj', project.id);
    const totalSegments = Math.max(0, Math.min(1000000, Number(project.totalSegments) || 0));
    const completedSegments = Math.max(0, Math.min(totalSegments, Number(project.completedSegments) || 0));
    const failedSegments = Math.max(0, Math.min(totalSegments, Number(project.failedSegments) || 0));
    const nowIso = new Date().toISOString();

    const localRecord: TranslationProject = {
      id: projectId,
      name: (project.name || 'Untitled Project').trim().slice(0, 200),
      description: project.description?.trim().slice(0, 2000) || undefined,
      sourceLanguage: (project.sourceLanguage || 'English').slice(0, 80),
      targetLanguage: (project.targetLanguage || 'Kurdish (Sorani)').slice(0, 80),
      status: 'PENDING',
      totalSegments,
      completedSegments,
      failedSegments,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const existing = readLocalProjects();
    writeLocalProjects([localRecord, ...existing]);

    const uid = isVerifiedCloudUser();
    if (!uid) {
      return projectId;
    }

    const payload: Record<string, unknown> = {
      id: projectId,
      ownerId: uid,
      name: localRecord.name,
      sourceLanguage: localRecord.sourceLanguage,
      targetLanguage: localRecord.targetLanguage,
      status: 'PENDING',
      totalSegments,
      completedSegments,
      failedSegments,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (localRecord.description) {
      payload.description = localRecord.description;
    }
    if (project.domain && ALLOWED_DOMAINS.has(project.domain)) {
      payload.domain = project.domain;
    }

    try {
      await setDoc(doc(db, 'projects', projectId), payload);
      return projectId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `projects/${projectId}`);
    }
  }

  static async getProject(projectId: string): Promise<TranslationProject | null> {
    const uid = isVerifiedCloudUser();
    if (!uid) {
      return readLocalProjects().find((p) => p.id === projectId) || null;
    }

    try {
      const snap = await getDoc(doc(db, 'projects', projectId));
      return snap.exists() ? mapCloudProject(snap.id, snap.data()) : null;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `projects/${projectId}`);
    }
  }

  static async listProjects(): Promise<TranslationProject[]> {
    const uid = isVerifiedCloudUser();
    if (!uid) {
      return readLocalProjects();
    }

    try {
      const q = query(
        collection(db, 'projects'),
        where('ownerId', '==', uid),
        limit(100)
      );
      const snap = await getDocs(q);
      const cloudProjects = snap.docs.map((d) => mapCloudProject(d.id, d.data()));
      cloudProjects.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      writeLocalProjects(cloudProjects);
      return cloudProjects;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'projects');
    }
  }

  static async updateProjectStatus(
    projectId: string,
    status: TranslationProject['status'],
    updates?: Partial<TranslationProject>
  ): Promise<void> {
    const uid = isVerifiedCloudUser();
    if (!uid) {
      const next = readLocalProjects().map((p) =>
        p.id === projectId
          ? { ...p, ...updates, status, updatedAt: new Date().toISOString() }
          : p
      );
      writeLocalProjects(next);
      return;
    }

    const allowedPatch: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (typeof updates?.totalSegments === 'number') {
      allowedPatch.totalSegments = Math.max(0, Math.min(1000000, updates.totalSegments));
    }
    if (typeof updates?.completedSegments === 'number') {
      allowedPatch.completedSegments = Math.max(0, updates.completedSegments);
    }
    if (typeof updates?.failedSegments === 'number') {
      allowedPatch.failedSegments = Math.max(0, updates.failedSegments);
    }
    if (typeof updates?.qualityScore === 'number') {
      allowedPatch.qualityScore = Math.max(0, Math.min(100, updates.qualityScore));
    }

    try {
      await updateDoc(doc(db, 'projects', projectId), allowedPatch as Record<string, any>);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `projects/${projectId}`);
    }
  }

  static async deleteProject(projectId: string): Promise<void> {
    writeLocalProjects(readLocalProjects().filter((p) => p.id !== projectId));

    const uid = isVerifiedCloudUser();
    if (!uid) return;

    try {
      await deleteDoc(doc(db, 'projects', projectId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}`);
    }
  }

  static async addGlossaryTerm(
    term: Omit<GlossaryTerm, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<string> {
    const uid = isVerifiedCloudUser();
    if (!uid) {
      throw new Error('Authentication required for project cloud glossary.');
    }

    const termId = safeId('term');
    const payload: Record<string, unknown> = {
      id: termId,
      ownerId: uid,
      projectId: term.projectId,
      sourceTerm: term.sourceTerm.trim().slice(0, 300),
      targetTerm: term.targetTerm.trim().slice(0, 300),
      enabled: term.status !== 'REJECTED',
      status: term.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (term.context?.trim()) {
      payload.context = term.context.trim().slice(0, 1000);
    }

    try {
      await setDoc(doc(db, 'glossary', termId), payload);
      return termId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `glossary/${termId}`);
    }
  }

  static async getGlossaryForProject(projectId: string): Promise<GlossaryTerm[]> {
    const uid = isVerifiedCloudUser();
    if (!uid) return [];

    try {
      const q = query(
        collection(db, 'glossary'),
        where('ownerId', '==', uid),
        where('projectId', '==', projectId),
        limit(200)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          projectId: data.projectId,
          sourceTerm: data.sourceTerm,
          targetTerm: data.targetTerm,
          context: data.context,
          status: data.status,
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        } as GlossaryTerm;
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'glossary');
    }
  }

  static async enqueueJob(
    job: Omit<JobQueueItem, 'id' | 'status' | 'createdAt' | 'retryCount'>
  ): Promise<string> {
    const uid = isVerifiedCloudUser();
    if (!uid) {
      throw new Error('Authentication required to enqueue cloud jobs.');
    }

    const jobId = safeId('job');
    const payload: Record<string, unknown> = {
      id: jobId,
      ownerId: uid,
      projectId: job.projectId,
      type: job.type,
      status: 'QUEUED',
      priority: Math.max(0, Math.min(100, Number(job.priority) || 0)),
      retryCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (job.error) {
      payload.error = job.error.slice(0, 2000);
    }

    try {
      await setDoc(doc(db, 'jobs', jobId), payload);
      return jobId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `jobs/${jobId}`);
    }
  }

  static async saveSegment(
    segment: Omit<TranslationSegment, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<string> {
    const uid = isVerifiedCloudUser();
    if (!uid) {
      throw new Error('Authentication required to save cloud segments.');
    }

    const segId = safeId('seg');
    const payload: Record<string, unknown> = {
      id: segId,
      ownerId: uid,
      projectId: segment.projectId,
      jobId: segment.jobId,
      sequence: Math.max(0, Math.min(1000000, Number(segment.sequence) || 0)),
      sourceText: segment.sourceText.slice(0, 50000),
      status: segment.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (segment.translatedText !== undefined) {
      payload.translatedText = segment.translatedText.slice(0, 50000);
    }
    if (typeof segment.confidenceScore === 'number') {
      payload.confidenceScore = Math.max(0, Math.min(1, segment.confidenceScore));
    }
    if (segment.modelUsed) {
      payload.modelUsed = segment.modelUsed.slice(0, 80);
    }

    try {
      await setDoc(doc(db, 'segments', segId), payload);
      return segId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `segments/${segId}`);
    }
  }

  static async getSegmentsForProject(projectId: string): Promise<TranslationSegment[]> {
    const uid = isVerifiedCloudUser();
    if (!uid) return [];

    try {
      const q = query(
        collection(db, 'segments'),
        where('ownerId', '==', uid),
        where('projectId', '==', projectId),
        limit(200)
      );
      const snap = await getDocs(q);
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: data.id || d.id,
          projectId: data.projectId,
          jobId: data.jobId,
          sequence: Number(data.sequence) || 0,
          sourceText: data.sourceText || '',
          translatedText: data.translatedText,
          status: data.status || 'PENDING',
          confidenceScore: data.confidenceScore,
          modelUsed: data.modelUsed,
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        } as TranslationSegment;
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'segments');
    }
  }
}
