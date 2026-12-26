import React, { useEffect, useState, useRef, lazy, Suspense } from 'react';
import { getLibraryItems, deleteLibraryItem } from '../services/libraryService';
import { LibraryItem, getLanguageDirection, SourceLanguage, Language } from '../types';
import {
  BookOpen,
  Calendar,
  ArrowLeft,
  ArrowRight,
  RefreshCw,
  Search,
  X,
  Trash2,
  Copy,
  Check,
  Loader2,
  Cloud,
  Download,
  ExternalLink,
  CheckCheck,
  FileCode2,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { useAuth } from '../contexts/AuthContext';
import { exportBilingualToWord, exportToPdf } from '../lib/exportUtils';
import { SIGNED_OUT_EVENT } from '../lib/userCache';
import { copyTextToClipboard } from '../lib/clipboard';
import { countArabicKurdishIssues } from '../lib/liveIntegrity';
import { KurdishLanguageEngine } from '../services/kurdishEngine';

const ArchiveDictionaryPanel = lazy(() =>
  import('../components/dictionary/ArchiveDictionaryPanel').then((m) => ({
    default: m.ArchiveDictionaryPanel,
  }))
);

const AppSourcePanel = lazy(() =>
  import('../components/library/AppSourcePanel').then((m) => ({
    default: m.AppSourcePanel,
  }))
);

interface MatchResult {
  hasMatch: boolean;
  label: string | null;
}

const checkMatch = (item: LibraryItem, query: string): MatchResult => {
  const q = query.trim().toLowerCase();
  if (!q) return { hasMatch: true, label: null };

  const translatedText = (item.translated_content || '').toLowerCase();
  const sourceText = (item.source_content || '').toLowerCase();
  const langs = `${item.source_lang || ''} ${item.target_lang || ''}`.toLowerCase();

  if (translatedText.includes(q)) return { hasMatch: true, label: 'لە دەقی وەرگێڕدراودا' };
  if (sourceText.includes(q)) return { hasMatch: true, label: 'لە دەقی سەرچاوەدا' };
  if (langs.includes(q)) return { hasMatch: true, label: 'لە زمانەکاندا' };
  return { hasMatch: false, label: null };
};

interface LibraryViewProps {
  onOpenInLab?: (item: LibraryItem) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({ onOpenInLab }) => {
  const { user, authReady, signInWithGoogle } = useAuth();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<LibraryItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'archive' | 'dictionaries' | 'source'>('archive');
  const loadSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const loadLibrary = async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getLibraryItems();
      if (seq !== loadSeqRef.current) return;
      setItems(data);
    } catch {
      if (seq !== loadSeqRef.current) return;
      setLoadError('نەتوانرا کتێبخانە لە هەور بار بکرێت.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!authReady) return;
    setSelectedItem(null);
    loadLibrary();
  }, [authReady, user?.uid]);

  useEffect(() => {
    const onSignedOut = () => {
      loadSeqRef.current += 1;
      setItems([]);
      setSelectedItem(null);
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => {
      window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleDelete = async (id: string) => {
    try {
      await deleteLibraryItem(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
      if (selectedItem?.id === id) {
        setSelectedItem(null);
      }
    } catch {
      setLoadError('نەتوانرا ئەم بابەتە بسڕدرێتەوە.');
    }
  };

  const handleCopy = async (text: string, id: string) => {
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      setLoadError('نەتوانرا دەقەکە کۆپی بکرێت.');
      return;
    }
    setCopiedId(id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedId(null);
    }, 1800);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-slate-500 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-[#7F1D1D]" />
        <p className="text-sm">بارکردنی کتێبخانە...</p>
      </div>
    );
  }

  const filteredItems = items.filter((item) => checkMatch(item, searchQuery).hasMatch);

  return (
    <div className="flex-1 flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1.5 w-fit max-w-full">
        <button
          type="button"
          onClick={() => setActiveSection('archive')}
          className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
            activeSection === 'archive'
              ? 'bg-[#7F1D1D] text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          ئەرشیفی وەرگێڕان ({filteredItems.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('dictionaries')}
          className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
            activeSection === 'dictionaries'
              ? 'bg-[#7F1D1D] text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          فەرهەنگە کوردییەکان (Archive.org)
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('source')}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
            activeSection === 'source'
              ? 'bg-[#7F1D1D] text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
          title="بینینی فایل و کۆدەکانی ئەپ و داگرتن وەک PDF"
        >
          <FileCode2 className="w-4 h-4 shrink-0" />
          <span>کۆد و فایلەکانی ئەپ (PDF)</span>
        </button>
      </div>

      {activeSection === 'dictionaries' ? (
        <Suspense
          fallback={
            <div className="flex items-center justify-center py-20 text-slate-500 text-sm gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-[#7F1D1D]" />
              <span>بارکردنی فەرهەنگەکان...</span>
            </div>
          }
        >
          <ArchiveDictionaryPanel />
        </Suspense>
      ) : activeSection === 'source' ? (
        <Suspense
          fallback={
            <div className="flex items-center justify-center py-20 text-slate-500 text-sm gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-[#7F1D1D]" />
              <span>بارکردنی فایل و کۆدەکانی ئەپ...</span>
            </div>
          }
        >
          <AppSourcePanel />
        </Suspense>
      ) : (
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[520px]">
      {/* List Pane (hidden on mobile when an item is open) */}
      <section
        className={`${
          selectedItem ? 'hidden lg:flex' : 'flex'
        } lg:col-span-4 bg-white rounded-xl border border-slate-200 flex-col overflow-hidden min-h-[420px] lg:max-h-[calc(100dvh-8.5rem)]`}
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="w-4 h-4 text-[#7F1D1D] shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 whitespace-nowrap">ئەرشیف</h2>
            <span className="text-xs text-slate-400 font-mono tabular-nums">{filteredItems.length}</span>
          </div>
          <button
            type="button"
            onClick={loadLibrary}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors min-h-[36px] min-w-[36px] flex items-center justify-center"
            aria-label="نوێکردنەوە"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <Cloud className={`w-3.5 h-3.5 shrink-0 ${user ? 'text-emerald-600' : 'text-slate-400'}`} />
            <span className="truncate">
              {user ? 'هاوکاتکراو لەگەڵ هەور' : 'پاشەکەوتی ناوخۆیی'}
            </span>
          </div>
          {!user && (
            <button
              type="button"
              onClick={() => signInWithGoogle()}
              className="text-[#7F1D1D] font-medium hover:underline whitespace-nowrap shrink-0"
            >
              چوونەژوورەوە
            </button>
          )}
        </div>

        {loadError && (
          <div className="px-4 py-2 border-b border-red-200 bg-red-50 text-xs text-red-800 shrink-0">
            {loadError}
          </div>
        )}

        <div className="p-3 border-b border-slate-100 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="گەڕان لە ئەرشیف..."
              className="w-full pr-9 pl-9 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#7F1D1D] focus:outline-none min-h-[40px]"
              dir="rtl"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                aria-label="پاککردنەوەی گەڕان"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filteredItems.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-sm">
              {searchQuery
                ? 'هیچ ئەنجامێک بۆ گەڕانەکەت نەدۆزرایەوە.'
                : 'کتێبخانەکە چۆڵە. هەر وەرگێڕانێک پاشەکەوت بکەیت لێرە دەردەکەوێت.'}
            </div>
          ) : (
            filteredItems.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const match = checkMatch(item, searchQuery);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedItem(item)}
                  className={`w-full text-right p-4 transition-colors hover:bg-slate-50 flex flex-col gap-1.5 ${
                    isSelected ? 'bg-[#7F1D1D]/[0.05]' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className={`truncate font-medium ${isSelected ? 'text-[#7F1D1D]' : 'text-slate-700'}`}>
                      {item.source_lang} · {item.target_lang}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-[11px] text-slate-400">
                      {new Date(item.created_at).toLocaleDateString()}
                    </span>
                  </div>
                  <p
                    className="text-sm text-slate-800 line-clamp-2 leading-relaxed w-full"
                    dir={getLanguageDirection(item.source_lang as SourceLanguage)}
                  >
                    {item.source_content}
                  </p>
                  {searchQuery && match.label && (
                    <span className="text-[11px] text-[#7F1D1D]">{match.label}</span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </section>

      {/* Detail Pane */}
      <section
        className={`${
          selectedItem ? 'flex' : 'hidden lg:flex'
        } lg:col-span-8 bg-white rounded-xl border border-slate-200 flex-col overflow-hidden min-h-[420px] lg:max-h-[calc(100dvh-8.5rem)]`}
      >
        {selectedItem ? (
          <>
            <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  className="lg:hidden p-2 -mr-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
                  aria-label="گەڕانەوە بۆ لیست"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 truncate">
                    <span>{selectedItem.source_lang}</span>
                    <ArrowLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="text-[#7F1D1D]">{selectedItem.target_lang}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5 tabular-nums">
                    <Calendar className="w-3 h-3 shrink-0" />
                    <span>{new Date(selectedItem.created_at).toLocaleString()}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
                {selectedItem.translated_content && (
                  <>
                    {onOpenInLab && (
                      <button
                        type="button"
                        onClick={() => onOpenInLab(selectedItem)}
                        className="flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-white bg-[#7F1D1D] border border-[#7F1D1D] rounded-lg hover:bg-[#681616] transition-colors min-h-[40px] whitespace-nowrap"
                        title="ناردنەوەی ئەم وەرگێڕانە بۆ تاقیگە بۆ دەستکاری و پشکنین"
                      >
                        <ExternalLink className="w-4 h-4 shrink-0" />
                        <span>کردنەوە لە تاقیگە</span>
                      </button>
                    )}
                    {selectedItem.target_lang === Language.KURDISH &&
                      countArabicKurdishIssues(selectedItem.translated_content) > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const cleaned = KurdishLanguageEngine.normalizeKurdishText(
                              selectedItem.translated_content
                            );
                            const updated = { ...selectedItem, translated_content: cleaned };
                            setSelectedItem(updated);
                            setItems((prev) =>
                              prev.map((it) => (it.id === updated.id ? updated : it))
                            );
                          }}
                          className="flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors min-h-[40px] whitespace-nowrap"
                          title="ڕاستکردنەوەی پیتە عەرەبییەکان بۆ کوردی سۆرانی (لە پێشانداندا)"
                        >
                          <CheckCheck className="w-4 h-4 shrink-0" />
                          <span className="tabular-nums">
                            ڕێنووس ({countArabicKurdishIssues(selectedItem.translated_content)})
                          </span>
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() =>
                        exportToPdf({
                          sourceContent: selectedItem.source_content,
                          translatedContent: selectedItem.translated_content,
                          sourceLang: selectedItem.source_lang,
                          targetLang: selectedItem.target_lang,
                          bilingual: true,
                          title: 'Mam Wergêr — وەرگێڕانی دووستوونی',
                        })
                      }
                      className="flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-[#7F1D1D] bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors min-h-[40px] whitespace-nowrap"
                      title="داگرتنی PDFی دووستوونی"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        exportBilingualToWord({
                          sourceContent: selectedItem.source_content,
                          translatedContent: selectedItem.translated_content,
                          sourceLang: selectedItem.source_lang,
                          targetLang: selectedItem.target_lang,
                          fileName: 'MamWerger_Bilingual.docx',
                        })
                      }
                      className="flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors min-h-[40px] whitespace-nowrap"
                      title="داگرتنی Wordی دووستوونی"
                    >
                      <Download className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>Word دووستوونی</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(selectedItem.translated_content, selectedItem.id)}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors min-h-[40px] whitespace-nowrap"
                    >
                      {copiedId === selectedItem.id ? (
                        <Check className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Copy className="w-4 h-4 text-slate-500" />
                      )}
                      <span>{copiedId === selectedItem.id ? 'کۆپی کرا' : 'کۆپی'}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => handleDelete(selectedItem.id)}
                  className="flex items-center justify-center p-2 text-slate-500 hover:text-[#7F1D1D] hover:bg-red-50 border border-slate-200 rounded-lg transition-colors min-h-[40px] min-w-[40px]"
                  aria-label="سڕینەوە"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
              <div>
                <h3 className="text-xs font-semibold text-slate-500 mb-2">دەقی سەرچاوە</h3>
                <div
                  className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-800 leading-relaxed whitespace-pre-wrap"
                  dir={getLanguageDirection(selectedItem.source_lang as SourceLanguage)}
                >
                  {selectedItem.source_content}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-[#7F1D1D] mb-2">ئەنجامی وەرگێڕان</h3>
                <div
                  className="p-4 sm:p-5 rounded-lg bg-white border border-slate-200 text-[15px] text-slate-900 leading-8"
                  dir={getLanguageDirection(selectedItem.target_lang as Language)}
                >
                  {selectedItem.translated_content ? (
                    <div className="markdown-body">
                      <ReactMarkdown>{selectedItem.translated_content}</ReactMarkdown>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-400">هێشتا وەرگێڕانێک بۆ ئەم بابەتە نییە.</p>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 gap-2">
            <BookOpen className="w-8 h-8 text-slate-300" />
            <p className="text-sm text-slate-500">بابەتێک لە لیستەکە هەڵبژێرە بۆ بینینی وردەکارییەکان.</p>
          </div>
        )}
      </section>
        </div>
      )}
    </div>
  );
};