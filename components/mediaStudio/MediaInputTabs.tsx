import React from 'react';
import {
  Headphones,
  Languages,
  Link as LinkIcon,
  Loader2,
  Mic,
  Square,
  Subtitles,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { formatSecondsShort } from '../../services/mediaService';
import { SubtitleItem } from '../../services/subtitleEngine';

export type MediaSourceTab = 'upload' | 'record' | 'youtube' | 'subtitle';

interface MediaInputTabsProps {
  sourceTab: MediaSourceTab;
  onSourceTabChange: (tab: MediaSourceTab) => void;
  mode: 'translate' | 'transcribe';
  identifySpeakers: boolean;
  onIdentifySpeakersChange: (checked: boolean) => void;

  // File upload props
  mediaFile: File | null;
  mediaKind: 'audio' | 'video';
  mediaPreviewUrl: string | null;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  isDragging: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onSelectFile: (file: File) => void;
  onClearMediaFile: () => void;

  // Live recording props
  isRecording: boolean;
  recordingSeconds: number;
  micLevels: number[];
  recordError: string | null;
  recordedBlob: Blob | null;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onClearRecording: () => void;

  // Playback sync
  mediaPlayerRef: React.MutableRefObject<HTMLVideoElement | HTMLAudioElement | null>;
  onTimeUpdate: (time: number) => void;
  activeSubtitleText?: string;
  activeSubtitleSource?: string;
  showBilingualOverlay?: boolean;
  targetDir?: 'rtl' | 'ltr';

  // YouTube props
  youtubeUrl: string;
  onYoutubeUrlChange: (url: string) => void;

  // Subtitle import props
  subtitleInputRef: React.RefObject<HTMLInputElement | null>;
  subtitleFileName: string | null;
  importedFormat: 'srt' | 'vtt' | null;
  importedCues: SubtitleItem[];
  importedDurationSec: number;
  subtitlePaste: string;
  onSelectSubtitleFile: (file: File) => void;
  onParseSubtitlePaste: (raw: string) => void;
  onClearSubtitles: () => void;

  // Footer action props
  loading: boolean;
  canProcess: boolean;
  elapsedSec: number;
  subtitleProgress: { done: number; total: number } | null;
  onCancel: () => void;
  onProcessMedia: () => void;
}

export const MediaInputTabs: React.FC<MediaInputTabsProps> = ({
  sourceTab,
  onSourceTabChange,
  mode,
  identifySpeakers,
  onIdentifySpeakersChange,
  mediaFile,
  mediaKind,
  mediaPreviewUrl,
  fileInputRef,
  isDragging,
  onDragOver,
  onDragLeave,
  onDrop,
  onSelectFile,
  onClearMediaFile,
  isRecording,
  recordingSeconds,
  micLevels,
  recordError,
  recordedBlob,
  onStartRecording,
  onStopRecording,
  onClearRecording,
  mediaPlayerRef,
  onTimeUpdate,
  activeSubtitleText,
  activeSubtitleSource,
  showBilingualOverlay,
  targetDir = 'rtl',
  youtubeUrl,
  onYoutubeUrlChange,
  subtitleInputRef,
  subtitleFileName,
  importedFormat,
  importedCues,
  importedDurationSec,
  subtitlePaste,
  onSelectSubtitleFile,
  onParseSubtitlePaste,
  onClearSubtitles,
  loading,
  canProcess,
  elapsedSec,
  subtitleProgress,
  onCancel,
  onProcessMedia,
}) => {
  return (
    <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col min-h-[460px] overflow-hidden">
      <div className="px-3 sm:px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg shrink-0">
          <button
            type="button"
            onClick={() => onSourceTabChange('upload')}
            className={`flex items-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[36px] ${
              sourceTab === 'upload'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>فایل</span>
          </button>
          <button
            type="button"
            onClick={() => onSourceTabChange('record')}
            className={`flex items-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[36px] ${
              sourceTab === 'record'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Mic className="w-3.5 h-3.5 shrink-0" />
            <span>تۆمار</span>
          </button>
          <button
            type="button"
            onClick={() => onSourceTabChange('youtube')}
            className={`flex items-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[36px] ${
              sourceTab === 'youtube'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <LinkIcon className="w-3.5 h-3.5 shrink-0" />
            <span>یوتیوب</span>
          </button>
          <button
            type="button"
            onClick={() => onSourceTabChange('subtitle')}
            className={`flex items-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap min-h-[36px] ${
              sourceTab === 'subtitle'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Subtitles className="w-3.5 h-3.5 shrink-0" />
            <span>SRT/VTT</span>
          </button>
        </div>
      </div>

      <div className="flex-1 p-4 flex flex-col gap-4">
        {/* UPLOAD TAB */}
        {sourceTab === 'upload' && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,video/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.mp4,.mov,.mkv,.avi,.webm"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onSelectFile(f);
                e.target.value = '';
              }}
              className="hidden"
            />

            {!mediaFile ? (
              <div
                onDragOver={onDragOver}
                onDragLeave={onDragLeave}
                onDrop={onDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`flex-1 min-h-[240px] border border-dashed rounded-lg p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-[#7F1D1D] bg-[#7F1D1D]/5'
                    : 'border-slate-300 bg-slate-50/50 hover:border-slate-400 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2 mb-3">
                  <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-600">
                    <Headphones className="w-5 h-5" />
                  </div>
                  <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-600">
                    <Video className="w-5 h-5" />
                  </div>
                </div>
                <p className="text-sm font-semibold text-slate-900 mb-1">
                  فایلی دەنگ یان ڤیدیۆ ڕابکێشە ئێرە یان کلیک بکە
                </p>
                <p className="text-xs text-slate-500 font-mono mb-2">
                  MP3 · WAV · M4A · OGG · MP4 · MOV · WEBM
                </p>
                <p className="text-xs text-slate-400">
                  زۆرترین قەبارەی ڕاستەوخۆ: 100 MB
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {mediaPreviewUrl && mediaKind === 'video' ? (
                  <div className="relative bg-slate-950 rounded-lg overflow-hidden border border-slate-200">
                    <video
                      ref={(el) => {
                        mediaPlayerRef.current = el;
                      }}
                      src={mediaPreviewUrl}
                      controls
                      onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
                      className="w-full max-h-64"
                    />
                    {activeSubtitleText && (
                      <div
                        className="pointer-events-none absolute inset-x-3 bottom-12 flex flex-col items-center gap-0.5 text-center"
                        aria-live="polite"
                      >
                        <div
                          dir={targetDir}
                          className="max-w-[92%] px-3 py-1 rounded-md bg-slate-950/80 text-white text-xs sm:text-sm font-medium leading-snug shadow-sm"
                        >
                          {activeSubtitleText}
                        </div>
                        {showBilingualOverlay && activeSubtitleSource && activeSubtitleSource !== activeSubtitleText && (
                          <div
                            dir="auto"
                            className="max-w-[92%] px-2.5 py-0.5 rounded bg-slate-950/65 text-slate-200 text-[11px] leading-snug"
                          >
                            {activeSubtitleSource}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : mediaPreviewUrl ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-col gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#7F1D1D] shrink-0">
                        <Headphones className="w-5 h-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {mediaFile.name}
                        </p>
                        <p className="text-xs text-slate-500 font-mono tabular-nums">
                          {(mediaFile.size / (1024 * 1024)).toFixed(2)} MB · {mediaFile.type || 'audio'}
                        </p>
                      </div>
                    </div>
                    <audio
                      ref={(el) => {
                        mediaPlayerRef.current = el;
                      }}
                      src={mediaPreviewUrl}
                      controls
                      onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
                      className="w-full"
                    />
                  </div>
                ) : null}

                <div className="flex items-center justify-between text-xs text-slate-500 px-0.5">
                  <span className="truncate font-mono tabular-nums">
                    {mediaFile.name} · {(mediaFile.size / (1024 * 1024)).toFixed(2)} MB
                  </span>
                  <button
                    type="button"
                    onClick={onClearMediaFile}
                    className="flex items-center gap-1 text-red-700 hover:text-red-900 font-medium whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>لابردن</span>
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* LIVE RECORD TAB */}
        {sourceTab === 'record' && (
          <div className="flex-1 flex flex-col items-center justify-center gap-4 border border-slate-200 bg-slate-50/50 rounded-lg p-6 text-center min-h-[240px]">
            <button
              type="button"
              onClick={isRecording ? onStopRecording : onStartRecording}
              className={`w-16 h-16 rounded-full flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7F1D1D] ${
                isRecording
                  ? 'bg-[#7F1D1D] text-white hover:bg-[#991B1B]'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
              aria-label={isRecording ? 'وەستاندنی تۆمارکردن' : 'دەستپێکردنی تۆمارکردن'}
            >
              {isRecording ? <Square className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>

            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900">
                {isRecording ? 'خەریکی تۆمارکردنی دەنگ...' : 'کلیک بکە بۆ تۆمارکردنی دەنگی ڕاستەوخۆ'}
              </p>
              <p className="text-xs text-slate-500 font-mono tabular-nums">
                {formatSecondsShort(recordingSeconds)}
              </p>
            </div>

            {isRecording && (
              <div className="flex items-end justify-center gap-1 h-10 w-44" aria-hidden="true">
                {micLevels.map((lvl, idx) => (
                  <div
                    key={idx}
                    className="w-1.5 bg-[#7F1D1D] rounded-full transition-all duration-75"
                    style={{ height: `${lvl}%` }}
                  />
                ))}
              </div>
            )}

            {recordError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 max-w-sm">
                {recordError}
              </p>
            )}

            {recordedBlob && !isRecording && mediaPreviewUrl && (
              <div className="w-full pt-2 space-y-2">
                <audio
                  ref={(el) => {
                    mediaPlayerRef.current = el;
                  }}
                  src={mediaPreviewUrl}
                  controls
                  onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
                  className="w-full"
                />
                <button
                  type="button"
                  onClick={onClearRecording}
                  className="text-xs text-red-700 hover:underline font-medium"
                >
                  سڕینەوەی تۆمار
                </button>
              </div>
            )}
          </div>
        )}

        {/* YOUTUBE TAB */}
        {sourceTab === 'youtube' && (
          <div className="flex-1 flex flex-col gap-3 min-h-[240px]">
            <label htmlFor="youtube-url-input" className="text-xs font-medium text-slate-600">
              بەستەری ڤیدیۆی یوتیوب (YouTube)
            </label>
            <input
              id="youtube-url-input"
              type="url"
              dir="ltr"
              value={youtubeUrl}
              onChange={(e) => onYoutubeUrlChange(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              className="h-11 w-full px-3.5 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
            />
            <p className="text-xs text-slate-500 leading-relaxed">
              سیستەمەکە دەنگی ڤیدیۆ گشتییەکانی یوتیوب ڕاستەوخۆ بە کات‌ژمار و ناوی قسەکەرانەوە دەردەهێنێت، وەریدەگێڕێت و ژێرنووسی SRT/VTTـی ئامادەت پێ دەدات.
            </p>
          </div>
        )}

        {/* SUBTITLE IMPORT TAB (SRT / VTT) */}
        {sourceTab === 'subtitle' && (
          <div className="flex-1 flex flex-col gap-3 min-h-[240px]">
            <input
              ref={subtitleInputRef}
              type="file"
              accept=".srt,.vtt,.txt"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onSelectSubtitleFile(f);
                e.target.value = '';
              }}
              className="hidden"
            />

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => subtitleInputRef.current?.click()}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-800 min-h-[40px]"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>بارکردنی فایلی .SRT یان .VTT</span>
              </button>
              {subtitlePaste && (
                <button
                  type="button"
                  onClick={onClearSubtitles}
                  className="text-xs text-red-700 hover:text-red-900 font-medium px-2 py-1"
                >
                  سڕینەوە
                </button>
              )}
            </div>

            {importedCues.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 py-2 border-y border-slate-200 tabular-nums">
                {subtitleFileName && (
                  <span className="font-mono text-slate-900 font-medium truncate max-w-[180px]">
                    {subtitleFileName}
                  </span>
                )}
                <span className="font-mono">
                  {importedFormat?.toUpperCase()} · {importedCues.length} بڕگە
                </span>
                <span className="font-mono">{formatSecondsShort(importedDurationSec)}</span>
              </div>
            )}

            <textarea
              dir="ltr"
              value={subtitlePaste}
              onChange={(e) => onParseSubtitlePaste(e.target.value)}
              placeholder={`1\n00:00:01,000 --> 00:00:04,500\nWelcome to the lecture on history.\n\n2\n00:00:04,800 --> 00:00:08,200\nToday we examine primary sources.`}
              className="flex-1 min-h-[170px] w-full p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-800 placeholder:text-slate-400 resize-y focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
            />
            <p className="text-xs text-slate-500 leading-relaxed">
              هەموو کات‌ژمارەکان و ناوی قسەکەران بە تەواوی وەک خۆیان دەپارێزرێن و تەنها دەقی ژێرنووسەکە وەردەگێڕدرێت.
            </p>
          </div>
        )}

        {/* Speaker Detection Option */}
        {(sourceTab === 'upload' || sourceTab === 'record') && (
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={identifySpeakers}
              onChange={(e) => onIdentifySpeakersChange(e.target.checked)}
              className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D]"
            />
            <span>جیاکردنەوەی قسەکەران (Speaker 1، Speaker 2)</span>
          </label>
        )}
      </div>

      {/* Primary Action Footer */}
      <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs text-slate-500 whitespace-nowrap tabular-nums">
          {loading
            ? subtitleProgress
              ? `${subtitleProgress.done}/${subtitleProgress.total}`
              : `${elapsedSec} چرکە`
            : sourceTab === 'subtitle' && importedCues.length > 0
            ? `${importedCues.length} بڕگە ئامادەیە`
            : sourceTab === 'upload' && mediaFile
            ? 'ئامادەیە'
            : ''}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {loading && (
            <button
              type="button"
              onClick={onCancel}
              className="px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-medium rounded-lg min-h-[42px] whitespace-nowrap"
            >
              هەڵوەشاندنەوە
            </button>
          )}
          <button
            type="button"
            onClick={onProcessMedia}
            disabled={loading || !canProcess}
            className="flex items-center gap-2 px-5 py-2.5 bg-[#7F1D1D] hover:bg-[#991B1B] disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[42px]"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Languages className="w-4 h-4 shrink-0" />
            )}
            <span>
              {loading
                ? 'خەریکی پرۆسێس...'
                : sourceTab === 'subtitle'
                ? mode === 'transcribe'
                  ? 'کردنەوەی ژێرنووس'
                  : 'وەرگێڕانی ژێرنووس'
                : mode === 'transcribe'
                ? 'دەرهێنانی دەق'
                : 'نووسینەوە و وەرگێڕان'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
