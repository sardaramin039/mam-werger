import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  X,
  MessageCircle,
  FileCheck2,
  GraduationCap,
  Feather,
  Loader2,
  Copy,
  Check,
  Columns2,
  AlertCircle,
  ArrowUpLeft,
  RefreshCw,
} from 'lucide-react';
import {
  Language,
  QualityMode,
  SourceLanguage,
  TranslationStyle,
  getLanguageDirection,
} from '../../types';
import { translateContent } from '../../services/geminiService';
import {
  ACADEMIC_DOMAINS,
  PoetryOptions,
  REGISTER_SHORT_META,
} from '../../services/translationStyleRules';

interface CompareRegistersModalProps {
  initialText: string;
  sourceLang: SourceLanguage;
  targetLang: Language;
  domain: string;
  poetryOptions: PoetryOptions;
  glossaryDirective?: string;
  onApply: (translation: string, chosenStyle: TranslationStyle) => void;
  onClose: () => void;
  onNotify?: (text: string, tone?: 'success' | 'info' | 'error') => void;
}

interface SlotState {
  status: 'idle' | 'loading' | 'done' | 'error';
  text: string;
  error?: string;
}

const SLOTS: Array<{
  style: TranslationStyle;
  key: keyof typeof REGISTER_SHORT_META;
  icon: React.ElementType;
  label: string;
  desc: string;
}> = [
  {
    style: TranslationStyle.SIMPLIFIED,
    key: 'SIMPLIFIED',
    icon: MessageCircle,
    label: REGISTER_SHORT_META.SIMPLIFIED.label,
    desc: REGISTER_SHORT_META.SIMPLIFIED.shortDesc,
  },
  {
    style: TranslationStyle.FORMAL,
    key: 'FORMAL',
    icon: FileCheck2,
    label: REGISTER_SHORT_META.FORMAL.label,
    desc: REGISTER_SHORT_META.FORMAL.shortDesc,
  },
  {
    style: TranslationStyle.ACADEMIC,
    key: 'ACADEMIC',
    icon: GraduationCap,
    label: REGISTER_SHORT_META.ACADEMIC.label,
    desc: REGISTER_SHORT_META.ACADEMIC.shortDesc,
  },
  {
    style: TranslationStyle.POETIC,
    key: 'POETIC',
    icon: Feather,
    label: REGISTER_SHORT_META.POETIC.label,
    desc: REGISTER_SHORT_META.POETIC.shortDesc,
  },
];

const INITIAL_SLOTS: Record<string, SlotState> = {
  SIMPLIFIED: { status: 'idle', text: '' },
  FORMAL: { status: 'idle', text: '' },
  ACADEMIC: { status: 'idle', text: '' },
  POETIC: { status: 'idle', text: '' },
};

export const CompareRegistersModal: React.FC<CompareRegistersModalProps> = ({
  initialText,
  sourceLang,
  targetLang,
  domain,
  poetryOptions,
  glossaryDirective,
  onApply,
  onClose,
  onNotify,
}) => {
  const [sourceText, setSourceText] = useState(initialText.slice(0, 2500));
  const [activeDomain, setActiveDomain] = useState(domain || 'general');
  const [slots, setSlots] = useState<Record<string, SlotState>>(INITIAL_SLOTS);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        abortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      abortRef.current?.abort();
    };
  }, [onClose]);

  const runCompare = async () => {
    const trimmed = sourceText.trim();
    if (!trimmed) {
      onNotify?.('تکایە دەقێک بنووسە بۆ بەراوردکردن.', 'error');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setSlots({
      SIMPLIFIED: { status: 'loading', text: '' },
      FORMAL: { status: 'loading', text: '' },
      ACADEMIC: { status: 'loading', text: '' },
      POETIC: { status: 'loading', text: '' },
    });

    await Promise.allSettled(
      SLOTS.map(async (slot) => {
        try {
          const res = await translateContent(
            trimmed,
            'text',
            sourceLang,
            targetLang,
            glossaryDirective || '',
            slot.key === 'POETIC' || slot.key === 'ACADEMIC',
            false,
            QualityMode.HIGH_FIDELITY,
            slot.style,
            false,
            undefined,
            undefined,
            true,
            false,
            controller.signal,
            activeDomain,
            { ...poetryOptions, includePoeticAnalysis: false }
          );
          if (controller.signal.aborted) return;
          setSlots((prev) => ({
            ...prev,
            [slot.key]: { status: 'done', text: res.translation },
          }));
        } catch (err: any) {
          if (controller.signal.aborted || err?.name === 'AbortError') return;
          setSlots((prev) => ({
            ...prev,
            [slot.key]: {
              status: 'error',
              text: '',
              error: err?.message || 'هەڵەیەک ڕوویدا.',
            },
          }));
        }
      })
    );

    if (abortRef.current === controller) {
      abortRef.current = null;
      setIsRunning(false);
    }
  };

  useEffect(() => {
    if (initialText.trim()) {
      runCompare();
    }
    // Run automatically once on open if text is present
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify?.('دەقەکە کۆپی کرا.', 'success');
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  const targetDir = getLanguageDirection(targetLang);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-0 sm:p-4"
      dir="rtl"
      onClick={() => {
        abortRef.current?.abort();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="بەراوردی هەر چوار شێوازەکە"
        className="bg-white w-full max-w-6xl max-h-[94dvh] rounded-t-2xl sm:rounded-xl border border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-slate-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <Columns2 className="w-5 h-5 text-[#7F1D1D] shrink-0" />
            <div className="min-w-0">
              <h3 className="font-semibold text-base text-slate-900">
                بەراوردی ڕاستەوخۆی هەر ٤ شێوازەکە
              </h3>
              <p className="text-xs text-slate-500">
                سادە · فەرمی و ستاندارد · زانستی و ئەکادیمی · هۆنراوە و شیعری
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              abortRef.current?.abort();
              onClose();
            }}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="داخستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Input Bar */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col md:flex-row gap-3 shrink-0 bg-white">
          <textarea
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            rows={2}
            dir="auto"
            maxLength={2500}
            placeholder="دەق یان بەیتێکی هۆنراوە لێرە بنووسە بۆ بەراوردکردن لە هەر ٤ شێوازەکەدا..."
            className="flex-1 p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 focus:bg-white focus:border-[#7F1D1D] focus:outline-none resize-none"
          />
          <div className="flex flex-row md:flex-col justify-between gap-2 shrink-0 md:w-52">
            <select
              value={activeDomain}
              onChange={(e) => setActiveDomain(e.target.value)}
              aria-label="بواری زانستی"
              className="h-10 bg-white border border-slate-200 rounded-lg px-2.5 text-xs text-slate-800 focus:border-[#7F1D1D] focus:outline-none flex-1 md:flex-none"
            >
              {ACADEMIC_DOMAINS.map((d) => (
                <option key={d.id} value={d.id}>
                  بوار: {d.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={runCompare}
              disabled={isRunning || !sourceText.trim()}
              className="h-10 px-4 bg-[#7F1D1D] hover:bg-[#681616] disabled:opacity-50 text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              {isRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{isRunning ? 'وەرگێڕانی هەر ٤...' : 'بەراوردکردنەوە'}</span>
            </button>
          </div>
        </div>

        {/* 2x2 Results Grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50/50">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {SLOTS.map(({ style, key, icon: Icon, label, desc }) => {
              const slot = slots[key];
              return (
                <div
                  key={key}
                  className="bg-white border border-slate-200 rounded-xl flex flex-col min-h-[210px] overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon className="w-4 h-4 text-[#7F1D1D] shrink-0" />
                      <div className="min-w-0">
                        <h4 className="text-sm font-semibold text-slate-900 truncate">{label}</h4>
                        <p className="text-[11px] text-slate-500 truncate">{desc}</p>
                      </div>
                    </div>
                    {slot.status === 'done' && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopy(key, slot.text)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md"
                          title="کۆپی"
                          aria-label={`کۆپیکردنی ${label}`}
                        >
                          {copiedKey === key ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onApply(slot.text, style);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#7F1D1D] hover:bg-[#681616] text-white text-xs font-medium rounded-md whitespace-nowrap"
                        >
                          <ArrowUpLeft className="w-3 h-3" />
                          <span>بەکارهێنان</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div
                    dir={targetDir}
                    className={`flex-1 p-4 text-sm overflow-y-auto ${
                      targetDir === 'rtl' ? 'text-right' : 'text-left'
                    }`}
                  >
                    {slot.status === 'idle' && (
                      <p className="text-xs text-slate-400">ئامادەیە بۆ بەراوردکردن.</p>
                    )}
                    {slot.status === 'loading' && (
                      <div className="space-y-2 py-2" aria-busy="true">
                        <div className="flex items-center gap-2 text-xs text-slate-500 mb-2">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#7F1D1D]" />
                          <span>خەریکی داڕشتنی وەرگێڕانی {label}...</span>
                        </div>
                        <div className="h-3.5 bg-slate-100 rounded w-5/6 animate-pulse" />
                        <div className="h-3.5 bg-slate-100 rounded w-full animate-pulse" />
                        <div className="h-3.5 bg-slate-100 rounded w-2/3 animate-pulse" />
                      </div>
                    )}
                    {slot.status === 'error' && (
                      <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{slot.error}</span>
                      </div>
                    )}
                    {slot.status === 'done' && (
                      <div className="markdown-body text-[14px] leading-relaxed whitespace-pre-wrap">
                        <ReactMarkdown>{slot.text}</ReactMarkdown>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
