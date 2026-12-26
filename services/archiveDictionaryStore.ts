export interface ReferenceDictionaryEntry {
  source: string;
  target: string;
}

export interface ImportedReferenceDictionary {
  id: string;
  identifier: string;
  fileName: string;
  title: string;
  importedAt: number;
  entries: ReferenceDictionaryEntry[];
}

const STORAGE_KEY = 'mam_werger_reference_dicts';
const MAX_TOTAL_ENTRIES = 12_000;
const DICT_UPDATED_EVENT = 'mam-werger:reference-dicts-updated';

const normalizeRef = (value: string): string =>
  (value || '')
    .toLowerCase()
    .replace(/\u0643/g, '\u06A9') // ك -> ک
    .replace(/[\u064A\u0649]/g, '\u06CC') // ي/ى -> ی
    .replace(/\u06BE/g, '\u0647') // ھ -> ه
    .replace(/[\u064B-\u065F\u0670\u0640\u200C]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const loadReferenceDictionaries = (): ImportedReferenceDictionary[] => {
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

export const saveReferenceDictionaries = (dicts: ImportedReferenceDictionary[]): void => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(dicts));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(DICT_UPDATED_EVENT));
    }
  } catch {
    // Ignore storage quota errors
  }
};

export const upsertReferenceDictionary = (
  dict: Omit<ImportedReferenceDictionary, 'id' | 'importedAt'>
): ImportedReferenceDictionary[] => {
  const existing = loadReferenceDictionaries();
  const id = `${dict.identifier}::${dict.fileName}`;
  const cleanedEntries: ReferenceDictionaryEntry[] = [];
  const seen = new Set<string>();

  for (const e of dict.entries) {
    const s = String(e?.source || '').trim().slice(0, 120);
    const t = String(e?.target || '').trim().slice(0, 180);
    if (s.length < 2 || t.length < 2) continue;
    const key = normalizeRef(s);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    cleanedEntries.push({ source: s, target: t });
    if (cleanedEntries.length >= MAX_TOTAL_ENTRIES) break;
  }

  const nextRecord: ImportedReferenceDictionary = {
    id,
    identifier: dict.identifier,
    fileName: dict.fileName,
    title: dict.title,
    importedAt: Date.now(),
    entries: cleanedEntries,
  };

  const next = [nextRecord, ...existing.filter((d) => d.id !== id)];
  saveReferenceDictionaries(next);
  return next;
};

export const removeReferenceDictionary = (id: string): ImportedReferenceDictionary[] => {
  const next = loadReferenceDictionaries().filter((d) => d.id !== id);
  saveReferenceDictionaries(next);
  return next;
};

export const matchReferenceDictionaryTerms = (
  sourceText: string,
  excludeNormalizedSources: Set<string>,
  limit = 32
): Array<{ source: string; target: string; dictTitle: string }> => {
  if (!sourceText || !sourceText.trim()) return [];
  const dicts = loadReferenceDictionaries();
  if (dicts.length === 0) return [];

  const normText = normalizeRef(sourceText);
  if (!normText) return [];

  const matches: Array<{ source: string; target: string; dictTitle: string }> = [];
  const seen = new Set<string>(excludeNormalizedSources);

  const testWordMatch = (needle: string): boolean => {
    if (!needle || needle.length < 2 || !normText.includes(needle)) return false;
    try {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(needle)}(?![\\p{L}\\p{N}])`, 'u');
      return re.test(normText);
    } catch {
      return true;
    }
  };

  for (const dict of dicts) {
    for (const entry of dict.entries) {
      const normSrc = normalizeRef(entry.source);
      const normTgt = normalizeRef(entry.target);
      const srcMatched = !seen.has(normSrc) && testWordMatch(normSrc);
      const tgtMatched =
        !srcMatched &&
        normTgt.length >= 2 &&
        normTgt.length <= 28 &&
        !seen.has(normSrc) &&
        testWordMatch(normTgt);

      if (!srcMatched && !tgtMatched) continue;

      seen.add(normSrc);
      matches.push({ source: entry.source, target: entry.target, dictTitle: dict.title });
      if (matches.length >= limit) return matches;
    }
  }

  return matches;
};

export const buildReferenceDictionaryDirective = (
  sourceText: string | undefined,
  lockedNormalizedSources: Set<string>
): string => {
  if (!sourceText || !sourceText.trim()) return '';
  const matches = matchReferenceDictionaryTerms(sourceText, lockedNormalizedSources, 32);
  if (matches.length === 0) return '';

  const lines = matches.map((m) => `- "${m.source}" -> "${m.target}" [${m.dictTitle}]`);
  return [
    '[REFERENCE KURDISH DICTIONARIES — IMPORTED FROM ARCHIVE.ORG]',
    'Actively prefer these pure Kurdish equivalents/synonyms when they fit the poem or text naturally and faithfully (fix minor OCR typos into standard Sorani if needed):',
    ...lines,
  ].join('\n');
};
