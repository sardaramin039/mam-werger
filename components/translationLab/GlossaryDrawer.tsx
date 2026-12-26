import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  BookMarked,
  X,
  Plus,
  Trash2,
  Search,
  Download,
  Upload,
  Wand2,
  Loader2,
  Check,
} from 'lucide-react';
import {
  LockedTerm,
  addGlossaryTerm,
  saveGlossary,
  upsertCloudGlossaryTerm,
  deleteCloudGlossaryTerm,
} from '../../services/glossaryService';
import { downloadTextFile } from '../../services/mediaService';
import {
  extractTermsFromSource,
  ExtractedTermSuggestion,
} from '../../services/longFormJobClient';
import { useAuth } from '../../contexts/AuthContext';

interface GlossaryDrawerProps {
  terms: LockedTerm[];
  onChange: (next: LockedTerm[]) => void;
  onClose: () => void;
  onNotify?: (text: string, tone?: 'success' | 'info' | 'error') => void;
  sourceText?: string;
  sourceLang?: string;
  targetLang?: string;
}

export const GlossaryDrawer: React.FC<GlossaryDrawerProps> = ({
  terms,
  onChange,
  onClose,
  onNotify,
  sourceText = '',
  sourceLang = 'Auto-Detect',
  targetLang = 'Kurdish (Sorani)',
}) => {
  const { user } = useAuth();
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [suggestions, setSuggestions] = useState<ExtractedTermSuggestion[]>([]);
  const importInputRef = useRef<HTMLInputElement>(null);

  const handleAutoExtract = async () => {
    if (!sourceText.trim()) {
      onNotify?.('سەرەتا دەقێک بنووسە یان فایلێک بار بکە بۆ دەرهێنانی زاراوەکان.', 'info');
      return;
    }
    setExtracting(true);
    try {
      const extracted = await extractTermsFromSource(sourceText, sourceLang, targetLang);
      const existing = new Set(terms.map((t) => t.source.trim().toLowerCase()));
      const fresh = extracted.filter((s) => !existing.has(s.source.trim().toLowerCase()));
      setSuggestions(fresh);
      if (fresh.length === 0) {
        onNotify?.('هەموو زاراوە سەرەکییەکان پێشتر لە فەرهەنگۆکدا قفڵ کراون.', 'info');
      } else {
        onNotify?.(`${fresh.length} زاراوە و ناوی گرنگ دەرهێنران.`, 'success');
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'نەتوانرا زاراوەکان دەربێنرێن.', 'error');
    } finally {
      setExtracting(false);
    }
  };

  const handleAcceptSuggestion = (sug: ExtractedTermSuggestion) => {
    const cleanSource = sug.source.trim().toLowerCase();
    const existed = terms.some((t) => t.source.toLowerCase() === cleanSource);
    const noteText = [sug.category, sug.note].filter(Boolean).join(' · ');
    const next = addGlossaryTerm(terms, sug.source, sug.target, noteText);
    onChange(next);
    const saved = next.find((t) => t.source.toLowerCase() === cleanSource);
    if (saved && user?.emailVerified) {
      upsertCloudGlossaryTerm(saved, { exists: existed }).catch(() => {});
    }
    setSuggestions((prev) => prev.filter((item) => item.source !== sug.source));
  };

  const handleAcceptAllSuggestions = () => {
    if (suggestions.length === 0) return;
    let next = [...terms];
    const toSync: Array<{ term: LockedTerm; exists: boolean }> = [];
    for (const sug of suggestions) {
      const cleanSource = sug.source.trim().toLowerCase();
      const existed = next.some((t) => t.source.toLowerCase() === cleanSource);
      const noteText = [sug.category, sug.note].filter(Boolean).join(' · ');
      next = addGlossaryTerm(next, sug.source, sug.target, noteText);
      const match = next.find((t) => t.source.toLowerCase() === cleanSource);
      if (match) toSync.push({ term: match, exists: existed });
    }
    onChange(next);
    if (user?.emailVerified && toSync.length > 0) {
      Promise.all(
        toSync.slice(0, 50).map(({ term, exists }) => upsertCloudGlossaryTerm(term, { exists }))
      ).catch(() => {});
    }
    onNotify?.(`${suggestions.length} زاراوە بە یەک کلیک قفڵ کران.`, 'success');
    setSuggestions([]);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return terms;
    return terms.filter(
      (t) =>
        t.source.toLowerCase().includes(q) ||
        t.target.toLowerCase().includes(q) ||
        (t.note || '').toLowerCase().includes(q)
    );
  }, [terms, query]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!source.trim() || !target.trim()) return;
    const cleanSource = source.trim().toLowerCase();
    const existed = terms.some((t) => t.source.toLowerCase() === cleanSource);
    const next = addGlossaryTerm(terms, source, target, note);
    onChange(next);
    const saved = next.find((t) => t.source.toLowerCase() === cleanSource);
    if (saved && user?.emailVerified) {
      upsertCloudGlossaryTerm(saved, { exists: existed }).catch(() => {
        onNotify?.('زاراوەکە بە ناوخۆیی پاشەکەوت کرا، بەڵام هاوکاتکردنی هەوری سەرکەوتوو نەبوو.', 'error');
      });
    }
    setSource('');
    setTarget('');
    setNote('');
    onNotify?.('زاراوەکە لە فەرهەنگۆکدا قفڵ کرا.', 'success');
  };

  const handleToggle = (id: string) => {
    const next = terms.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t));
    saveGlossary(next);
    onChange(next);
    const toggled = next.find((t) => t.id === id);
    if (toggled && user?.emailVerified) {
      upsertCloudGlossaryTerm(toggled, { exists: true }).catch(() => {});
    }
  };

  const handleDelete = (id: string) => {
    const next = terms.filter((t) => t.id !== id);
    saveGlossary(next);
    onChange(next);
    if (user?.emailVerified) {
      deleteCloudGlossaryTerm(id).catch(() => {});
    }
  };

  const handleExport = () => {
    downloadTextFile(
      JSON.stringify(terms, null, 2),
      'mam-werger-glossary.json',
      'application/json;charset=utf-8'
    );
    onNotify?.('فەرهەنگۆک هەناردە کرا.', 'success');
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        throw new Error('شێوازی فایلەکە دروست نییە.');
      }
      let next = [...terms];
      let added = 0;
      const toSync: LockedTerm[] = [];
      for (const entry of parsed) {
        if (typeof entry?.source === 'string' && typeof entry?.target === 'string') {
          next = addGlossaryTerm(next, entry.source, entry.target, entry.note);
          const match = next.find(
            (t) => t.source.toLowerCase() === entry.source.trim().toLowerCase()
          );
          if (match) toSync.push(match);
          added++;
        }
      }
      onChange(next);
      if (user?.emailVerified && toSync.length > 0) {
        Promise.all(toSync.slice(0, 50).map((t) => upsertCloudGlossaryTerm(t))).catch(() => {});
      }
      onNotify?.(`${added} زاراوە هاوردە کرا.`, 'success');
    } catch {
      onNotify?.('نەتوانرا فایلی فەرهەنگۆک بخوێندرێتەوە.', 'error');
    }
  };

  const activeCount = terms.filter((t) => t.enabled).length;

  return (
    <div
      className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] z-50 flex justify-start"
      dir="rtl"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="فەرهەنگۆکی قفڵکراو"
        className="bg-white w-full max-w-md h-full border-l border-slate-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookMarked className="text-[#7F1D1D] w-5 h-5 shrink-0" />
            <div className="min-w-0">
              <h3 className="font-semibold text-base text-slate-900">فەرهەنگۆکی قفڵکراو</h3>
              <p className="text-xs text-slate-500 tabular-nums">
                {activeCount} زاراوەی چالاک لە {terms.length}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="داخستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Add Form */}
        <form onSubmit={handleAdd} className="p-4 border-b border-slate-200 bg-slate-50/70 space-y-2.5 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              required
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="زاراوەی سەرچاوە (نموونە: epistemology)"
              dir="auto"
              className="h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#7F1D1D]"
            />
            <input
              type="text"
              required
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="وەرگێڕانی پەسەند (نموونە: مەعریفەناسی)"
              dir="auto"
              className="h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#7F1D1D]"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="تێبینی یان بوار (ئارەزوومەندانە)..."
              className="flex-1 h-10 px-3 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#7F1D1D]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 h-10 px-4 bg-[#7F1D1D] hover:bg-[#681616] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>زیادکردن</span>
            </button>
          </div>
        </form>

        {/* Auto-Extract Terms from Active Source */}
        {sourceText.trim().length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-white space-y-2 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-600">
                دەرهێنانی خۆکاری ناو و زاراوە لە دەقەکە
              </span>
              <button
                type="button"
                onClick={handleAutoExtract}
                disabled={extracting}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#7F1D1D]/40 hover:bg-[#7F1D1D]/5 text-[#7F1D1D] text-xs font-semibold rounded-md disabled:opacity-50 whitespace-nowrap"
              >
                {extracting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wand2 className="w-3.5 h-3.5" />
                )}
                <span>{extracting ? 'دەرهێنان...' : 'دەرهێنانی خۆکار'}</span>
              </button>
            </div>

            {suggestions.length > 0 && (
              <div className="border border-slate-200 rounded-lg bg-slate-50/60 overflow-hidden">
                <div className="px-3 py-1.5 border-b border-slate-200 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-600">
                    {suggestions.length} پێشنیار
                  </span>
                  <button
                    type="button"
                    onClick={handleAcceptAllSuggestions}
                    className="inline-flex items-center gap-1 text-[#7F1D1D] font-semibold hover:underline"
                  >
                    <Check className="w-3 h-3" />
                    <span>قفڵکردنی هەمووی</span>
                  </button>
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                  {suggestions.map((sug, i) => (
                    <div
                      key={`${sug.source}-${i}`}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs bg-white"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className="font-medium text-slate-900" dir="auto">
                            {sug.source}
                          </span>
                          <span className="text-slate-300">→</span>
                          <span className="font-semibold text-[#7F1D1D]" dir="auto">
                            {sug.target}
                          </span>
                        </div>
                        {sug.note && (
                          <p className="text-[11px] text-slate-400 truncate">{sug.note}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAcceptSuggestion(sug)}
                        className="p-1 text-slate-500 hover:text-[#7F1D1D] hover:bg-slate-100 rounded shrink-0"
                        title="قفڵکردن"
                        aria-label={`قفڵکردنی ${sug.source}`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Search */}
        {terms.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-100 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="گەڕان لە زاراوەکان..."
                className="w-full pr-9 pl-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:bg-white focus:border-[#7F1D1D] focus:outline-none min-h-[38px]"
              />
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 leading-relaxed">
              {query
                ? 'هیچ زاراوەیەک نەدۆزرایەوە.'
                : 'ئەم فەرهەنگۆکە وای لێدەکات ناوەکان و زاراوە زانستییەکانت لە تەواوی وەرگێڕانەکاندا بە یەک شێوە بمێننەوە.'}
            </div>
          ) : (
            filtered.map((term) => (
              <div key={term.id} className="px-4 py-3 flex items-center gap-3 hover:bg-slate-50 transition-colors">
                <input
                  type="checkbox"
                  checked={term.enabled}
                  onChange={() => handleToggle(term.id)}
                  className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D] shrink-0"
                  aria-label={`چالاککردنی ${term.source}`}
                />
                <div className={`flex-1 min-w-0 ${term.enabled ? '' : 'opacity-50'}`}>
                  <div className="flex items-center gap-1.5 text-sm flex-wrap">
                    <span className="font-medium text-slate-900" dir="auto">
                      {term.source}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">→</span>
                    <span className="font-semibold text-[#7F1D1D]" dir="auto">
                      {term.target}
                    </span>
                  </div>
                  {term.note && (
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{term.note}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(term.id)}
                  className="p-1.5 text-slate-400 hover:text-[#7F1D1D] rounded-md shrink-0"
                  aria-label="سڕینەوە"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Footer Import / Export */}
        <div className="p-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleImport(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-lg min-h-[40px]"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>هاوردەکردن</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={terms.length === 0}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 text-slate-700 text-xs font-medium rounded-lg min-h-[40px]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>هەناردەکردن</span>
          </button>
        </div>
      </div>
    </div>
  );
};
