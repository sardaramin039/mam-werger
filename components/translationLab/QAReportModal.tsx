import React, { useEffect } from 'react';
import { TranslationQualityReport } from '../../types';
import { X, CheckCircle2, AlertTriangle, Award } from 'lucide-react';

interface QAReportModalProps {
  report: TranslationQualityReport;
  onClose: () => void;
}

export const QAReportModal: React.FC<QAReportModalProps> = ({ report, onClose }) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const scoreTone =
    report.overallScore >= 90
      ? 'text-emerald-700'
      : report.overallScore >= 75
      ? 'text-amber-700'
      : 'text-[#7F1D1D]';

  const scoreLabel =
    report.overallScore >= 90
      ? 'کوالێتی زۆر بەرز'
      : report.overallScore >= 75
      ? 'باش و شیاو'
      : 'پێویستی بە پێداچوونەوەیە';

  const metrics = [
    { label: 'وردی و دروستی', value: report.accuracyScore },
    { label: 'تەواوکاری دەق', value: report.completenessScore },
    { label: 'زاراوەناسی', value: report.terminologyScore },
    { label: 'ڕێنوس و ڕێزمان', value: report.grammarScore },
  ];

  return (
    <div
      className="fixed inset-0 bg-slate-900/40 backdrop-blur-[2px] z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      dir="rtl"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ڕاپۆرتی کوالێتی"
        className="bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-5 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-slate-100 text-[#7F1D1D] flex items-center justify-center shrink-0">
              <Award className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900">ڕاپۆرتی کوالێتی</h3>
              <p className="text-xs text-slate-500">پشکنینی ژمارە، سەرچاوە و تەواوکاری وەرگێڕان</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center shrink-0"
            aria-label="داخستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Overall Score */}
        <div className="bg-slate-50 rounded-lg p-4 mb-5 flex items-center justify-between gap-4 border border-slate-200">
          <div>
            <span className="text-xs text-slate-500 block">نمرەی کۆتایی</span>
            <div className="text-3xl font-bold text-slate-900 font-mono tabular-nums mt-0.5">
              {report.overallScore}%
            </div>
          </div>
          <span className={`text-sm font-semibold ${scoreTone}`}>{scoreLabel}</span>
        </div>

        {/* Individual Metrics */}
        <div className="grid grid-cols-2 gap-3 mb-5">
          {metrics.map((m) => (
            <div key={m.label} className="p-3 rounded-lg bg-white border border-slate-200">
              <div className="text-xs text-slate-500 mb-1">{m.label}</div>
              <div className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
                {m.value}%
              </div>
            </div>
          ))}
        </div>

        {/* Detected Issues */}
        <div>
          <h4 className="text-xs font-semibold text-slate-700 mb-2.5">تێبینی و پشکنینەکان</h4>
          {report.issues.length === 0 ? (
            <div className="flex items-center gap-2 text-emerald-800 text-sm p-3 bg-emerald-50 border border-emerald-200 rounded-lg">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>هیچ هەڵە یان کەمییەکی دیار نەدۆزرایەوە.</span>
            </div>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {report.issues.map((issue, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-2.5 text-xs p-3 bg-amber-50 text-amber-900 rounded-lg border border-amber-200"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-semibold">{issue.message}</div>
                    {issue.suggestion && (
                      <div className="text-amber-800">پێشنیار: {issue.suggestion}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
