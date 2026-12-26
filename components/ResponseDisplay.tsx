import React, { useState, useRef, useEffect, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Download,
  FileText,
  Subtitles,
  Play,
  Square,
  Loader2,
  Copy,
  Check,
  ChevronDown,
  Save,
  Award,
  Columns2,
  AlertCircle,
  CheckCheck,
  RefreshCw,
  Pencil,
} from 'lucide-react';
import {
  Language,
  SourceLanguage,
  TranslationStyle,
  getLanguageDirection,
} from '../types';
import { generateSpeech } from '../services/geminiService';
import {
  exportToWord,
  exportBilingualToWord,
  exportToPdf,
} from '../lib/exportUtils';
import { downloadTextFile } from '../services/mediaService';
import { getRegisterLabelKu } from '../services/translationStyleRules';
import { RateLimitErrorBox } from './RateLimitErrorBox';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  buildBilingualMarkdown,
  buildSafeCsvExport,
  computeLiveIntegrity,
  detectSubtitleFormat,
} from '../lib/liveIntegrity';

interface ResponseDisplayProps {
  content: string;
  phonetics?: string;
  sourceContent?: string;
  loading?: boolean;
  loadingStatus?: string;
  progress?: number;
  error?: string | null;
  retryAfterSeconds?: number;
  targetLang?: Language;
  sourceLang?: SourceLanguage;
  selectedVoice?: string;
  voice?: string;
  inputType?: any;
  saving?: boolean;
  saveSuccess?: boolean;
  onSave?: () => void;
  onOpenQAReport?: () => void;
  onRetry?: () => void;
  onNormalizeOutput?: () => void;
  onCopyNotify?: () => void;
  onUpdateContent?: (next: string) => void;
  onRetranslateSegment?: (
    sourceSegment: string,
    currentSegment: string,
    overrideStyle: TranslationStyle
  ) => Promise<string>;
  onOpenCompare?: () => void;
  activeStyle?: TranslationStyle;
  emptyHint?: string;
}

export const ResponseDisplay: React.FC<ResponseDisplayProps> = React.memo(
  ({
    content,
    phonetics,
    sourceContent,
    loading = false,
    loadingStatus,
    progress = 0,
    error,
    retryAfterSeconds = 0,
    targetLang,
    sourceLang,
    selectedVoice,
    voice,
    saving = false,
    saveSuccess = false,
    onSave,
    onOpenQAReport,
    onRetry,
    onNormalizeOutput,
    onCopyNotify,
    onUpdateContent,
    onRetranslateSegment,
    onOpenCompare,
    activeStyle = TranslationStyle.FORMAL,
    emptyHint = 'دەقێک بنووسە یان فایلێک بار بکە، ئەنجامی وەرگێڕانەکە ڕاستەوخۆ لێرە دەردەکەوێت.',
  }) => {
    const [audioUrl, setAudioUrl] = useState<string | null>(null);
    const [audioLoading, setAudioLoading] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [audioError, setAudioError] = useState<string | null>(null);
    const [showSource, setShowSource] = useState(false);
    const [editMode, setEditMode] = useState(false);
    const [retranslatingIdx, setRetranslatingIdx] = useState<number | null>(null);
    const [segmentStyle, setSegmentStyle] = useState<TranslationStyle>(activeStyle);
    const [copied, setCopied] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const audioUrlRef = useRef<string | null>(null);
    const audioReqSeqRef = useRef(0);
    const contentRef = useRef(content);
    const copyTimerRef = useRef<number | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      contentRef.current = content;
    }, [content]);

    useEffect(() => {
      setSegmentStyle(activeStyle);
    }, [activeStyle]);

    const activeVoice = voice || selectedVoice || 'Kore';

    useEffect(() => {
      audioReqSeqRef.current += 1;
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
      setAudioUrl(null);
      setAudioError(null);
      setIsPlaying(false);
      setAudioLoading(false);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
    }, [content, targetLang]);

    useEffect(() => {
      const handleClickOutside = (e: MouseEvent) => {
        if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
          setMenuOpen(false);
        }
      };
      const handleEsc = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setMenuOpen(false);
      };
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEsc);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
        document.removeEventListener('keydown', handleEsc);
      };
    }, []);

    useEffect(() => {
      return () => {
        audioReqSeqRef.current += 1;
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.src = '';
        }
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
          audioUrlRef.current = null;
        }
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
      };
    }, []);

    const detectedSubtitleFmt = useMemo(() => detectSubtitleFormat(content), [content]);

    const handleCopy = async () => {
      if (!content) return;
      const ok = await copyTextToClipboard(content);
      if (!ok) {
        setAudioError('نەتوانرا دەقەکە کۆپی بکرێت.');
        return;
      }
      setCopied(true);
      onCopyNotify?.();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    };

    const handlePlayToggle = async () => {
      setAudioError(null);
      if (isPlaying && audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        setIsPlaying(false);
        return;
      }

      if (audioUrl) {
        const audio = new Audio(audioUrl);
        audioRef.current = audio;
        audio.onended = () => setIsPlaying(false);
        audio.onerror = () => {
          setIsPlaying(false);
          setAudioError('نەتوانرا دەنگەکە لێبدرێت.');
        };
        setIsPlaying(true);
        audio.play().catch(() => {
          setIsPlaying(false);
          setAudioError('نەتوانرا دەنگەکە لێبدرێت.');
        });
        return;
      }

      if (!content || !targetLang) return;
      const reqSeq = ++audioReqSeqRef.current;
      setAudioLoading(true);
      try {
        const cleanText = content.replace(/[#*`]/g, '').trim();
        const url = await generateSpeech(cleanText, targetLang, activeVoice);
        if (reqSeq !== audioReqSeqRef.current) {
          URL.revokeObjectURL(url);
          return;
        }
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
        }
        audioUrlRef.current = url;
        setAudioUrl(url);
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => setIsPlaying(false);
        audio.onerror = () => {
          setIsPlaying(false);
          setAudioError('نەتوانرا دەنگەکە لێبدرێت.');
        };
        setIsPlaying(true);
        await audio.play();
      } catch (e: any) {
        if (reqSeq !== audioReqSeqRef.current) return;
        setAudioError(e?.message || 'نەتوانرا دەنگی ئەم دەقە دروست بکرێت.');
        setIsPlaying(false);
      } finally {
        if (reqSeq === audioReqSeqRef.current) {
          setAudioLoading(false);
        }
      }
    };

    const handleDownloadWord = async () => {
      setMenuOpen(false);
      await exportToWord(content, `Werger_${targetLang || 'output'}`, undefined, {
        sourceLang,
        targetLang,
        title: `Mam Wergêr — وەرگێڕان`,
      });
    };

    const handleDownloadBilingualWord = async () => {
      setMenuOpen(false);
      if (!sourceContent) return;
      await exportBilingualToWord({
        sourceContent,
        translatedContent: content,
        sourceLang,
        targetLang,
        fileName: `Werger_Bilingual_${targetLang || 'output'}.docx`,
      });
    };

    const handleDownloadPdf = (bilingual: boolean) => {
      setMenuOpen(false);
      exportToPdf({
        translatedContent: content,
        sourceContent: bilingual ? sourceContent : undefined,
        sourceLang,
        targetLang,
        bilingual,
        title: bilingual ? 'Mam Wergêr — وەرگێڕانی دووستوونی' : 'Mam Wergêr — وەرگێڕان',
      });
    };

    const handleDownloadTxt = () => {
      setMenuOpen(false);
      downloadTextFile(content, 'translated_text.txt', 'text/plain;charset=utf-8');
    };

    const handleDownloadMd = () => {
      setMenuOpen(false);
      downloadTextFile(content, 'translated_content.md', 'text/markdown;charset=utf-8');
    };

    const handleDownloadBilingualMd = () => {
      setMenuOpen(false);
      if (!sourceContent) return;
      const md = buildBilingualMarkdown(sourceContent, content, {
        sourceLang,
        targetLang,
      });
      downloadTextFile(md, 'translated_bilingual.md', 'text/markdown;charset=utf-8');
    };

    const handleDownloadSubtitle = (ext: 'srt' | 'vtt') => {
      setMenuOpen(false);
      downloadTextFile(content, `translated_subtitle.${ext}`, 'text/plain;charset=utf-8');
    };

    const handleDownloadCSV = () => {
      setMenuOpen(false);
      const csvContent = buildSafeCsvExport(content, sourceContent);
      downloadTextFile(csvContent, 'translated_data.csv', 'text/csv;charset=utf-8');
    };

    const targetParagraphs = content
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const sourceParagraphs = (sourceContent || '')
      .replace(/\r\n/g, '\n')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    const handleSegmentEdit = (index: number, nextValue: string) => {
      if (!onUpdateContent) return;
      const latestParas = contentRef.current
        .replace(/\r\n/g, '\n')
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      const updated = [...latestParas];
      updated[index] = nextValue;
      onUpdateContent(updated.join('\n\n'));
    };

    const handleSegmentRetranslate = async (index: number) => {
      if (!onRetranslateSegment || !onUpdateContent) return;
      const tgtSeg = targetParagraphs[index] || '';
      const srcSeg = sourceParagraphs[index] || tgtSeg;
      if (!srcSeg.trim()) return;
      setRetranslatingIdx(index);
      try {
        const repaired = await onRetranslateSegment(srcSeg, tgtSeg, segmentStyle);
        if (repaired.trim()) {
          const latestParas = contentRef.current
            .replace(/\r\n/g, '\n')
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean);
          if (index < latestParas.length) {
            const updated = [...latestParas];
            updated[index] = repaired.trim();
            onUpdateContent(updated.join('\n\n'));
          }
        }
      } finally {
        setRetranslatingIdx(null);
      }
    };

    const isSubtitleContent = detectedSubtitleFmt !== null;
    const isKurdishTarget = !targetLang || targetLang === Language.KURDISH;
    const liveIntegrity = useMemo(
      () => computeLiveIntegrity(sourceContent, content, isKurdishTarget),
      [sourceContent, content, isKurdishTarget]
    );
    const direction = targetLang ? getLanguageDirection(targetLang) : 'rtl';
    const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;

    return (
      <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-full min-h-[420px] overflow-hidden">
        {/* Output Header Toolbar */}
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {isSubtitleContent ? (
              <Subtitles className="w-4 h-4 text-[#7F1D1D] shrink-0" />
            ) : (
              <FileText className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <span className="text-sm font-semibold text-slate-900 whitespace-nowrap">
              {isSubtitleContent ? 'ئەنجامی ژێرنووس' : 'ئەنجامی وەرگێڕان'}
            </span>
            {content && (
              <>
                <span className="text-slate-300 text-xs" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                  {wordCount} وشە
                </span>
              </>
            )}
          </div>

          {content && (
            <div className="flex items-center gap-1.5 flex-wrap">
              {sourceContent && (
                <button
                  type="button"
                  onClick={() => setShowSource((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap border ${
                    showSource
                      ? 'bg-[#7F1D1D] text-white border-[#7F1D1D]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{showSource ? 'شاردنەوەی ئەسڵ' : 'بەراورد'}</span>
                </button>
              )}

              {onUpdateContent && !isSubtitleContent && (
                <button
                  type="button"
                  onClick={() => setEditMode((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap border ${
                    editMode
                      ? 'bg-[#7F1D1D] text-white border-[#7F1D1D]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                  title="دەستکاری و دووبارە وەرگێڕانی هەر بڕگەیەک بە جیا"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>{editMode ? 'بینینی ئاسایی' : 'چاککردنی بڕگە'}</span>
                </button>
              )}

              {onOpenCompare && (
                <button
                  type="button"
                  onClick={onOpenCompare}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md text-xs font-medium transition-colors whitespace-nowrap"
                  title="بەراوردی هەر ٤ شێوازەکە پێکەوە"
                >
                  <Columns2 className="w-3.5 h-3.5 text-[#7F1D1D] shrink-0" />
                  <span>٤ شێواز</span>
                </button>
              )}

              {onNormalizeOutput && liveIntegrity.arabicCharIssues > 0 && (
                <button
                  type="button"
                  onClick={onNormalizeOutput}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 rounded-md text-xs font-medium transition-colors whitespace-nowrap"
                  title="چاککردنی ڕێنووسی کوردی سۆرانی (ك→ک، ي/ى→ی)"
                >
                  <CheckCheck className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span className="tabular-nums">ڕێنووس ({liveIntegrity.arabicCharIssues})</span>
                </button>
              )}

              <button
                type="button"
                onClick={handlePlayToggle}
                disabled={audioLoading}
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                title="خوێندنەوەی دەق"
              >
                {audioLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : isPlaying ? (
                  <Square className="w-3.5 h-3.5 text-[#7F1D1D] shrink-0" />
                ) : (
                  <Play className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{audioLoading ? 'ئامادەکردن...' : isPlaying ? 'وەستان' : 'خوێندنەوە'}</span>
              </button>

              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md text-xs font-medium transition-colors whitespace-nowrap"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{copied ? 'کۆپی کرا' : 'کۆپی'}</span>
              </button>

              {/* Click-driven Download Menu */}
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-md text-xs font-medium transition-colors whitespace-nowrap"
                  aria-expanded={menuOpen}
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>داگرتن</span>
                  <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                </button>
                {menuOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-56 bg-white border border-slate-200 rounded-lg shadow-lg z-40 py-1">
                    {isSubtitleContent && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleDownloadSubtitle(detectedSubtitleFmt === 'vtt' ? 'vtt' : 'srt')}
                          className="w-full text-right px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                        >
                          <span>ژێرنووس</span>
                          <span className="font-mono text-slate-400">
                            .{detectedSubtitleFmt === 'vtt' ? 'vtt' : 'srt'}
                          </span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDownloadPdf(false)}
                      className="w-full text-right px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>PDF (کوردیی ڕێک / چاپ)</span>
                      <span className="font-mono text-slate-400">.pdf</span>
                    </button>
                    {sourceContent && (
                      <button
                        type="button"
                        onClick={() => handleDownloadPdf(true)}
                        className="w-full text-right px-3 py-2 text-xs text-[#7F1D1D] font-medium hover:bg-slate-50 flex items-center justify-between"
                      >
                        <span>PDFی دووستوونی</span>
                        <span className="font-mono text-[#7F1D1D]/60">.pdf</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDownloadWord}
                      className="w-full text-right px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>Microsoft Word</span>
                      <span className="font-mono text-slate-400">.docx</span>
                    </button>
                    {sourceContent && (
                      <button
                        type="button"
                        onClick={handleDownloadBilingualWord}
                        className="w-full text-right px-3 py-2 text-xs text-[#7F1D1D] font-medium hover:bg-slate-50 flex items-center justify-between"
                      >
                        <span>Wordی دووستوونی</span>
                        <span className="font-mono text-[#7F1D1D]/60">.docx</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDownloadTxt}
                      className="w-full text-right px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>دەقی ئاسایی</span>
                      <span className="font-mono text-slate-400">.txt</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadMd}
                      className="w-full text-right px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>Markdown</span>
                      <span className="font-mono text-slate-400">.md</span>
                    </button>
                    {sourceContent && (
                      <button
                        type="button"
                        onClick={handleDownloadBilingualMd}
                        className="w-full text-right px-3 py-2 text-xs text-[#7F1D1D] font-medium hover:bg-slate-50 flex items-center justify-between"
                      >
                        <span>Markdownی دووزمانە</span>
                        <span className="font-mono text-[#7F1D1D]/60">.md</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDownloadCSV}
                      className="w-full text-right px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>خشتە / داتا</span>
                      <span className="font-mono text-slate-400">.csv</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Audio Error Notice */}
        {audioError && (
          <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-red-800 text-xs flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{audioError}</span>
          </div>
        )}

        {/* Loading Bar */}
        {loading && (
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 shrink-0">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-2">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-3.5 h-3.5 text-[#7F1D1D] animate-spin shrink-0" />
                <span className="truncate font-medium">
                  {loadingStatus || 'خەریکی وەرگێڕانە...'}
                </span>
              </div>
              <span className="font-mono tabular-nums text-slate-500 shrink-0">
                {Math.min(100, Math.max(0, Math.round(progress)))}%
              </span>
            </div>
            <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#7F1D1D] transition-all duration-300 ease-out"
                style={{ width: `${Math.min(100, Math.max(4, Math.round(progress)))}%` }}
              />
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 flex flex-col overflow-hidden">
          {error && !loading && (
            <RateLimitErrorBox
              title="هەڵە لە وەرگێڕاندا ڕوویدا"
              message={error}
              retryAfterSeconds={retryAfterSeconds}
              onRetry={onRetry}
            />
          )}

          {!content && !loading && !error && (
            <div className="flex-1 flex flex-col items-center justify-center px-6 py-16 text-center">
              <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3.5">
                <FileText className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-700 mb-1">
                ئامادەیە بۆ وەرگێڕان
              </p>
              <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
                {emptyHint}
              </p>
            </div>
          )}

          {!content && loading && (
            <div className="flex-1 p-6 space-y-3" aria-busy="true">
              <div className="h-4 bg-slate-100 rounded w-3/4 animate-pulse" />
              <div className="h-4 bg-slate-100 rounded w-full animate-pulse" />
              <div className="h-4 bg-slate-100 rounded w-5/6 animate-pulse" />
              <div className="h-4 bg-slate-100 rounded w-2/3 animate-pulse" />
            </div>
          )}

          {content && (
            <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-auto">
              {showSource && sourceContent && (
                <div
                  dir={sourceLang ? getLanguageDirection(sourceLang) : 'auto'}
                  className={`flex-1 p-5 border-b lg:border-b-0 lg:border-l border-slate-200 bg-slate-50/50 overflow-y-auto ${
                    sourceLang && getLanguageDirection(sourceLang) === 'ltr'
                      ? 'text-left'
                      : 'text-right'
                  }`}
                >
                  <p className="text-xs font-medium text-slate-500 mb-3">دەقی سەرچاوە</p>
                  <div className="text-sm text-slate-600 reading-prose whitespace-pre-wrap">
                    {sourceContent}
                  </div>
                </div>
              )}

              <div
                dir={direction}
                className={`flex-1 p-5 sm:p-6 overflow-y-auto ${
                  direction === 'rtl' ? 'text-right' : 'text-left'
                } ${
                  isSubtitleContent
                    ? 'bg-slate-900 text-slate-100 font-mono text-xs leading-relaxed'
                    : ''
                }`}
              >
                {isSubtitleContent ? (
                  <pre className="whitespace-pre-wrap font-mono tabular-nums" dir="ltr">
                    {content}
                  </pre>
                ) : editMode && onUpdateContent ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100 text-xs">
                      <span className="text-slate-500">
                        دەتوانیت هەر بڕگەیەک بە جیا دەستکاری بکەیت یان دووبارە وەریبگێڕیتەوە.
                      </span>
                      {onRetranslateSegment && (
                        <div className="flex items-center gap-2">
                          <label htmlFor="segment-style-select" className="text-slate-500">
                            شێوازی دووبارە وەرگێڕان:
                          </label>
                          <select
                            id="segment-style-select"
                            value={segmentStyle}
                            onChange={(e) => setSegmentStyle(e.target.value as TranslationStyle)}
                            className="h-8 px-2 bg-white border border-slate-200 rounded-md text-xs text-slate-900 focus:border-[#7F1D1D] focus:outline-none"
                          >
                            {[
                              TranslationStyle.SIMPLIFIED,
                              TranslationStyle.FORMAL,
                              TranslationStyle.ACADEMIC,
                              TranslationStyle.POETIC,
                            ].map((s) => (
                              <option key={s} value={s}>
                                {getRegisterLabelKu(s)}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    {targetParagraphs.map((para, idx) => (
                      <div
                        key={idx}
                        className="p-3 rounded-lg border border-slate-200 bg-slate-50/40 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            بڕگەی {idx + 1}
                          </span>
                          {onRetranslateSegment && (
                            <button
                              type="button"
                              onClick={() => handleSegmentRetranslate(idx)}
                              disabled={retranslatingIdx !== null}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 hover:border-[#7F1D1D]/40 hover:text-[#7F1D1D] text-slate-700 text-xs font-medium rounded-md disabled:opacity-50"
                            >
                              {retranslatingIdx === idx ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>
                                {retranslatingIdx === idx
                                  ? 'دووبارە وەرگێڕان...'
                                  : 'دووبارە وەرگێڕانی ئەم بڕگەیە'}
                              </span>
                            </button>
                          )}
                        </div>
                        {sourceParagraphs[idx] && (
                          <p
                            dir={sourceLang ? getLanguageDirection(sourceLang) : 'auto'}
                            className="text-xs text-slate-500 bg-white border border-slate-100 rounded p-2 leading-relaxed whitespace-pre-wrap"
                          >
                            {sourceParagraphs[idx]}
                          </p>
                        )}
                        <textarea
                          dir={direction}
                          value={para}
                          rows={Math.max(2, Math.min(8, Math.ceil(para.length / 75)))}
                          onChange={(e) => handleSegmentEdit(idx, e.target.value)}
                          className={`w-full p-2.5 bg-white border border-slate-200 rounded-md text-sm leading-relaxed text-slate-900 focus:border-[#7F1D1D] focus:outline-none ${
                            direction === 'rtl' ? 'text-right' : 'text-left'
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="markdown-body text-[15px]">
                    {phonetics && (
                      <div className="mb-4 p-3 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 text-xs leading-relaxed">
                        <span className="font-semibold text-slate-900 block mb-1">
                          ڕێنمای خوێندنەوە و دەنگ‌ناسی
                        </span>
                        {phonetics}
                      </div>
                    )}
                    <ReactMarkdown>{content}</ReactMarkdown>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions + Deterministic Live Integrity Strip */}
        {content && (onSave || onOpenQAReport || liveIntegrity.hasChecks) && (
          <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              {onOpenQAReport && (
                <button
                  type="button"
                  onClick={onOpenQAReport}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
                >
                  <Award className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>ڕاپۆرتی کوالێتی</span>
                </button>
              )}
              {liveIntegrity.hasChecks && (
                <span
                  className={`text-xs font-medium flex items-center gap-1.5 ${
                    liveIntegrity.isClean ? 'text-emerald-700' : 'text-amber-800'
                  }`}
                >
                  {liveIntegrity.isClean ? (
                    <>
                      <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>ژمارە و سەرچاوەکان پارێزراون</span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {[
                          liveIntegrity.missingNumbers.length > 0
                            ? `${liveIntegrity.missingNumbers.length} ژمارەی ونبوو (${liveIntegrity.missingNumbers.slice(0, 3).join(', ')})`
                            : '',
                          liveIntegrity.missingCitations.length > 0
                            ? `${liveIntegrity.missingCitations.length} سەرچاوەی ونبوو`
                            : '',
                          liveIntegrity.missingUrls.length > 0
                            ? `${liveIntegrity.missingUrls.length} بەستەری ونبوو`
                            : '',
                          liveIntegrity.arabicCharIssues > 0
                            ? `${liveIntegrity.arabicCharIssues} پیتی عەرەبی`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </>
                  )}
                </span>
              )}
            </div>
            {onSave && (
              <button
                type="button"
                onClick={onSave}
                disabled={saving || saveSuccess}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {saveSuccess ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>پاشەکەوت کرا</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span>{saving ? 'پاشەکەوتکردن...' : 'پاشەکەوت لە کتێبخانە'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);
