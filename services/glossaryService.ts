import {
  collection,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  query,
  where,
  limit,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, isVerifiedCloudUser, OperationType } from '../lib/firebase';
import { buildReferenceDictionaryDirective } from './archiveDictionaryStore';

export interface LockedTerm {
  id: string;
  source: string;
  target: string;
  note?: string;
  enabled: boolean;
  createdAt: number;
}

const STORAGE_KEY = 'mam_werger_glossary';
const COLLECTION_NAME = 'glossary';

const safeId = (raw?: string): string => {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  if (cleaned) return cleaned;
  return `term_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
};

export const loadGlossary = (): LockedTerm[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveGlossary = (terms: LockedTerm[]): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(terms));
  } catch {
    // Ignore storage quota errors
  }
};

const toCloudCreatePayload = (uid: string, term: LockedTerm) => {
  const payload: Record<string, unknown> = {
    id: safeId(term.id),
    ownerId: uid,
    sourceTerm: term.source.trim().slice(0, 300),
    targetTerm: term.target.trim().slice(0, 300),
    enabled: Boolean(term.enabled),
    status: term.enabled ? 'LOCKED' : 'PROPOSED',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (term.note && term.note.trim()) {
    payload.context = term.note.trim().slice(0, 1000);
  }
  return payload;
};

const toCloudUpdatePayload = (term: LockedTerm) => {
  const trimmedNote = term.note?.trim();
  return {
    sourceTerm: term.source.trim().slice(0, 300),
    targetTerm: term.target.trim().slice(0, 300),
    enabled: Boolean(term.enabled),
    status: term.enabled ? 'LOCKED' : 'PROPOSED',
    context: trimmedNote ? trimmedNote.slice(0, 1000) : deleteField(),
    updatedAt: serverTimestamp(),
  };
};

const getFirestoreCode = (err: unknown): string => {
  if (!err || typeof err !== 'object') return '';
  return String((err as { code?: unknown }).code || '').toLowerCase();
};

const isPermissionDenied = (err: unknown): boolean => {
  const code = getFirestoreCode(err);
  if (code === 'permission-denied') return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('missing or insufficient permissions') || msg.includes('permission-denied');
};

const isNotFound = (err: unknown): boolean => {
  const code = getFirestoreCode(err);
  if (code === 'not-found') return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('no document to update') || msg.includes('not-found');
};

export const upsertCloudGlossaryTerm = async (
  term: LockedTerm,
  options?: { exists?: boolean }
): Promise<void> => {
  const uid = isVerifiedCloudUser();
  if (!uid || !term.source.trim() || !term.target.trim()) return;
  const docId = safeId(term.id);
  const ref = doc(db, COLLECTION_NAME, docId);
  const createPayload = toCloudCreatePayload(uid, { ...term, id: docId });
  const updatePayload = toCloudUpdatePayload(term);

  if (options?.exists === true) {
    try {
      await updateDoc(ref, updatePayload);
      return;
    } catch (error) {
      if (isNotFound(error)) {
        try {
          await setDoc(ref, createPayload);
          return;
        } catch (createErr) {
          handleFirestoreError(createErr, OperationType.CREATE, `${COLLECTION_NAME}/${docId}`);
        }
      }
      handleFirestoreError(error, OperationType.UPDATE, `${COLLECTION_NAME}/${docId}`);
    }
  }

  // Create first (also avoids extra read quota and avoids getDoc denial on missing docs)
  try {
    await setDoc(ref, createPayload);
  } catch (error) {
    // If doc already exists, setDoc with createdAt=serverTimestamp fails allow update;
    // retry with updateDoc (preserving immutable id, ownerId, and createdAt).
    if (options?.exists !== false && isPermissionDenied(error)) {
      try {
        await updateDoc(ref, updatePayload);
        return;
      } catch (updateErr) {
        handleFirestoreError(updateErr, OperationType.UPDATE, `${COLLECTION_NAME}/${docId}`);
      }
    }
    handleFirestoreError(error, OperationType.CREATE, `${COLLECTION_NAME}/${docId}`);
  }
};

export const deleteCloudGlossaryTerm = async (id: string): Promise<void> => {
  const uid = isVerifiedCloudUser();
  if (!uid) return;
  const docId = safeId(id);
  try {
    await deleteDoc(doc(db, COLLECTION_NAME, docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${COLLECTION_NAME}/${docId}`);
  }
};

export const syncGlossaryWithCloud = async (): Promise<LockedTerm[]> => {
  const uid = isVerifiedCloudUser();
  const localTerms = loadGlossary();
  if (!uid) return localTerms;

  let snap;
  try {
    const q = query(
      collection(db, COLLECTION_NAME),
      where('ownerId', '==', uid),
      limit(200)
    );
    snap = await getDocs(q);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, COLLECTION_NAME);
  }

  const cloudById = new Map<string, Record<string, any>>();
  const cloudTerms: LockedTerm[] = [];

  for (const d of snap.docs) {
    const data = d.data();
    const docId = safeId(data.id || d.id);
    cloudById.set(docId, data);
    if (data.projectId) continue; // Keep project-specific glossary separate from global lock
    const createdMs =
      data.createdAt instanceof Timestamp
        ? data.createdAt.toMillis()
        : typeof data.createdAt === 'number'
        ? data.createdAt
        : Date.now();
    const term: LockedTerm = {
      id: docId,
      source: String(data.sourceTerm || ''),
      target: String(data.targetTerm || ''),
      note: data.context ? String(data.context) : undefined,
      enabled: Boolean(data.enabled),
      createdAt: createdMs,
    };
    if (term.source && term.target) {
      cloudTerms.push(term);
    }
  }

  const cloudSourceKeys = new Set(cloudTerms.map((t) => t.source.toLowerCase()));
  const cloudTermById = new Map(cloudTerms.map((t) => [t.id, t]));

  const toSync = localTerms.filter((t) => {
    const cleanSource = t.source.trim();
    const cleanTarget = t.target.trim();
    if (!cleanSource || !cleanTarget) return false;
    const docId = safeId(t.id);
    const existingRaw = cloudById.get(docId);
    // Never overwrite a project-scoped glossary doc from the global cache
    if (existingRaw?.projectId) return false;
    const existingTerm = cloudTermById.get(docId);
    if (existingTerm) {
      // Only push an update if local fields actually differ from cloud
      return (
        existingTerm.source !== cleanSource ||
        existingTerm.target !== cleanTarget ||
        (existingTerm.note || '') !== (t.note?.trim() || '') ||
        existingTerm.enabled !== Boolean(t.enabled)
      );
    }
    return !cloudSourceKeys.has(cleanSource.toLowerCase());
  });

  // Upload/update outside the LIST catch so write errors keep their exact operationType & path
  for (const term of toSync.slice(0, 50)) {
    const docId = safeId(term.id);
    const existingRaw = cloudById.get(docId);
    const normalized: LockedTerm = {
      ...term,
      id: docId,
      source: term.source.trim(),
      target: term.target.trim(),
      note: term.note?.trim() || undefined,
    };
    if (existingRaw && !existingRaw.projectId) {
      await upsertCloudGlossaryTerm(normalized, { exists: true });
      const idx = cloudTerms.findIndex((t) => t.id === docId);
      if (idx !== -1) {
        cloudTerms[idx] = { ...cloudTerms[idx], ...normalized, createdAt: cloudTerms[idx].createdAt };
      }
    } else if (!existingRaw) {
      await upsertCloudGlossaryTerm(normalized);
      cloudTerms.unshift(normalized);
    }
  }

  cloudTerms.sort((a, b) => b.createdAt - a.createdAt);
  saveGlossary(cloudTerms);
  return cloudTerms;
};

export const addGlossaryTerm = (
  terms: LockedTerm[],
  source: string,
  target: string,
  note?: string
): LockedTerm[] => {
  const cleanSource = source.trim().slice(0, 300);
  const cleanTarget = target.trim().slice(0, 300);
  const cleanNote = note?.trim().slice(0, 1000) || undefined;
  if (!cleanSource || !cleanTarget) return terms;

  const existingIdx = terms.findIndex(
    (t) => t.source.toLowerCase() === cleanSource.toLowerCase()
  );

  let next: LockedTerm[];
  let changedTerm: LockedTerm;

  if (existingIdx !== -1) {
    changedTerm = {
      ...terms[existingIdx],
      source: cleanSource,
      target: cleanTarget,
      note: cleanNote,
      enabled: true,
    };
    next = terms.map((t, idx) => (idx === existingIdx ? changedTerm : t));
  } else {
    changedTerm = {
      id: safeId(),
      source: cleanSource,
      target: cleanTarget,
      note: cleanNote,
      enabled: true,
      createdAt: Date.now(),
    };
    next = [changedTerm, ...terms];
  }

  saveGlossary(next);
  return next;
};

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Normalizes Arabic/Kurdish/Persian letter variants and strips diacritics/tatweel
 * strictly for term matching (never alters the displayed/stored term).
 */
export const normalizeForMatch = (value: string): string =>
  (value || '')
    .toLowerCase()
    .replace(/\u0643/g, '\u06A9') // ك -> ک
    .replace(/[\u064A\u0649]/g, '\u06CC') // ي/ى -> ی
    .replace(/\u06BE/g, '\u0647') // ھ -> ه
    .replace(/[\u064B-\u065F\u0670\u0640\u200C]/g, '') // tashkeel, tatweel, ZWNJ
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Checks whether a term appears as a standalone word/phrase using Unicode word boundaries
 * so short terms like "art" do not falsely match "article" or "part".
 */
export const termAppearsInText = (text: string, term: string): boolean => {
  const normText = normalizeForMatch(text);
  const normTerm = normalizeForMatch(term);
  if (!normText || !normTerm) return false;

  try {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(normTerm)}(?![\\p{L}\\p{N}])`, 'u');
    return pattern.test(normText);
  } catch {
    return normText.includes(normTerm);
  }
};

/**
 * Builds a strict prompt directive for locked terminology.
 * When sourceText is provided, prioritizes word-boundary-matched terms and still includes
 * up to 25 active terms so short/file/image prompts keep full project consistency.
 */
export const buildGlossaryDirective = (terms: LockedTerm[], sourceText?: string): string => {
  const active = terms.filter((t) => t.enabled && t.source.trim() && t.target.trim());
  const lockedKeys = new Set(active.map((t) => normalizeForMatch(t.source)));

  const blocks: string[] = [];

  if (active.length > 0) {
    const matched = sourceText
      ? active.filter((t) => termAppearsInText(sourceText, t.source))
      : [];

    const chosen = matched.length > 0 ? matched : active.slice(0, 25);
    const lines = chosen.map((t) =>
      t.note ? `- "${t.source}" -> "${t.target}" (${t.note})` : `- "${t.source}" -> "${t.target}"`
    );

    blocks.push(
      `[LOCKED TERMINOLOGY — MANDATORY CONSISTENCY]\nAlways render the following source terms using these exact approved target terms:\n${lines.join('\n')}`
    );
  }

  const refBlock = buildReferenceDictionaryDirective(sourceText, lockedKeys);
  if (refBlock) {
    blocks.push(refBlock);
  }

  return blocks.join('\n\n');
};
