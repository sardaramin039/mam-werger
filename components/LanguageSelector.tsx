import React from 'react';
import { Language, SourceLanguage } from '../types';
import { ArrowRightLeft, Globe } from 'lucide-react';

interface LanguageSelectorProps {
  sourceLang?: SourceLanguage;
  targetLang?: Language;
  onSourceChange?: (val: SourceLanguage) => void;
  onTargetChange?: (val: Language) => void;
  onSwap?: () => void;

  // Legacy single selector props
  label?: string;
  value?: string;
  options?: typeof Language | typeof SourceLanguage;
  onChange?: (val: any) => void;
  icon?: React.ElementType;
}

export const LanguageSelector: React.FC<LanguageSelectorProps> = React.memo(
  ({
    sourceLang,
    targetLang,
    onSourceChange,
    onTargetChange,
    onSwap,
    label,
    value,
    options,
    onChange,
    icon: Icon = Globe,
  }) => {
    if (sourceLang && targetLang && onSourceChange && onTargetChange) {
      const canSwap = sourceLang !== SourceLanguage.AUTO;
      return (
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2 sm:gap-3 w-full">
          <div className="flex flex-col min-w-0">
            <label
              htmlFor="source-lang-select"
              className="text-xs font-medium text-slate-500 mb-1.5 px-0.5 whitespace-nowrap"
            >
              زمانی سەرچاوە
            </label>
            <select
              id="source-lang-select"
              value={sourceLang}
              onChange={(e) => onSourceChange(e.target.value as SourceLanguage)}
              className="w-full h-11 bg-white border border-slate-200 hover:border-slate-300 text-slate-900 px-3 rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D] transition-colors truncate"
            >
              {Object.values(SourceLanguage).map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          {onSwap && (
            <button
              type="button"
              onClick={onSwap}
              disabled={!canSwap}
              title={canSwap ? 'گۆڕینەوەی زمانەکان' : 'سەرەتا زمانی سەرچاوە دیاری بکە'}
              aria-label="گۆڕینەوەی زمانەکان"
              className="h-11 w-11 bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 rounded-lg flex items-center justify-center shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-[#7F1D1D]"
            >
              <ArrowRightLeft className="w-4 h-4" />
            </button>
          )}

          <div className="flex flex-col min-w-0">
            <label
              htmlFor="target-lang-select"
              className="text-xs font-medium text-slate-500 mb-1.5 px-0.5 whitespace-nowrap"
            >
              زمانی ئامانج
            </label>
            <select
              id="target-lang-select"
              value={targetLang}
              onChange={(e) => onTargetChange(e.target.value as Language)}
              className="w-full h-11 bg-white border border-slate-200 hover:border-slate-300 text-slate-900 px-3 rounded-lg text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D] transition-colors truncate"
            >
              {Object.values(Language).map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col space-y-1.5 w-full">
        {label && (
          <label className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Icon size={14} className="text-[#7F1D1D]" />
            <span>{label}</span>
          </label>
        )}
        <select
          value={value}
          onChange={(e) => onChange && onChange(e.target.value)}
          className="w-full h-10 bg-white border border-slate-200 hover:border-slate-300 text-slate-900 px-3 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D] transition-colors"
        >
          {options &&
            Object.values(options).map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
        </select>
      </div>
    );
  }
);
