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

export const upsertCloudGlossaryTerm = async (
  _term: LockedTerm,
  _options?: { exists?: boolean }
): Promise<void> => {
  // Cloud sync disabled — glossary is persisted locally in localStorage.
};

export const deleteCloudGlossaryTerm = async (_id: string): Promise<void> => {
  // Cloud sync disabled — glossary is persisted locally in localStorage.
};

export const syncGlossaryWithCloud = async (): Promise<LockedTerm[]> => {
  return loadGlossary();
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
