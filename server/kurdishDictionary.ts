import {
  KURDISH_LEXICONS,
  DictionaryDomain,
  DictionaryEntry,
} from "../data/terminology/kurdishLexicons";
import { normalizeForMatch } from "../services/glossaryService";

export interface DictionaryMatch extends DictionaryEntry {
  normalizedSource: string;
}

export interface DictionaryStats {
  totalEntries: number;
  byDomain: Record<string, number>;
  bySourceLang: Record<string, number>;
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface IndexedEntry extends DictionaryEntry {
  normalizedSource: string;
  wordCount: number;
  pattern: RegExp | null;
}

// Precompute normalized index once at module load for fast repeated chunk scanning
const INDEXED_ENTRIES: IndexedEntry[] = KURDISH_LEXICONS.map((entry) => {
  const normalizedSource = normalizeForMatch(entry.source);
  const wordCount = normalizedSource.split(" ").filter(Boolean).length;
  let pattern: RegExp | null = null;
  if (normalizedSource) {
    try {
      pattern = new RegExp(
        `(?<![\\p{L}\\p{N}])${escapeRegex(normalizedSource)}(?![\\p{L}\\p{N}])`,
        "u"
      );
    } catch {
      pattern = null;
    }
  }
  return {
    ...entry,
    normalizedSource,
    wordCount,
    pattern,
  };
}).sort((a, b) => b.wordCount - a.wordCount || b.normalizedSource.length - a.normalizedSource.length);

export function isKurdishTarget(targetLang?: string): boolean {
  const t = String(targetLang || "").toLowerCase();
  return /kurdish|sorani|ckb|کوردی|سۆرانی/.test(t);
}

/**
 * Matches curated Kurdish (Sorani) dictionary entries appearing in `sourceText`.
 * Prioritizes matching domain and multi-word phrases while capping total entries
 * to keep prompt tokens tight and high-signal.
 */
export function matchDictionaryTerms(
  sourceText: string,
  options?: {
    targetLang?: string;
    domain?: string;
    limit?: number;
  }
): DictionaryEntry[] {
  if (!sourceText || !sourceText.trim()) return [];
  if (options?.targetLang && !isKurdishTarget(options.targetLang)) return [];

  const limit = Math.max(1, Math.min(50, options?.limit ?? 20));
  const normText = normalizeForMatch(sourceText);
  if (!normText) return [];

  const requestedDomain = String(options?.domain || "").toLowerCase();
  const domainMatches: DictionaryEntry[] = [];
  const otherMatches: DictionaryEntry[] = [];
  const seenSources = new Set<string>();

  for (const entry of INDEXED_ENTRIES) {
    if (!entry.normalizedSource || seenSources.has(entry.normalizedSource)) continue;
    // Fast substring pre-check before boundary regex
    if (!normText.includes(entry.normalizedSource)) continue;

    const matched = entry.pattern ? entry.pattern.test(normText) : true;
    if (!matched) continue;

    seenSources.add(entry.normalizedSource);
    const clean: DictionaryEntry = {
      source: entry.source,
      target: entry.target,
      domain: entry.domain,
      sourceLang: entry.sourceLang,
      ...(entry.note ? { note: entry.note } : {}),
      ...(entry.forbidden && entry.forbidden.length > 0 ? { forbidden: entry.forbidden } : {}),
    };

    if (requestedDomain && requestedDomain.includes(entry.domain)) {
      domainMatches.push(clean);
    } else {
      otherMatches.push(clean);
    }

    if (domainMatches.length >= limit) break;
  }

  return [...domainMatches, ...otherMatches].slice(0, limit);
}

/**
 * Merges user-locked glossary terms (highest priority) with matched built-in dictionary terms,
 * ensuring a user-specified target ALWAYS overrides the built-in default.
 */
export function mergeGlossaryWithDictionary<
  T extends { source: string; target: string; context?: string }
>(
  userGlossary: T[] | undefined,
  dictionaryMatches: DictionaryEntry[],
  maxTotal = 60
): Array<{ source: string; target: string; context?: string }> {
  const seen = new Set<string>();
  const merged: Array<{ source: string; target: string; context?: string }> = [];

  for (const item of userGlossary || []) {
    const key = normalizeForMatch(item.source);
    if (!key || !item.target?.trim() || seen.has(key)) continue;
    seen.add(key);
    merged.push({
      source: item.source,
      target: item.target,
      ...(item.context ? { context: item.context } : {}),
    });
  }

  for (const entry of dictionaryMatches) {
    if (merged.length >= maxTotal) break;
    const key = normalizeForMatch(entry.source);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push({
      source: entry.source,
      target: entry.target,
      context: entry.note ? `${entry.domain}: ${entry.note}` : `${entry.domain} lexicon`,
    });
  }

  return merged.slice(0, maxTotal);
}

export function buildDictionaryDirective(matches: DictionaryEntry[]): string {
  if (!matches || matches.length === 0) return "";
  const lines = matches.map((m) => {
    const forbiddenHint =
      m.forbidden && m.forbidden.length > 0 ? ` [avoid: ${m.forbidden.join(", ")}]` : "";
    const noteHint = m.note ? ` (${m.note})` : "";
    return `- "${m.source}" → "${m.target}"${noteHint}${forbiddenHint}`;
  });
  return [
    "[BUILT-IN KURDISH (SORANI) LEXICON — PREFERRED TERMINOLOGY]",
    "Use these established Sorani equivalents unless user-locked glossary or local context requires another precise form:",
    ...lines,
    "[END BUILT-IN LEXICON]",
  ].join("\n");
}

export function searchDictionary(
  query: string,
  options?: { domain?: DictionaryDomain | string; limit?: number }
): DictionaryEntry[] {
  const q = normalizeForMatch(query);
  const limit = Math.max(1, Math.min(100, options?.limit ?? 30));
  const domainFilter = String(options?.domain || "").trim().toLowerCase();

  const results: DictionaryEntry[] = [];
  for (const entry of KURDISH_LEXICONS) {
    if (domainFilter && domainFilter !== "all" && entry.domain !== domainFilter) {
      continue;
    }
    if (!q) {
      results.push(entry);
    } else {
      const normSrc = normalizeForMatch(entry.source);
      const normTgt = normalizeForMatch(entry.target);
      if (normSrc.includes(q) || normTgt.includes(q)) {
        results.push(entry);
      }
    }
    if (results.length >= limit) break;
  }
  return results;
}

export function getDictionaryStats(): DictionaryStats {
  const byDomain: Record<string, number> = {};
  const bySourceLang: Record<string, number> = {};
  for (const entry of KURDISH_LEXICONS) {
    byDomain[entry.domain] = (byDomain[entry.domain] || 0) + 1;
    bySourceLang[entry.sourceLang] = (bySourceLang[entry.sourceLang] || 0) + 1;
  }
  return {
    totalEntries: KURDISH_LEXICONS.length,
    byDomain,
    bySourceLang,
  };
}
