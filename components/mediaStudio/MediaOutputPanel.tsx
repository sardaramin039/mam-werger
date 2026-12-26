import React from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileText,
  Headphones,
  Loader2,
  Play,
  Save,
  Subtitles,
} from 'lucide-react';
import { Language, MediaSegment, MediaTranslationResponse } from '../../types';
import { downloadTextFile, formatSecondsShort } from '../../services/mediaService';
import { exportToWord } from '../../lib/exportUtils';
import { CueMetrics } from '../../services/subtitleEngine';
import { buildBilingualMarkdown, formatEtaKu } from '../../lib/liveIntegrity';
import { RateLimitErrorBox } from '../RateLimitErrorBox';
import { MediaSegmentsView } from './MediaSegmentsView';

export type ResultViewTab = 'segments' | 'full' | 'subtitles';
export type SubtitleFormat = 'srt' | 'vtt';

interface MediaOutputPanelProps {
  viewTab: ResultViewTab;
  onViewTabChange: (tab: ResultViewTab) => void;
  result: MediaTranslationResponse | null;
  mode: 'translate' | 'transcribe';
  targetLang: Language;
  targetDir: 'rtl' | 'ltr';
  loading: boolean;
  loadingLabel: string;
  elapsedSec: number;
  subtitleProgress?: { done: number; total: number } | null;
  error: string | null;
  retryAfterSeconds: number;
  onRetry: () => void;

  // Segments & QA props
  editableSegments: MediaSegment[];
  filteredSegmentIndices: number[];
  cueMetricsList: CueMetrics[];
  activeCueIndex: number;
  warningCueCount: number;
  segmentSearch: string;
  onSegmentSearchChange: (val: string) => void;
  onlyWarnings: boolean;
  onToggleOnlyWarnings: () => void;
  onOpenWarningSegments: () => void;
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

  // Full text & Subtitles export props
  fullTranslatedText: string;
  subtitleFormat: SubtitleFormat;
  onSubtitleFormatChange: (fmt: SubtitleFormat) => void;
  bilingualSubtitles: boolean;
  onBilingualSubtitlesChange: (checked: boolean) => void;
  liveSrt: string;
  liveVtt: string;
  copied: boolean;
  onCopyActive: () => void;
  saving: boolean;
  saveSuccess: boolean;
  onSaveToLibrary: () => void;
}

export const MediaOutputPanel: React.FC<MediaOutputPanelProps> = ({
  viewTab,
  onViewTabChange,
  result,
  mode,
  targetLang,
  targetDir,
  loading,
  loadingLabel,
  elapsedSec,
  subtitleProgress,
  error,
  retryAfterSeconds,
  onRetry,
  editableSegments,
  filteredSegmentIndices,
  cueMetricsList,
  activeCueIndex,
  warningCueCount,
  segmentSearch,
  onSegmentSearchChange,
  onlyWarnings,
  onToggleOnlyWarnings,
  onOpenWarningSegments,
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
  fullTranslatedText,
  subtitleFormat,
  onSubtitleFormatChange,
  bilingualSubtitles,
  onBilingualSubtitlesChange,
  liveSrt,
  liveVtt,
  copied,
  onCopyActive,
  saving,
  saveSuccess,
  onSaveToLibrary,
}) => {
  return (
    <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[460px] overflow-hidden">
      {/* Output Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => onViewTabChange('segments')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              viewTab === 'segments'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Play className="w-3 h-3 shrink-0" />
            <span>دەق و کات</span>
          </button>
          <button
            type="button"
            onClick={() => onViewTabChange('full')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              viewTab === 'full'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3 h-3 shrink-0" />
            <span>دەقی تەواو</span>
          </button>
          <button
            type="button"
            onClick={() => onViewTabChange('subtitles')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              viewTab === 'subtitles'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Subtitles className="w-3 h-3 shrink-0" />
            <span>ژێرنووس</span>
          </button>
        </div>

        {result && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>{result.detectedLanguage}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{editableSegments.length} بەش</span>
            {warningCueCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onOpenWarningSegments}
                  className="flex items-center gap-1 text-amber-700 hover:text-amber-900 font-medium tabular-nums"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{warningCueCount} هۆشداری</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Output Body */}
      <div className="flex-1 overflow-y-auto flex flex-col">
        {loading && (
          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center gap-3">
            <Loader2 className="w-7 h-7 text-[#7F1D1D] animate-spin" />
            <div className="space-y-1.5 w-full max-w-sm">
              <p className="text-sm font-semibold text-slate-900">{loadingLabel}</p>
              {subtitleProgress && subtitleProgress.total > 0 && (() => {
                const pct = Math.min(100, Math.round((subtitleProgress.done / subtitleProgress.total) * 100));
                const rate = elapsedSec > 2 && subtitleProgress.done > 0 ? subtitleProgress.done / elapsedSec : 0;
                const remaining = rate > 0 ? (subtitleProgress.total - subtitleProgress.done) / rate : 0;
                const cuesPerMin = rate > 0 ? Math.round(rate * 60) : 0;
                return (
                  <div className="space-y-1.5 pt-1">
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#7F1D1D] transition-all duration-300 ease-out"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
                      <span>{pct}% ({subtitleProgress.done}/{subtitleProgress.total})</span>
                      <span>
                        {[
                          cuesPerMin > 0 ? `${cuesPerMin} بڕگە/خولەک` : '',
                          remaining > 0 ? formatEtaKu(remaining) : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                  </div>
                );
              })()}
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                کاتی تێپەڕیو: {formatSecondsShort(elapsedSec)}
              </p>
            </div>
          </div>
        )}

        {error && !loading && (
          <RateLimitErrorBox
            title="هەڵە لە پرۆسێسی میدیا"
            message={error}
            retryAfterSeconds={retryAfterSeconds}
            onRetry={onRetry}
          />
        )}

        {!result && !loading && !error && (
          <div className="flex-1 flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3.5">
              <Headphones className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-slate-700 mb-1">
              دەق، کات‌ژمار و ژێرنووسی ڤیدیۆ لێرە دەردەکەون
            </p>
            <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
              فایلێکی دەنگی یان ڤیدیۆ بار بکە، یان دەنگ تۆمار بکە. سیستەمەکە دەقەکە دەنووسێتەوە، وەریدەگێڕێت و دەتوانیت بە فۆرماتی SRT یان VTT دایبگریت.
            </p>
          </div>
        )}

        {/* SEGMENTS VIEW */}
        {result && !loading && viewTab === 'segments' && (
          <MediaSegmentsView
            editableSegments={editableSegments}
            filteredSegmentIndices={filteredSegmentIndices}
            cueMetricsList={cueMetricsList}
            activeCueIndex={activeCueIndex}
            warningCueCount={warningCueCount}
            segmentSearch={segmentSearch}
            onSegmentSearchChange={onSegmentSearchChange}
            onlyWarnings={onlyWarnings}
            onToggleOnlyWarnings={onToggleOnlyWarnings}
            onResetFilters={onResetFilters}
            hasUnnormalizedKurdish={hasUnnormalizedKurdish}
            onNormalizeAllCues={onNormalizeAllCues}
            uniqueSpeakers={uniqueSpeakers}
            editingSpeaker={editingSpeaker}
            speakerDraft={speakerDraft}
            onStartEditSpeaker={onStartEditSpeaker}
            onSpeakerDraftChange={onSpeakerDraftChange}
            onRenameSpeaker={onRenameSpeaker}
            onCancelEditSpeaker={onCancelEditSpeaker}
            onSeek={onSeek}
            onSegmentEdit={onSegmentEdit}
            targetDir={targetDir}
          />
        )}

        {/* FULL TEXT VIEW */}
        {result && !loading && viewTab === 'full' && (
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-200 flex-1">
            <div className="p-5 overflow-y-auto">
              <p className="text-xs font-medium text-slate-500 mb-3">دەقی ئەسڵی (Transcript)</p>
              <div className="text-sm text-slate-700 reading-prose whitespace-pre-wrap" dir="auto">
                {result.fullSourceTranscript}
              </div>
            </div>
            <div className="p-5 overflow-y-auto bg-slate-50/40">
              <p className="text-xs font-medium text-slate-500 mb-3">
                {mode === 'transcribe' ? 'دەقی نووسراوە' : 'وەرگێڕانی تەواو'}
              </p>
              <div
                dir={targetDir}
                className={`text-[15px] text-slate-900 reading-prose whitespace-pre-wrap ${
                  targetDir === 'ltr' ? 'text-left' : 'text-right'
                }`}
              >
                {fullTranslatedText}
              </div>
            </div>
          </div>
        )}

        {/* SUBTITLES VIEW (SRT / VTT) */}
        {result && !loading && viewTab === 'subtitles' && (
          <div className="flex-1 flex flex-col">
            <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md border border-slate-200">
                  <button
                    type="button"
                    onClick={() => onSubtitleFormatChange('srt')}
                    className={`px-2.5 py-1 text-xs font-mono font-medium rounded ${
                      subtitleFormat === 'srt' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    SRT
                  </button>
                  <button
                    type="button"
                    onClick={() => onSubtitleFormatChange('vtt')}
                    className={`px-2.5 py-1 text-xs font-mono font-medium rounded ${
                      subtitleFormat === 'vtt' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    VTT
                  </button>
                </div>
                {mode !== 'transcribe' && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={bilingualSubtitles}
                      onChange={(e) => onBilingualSubtitlesChange(e.target.checked)}
                      className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D]"
                    />
                    <span>ژێرنووسی دووزمانە (سەرچاوە + وەرگێڕان)</span>
                  </label>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    subtitleFormat === 'srt' ? liveSrt : liveVtt,
                    `subtitle${bilingualSubtitles && mode !== 'transcribe' ? '_bilingual' : ''}.${subtitleFormat}`,
                    'text/plain;charset=utf-8'
                  )
                }
                className="flex items-center gap-1.5 text-xs font-medium text-[#7F1D1D] hover:underline"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  داگرتنی {bilingualSubtitles && mode !== 'transcribe' ? 'دووزمانە ' : ''}.{subtitleFormat.toUpperCase()}
                </span>
              </button>
            </div>
            <pre
              dir="ltr"
              className="flex-1 p-5 bg-slate-900 text-slate-100 font-mono text-xs leading-relaxed overflow-auto whitespace-pre-wrap tabular-nums"
            >
              {subtitleFormat === 'srt' ? liveSrt : liveVtt}
            </pre>
          </div>
        )}
      </div>

      {/* Result Footer Export Bar */}
      {result && !loading && (
        <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={onCopyActive}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? 'کۆپی کرا' : 'کۆپی'}</span>
            </button>
            {liveSrt && (
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    liveSrt,
                    `subtitles${bilingualSubtitles && mode !== 'transcribe' ? '_bilingual' : ''}.srt`
                  )
                }
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap font-mono"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.SRT</span>
              </button>
            )}
            {liveVtt && (
              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    liveVtt,
                    `subtitles${bilingualSubtitles && mode !== 'transcribe' ? '_bilingual' : ''}.vtt`
                  )
                }
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap font-mono"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.VTT</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const md =
                  mode !== 'transcribe' && result?.fullSourceTranscript
                    ? buildBilingualMarkdown(result.fullSourceTranscript, fullTranslatedText, {
                        sourceLang: result.detectedLanguage,
                        targetLang,
                        title: 'MAM WERGÊR — دەقی میدیا',
                      })
                    : fullTranslatedText;
                downloadTextFile(
                  md,
                  `media_translation${mode !== 'transcribe' ? '_bilingual' : ''}.md`,
                  'text/markdown;charset=utf-8'
                );
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap font-mono"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.MD</span>
            </button>
            <button
              type="button"
              onClick={() => exportToWord(fullTranslatedText, `Media_Translation_${targetLang}`)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md whitespace-nowrap font-mono"
            >
              <Download className="w-3.5 h-3.5" />
              <span>.DOCX</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onSaveToLibrary}
            disabled={saving || saveSuccess}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md disabled:opacity-60 whitespace-nowrap"
          >
            {saveSuccess ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span>پاشەکەوت کرا</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'پاشەکەوتکردن...' : 'پاشەکەوت لە کتێبخانە'}</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
};
