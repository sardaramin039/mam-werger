import React from 'react';
import { MessageCircle, FileCheck2, GraduationCap, Feather } from 'lucide-react';
import { TranslationStyle } from '../types';
import {
  ACADEMIC_DOMAINS,
  PoetryOptions,
  REGISTER_SHORT_META,
  normalizeRegister,
} from '../services/translationStyleRules';

interface RegisterSelectorProps {
  style: TranslationStyle;
  onStyleChange: (next: TranslationStyle) => void;
  domain: string;
  onDomainChange: (next: string) => void;
  poetryOptions: PoetryOptions;
  onPoetryOptionsChange: (next: PoetryOptions) => void;
  compact?: boolean;
}

const REGISTERS: Array<{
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

export const RegisterSelector: React.FC<RegisterSelectorProps> = ({
  style,
  onStyleChange,
  domain,
  onDomainChange,
  poetryOptions,
  onPoetryOptionsChange,
  compact = false,
}) => {
  const activeReg = normalizeRegister(style);
  const activeMeta = REGISTERS.find((r) => r.key === activeReg);
  const isCustomDomain =
    domain !== '' && !ACADEMIC_DOMAINS.some((d) => d.id === domain);

  return (
    <div className="flex flex-col gap-2.5 pt-3 border-t border-slate-100" dir="rtl">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">جۆری وەرگێڕان و زمان</span>
        {activeMeta && !compact && (
          <span className="hidden sm:inline text-xs text-slate-500 truncate max-w-[65%]">
            {activeMeta.desc}
          </span>
        )}
      </div>

      <div
        className="grid grid-cols-2 lg:grid-cols-4 gap-2"
        role="radiogroup"
        aria-label="جۆری وەرگێڕان و زمان"
      >
        {REGISTERS.map(({ style: regStyle, key, icon: Icon, label }) => {
          const isSelected = activeReg === key;
          return (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onStyleChange(regStyle)}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-right transition-colors min-h-[46px] focus-visible:outline-2 focus-visible:outline-[#7F1D1D] ${
                isSelected
                  ? 'border-[#7F1D1D] bg-[#7F1D1D]/[0.06] text-[#7F1D1D]'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className={`text-xs sm:text-sm leading-tight truncate ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                {label}
              </span>
            </button>
          );
        })}
      </div>

      {activeMeta && (
        <p className={`${compact ? 'block' : 'sm:hidden'} text-xs text-slate-500 leading-relaxed`}>
          {activeMeta.desc}
        </p>
      )}

      {/* Domain selector for Scientific / Academic register */}
      {activeReg === 'ACADEMIC' && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2">
          <label
            htmlFor="academic-domain-select"
            className="text-xs font-medium text-slate-600 whitespace-nowrap shrink-0"
          >
            بواری زانستی:
          </label>
          <select
            id="academic-domain-select"
            value={isCustomDomain ? 'custom' : domain || 'general'}
            onChange={(e) => {
              const val = e.target.value;
              onDomainChange(val === 'custom' ? 'بواری تایبەت' : val);
            }}
            className="h-10 bg-white border border-slate-200 hover:border-slate-300 rounded-lg px-3 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D] sm:min-w-[230px]"
          >
            {ACADEMIC_DOMAINS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
            <option value="custom">بوارێکی تایبەتی تر...</option>
          </select>
          {isCustomDomain && (
            <input
              type="text"
              value={domain}
              onChange={(e) => onDomainChange(e.target.value)}
              placeholder="بۆ نموونە: مێعماری، زەویناسی، شوێنەوارناسی..."
              className="flex-1 h-10 bg-white border border-slate-200 rounded-lg px-3 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
            />
          )}
        </div>
      )}

      {/* Prosody, musicality & rhetoric options for Poetry register */}
      {activeReg === 'POETIC' && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs text-slate-700">
          <label className="flex items-center gap-2 cursor-pointer select-none min-h-[32px]">
            <input
              type="checkbox"
              checked={poetryOptions.preserveMeterAndRhyme !== false}
              onChange={(e) =>
                onPoetryOptionsChange({
                  ...poetryOptions,
                  preserveMeterAndRhyme: e.target.checked,
                })
              }
              className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D]"
            />
            <span>پاراستنی کێش، سەروا و ڕەدیف</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer select-none min-h-[32px]">
            <input
              type="checkbox"
              checked={poetryOptions.preserveWordplayAndMusic !== false}
              onChange={(e) =>
                onPoetryOptionsChange({
                  ...poetryOptions,
                  preserveWordplayAndMusic: e.target.checked,
                })
              }
              className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D]"
            />
            <span>مۆسیقای شیعری، وشکاری، جیناس و ڕەوانبێژی</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer select-none min-h-[32px]">
            <input
              type="checkbox"
              checked={poetryOptions.includePoeticAnalysis === true}
              onChange={(e) =>
                onPoetryOptionsChange({
                  ...poetryOptions,
                  includePoeticAnalysis: e.target.checked,
                })
              }
              className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D]"
            />
            <span>شیکردنەوەی هونەری لە کۆتایی</span>
          </label>
        </div>
      )}
    </div>
  );
};
