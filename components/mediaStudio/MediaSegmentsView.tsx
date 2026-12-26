import React from 'react';
import { AlertTriangle, Search, Sparkles, Users, X } from 'lucide-react';
import { MediaSegment } from '../../types';
import { CueMetrics } from '../../services/subtitleEngine';

interface MediaSegmentsViewProps {
  editableSegments: MediaSegment[];
  filteredSegmentIndices: number[];
  cueMetricsList: CueMetrics[];
  activeCueIndex: number;
  warningCueCount: number;
  segmentSearch: string;
  onSegmentSearchChange: (val: string) => void;
  onlyWarnings: boolean;
  onToggleOnlyWarnings: () => void;
  onResetFilters: () => void;
  hasUnnormalizedKurdish: boolean;
  onNormalizeAllCues: () => void;
  uniqueSpeakers: Array<[string, number]>;
  editingSpeaker: string | null;
  speakerDraft: string;
  onStartEditSpeaker: (speakerName: string) => void;
  onSpeakerDraftChange: (val: string) => void;
  onRenameSpeaker: (oldName: string, newName: string) => void;
  onCancelEditSpeaker: () => void;
  onSeek: (timestamp: string) => void;
  onSegmentEdit: (index: number, value: string) => void;
  targetDir: 'rtl' | 'ltr';
}

export const MediaSegmentsView: React.FC<MediaSegmentsViewProps> = ({
  editableSegments,
  filteredSegmentIndices,
  cueMetricsList,
  activeCueIndex,
  warningCueCount,
  segmentSearch,
  onSegmentSearchChange,
  onlyWarnings,
  onToggleOnlyWarnings,
  onResetFilters,
  hasUnnormalizedKurdish,
  onNormalizeAllCues,
  uniqueSpeakers,
  editingSpeaker,
  speakerDraft,
  onStartEditSpeaker,
  onSpeakerDraftChange,
  onRenameSpeaker,
  onCancelEditSpeaker,
  onSeek,
  onSegmentEdit,
  targetDir,
}) => {
  return (
    <div className="flex flex-col flex-1">
      {editableSegments.length > 0 && (
        <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/40 flex flex-col gap-2.5">
          {/* Search + Filter + Sorani Normalize */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={segmentSearch}
                onChange={(e) => onSegmentSearchChange(e.target.value)}
                placeholder="گەڕان لە بڕگە، قسەکەر یان کات..."
                className="w-full h-9 pr-8 pl-7 bg-white border border-slate-200 rounded-md text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
              />
              {segmentSearch && (
                <button
                  type="button"
                  onClick={() => onSegmentSearchChange('')}
                  className="p-1 text-slate-400 hover:text-slate-700 absolute left-1.5 top-1/2 -translate-y-1/2"
                  aria-label="پاککردنەوەی گەڕان"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {warningCueCount > 0 && (
              <button
                type="button"
                onClick={onToggleOnlyWarnings}
                className={`h-9 px-3 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap tabular-nums ${
                  onlyWarnings
                    ? 'border-amber-400 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>تەنها هۆشداری ({warningCueCount})</span>
              </button>
            )}

            {hasUnnormalizedKurdish && (
              <button
                type="button"
                onClick={onNormalizeAllCues}
                className="h-9 px-3 rounded-md border border-[#7F1D1D]/30 bg-[#7F1D1D]/5 hover:bg-[#7F1D1D]/10 text-[#7F1D1D] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
                title="چاککردنی ڕێنووسی سۆرانی (ك→ک، ي→ی) لە هەموو بڕگەکاندا"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>ڕێنووس</span>
              </button>
            )}
          </div>

          {/* Speaker Rename Strip */}
          {uniqueSpeakers.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              <span className="flex items-center gap-1 text-slate-500 shrink-0">
                <Users className="w-3.5 h-3.5" />
                <span>قسەکەران (کلیک بۆ ناونانەوە):</span>
              </span>
              {uniqueSpeakers.map(([speakerName, count]) =>
                editingSpeaker === speakerName ? (
                  <form
                    key={speakerName}
                    onSubmit={(e) => {
                      e.preventDefault();
                      onRenameSpeaker(speakerName, speakerDraft);
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      value={speakerDraft}
                      onChange={(e) => onSpeakerDraftChange(e.target.value)}
                      autoFocus
                      className="h-7 px-2 w-32 bg-white border border-[#7F1D1D] rounded text-xs text-slate-900 focus:outline-none"
                      placeholder="ناوی نوێ..."
                    />
                    <button
                      type="submit"
                      className="h-7 px-2 bg-[#7F1D1D] text-white rounded text-xs font-medium"
                    >
                      گۆڕین
                    </button>
                    <button
                      type="button"
                      onClick={onCancelEditSpeaker}
                      className="h-7 px-1.5 text-slate-500 hover:text-slate-800"
                      aria-label="پاشگەزبوونەوە"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <button
                    key={speakerName}
                    type="button"
                    onClick={() => onStartEditSpeaker(speakerName)}
                    className="text-slate-700 hover:text-[#7F1D1D] font-medium hover:underline tabular-nums"
                    title="گۆڕینی ناوی ئەم قسەکەرە لە هەموو بڕگەکاندا"
                  >
                    {speakerName} ({count})
                  </button>
                )
              )}
            </div>
          )}
        </div>
      )}

      <div className="divide-y divide-slate-200">
        {editableSegments.length === 0 ? (
          <p className="p-6 text-sm text-slate-500 text-center">
            هیچ بەشێکی قسەکردن لەم فایلەدا نەدۆزرایەوە.
          </p>
        ) : filteredSegmentIndices.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-sm text-slate-500">
              هیچ بڕگەیەک بەم گەڕان یان فلتەرە نەدۆزرایەوە.
            </p>
            <button
              type="button"
              onClick={onResetFilters}
              className="text-xs font-medium text-[#7F1D1D] hover:underline"
            >
              پیشاندانی هەموو بڕگەکان
            </button>
          </div>
        ) : (
          filteredSegmentIndices.map((idx) => {
            const seg = editableSegments[idx];
            const isActive = idx === activeCueIndex;
            const metrics = cueMetricsList[idx];
            const hasSevere = metrics?.issues.some(
              (i) => i.type === 'MALFORMED_TIMESTAMP' || i.type === 'OVERLAP' || i.type === 'TOO_FAST'
            );
            const hasWarning = (metrics?.issues.length || 0) > 0;

            return (
              <div
                key={`${seg.index || idx}_${idx}`}
                className={`p-4 transition-colors ${
                  isActive
                    ? 'bg-[#7F1D1D]/[0.04]'
                    : hasSevere
                    ? 'bg-red-50/30'
                    : hasWarning
                    ? 'bg-amber-50/30'
                    : 'hover:bg-slate-50/70'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => onSeek(seg.start)}
                      dir="ltr"
                      className="font-mono tabular-nums text-[#7F1D1D] hover:underline font-medium shrink-0"
                      title="بازدان بۆ ئەم کاتە"
                    >
                      {seg.start.split(',')[0]} → {seg.end.split(',')[0]}
                    </button>
                    {seg.speaker && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={() => seg.speaker && onStartEditSpeaker(seg.speaker)}
                          className="font-medium text-slate-700 hover:text-[#7F1D1D] hover:underline truncate"
                          title="گۆڕینی ناوی قسەکەر"
                        >
                          {seg.speaker}
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] shrink-0">
                    {metrics && (
                      <span
                        className={
                          metrics.cps > 25
                            ? 'text-red-700 font-semibold'
                            : metrics.cps > 21
                            ? 'text-amber-700 font-medium'
                            : 'text-slate-400'
                        }
                        title="خێرایی خوێندنەوە (پیت لە چرکەیەکدا)"
                      >
                        {metrics.durationSec.toFixed(1)}s · {Math.round(metrics.cps)} CPS
                      </span>
                    )}
                    <span className="text-slate-400">#{idx + 1}</span>
                  </div>
                </div>

                {hasWarning && metrics && (
                  <div
                    className={`mb-2 text-[11px] flex flex-wrap items-center gap-x-2 gap-y-0.5 ${
                      hasSevere ? 'text-red-700' : 'text-amber-800'
                    }`}
                  >
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    <span>{metrics.issues.map((i) => i.message).join(' · ')}</span>
                  </div>
                )}

                <p className="text-xs text-slate-500 leading-relaxed mb-2" dir="auto">
                  {seg.sourceText}
                </p>

                <textarea
                  value={seg.translatedText}
                  onChange={(e) => onSegmentEdit(idx, e.target.value)}
                  rows={Math.max(2, Math.ceil((seg.translatedText?.length || 1) / 70))}
                  dir={targetDir}
                  className={`w-full p-2.5 bg-white border border-slate-200 rounded-md text-sm reading-prose text-slate-900 resize-y focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D] ${
                    targetDir === 'ltr' ? 'text-left' : 'text-right'
                  }`}
                />
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
