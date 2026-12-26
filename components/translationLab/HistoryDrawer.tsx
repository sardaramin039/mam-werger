import React, { useState, useMemo, useEffect } from 'react';
import { HistoryItem, getLanguageDirection } from '../../types';
import { History, X, Trash2, Search, FileText, Image as ImageIcon, Headphones, Link as LinkIcon } from 'lucide-react';

const TYPE_META: Record<string, { label: string; icon: React.ElementType }> = {
  text: { label: 'دەق', icon: FileText },
  file: { label: 'فایل', icon: FileText },
  document: { label: 'بەڵگەنامە', icon: FileText },
  link: { label: 'بەستەر', icon: LinkIcon },
  live: { label: 'وێنە', icon: ImageIcon },
  audio: { label: 'دەنگ', icon: Headphones },
  video: { label: 'ڤیدیۆ', icon: Headphones },
};

interface HistoryDrawerProps {
  showHistory?: boolean;
  history: HistoryItem[];
  onClose: () => void;
  onLoadItem?: (item: HistoryItem) => void;
  onSelectHistory?: (item: HistoryItem) => void;
  onDeleteHistoryItem?: (id: string) => void;
  onClearHistory: () => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  showHistory = true,
  history,
  onClose,
  onLoadItem,
  onSelectHistory,
  onDeleteHistoryItem,
  onClearHistory,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!showHistory) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showHistory, onClose]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (item) =>
        item.sourceContent?.toLowerCase().includes(q) ||
        item.translatedContent?.toLowerCase().includes(q) ||
        item.sourceLang?.toLowerCase().includes(q) ||
        item.targetLang?.toLowerCase().includes(q)
    );
  }, [history, searchQuery]);

  if (!showHistory) return null;

  const handleSelect = (item: HistoryItem) => {
    if (onSelectHistory) onSelectHistory(item);
    else if (onLoadItem) onLoadItem(item);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] z-50 flex justify-start"
      dir="rtl"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="مێژووی وەرگێڕانەکان"
        className="bg-white w-full max-w-md h-full border-l border-slate-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <History className="text-[#7F1D1D] w-5 h-5 shrink-0" />
            <h3 className="font-semibold text-base text-slate-900">مێژووی وەرگێڕانەکان</h3>
            <span className="text-xs text-slate-400 font-mono tabular-nums">{history.length}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="داخستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search */}
        {history.length > 0 && (
          <div className="px-4 py-3 border-b border-slate-100 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="گەڕان لە مێژوو..."
                className="w-full pr-9 pl-9 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#7F1D1D] focus:outline-none min-h-[40px]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  aria-label="پاککردنەوە"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {filtered.length === 0 ? (
            <div className="text-center py-16 px-6 text-sm text-slate-500">
              {searchQuery ? 'هیچ ئەنجامێک نەدۆزرایەوە.' : 'هێشتا هیچ مێژوویەک تۆمار نەکراوە.'}
            </div>
          ) : (
            filtered.map((item) => {
              const meta = TYPE_META[item.inputType] || TYPE_META.text;
              const Icon = meta.icon;
              return (
                <div
                  key={item.id}
                  onClick={() => handleSelect(item)}
                  className="px-5 py-3.5 hover:bg-slate-50 cursor-pointer transition-colors group flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon className="w-3.5 h-3.5 text-[#7F1D1D] shrink-0" />
                      <span className="font-medium text-slate-700">{meta.label}</span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400">
                        {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    {onDeleteHistoryItem && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteHistoryItem(item.id);
                        }}
                        className="p-1.5 text-slate-400 hover:text-[#7F1D1D] rounded-md opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        aria-label="سڕینەوە"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p
                    className="text-sm text-slate-900 line-clamp-1 font-medium"
                    dir={getLanguageDirection(item.sourceLang)}
                  >
                    {item.sourceContent}
                  </p>
                  <p
                    className="text-xs text-slate-500 line-clamp-2 leading-relaxed"
                    dir={getLanguageDirection(item.targetLang)}
                  >
                    {item.translatedContent}
                  </p>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        {history.length > 0 && (
          <div className="p-4 border-t border-slate-200 shrink-0">
            <button
              type="button"
              onClick={onClearHistory}
              className="w-full py-2.5 border border-red-200 bg-red-50 hover:bg-red-100 text-[#7F1D1D] font-medium rounded-lg transition-colors text-sm flex items-center justify-center gap-2 min-h-[44px]"
            >
              <Trash2 className="w-4 h-4" />
              <span>سڕینەوەی هەموو مێژوو</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
