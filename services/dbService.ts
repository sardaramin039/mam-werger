import {
  TranslationProject,
  GlossaryTerm,
  JobQueueItem,
  TranslationSegment,
} from '../src/types/database';

const PROJECTS_LOCAL_KEY = 'mam_werger_projects';
const PROJECT_GLOSSARY_LOCAL_KEY = 'mam_werger_project_glossary';
const PROJECT_JOBS_LOCAL_KEY = 'mam_werger_local_jobs';
const PROJECT_SEGMENTS_LOCAL_KEY = 'mam_werger_local_segments';

const safeId = (prefix: string, raw?: string): string => {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  if (cleaned) return cleaned;
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
};

const readJsonArray = <T>(key: string): T[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeJsonArray = <T>(key: string, items: T[], maxItems = 200): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(0, maxItems)));
  } catch {
    // Ignore storage quota errors
  }
};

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

    const existing = readJsonArray<TranslationProject>(PROJECTS_LOCAL_KEY);
    writeJsonArray(PROJECTS_LOCAL_KEY, [localRecord, ...existing], 100);
    return projectId;
  }

  static async getProject(projectId: string): Promise<TranslationProject | null> {
    return readJsonArray<TranslationProject>(PROJECTS_LOCAL_KEY).find((p) => p.id === projectId) || null;
  }

  static async listProjects(): Promise<TranslationProject[]> {
    return readJsonArray<TranslationProject>(PROJECTS_LOCAL_KEY);
  }

  static async updateProjectStatus(
    projectId: string,
    status: TranslationProject['status'],
    updates?: Partial<TranslationProject>
  ): Promise<void> {
    const next = readJsonArray<TranslationProject>(PROJECTS_LOCAL_KEY).map((p) =>
      p.id === projectId
        ? { ...p, ...updates, status, updatedAt: new Date().toISOString() }
        : p
    );
    writeJsonArray(PROJECTS_LOCAL_KEY, next, 100);
  }

  static async deleteProject(projectId: string): Promise<void> {
    writeJsonArray(
      PROJECTS_LOCAL_KEY,
      readJsonArray<TranslationProject>(PROJECTS_LOCAL_KEY).filter((p) => p.id !== projectId),
      100
    );
  }

  static async addGlossaryTerm(
    term: Omit<GlossaryTerm, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<string> {
    const termId = safeId('term');
    const nowIso = new Date().toISOString();
    const record: GlossaryTerm = {
      id: termId,
      projectId: term.projectId,
      sourceTerm: term.sourceTerm.trim().slice(0, 300),
      targetTerm: term.targetTerm.trim().slice(0, 300),
      context: term.context?.trim().slice(0, 1000) || undefined,
      status: term.status,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const existing = readJsonArray<GlossaryTerm>(PROJECT_GLOSSARY_LOCAL_KEY);
    writeJsonArray(PROJECT_GLOSSARY_LOCAL_KEY, [record, ...existing], 500);
    return termId;
  }

  static async getGlossaryForProject(projectId: string): Promise<GlossaryTerm[]> {
    return readJsonArray<GlossaryTerm>(PROJECT_GLOSSARY_LOCAL_KEY).filter(
      (t) => t.projectId === projectId
    );
  }

  static async enqueueJob(
    job: Omit<JobQueueItem, 'id' | 'status' | 'createdAt' | 'retryCount'>
  ): Promise<string> {
    const jobId = safeId('job');
    const record: JobQueueItem = {
      id: jobId,
      projectId: job.projectId,
      type: job.type,
      status: 'QUEUED',
      priority: Math.max(0, Math.min(100, Number(job.priority) || 0)),
      payload: job.payload,
      retryCount: 0,
      createdAt: new Date().toISOString(),
      error: job.error?.slice(0, 2000),
    };
    const existing = readJsonArray<JobQueueItem>(PROJECT_JOBS_LOCAL_KEY);
    writeJsonArray(PROJECT_JOBS_LOCAL_KEY, [record, ...existing], 200);
    return jobId;
  }

  static async saveSegment(
    segment: Omit<TranslationSegment, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<string> {
    const segId = safeId('seg');
    const nowIso = new Date().toISOString();
    const record: TranslationSegment = {
      id: segId,
      projectId: segment.projectId,
      jobId: segment.jobId,
      sequence: Math.max(0, Math.min(1000000, Number(segment.sequence) || 0)),
      sourceText: segment.sourceText.slice(0, 50000),
      translatedText: segment.translatedText?.slice(0, 50000),
      status: segment.status,
      confidenceScore:
        typeof segment.confidenceScore === 'number'
          ? Math.max(0, Math.min(1, segment.confidenceScore))
          : undefined,
      modelUsed: segment.modelUsed?.slice(0, 80),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const existing = readJsonArray<TranslationSegment>(PROJECT_SEGMENTS_LOCAL_KEY);
    writeJsonArray(PROJECT_SEGMENTS_LOCAL_KEY, [record, ...existing], 500);
    return segId;
  }

  static async getSegmentsForProject(projectId: string): Promise<TranslationSegment[]> {
    return readJsonArray<TranslationSegment>(PROJECT_SEGMENTS_LOCAL_KEY).filter(
      (s) => s.projectId === projectId
    );
  }
}
