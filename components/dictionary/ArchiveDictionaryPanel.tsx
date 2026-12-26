import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Search,
  ExternalLink,
  FileText,
  BookOpen,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Lock,
  ShieldAlert,
  LogIn,
  Download,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  ArchiveSearchItem,
  ArchiveItemDetails,
  ArchivePreviewExtractResult,
  BuiltinDictionaryEntry,
  BuiltinDictionaryStats,
  searchArchiveKurdishDictionaries,
  fetchArchiveItemDetails,
  previewExtractArchiveDictionary,
  extractFullArchiveDictionary,
  fetchBuiltinDictionaryStats,
  searchBuiltinDictionary,
} from '../../services/archiveDictionaryClient';
import {
  ImportedReferenceDictionary,
  loadReferenceDictionaries,
  upsertReferenceDictionary,
  removeReferenceDictionary,
} from '../../services/archiveDictionaryStore';
import {
  loadGlossary,
  addGlossaryTerm,
  upsertCloudGlossaryTerm,
} from '../../services/glossaryService';
import { sanitizeExternalUrl } from '../../lib/liveIntegrity';

const DOMAIN_LABELS: Record<string, string> = {
  all: 'هەموو بوارەکان',
  academic: 'ئەکادیمی',
  legal: 'یاسایی',
  religious: 'ئایینی',
  medical: 'پزیشکی و زانستی',
  technology: 'تەکنەلۆژیا',
  economics: 'ئابووری',
  literary: 'ئەدەبی',
};

const formatSize = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

type PanelTab = 'archive' | 'builtin';

interface EditableCandidate {
  id: number;
  selected: boolean;
  source: string;
  target: string;
  normalized: boolean;
}

export const ArchiveDictionaryPanel: React.FC = () => {
  const { user, authReady, signInWithGoogle } = useAuth();
  const [activeTab, setActiveTab] = useState<PanelTab>('archive');
  const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'error' | 'info' } | null>(null);

  // Archive.org state
  const [archiveQuery, setArchiveQuery] = useState('فەرهەنگ');
  const [archivePage, setArchivePage] = useState(1);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveNumFound, setArchiveNumFound] = useState(0);
  const [archiveItems, setArchiveItems] = useState<ArchiveSearchItem[]>([]);
  const [archiveSearchUrl, setArchiveSearchUrl] = useState(
    'https://archive.org/search?query=%D9%81%DB%95%D8%B1%D9%87%DB%95%D9%86%DA%AF&tab=all'
  );
  const [archiveError, setArchiveError] = useState<string | null>(null);

  // Selected item & files
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [itemLoading, setItemLoading] = useState(false);
  const [itemDetails, setItemDetails] = useState<ArchiveItemDetails | null>(null);

  // Preview extract state
  const [extractLoading, setExtractLoading] = useState(false);
  const [fullImportLoading, setFullImportLoading] = useState<string | null>(null);
  const [extractFileName, setExtractFileName] = useState<string | null>(null);
  const [extractResult, setExtractResult] = useState<ArchivePreviewExtractResult | null>(null);
  const [candidates, setCandidates] = useState<EditableCandidate[]>([]);
  const [activeRefDicts, setActiveRefDicts] = useState<ImportedReferenceDictionary[]>(() =>
    loadReferenceDictionaries()
  );

  // Built-in dictionary state
  const [builtinStats, setBuiltinStats] = useState<BuiltinDictionaryStats | null>(null);
  const [builtinQuery, setBuiltinQuery] = useState('');
  const [builtinDomain, setBuiltinDomain] = useState('all');
  const [builtinEntries, setBuiltinEntries] = useState<BuiltinDictionaryEntry[]>([]);
  const [builtinLoading, setBuiltinLoading] = useState(false);

  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showNotice = (text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setNotice({ text, tone });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  const runArchiveSearch = useCallback(
    async (q: string, page: number) => {
      if (!user) return;
      setArchiveLoading(true);
      setArchiveError(null);
      try {
        const res = await searchArchiveKurdishDictionaries(q, page, 15);
        setArchiveItems(res.items);
        setArchiveNumFound(res.numFound);
        setArchivePage(res.page);
        setArchiveSearchUrl(res.archiveSearchUrl);
      } catch (err: any) {
        setArchiveError(err?.message || 'نەتوانرا گەڕان لە ئارکایڤدا بکرێت.');
      } finally {
        setArchiveLoading(false);
      }
    },
    [user]
  );

  const loadBuiltin = useCallback(
    async (q: string, domain: string) => {
      if (!user) return;
      setBuiltinLoading(true);
      try {
        const [statsRes, entriesRes] = await Promise.all([
          builtinStats ? Promise.resolve(builtinStats) : fetchBuiltinDictionaryStats(),
          searchBuiltinDictionary(q, domain, 60),
        ]);
        setBuiltinStats(statsRes);
        setBuiltinEntries(entriesRes);
      } catch (err: any) {
        showNotice(err?.message || 'نەتوانرا فەرهەنگی ناوخۆیی بار بکرێت.', 'error');
      } finally {
        setBuiltinLoading(false);
      }
    },
    [user, builtinStats]
  );

  useEffect(() => {
    if (!authReady || !user) return;
    if (activeTab === 'archive' && archiveItems.length === 0 && !archiveLoading) {
      runArchiveSearch(archiveQuery, 1);
    } else if (activeTab === 'builtin' && builtinEntries.length === 0 && !builtinLoading) {
      loadBuiltin(builtinQuery, builtinDomain);
    }
  }, [authReady, user, activeTab]);

  const handleOpenItem = async (id: string) => {
    setSelectedId(id);
    setItemDetails(null);
    setExtractResult(null);
    setExtractFileName(null);
    setCandidates([]);
    setItemLoading(true);
    try {
      const details = await fetchArchiveItemDetails(id);
      setItemDetails(details);
    } catch (err: any) {
      showNotice(err?.message || 'نەتوانرا فایلەکانی ئەم بەرهەمە بار بکرێن.', 'error');
    } finally {
      setItemLoading(false);
    }
  };

  const handleInspectFile = async (identifier: string, fileName: string, offsetBytes = 0) => {
    setExtractLoading(true);
    setExtractFileName(fileName);
    try {
      const result = await previewExtractArchiveDictionary(identifier, fileName, offsetBytes);
      setExtractResult(result);
      setCandidates(
        result.entries.map((e, idx) => ({
          id: idx,
          selected: result.quality === 'USABLE_OCR',
          source: e.source,
          target: e.target,
          normalized: e.normalized,
        }))
      );
    } catch (err: any) {
      showNotice(err?.message || 'نەتوانرا دەقی ئەم فایلە بپشکنرێت.', 'error');
    } finally {
      setExtractLoading(false);
    }
  };

  const handleImportFullDictionary = async (identifier: string, fileName: string) => {
    setFullImportLoading(fileName);
    try {
      const result = await extractFullArchiveDictionary(identifier, fileName);
      if (result.quality === 'UNUSABLE_MOJIBAKE') {
        setExtractFileName(fileName);
        setExtractResult(result);
        setCandidates([]);
        showNotice(result.qualityMessageKu, 'error');
        return;
      }
      if (result.entries.length === 0) {
        setExtractFileName(fileName);
        setExtractResult(result);
        setCandidates([]);
        showNotice('لەم فایلەدا هیچ زاراوەیەکی ڕوونی «سەرچاوە : وەرگێڕان» نەدۆزرایەوە.', 'info');
        return;
      }
      const cleanTitle = fileName.replace(/_djvu\.txt$/i, '').replace(/\.txt$/i, '').trim();
      const updated = upsertReferenceDictionary({
        identifier,
        fileName,
        title: cleanTitle,
        entries: result.entries.map((e) => ({ source: e.source, target: e.target })),
      });
      setActiveRefDicts(updated);
      setExtractFileName(fileName);
      setExtractResult(result);
      setCandidates(
        result.entries.slice(0, 80).map((e, idx) => ({
          id: idx,
          selected: true,
          source: e.source,
          target: e.target,
          normalized: e.normalized,
        }))
      );
      showNotice(
        `«${cleanTitle}» بە ${result.entries.length.toLocaleString()} زاراوەوە چالاک کرا و لە وەرگێڕانەکانی داهاتوودا خۆکارانە بەکاردێت.`,
        'success'
      );
    } catch (err: any) {
      showNotice(err?.message || 'نەتوانرا هەموو فەرهەنگەکە چالاک بکرێت.', 'error');
    } finally {
      setFullImportLoading(null);
    }
  };

  const handleRemoveRefDict = (id: string) => {
    const next = removeReferenceDictionary(id);
    setActiveRefDicts(next);
    showNotice('فەرهەنگەکە لە لیستی چالاکەکان لادرا.', 'info');
  };

  const handleLockSelected = async () => {
    const chosen = candidates.filter((c) => c.selected && c.source.trim() && c.target.trim());
    if (chosen.length === 0) {
      showNotice('هیچ زاراوەیەکت هەڵنەبژاردووە.', 'info');
      return;
    }

    let next = loadGlossary();
    const toSync = [];
    for (const entry of chosen) {
      const note = extractFileName ? `Archive.org: ${selectedId} / ${extractFileName}` : 'Archive.org';
      next = addGlossaryTerm(next, entry.source, entry.target, note);
      const saved = next.find((t) => t.source.toLowerCase() === entry.source.trim().toLowerCase());
      if (saved) toSync.push(saved);
    }

    if (user?.emailVerified && toSync.length > 0) {
      await Promise.all(toSync.slice(0, 50).map((t) => upsertCloudGlossaryTerm(t).catch(() => {})));
    }
    window.dispatchEvent(new Event('mam-werger:glossary-synced'));
    showNotice(`${chosen.length} زاراوە لە فەرهەنگۆکی قفڵکراودا پاشەکەوت کران.`, 'success');
  };

  const handleLockBuiltinEntry = async (entry: BuiltinDictionaryEntry) => {
    const note = entry.note ? `${entry.domain} · ${entry.note}` : entry.domain;
    const next = addGlossaryTerm(loadGlossary(), entry.source, entry.target, note);
    const saved = next.find((t) => t.source.toLowerCase() === entry.source.trim().toLowerCase());
    if (saved && user?.emailVerified) {
      await upsertCloudGlossaryTerm(saved).catch(() => {});
    }
    window.dispatchEvent(new Event('mam-werger:glossary-synced'));
    showNotice(`«${entry.source}» لە فەرهەنگۆکدا قفڵ کرا.`, 'success');
  };

  const selectedCount = candidates.filter((c) => c.selected).length;

  if (!authReady) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500 text-sm gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[#7F1D1D]" />
        <span>بارکردن...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-8 sm:p-12 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-[#7F1D1D]/10 text-[#7F1D1D] flex items-center justify-center mx-auto">
          <BookOpen className="w-6 h-6" />
        </div>
        <div className="max-w-md mx-auto space-y-2">
          <h3 className="text-base font-semibold text-slate-900">
            گەڕان لە فەرهەنگە کوردییەکان و ئارکایڤی ئینتەرنێت
          </h3>
          <p className="text-sm text-slate-500 leading-relaxed">
            بۆ گەڕان لە کۆگای فەرهەنگەکانی Archive.org، پشکنینی کوالێتیی OCR، و پاشەکەوتکردنی زاراوەکان لە فەرهەنگۆکی تایبەتتدا، تکایە بچۆ ژوورەوە.
          </p>
        </div>
        <button
          type="button"
          onClick={() => signInWithGoogle()}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#7F1D1D] hover:bg-[#681616] text-white text-sm font-medium rounded-lg transition-colors"
        >
          <LogIn className="w-4 h-4" />
          <span>چوونەژوورەوە بە Google</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Sub-navigation + status notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('archive')}
            className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'archive'
                ? 'bg-white text-[#7F1D1D] border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            فەرهەنگەکانی Archive.org
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('builtin')}
            className={`px-3.5 py-2 rounded-md text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
              activeTab === 'builtin'
                ? 'bg-white text-[#7F1D1D] border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            فەرهەنگی ناوخۆیی ({builtinStats?.totalEntries ?? 250})
          </button>
        </div>

        <a
          href={archiveSearchUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#7F1D1D] px-2.5 py-1.5"
        >
          <span>کردنەوە لە archive.org</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-sm flex items-center gap-2 ${
            notice.tone === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : notice.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-slate-50 border-slate-200 text-slate-800'
          }`}
        >
          {notice.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {activeRefDicts.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              فەرهەنگە چالاکەکان لە وەرگێڕاندا ({activeRefDicts.length})
            </span>
            <span className="text-slate-500 tabular-nums">
              {activeRefDicts
                .reduce((sum, d) => sum + d.entries.length, 0)
                .toLocaleString()}{' '}
              زاراوەی ئامادە
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeRefDicts.map((dict) => (
              <div
                key={dict.id}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
              >
                <span className="font-medium text-slate-800 max-w-[200px] truncate" dir="auto">
                  {dict.title}
                </span>
                <span className="font-mono text-[11px] text-[#7F1D1D] tabular-nums">
                  {dict.entries.length.toLocaleString()}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveRefDict(dict.id)}
                  className="text-slate-400 hover:text-red-700"
                  aria-label="سڕینەوەی فەرهەنگ"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'archive' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[520px]">
          {/* Left: Archive search results */}
          <section className="lg:col-span-5 bg-white rounded-xl border border-slate-200 flex flex-col overflow-hidden lg:max-h-[calc(100dvh-12rem)]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runArchiveSearch(archiveQuery, 1);
              }}
              className="p-3 border-b border-slate-200 space-y-2 shrink-0"
            >
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={archiveQuery}
                    onChange={(e) => setArchiveQuery(e.target.value)}
                    placeholder="گەڕان لە Archive.org (نموونە: فەرهەنگ)..."
                    className="w-full pr-9 pl-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:bg-white focus:border-[#7F1D1D] focus:outline-none min-h-[40px]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={archiveLoading}
                  className="px-4 py-2 bg-[#7F1D1D] hover:bg-[#681616] disabled:opacity-60 text-white text-xs sm:text-sm font-medium rounded-lg whitespace-nowrap min-h-[40px]"
                >
                  {archiveLoading ? 'گەڕان...' : 'گەڕان'}
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="tabular-nums">
                  {archiveNumFound} ئەنجام لە Archive.org (تەنها دەق و کتێب)
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={archivePage <= 1 || archiveLoading}
                    onClick={() => runArchiveSearch(archiveQuery, archivePage - 1)}
                    className="p-1 rounded hover:bg-slate-100 disabled:opacity-40"
                    aria-label="پەڕەی پێشوو"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono tabular-nums">{archivePage}</span>
                  <button
                    type="button"
                    disabled={archivePage * 15 >= archiveNumFound || archiveLoading}
                    onClick={() => runArchiveSearch(archiveQuery, archivePage + 1)}
                    className="p-1 rounded hover:bg-slate-100 disabled:opacity-40"
                    aria-label="پەڕەی داهاتوو"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </form>

            {archiveError && (
              <div className="p-3 bg-red-50 border-b border-red-200 text-xs text-red-800">
                {archiveError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {archiveLoading && archiveItems.length === 0 ? (
                <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-[#7F1D1D]" />
                  <span>گەڕان لە ئارکایڤدا...</span>
                </div>
              ) : archiveItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  هیچ ئەنجامێک نەدۆزرایەوە.
                </div>
              ) : (
                archiveItems.map((item) => {
                  const isSelected = selectedId === item.identifier;
                  return (
                    <button
                      key={item.identifier}
                      type="button"
                      onClick={() => handleOpenItem(item.identifier)}
                      className={`w-full text-right p-3.5 hover:bg-slate-50 transition-colors flex flex-col gap-1 ${
                        isSelected ? 'bg-[#7F1D1D]/[0.05]' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={`text-sm font-medium leading-snug line-clamp-2 ${
                            isSelected ? 'text-[#7F1D1D]' : 'text-slate-900'
                          }`}
                          dir="auto"
                        >
                          {item.title}
                        </span>
                        {item.hasTextFile && (
                          <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            TXT
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap">
                        {item.creator && <span className="truncate max-w-[160px]">{item.creator}</span>}
                        {item.year && <span className="font-mono tabular-nums">{item.year}</span>}
                        <span className="font-mono tabular-nums">
                          {item.downloads.toLocaleString()} داگرتن
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          {/* Right: File list & OCR quality inspector */}
          <section className="lg:col-span-7 bg-white rounded-xl border border-slate-200 flex flex-col overflow-hidden lg:max-h-[calc(100dvh-12rem)]">
            {!selectedId ? (
              <div className="flex-1 flex flex-col items-center justify-center p-10 text-center gap-2 text-slate-500">
                <BookOpen className="w-8 h-8 text-slate-300" />
                <p className="text-sm font-medium text-slate-700">
                  فەرهەنگێک لە لیستەکە هەڵبژێرە
                </p>
                <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
                  ئێمە پێش هاوردەکردنی هەر زاراوەیەک، کوالێتیی دەقی OCR دەپشکنین و فایلە تێکچووەکان ڕەت دەکەینەوە بۆ پاراستنی پاکیی وەرگێڕان.
                </p>
              </div>
            ) : itemLoading ? (
              <div className="flex-1 flex items-center justify-center gap-2 text-sm text-slate-500 p-10">
                <Loader2 className="w-4 h-4 animate-spin text-[#7F1D1D]" />
                <span>بارکردنی فایلەکانی ئەم فەرهەنگە...</span>
              </div>
            ) : itemDetails ? (
              <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
                {/* Item Header */}
                <div className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-900" dir="auto">
                        {itemDetails.title}
                      </h3>
                      <div className="text-xs text-slate-500 mt-1 flex items-center gap-3 flex-wrap">
                        {itemDetails.creator && <span>{itemDetails.creator}</span>}
                        {itemDetails.year && (
                          <span className="font-mono tabular-nums">{itemDetails.year}</span>
                        )}
                      </div>
                    </div>
                    <a
                      href={sanitizeExternalUrl(itemDetails.archiveUrl) || 'https://archive.org'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#7F1D1D] hover:underline shrink-0 whitespace-nowrap"
                    >
                      <span>پەڕەی سەرچاوە</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>

                  <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                    <span>
                      سەرچاوە:{' '}
                      {sanitizeExternalUrl(itemDetails.licenseUrl) ? (
                        <a
                          href={sanitizeExternalUrl(itemDetails.licenseUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#7F1D1D] hover:underline"
                          dir="ltr"
                        >
                          {sanitizeExternalUrl(itemDetails.licenseUrl)}
                        </a>
                      ) : (
                        'Archive.org'
                      )}
                    </span>
                    <span className="text-slate-400 font-mono">{itemDetails.files.length} فایل</span>
                  </div>
                </div>

                {/* Files List */}
                <div className="p-4 space-y-2">
                  <h4 className="text-xs font-semibold text-slate-600">فایلە بەردەستەکان</h4>
                  {itemDetails.files.length === 0 ? (
                    <p className="text-xs text-slate-500">هیچ فایلی PDF/TXT نەدۆزرایەوە.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto">
                      {itemDetails.files.map((file) => {
                        const activeFile = extractFileName === file.name;
                        return (
                          <div
                            key={file.name}
                            className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border text-xs ${
                              activeFile
                                ? 'border-[#7F1D1D]/40 bg-[#7F1D1D]/[0.04]'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="truncate font-medium text-slate-800" dir="auto">
                                {file.name}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono shrink-0">
                                {formatSize(file.sizeBytes)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {file.isInspectableText && (
                                <>
                                  <button
                                    type="button"
                                    disabled={fullImportLoading !== null || extractLoading}
                                    onClick={() =>
                                      handleImportFullDictionary(itemDetails.identifier, file.name)
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#7F1D1D] hover:bg-[#681616] disabled:opacity-50 text-white rounded-md font-medium whitespace-nowrap"
                                  >
                                    {fullImportLoading === file.name ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Download className="w-3 h-3" />
                                    )}
                                    <span>
                                      {fullImportLoading === file.name
                                        ? 'چالاککردن...'
                                        : 'چالاککردنی هەمووی'}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={extractLoading || fullImportLoading !== null}
                                    onClick={() =>
                                      handleInspectFile(itemDetails.identifier, file.name, 0)
                                    }
                                    className="px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-700 rounded-md font-medium whitespace-nowrap"
                                  >
                                    {extractLoading && activeFile ? 'پشکنین...' : 'پێداچوونەوە'}
                                  </button>
                                </>
                              )}
                              <a
                                href={file.downloadUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-md"
                                title="کردنەوەی فایل لە ئارکایڤ"
                                aria-label="کردنەوەی فایل"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* OCR Analysis & Candidate Review */}
                {(extractLoading || extractResult) && (
                  <div className="p-4 space-y-3 bg-slate-50/50">
                    {extractLoading ? (
                      <div className="py-8 flex items-center justify-center gap-2 text-sm text-slate-600">
                        <Loader2 className="w-4 h-4 animate-spin text-[#7F1D1D]" />
                        <span>خەریکی پشکنینی کوالێتیی OCR و دەرهێنانی زاراوەکانە...</span>
                      </div>
                    ) : extractResult ? (
                      <>
                        <div
                          className={`p-3 rounded-lg border text-xs leading-relaxed flex items-start gap-2.5 ${
                            extractResult.quality === 'UNUSABLE_MOJIBAKE'
                              ? 'bg-red-50 border-red-200 text-red-900'
                              : extractResult.quality === 'USABLE_OCR'
                              ? 'bg-amber-50 border-amber-200 text-amber-900'
                              : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          {extractResult.quality === 'UNUSABLE_MOJIBAKE' ? (
                            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          )}
                          <div className="space-y-1 flex-1">
                            <p className="font-medium">{extractResult.qualityMessageKu}</p>
                            <div className="flex items-center gap-3 text-[11px] opacity-80 font-mono tabular-nums flex-wrap">
                              <span>
                                پیتەکانی کوردی/عەرەبی: {Math.round(extractResult.stats.arabicRatio * 100)}%
                              </span>
                              <span>ژاوەژاو: {Math.round(extractResult.stats.noiseRatio * 100)}%</span>
                              <span>دۆزراوە: {extractResult.entries.length}</span>
                              <span>
                                بەش: {formatSize(extractResult.offsetBytes)} –{' '}
                                {formatSize(extractResult.offsetBytes + extractResult.bytesRead)}
                                {extractResult.totalBytes
                                  ? ` / ${formatSize(extractResult.totalBytes)}`
                                  : ''}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            {extractResult.nextOffsetBytes !== null && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleInspectFile(
                                    extractResult.identifier,
                                    extractResult.fileName,
                                    extractResult.nextOffsetBytes!
                                  )
                                }
                                className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-xs font-medium text-slate-700"
                              >
                                بەشی داهاتوو (١٢٠ KB)
                              </button>
                            )}
                            {extractResult.offsetBytes > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleInspectFile(
                                    extractResult.identifier,
                                    extractResult.fileName,
                                    0
                                  )
                                }
                                className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-xs font-medium text-slate-600"
                              >
                                گەڕانەوە بۆ سەرەتا
                              </button>
                            )}
                          </div>

                          {candidates.length > 0 && (
                            <button
                              type="button"
                              onClick={handleLockSelected}
                              disabled={selectedCount === 0}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#7F1D1D] hover:bg-[#681616] disabled:opacity-50 text-white rounded-lg text-xs font-semibold"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>قفڵکردنی هەڵبژێردراوەکان ({selectedCount})</span>
                            </button>
                          )}
                        </div>

                        {candidates.length > 0 && (
                          <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-100 max-h-80 overflow-y-auto">
                            {candidates.map((cand) => (
                              <div key={cand.id} className="p-2.5 flex items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={cand.selected}
                                  onChange={() =>
                                    setCandidates((prev) =>
                                      prev.map((c) =>
                                        c.id === cand.id ? { ...c, selected: !c.selected } : c
                                      )
                                    )
                                  }
                                  className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D] shrink-0"
                                />
                                <input
                                  type="text"
                                  value={cand.source}
                                  dir="auto"
                                  onChange={(e) =>
                                    setCandidates((prev) =>
                                      prev.map((c) =>
                                        c.id === cand.id ? { ...c, source: e.target.value } : c
                                      )
                                    )
                                  }
                                  className="flex-1 min-w-0 px-2 py-1 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:border-[#7F1D1D] focus:outline-none"
                                />
                                <span className="text-slate-300 shrink-0">→</span>
                                <input
                                  type="text"
                                  value={cand.target}
                                  dir="auto"
                                  onChange={(e) =>
                                    setCandidates((prev) =>
                                      prev.map((c) =>
                                        c.id === cand.id ? { ...c, target: e.target.value } : c
                                      )
                                    )
                                  }
                                  className="flex-1 min-w-0 px-2 py-1 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:border-[#7F1D1D] focus:outline-none"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </section>
        </div>
      ) : (
        /* Built-in 250-entry Kurdish Sorani Lexicon Explorer */
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={builtinQuery}
                  onChange={(e) => setBuiltinQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') loadBuiltin(builtinQuery, builtinDomain);
                  }}
                  placeholder="گەڕان لە فەرهەنگی ناوخۆیی (ئینگلیزی، عەرەبی یان کوردی)..."
                  className="w-full pr-9 pl-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm focus:bg-white focus:border-[#7F1D1D] focus:outline-none min-h-[40px]"
                />
              </div>
              <select
                value={builtinDomain}
                onChange={(e) => {
                  const next = e.target.value;
                  setBuiltinDomain(next);
                  loadBuiltin(builtinQuery, next);
                }}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm min-h-[40px]"
              >
                {Object.entries(DOMAIN_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                    {key !== 'all' && builtinStats?.byDomain[key]
                      ? ` (${builtinStats.byDomain[key]})`
                      : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => loadBuiltin(builtinQuery, builtinDomain)}
                className="px-4 py-2 bg-[#7F1D1D] hover:bg-[#681616] text-white text-sm font-medium rounded-lg min-h-[40px]"
              >
                گەڕان
              </button>
            </div>
            {builtinStats && (
              <p className="text-xs text-slate-500">
                ئەم فەرهەنگە بە شێوەی خۆکار لە کاتی وەرگێڕانی ئینگلیزی و عەرەبی بۆ کوردیی سۆرانی بەکاردێت (ئینگلیزی:{' '}
                {builtinStats.bySourceLang.en || 0} · عەرەبی: {builtinStats.bySourceLang.ar || 0}).
                هەر زاراوەیەک قفڵ بکەیت پێشینە وەردەگرێت.
              </p>
            )}
          </div>

          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {builtinLoading ? (
              <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-[#7F1D1D]" />
                <span>بارکردن...</span>
              </div>
            ) : builtinEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                هیچ زاراوەیەک نەدۆزرایەوە.
              </div>
            ) : (
              builtinEntries.map((entry, idx) => (
                <div
                  key={`${entry.source}-${idx}`}
                  className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-medium text-slate-900" dir="auto">
                        {entry.source}
                      </span>
                      <span className="text-slate-300">→</span>
                      <span className="font-semibold text-[#7F1D1D]" dir="auto">
                        {entry.target}
                      </span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {DOMAIN_LABELS[entry.domain] || entry.domain}
                      </span>
                    </div>
                    {entry.note && (
                      <p className="text-xs text-slate-500 truncate">{entry.note}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleLockBuiltinEntry(entry)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-[#7F1D1D] hover:text-[#7F1D1D] rounded-md shrink-0 whitespace-nowrap"
                  >
                    <Lock className="w-3 h-3" />
                    <span>قفڵکردن</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
};
