import React, { useState, useRef, useEffect, useMemo } from 'react';
import { BookMarked } from 'lucide-react';
import {
  Language,
  SourceLanguage,
  TranslationStyle,
  HistoryItem,
  MediaSegment,
  MediaTranslationResponse,
  QualityMode,
  getLanguageDirection,
  swapLanguagePair,
} from '../types';
import { LanguageSelector } from '../components/LanguageSelector';
import {
  transcribeAndTranslateMedia,
  fetchYouTubeTranscriptWithSegments,
  translateSubtitleCues,
  buildSRT,
  buildVTT,
  buildBilingualSRT,
  buildBilingualVTT,
  parseTimestampToSeconds,
  SAFE_MEDIA_UPLOAD_MAX_BYTES,
} from '../services/mediaService';
import { SubtitleEngine, SubtitleItem, CueMetrics } from '../services/subtitleEngine';
import { translateLargeContent } from '../services/geminiService';
import { saveTranslation } from '../services/libraryService';
import { buildGlossaryDirective } from '../services/glossaryService';
import { GlossaryDrawer } from '../components/translationLab/GlossaryDrawer';
import { Toast, ToastMessage } from '../components/Toast';
import { RegisterSelector } from '../components/RegisterSelector';
import {
  DEFAULT_POETRY_OPTIONS,
  PoetryOptions,
} from '../services/translationStyleRules';
import { KurdishLanguageEngine } from '../services/kurdishEngine';
import { extractRetryAfterSeconds } from '../lib/apiErrors';
import { useGlossaryState } from '../hooks/useGlossaryState';
import { useObjectUrl } from '../hooks/useObjectUrl';
import { useMediaRecorder } from '../hooks/useMediaRecorder';
import { copyTextToClipboard } from '../lib/clipboard';
import { SIGNED_OUT_EVENT } from '../lib/userCache';
import {
  MediaInputTabs,
  MediaSourceTab,
} from '../components/mediaStudio/MediaInputTabs';
import {
  MediaOutputPanel,
  ResultViewTab,
  SubtitleFormat,
} from '../components/mediaStudio/MediaOutputPanel';

const MEDIA_DRAFT_STORAGE_KEY = 'mam_werger_media_last_result';
const MEDIA_DRAFT_MAX_CHARS = 350_000;

interface MediaDraftCheckpoint {
  savedAt: number;
  sourceLang: SourceLanguage;
  targetLang: Language;
  mode: 'translate' | 'transcribe';
  result: MediaTranslationResponse;
  segments: MediaSegment[];
}

interface MediaStudioProps {
  onAddHistory: (item: HistoryItem) => void;
  selectedHistoryItem?: HistoryItem | null;
  onClearSelectedHistory?: () => void;
}

export const MediaStudio: React.FC<MediaStudioProps> = ({
  onAddHistory,
  selectedHistoryItem,
  onClearSelectedHistory,
}) => {
  const [sourceLang, setSourceLang] = useState<SourceLanguage>(() => {
    return (localStorage.getItem('saved_source_lang') as SourceLanguage) || SourceLanguage.AUTO;
  });
  const [targetLang, setTargetLang] = useState<Language>(() => {
    return (localStorage.getItem('saved_target_lang') as Language) || Language.KURDISH;
  });
  const [style, setStyle] = useState<TranslationStyle>(() => {
    const saved = localStorage.getItem('saved_translation_style') as TranslationStyle | null;
    if (saved && Object.values(TranslationStyle).includes(saved)) {
      return saved;
    }
    return TranslationStyle.FORMAL;
  });
  const [domain, setDomain] = useState<string>(() => {
    return localStorage.getItem('saved_translation_domain') || 'general';
  });
  const [poetryOptions, setPoetryOptions] = useState<PoetryOptions>(() => {
    try {
      const raw = localStorage.getItem('saved_poetry_options');
      if (raw) {
        return { ...DEFAULT_POETRY_OPTIONS, ...JSON.parse(raw) };
      }
    } catch {
      // ignore corrupted localStorage value
    }
    return DEFAULT_POETRY_OPTIONS;
  });
  const [mode, setMode] = useState<'translate' | 'transcribe'>('translate');
  const [identifySpeakers, setIdentifySpeakers] = useState(true);

  const [sourceTab, setSourceTab] = useState<MediaSourceTab>('upload');
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaKind, setMediaKind] = useState<'audio' | 'video'>('audio');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Playback sync
  const mediaPlayerRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [currentPlayTime, setCurrentPlayTime] = useState(0);

  // Subtitle import state (SRT / VTT)
  const [subtitleFileName, setSubtitleFileName] = useState<string | null>(null);
  const [importedFormat, setImportedFormat] = useState<'srt' | 'vtt' | null>(null);
  const [importedCues, setImportedCues] = useState<SubtitleItem[]>([]);
  const [subtitlePaste, setSubtitlePaste] = useState('');
  const [subtitleProgress, setSubtitleProgress] = useState<{ done: number; total: number } | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement>(null);

  // Glossary & Toast state
  const { glossaryTerms, setGlossaryTerms, activeGlossaryCount } = useGlossaryState();
  const [showGlossary, setShowGlossary] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  // Segment search, warning filter, speaker rename state
  const [segmentSearch, setSegmentSearch] = useState('');
  const [onlyWarnings, setOnlyWarnings] = useState(false);
  const [editingSpeaker, setEditingSpeaker] = useState<string | null>(null);
  const [speakerDraft, setSpeakerDraft] = useState('');

  // Processing & result state
  const [loading, setLoading] = useState(false);
  const [loadingLabel, setLoadingLabel] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState(0);
  const [result, setResult] = useState<MediaTranslationResponse | null>(null);
  const [editableSegments, setEditableSegments] = useState<MediaSegment[]>([]);
  const [viewTab, setViewTab] = useState<ResultViewTab>('segments');
  const [subtitleFormat, setSubtitleFormat] = useState<SubtitleFormat>('srt');
  const [bilingualSubtitles, setBilingualSubtitles] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [restorableDraft, setRestorableDraft] = useState<MediaDraftCheckpoint | null>(() => {
    try {
      const raw = localStorage.getItem(MEDIA_DRAFT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as MediaDraftCheckpoint;
      if (parsed?.result && Array.isArray(parsed.segments) && parsed.segments.length > 0) {
        return parsed;
      }
    } catch {
      // Ignore invalid draft
    }
    return null;
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const {
    isRecording,
    recordingSeconds,
    micLevels,
    recordError,
    recordedBlob,
    startRecording,
    stopRecording,
    clearRecording,
  } = useMediaRecorder({
    onBeforeStart: () => setError(null),
    onStart: () => {
      setResult(null);
      setEditableSegments([]);
    },
    onComplete: () => setMediaKind('audio'),
  });

  const mediaPreviewUrl = useObjectUrl(sourceTab === 'record' ? recordedBlob : mediaFile);

  const showToast = (text: string, tone: 'success' | 'info' | 'error' = 'info') => {
    setToast({ id: Date.now(), text, tone });
  };

  useEffect(() => {
    localStorage.setItem('saved_translation_style', style);
    localStorage.setItem('saved_translation_domain', domain);
    localStorage.setItem('saved_poetry_options', JSON.stringify(poetryOptions));
  }, [style, domain, poetryOptions]);

  // Elapsed processing timer
  useEffect(() => {
    if (!loading) {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [loading]);

  // Abort active request & clear copy timer on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Persist latest completed media result so page refresh never loses finished work
  useEffect(() => {
    if (!result || editableSegments.length === 0) return;
    try {
      const payload: MediaDraftCheckpoint = {
        savedAt: Date.now(),
        sourceLang,
        targetLang,
        mode,
        result,
        segments: editableSegments,
      };
      const serialized = JSON.stringify(payload);
      if (serialized.length <= MEDIA_DRAFT_MAX_CHARS) {
        localStorage.setItem(MEDIA_DRAFT_STORAGE_KEY, serialized);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [result, editableSegments, sourceLang, targetLang, mode]);

  // Clear cached media draft on sign out
  useEffect(() => {
    const onSignedOut = () => {
      setResult(null);
      setEditableSegments([]);
      setRestorableDraft(null);
      try {
        localStorage.removeItem(MEDIA_DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  // Load selected audio/video item from HistoryDrawer
  useEffect(() => {
    if (!selectedHistoryItem) return;
    if (selectedHistoryItem.inputType === 'audio' || selectedHistoryItem.inputType === 'video') {
      const resObj: MediaTranslationResponse = {
        detectedLanguage: selectedHistoryItem.sourceLang,
        mediaType: selectedHistoryItem.inputType === 'video' ? 'video' : 'audio',
        mode: 'translate',
        fullSourceTranscript: selectedHistoryItem.sourceContent,
        fullTranslation: selectedHistoryItem.translatedContent,
        segments: [
          {
            index: 1,
            start: '00:00:00,000',
            end: '00:00:30,000',
            speaker: '',
            sourceText: selectedHistoryItem.sourceContent,
            translatedText: selectedHistoryItem.translatedContent,
          },
        ],
        srt: '',
        vtt: '',
      };
      setSourceLang(selectedHistoryItem.sourceLang);
      setTargetLang(selectedHistoryItem.targetLang);
      setResult(resObj);
      setEditableSegments(resObj.segments);
      setViewTab('full');
      onClearSelectedHistory?.();
    }
  }, [selectedHistoryItem, onClearSelectedHistory]);

  const handleSelectFile = (file: File) => {
    const lower = file.name.toLowerCase();
    const isAudio =
      file.type.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|oga|flac|aac)$/i.test(lower);
    const isVideo =
      file.type.startsWith('video/') || /\.(mp4|mov|mkv|avi|webm|mpeg|mpg)$/i.test(lower);

    if (!isAudio && !isVideo) {
      setError(
        'تکایە فایلێکی دەنگی یان ڤیدیۆیی هەڵبژێرە (MP3, WAV, M4A, OGG, WEBM, MP4, MOV, MKV).'
      );
      return;
    }

    if (file.size > SAFE_MEDIA_UPLOAD_MAX_BYTES) {
      setError(
        `قەبارەی فایلەکە (${(file.size / (1024 * 1024)).toFixed(1)} MB) لە سنووری ڕێگەپێدراوی 100 MB زیاترە. تکایە کلیپێکی کورتتر یان فایلی بچووکتر بار بکە.`
      );
      return;
    }

    setError(null);
    setResult(null);
    setEditableSegments([]);
    setMediaFile(file);
    setMediaKind(isVideo ? 'video' : 'audio');
    setSourceTab('upload');
  };

  const handleSelectSubtitleFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!/\.(srt|vtt|txt)$/i.test(lower)) {
      setError('تکایە فایلی ژێرنووسی .SRT یان .VTT هەڵبژێرە.');
      return;
    }
    try {
      const content = await file.text();
      const { format, items } = SubtitleEngine.parseSubtitleFile(content, file.name);
      if (items.length === 0) {
        setError('هیچ کات‌ژمار یان بڕگەیەکی دروست لەم فایلە ژێرنووسەدا نەدۆزرایەوە.');
        return;
      }
      setError(null);
      setResult(null);
      setEditableSegments([]);
      setSubtitleFileName(file.name);
      setImportedFormat(format);
      setImportedCues(items);
      setSubtitlePaste(content);
      setSourceTab('subtitle');
      showToast(`${items.length} بڕگەی ژێرنووس (${format.toUpperCase()}) خوێندرایەوە.`, 'success');
    } catch {
      setError('نەتوانرا فایلی ژێرنووسەکە بخوێندرێتەوە.');
    }
  };

  const handleParseSubtitlePaste = (raw: string) => {
    setSubtitlePaste(raw);
    setSubtitleFileName(null);
    if (!raw.trim()) {
      setImportedCues([]);
      setImportedFormat(null);
      return;
    }
    const { format, items } = SubtitleEngine.parseSubtitleFile(raw);
    setImportedCues(items);
    setImportedFormat(items.length > 0 ? format : null);
  };

  const handleCancel = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setLoading(false);
    setSubtitleProgress(null);
    showToast('پرۆسەکە هەڵوەشێندرایەوە.', 'info');
  };

  const isAbortError = (err: any) =>
    err?.name === 'AbortError' || /abort/i.test(String(err?.message || ''));

  const handleProcessMedia = async () => {
    setError(null);
    setRetryAfterSeconds(0);
    setSaveSuccess(false);
    setSegmentSearch('');
    setOnlyWarnings(false);
    setEditingSpeaker(null);

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    // Imported SRT / VTT flow
    if (sourceTab === 'subtitle') {
      if (importedCues.length === 0) {
        setError('تکایە فایلی .SRT یان .VTT بار بکە یان ناوەڕۆکەکەی بلکێنە.');
        return;
      }

      if (mode === 'transcribe') {
        const directSegments: MediaSegment[] = importedCues.map((c, idx) => ({
          index: c.id || idx + 1,
          start: c.startTime,
          end: c.endTime,
          speaker: c.speaker || '',
          sourceText: c.text,
          translatedText: c.text,
        }));
        const joined = directSegments.map((s) => s.sourceText).join('\n\n');
        const resObj: MediaTranslationResponse = {
          detectedLanguage: sourceLang,
          mediaType: 'video',
          mode: 'transcribe',
          fullSourceTranscript: joined,
          fullTranslation: joined,
          segments: directSegments,
          srt: buildSRT(directSegments, false),
          vtt: buildVTT(directSegments, false),
        };
        setResult(resObj);
        setEditableSegments(directSegments);
        setViewTab('segments');
        showToast(`${directSegments.length} بڕگە بە کاتی تەواوی خۆیان ئامادە کران.`, 'success');
        return;
      }

      setLoading(true);
      setSubtitleProgress({ done: 0, total: importedCues.length });
      setLoadingLabel(`وەرگێڕانی بڕگەکان (0 / ${importedCues.length})...`);

      try {
        const glossaryDirective = buildGlossaryDirective(
          glossaryTerms,
          importedCues.map((c) => c.text).join(' ')
        );
        const translatedSegments = await translateSubtitleCues({
          items: importedCues,
          sourceLang,
          targetLang,
          style,
          domain,
          poetryOptions,
          instructions: glossaryDirective,
          signal: controller.signal,
          onProgress: (done, total) => {
            setSubtitleProgress({ done, total });
            setLoadingLabel(`وەرگێڕانی بڕگەکان (${done} / ${total})...`);
          },
        });

        const fullSource = translatedSegments.map((s) => s.sourceText).join('\n\n');
        const fullTarget = translatedSegments.map((s) => s.translatedText).join('\n\n');
        const resObj: MediaTranslationResponse = {
          detectedLanguage: sourceLang,
          mediaType: 'video',
          mode: 'translate',
          fullSourceTranscript: fullSource,
          fullTranslation: fullTarget,
          segments: translatedSegments,
          srt: buildSRT(translatedSegments, true),
          vtt: buildVTT(translatedSegments, true),
        };
        setResult(resObj);
        setEditableSegments(translatedSegments);
        setViewTab('segments');
        showToast(`${translatedSegments.length} بڕگەی ژێرنووس وەرگێڕدران.`, 'success');

        onAddHistory({
          id: Date.now().toString(),
          sourceContent: `${subtitleFileName || 'subtitles.' + (importedFormat || 'srt')}\n${fullSource.slice(0, 220)}`,
          translatedContent: fullTarget,
          sourceLang,
          targetLang,
          inputType: 'video',
          timestamp: Date.now(),
        });
      } catch (err: any) {
        if (isAbortError(err)) return;
        setError(err?.message || 'هەڵەیەک ڕوویدا لە کاتی وەرگێڕانی فایلی ژێرنووس.');
        setRetryAfterSeconds(extractRetryAfterSeconds(err));
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setLoading(false);
        setSubtitleProgress(null);
      }
      return;
    }

    // YouTube flow
    if (sourceTab === 'youtube') {
      if (!youtubeUrl.trim()) {
        setError('تکایە بەستەری ڤیدیۆی یوتیوب بنووسە.');
        return;
      }
      setLoading(true);
      setLoadingLabel('دەرهێنانی دەق و کات‌ژمارەکانی ڤیدیۆی یوتیوب...');
      try {
        const ytData = await fetchYouTubeTranscriptWithSegments(
          youtubeUrl.trim(),
          true,
          controller.signal
        );
        const transcript = ytData.text;
        const ytSegments = ytData.segments || [];
        if (!transcript && ytSegments.length === 0) {
          throw new Error(
            'هیچ دەنگێکی تێگەیشتوو لەم ڤیدیۆیەدا نەدۆزرایەوە. دڵنیابەرەوە ڤیدیۆکە گشتییە یان فایلەکە دابەزێنە و لێرە باری بکە.'
          );
        }

        const detectedHint = (ytData.detectedLanguage || sourceLang) as SourceLanguage;

        if (mode === 'transcribe') {
          const directSegments: MediaSegment[] =
            ytSegments.length > 0
              ? ytSegments
              : [
                  {
                    index: 1,
                    start: '00:00:00,000',
                    end: '00:00:30,000',
                    speaker: '',
                    sourceText: transcript,
                    translatedText: transcript,
                  },
                ];
          const joined =
            transcript || directSegments.map((s) => s.sourceText).join('\n\n');
          const resObj: MediaTranslationResponse = {
            detectedLanguage: detectedHint,
            durationEstimate: ytData.durationEstimate,
            mediaType: 'video',
            mode: 'transcribe',
            fullSourceTranscript: joined,
            fullTranslation: joined,
            segments: directSegments,
            srt: buildSRT(directSegments, false),
            vtt: buildVTT(directSegments, false),
          };
          setResult(resObj);
          setEditableSegments(directSegments);
          setViewTab(directSegments.length > 1 ? 'segments' : 'full');
        } else if (ytSegments.length > 0) {
          const cueItems: SubtitleItem[] = ytSegments.map((seg, idx) => ({
            id: seg.index || idx + 1,
            startTime: seg.start,
            endTime: seg.end,
            startMs: SubtitleEngine.parseTimestampMs(seg.start),
            endMs: SubtitleEngine.parseTimestampMs(seg.end),
            text: seg.sourceText,
            speaker: seg.speaker || undefined,
          }));

          setSubtitleProgress({ done: 0, total: cueItems.length });
          setLoadingLabel(`وەرگێڕانی بڕگەکانی یوتیوب (0 / ${cueItems.length})...`);
          const glossaryDirective = buildGlossaryDirective(
            glossaryTerms,
            cueItems.map((c) => c.text).join(' ')
          );
          const translatedSegments = await translateSubtitleCues({
            items: cueItems,
            sourceLang: detectedHint,
            targetLang,
            style,
            domain,
            poetryOptions,
            instructions: ['[YOUTUBE TRANSCRIPT] Complete faithful translation.', glossaryDirective]
              .filter(Boolean)
              .join('\n\n'),
            signal: controller.signal,
            onProgress: (done, total) => {
              setSubtitleProgress({ done, total });
              setLoadingLabel(`وەرگێڕانی بڕگەکانی یوتیوب (${done} / ${total})...`);
            },
          });

          const fullSource =
            transcript || translatedSegments.map((s) => s.sourceText).join('\n\n');
          const fullTarget = translatedSegments
            .map((s) => s.translatedText)
            .filter(Boolean)
            .join('\n\n');
          const resObj: MediaTranslationResponse = {
            detectedLanguage: detectedHint,
            durationEstimate: ytData.durationEstimate,
            mediaType: 'video',
            mode: 'translate',
            fullSourceTranscript: fullSource,
            fullTranslation: fullTarget,
            segments: translatedSegments,
            srt: buildSRT(translatedSegments, true),
            vtt: buildVTT(translatedSegments, true),
          };
          setResult(resObj);
          setEditableSegments(translatedSegments);
          setViewTab('segments');
          showToast(`${translatedSegments.length} بڕگەی یوتیوب بە ژێرنووسی SRT/VTT وەرگێڕدران.`, 'success');

          onAddHistory({
            id: Date.now().toString(),
            sourceContent: youtubeUrl.trim(),
            translatedContent: fullTarget,
            sourceLang,
            targetLang,
            inputType: 'link',
            timestamp: Date.now(),
          });
        } else {
          setLoadingLabel('وەرگێڕانی تەواوی دەقی یوتیوب...');
          const glossaryDirective = buildGlossaryDirective(glossaryTerms, transcript);
          const ytInstructions = [
            '[YOUTUBE TRANSCRIPT] Complete faithful translation.',
            glossaryDirective,
          ]
            .filter(Boolean)
            .join('\n\n');

          const translated = await translateLargeContent(
            transcript,
            'text',
            sourceLang,
            targetLang,
            ytInstructions,
            (_, status) => {
              if (status) setLoadingLabel(status);
            },
            false,
            false,
            QualityMode.HIGH_FIDELITY,
            style,
            undefined,
            false,
            true,
            false,
            undefined,
            controller.signal,
            domain,
            poetryOptions
          );

          const resObj: MediaTranslationResponse = {
            detectedLanguage: detectedHint,
            durationEstimate: ytData.durationEstimate,
            mediaType: 'video',
            mode: 'translate',
            fullSourceTranscript: transcript,
            fullTranslation: translated.translation,
            segments: [
              {
                index: 1,
                start: '00:00:00,000',
                end: '00:00:30,000',
                speaker: '',
                sourceText: transcript,
                translatedText: translated.translation,
              },
            ],
            srt: '',
            vtt: '',
          };
          setResult(resObj);
          setEditableSegments(resObj.segments);
          setViewTab('full');

          onAddHistory({
            id: Date.now().toString(),
            sourceContent: youtubeUrl.trim(),
            translatedContent: translated.translation,
            sourceLang,
            targetLang,
            inputType: 'link',
            timestamp: Date.now(),
          });
        }
      } catch (err: any) {
        if (isAbortError(err)) return;
        setError(err?.message || 'نەتوانرا دەقی ڤیدیۆی یوتیوبەکە وەربگێڕدرێت.');
        setRetryAfterSeconds(extractRetryAfterSeconds(err));
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setLoading(false);
        setSubtitleProgress(null);
      }
      return;
    }

    // Upload / Record flow
    const activeBlob = sourceTab === 'record' ? recordedBlob : mediaFile;
    if (!activeBlob) {
      setError('تکایە فایلی دەنگ یان ڤیدیۆ بار بکە، یان دەنگ تۆمار بکە.');
      return;
    }

    const activeName =
      sourceTab === 'record'
        ? `recording_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm`
        : mediaFile?.name || 'media.mp4';
    const activeMime = activeBlob.type || (mediaKind === 'video' ? 'video/mp4' : 'audio/webm');

    setLoading(true);
    setLoadingLabel(
      mode === 'transcribe'
        ? 'خەریکی گوێگرتن و نووسینەوەی دەق...'
        : 'خەریکی نووسینەوەی دەق و وەرگێڕانی ئۆتۆماتیکی...'
    );

    try {
      const glossaryDirective = buildGlossaryDirective(glossaryTerms);
      const response = await transcribeAndTranslateMedia({
        file: activeBlob,
        fileName: activeName,
        mimeType: activeMime,
        sourceLang,
        targetLang,
        mode,
        identifySpeakers,
        style,
        domain,
        poetryOptions,
        instructions: glossaryDirective,
        signal: controller.signal,
        onStatus: (stage) => {
          if (stage) setLoadingLabel(stage);
        },
      });

      setResult(response);
      setEditableSegments(response.segments || []);
      setViewTab(response.segments && response.segments.length > 0 ? 'segments' : 'full');

      onAddHistory({
        id: Date.now().toString(),
        sourceContent: `${activeName}\n${response.fullSourceTranscript.slice(0, 220)}`,
        translatedContent: response.fullTranslation,
        sourceLang,
        targetLang,
        inputType: response.mediaType === 'video' ? 'video' : 'audio',
        timestamp: Date.now(),
      });
    } catch (err: any) {
      if (isAbortError(err)) return;
      setError(err?.message || 'هەڵەیەک ڕوویدا لە کاتی وەرگێڕانی فایلە میدیاکە.');
      setRetryAfterSeconds(extractRetryAfterSeconds(err));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoading(false);
    }
  };

  const handleSegmentEdit = (index: number, newValue: string) => {
    setEditableSegments((prev) =>
      prev.map((seg, idx) => (idx === index ? { ...seg, translatedText: newValue } : seg))
    );
  };

  const handleRenameSpeaker = (oldName: string, rawNewName: string) => {
    const newName = rawNewName.trim();
    if (!newName || newName === oldName) {
      setEditingSpeaker(null);
      return;
    }
    let count = 0;
    setEditableSegments((prev) =>
      prev.map((seg) => {
        if ((seg.speaker || '').trim() === oldName) {
          count += 1;
          return { ...seg, speaker: newName };
        }
        return seg;
      })
    );
    setEditingSpeaker(null);
    setSpeakerDraft('');
    showToast(`ناوی قسەکەر لە ${count} بڕگەدا گۆڕدرا بۆ «${newName}».`, 'success');
  };

  const handleNormalizeAllCues = () => {
    let changed = 0;
    setEditableSegments((prev) =>
      prev.map((seg) => {
        const cleaned = KurdishLanguageEngine.normalizeKurdishText(seg.translatedText || '');
        if (cleaned !== (seg.translatedText || '')) {
          changed += 1;
          return { ...seg, translatedText: cleaned };
        }
        return seg;
      })
    );
    if (changed > 0) {
      showToast(`ڕێنووسی سۆرانی لە ${changed} بڕگەدا چاک کرایەوە.`, 'success');
    } else {
      showToast('ڕێنووسی هەموو بڕگەکان پێشتر دروست بوو.', 'info');
    }
  };

  const handleSeek = (timestamp: string) => {
    const el = mediaPlayerRef.current;
    if (!el) return;
    el.currentTime = parseTimestampToSeconds(timestamp);
    el.play().catch(() => {});
  };

  const fullTranslatedText = useMemo(() => {
    if (editableSegments.length > 0 && viewTab !== 'full') {
      return editableSegments.map((s) => s.translatedText).filter(Boolean).join('\n\n');
    }
    if (editableSegments.length > 1) {
      return editableSegments.map((s) => s.translatedText).filter(Boolean).join('\n\n');
    }
    return result?.fullTranslation || editableSegments[0]?.translatedText || '';
  }, [editableSegments, result, viewTab]);

  const liveSrt = useMemo(() => {
    if (!editableSegments.length) return result?.srt || '';
    return bilingualSubtitles && mode !== 'transcribe'
      ? buildBilingualSRT(editableSegments)
      : buildSRT(editableSegments, mode !== 'transcribe');
  }, [editableSegments, result, mode, bilingualSubtitles]);

  const liveVtt = useMemo(() => {
    if (!editableSegments.length) return result?.vtt || '';
    return bilingualSubtitles && mode !== 'transcribe'
      ? buildBilingualVTT(editableSegments)
      : buildVTT(editableSegments, mode !== 'transcribe');
  }, [editableSegments, result, mode, bilingualSubtitles]);

  const activeCueIndex = useMemo(() => {
    if (!editableSegments.length) return -1;
    return editableSegments.findIndex((seg) => {
      const start = parseTimestampToSeconds(seg.start);
      const end = parseTimestampToSeconds(seg.end);
      return currentPlayTime >= start && currentPlayTime <= end + 0.25;
    });
  }, [editableSegments, currentPlayTime]);

  const cueMetricsList = useMemo<CueMetrics[]>(() => {
    const items: SubtitleItem[] = editableSegments.map((seg, idx) => {
      const startMs = SubtitleEngine.parseTimestampMs(seg.start);
      const endMs = SubtitleEngine.parseTimestampMs(seg.end);
      return {
        id: seg.index || idx + 1,
        startTime: seg.start,
        endTime: seg.end,
        startMs,
        endMs,
        text: (mode === 'transcribe' ? seg.sourceText : seg.translatedText) || seg.sourceText || '',
        speaker: seg.speaker || undefined,
      };
    });
    return items.map((item, idx) => SubtitleEngine.computeCueMetrics(item, items[idx + 1]));
  }, [editableSegments, mode]);

  const warningCueCount = useMemo(
    () => cueMetricsList.filter((m) => m.issues.length > 0).length,
    [cueMetricsList]
  );

  const uniqueSpeakers = useMemo(() => {
    const counts = new Map<string, number>();
    editableSegments.forEach((seg) => {
      const sp = (seg.speaker || '').trim();
      if (sp) counts.set(sp, (counts.get(sp) || 0) + 1);
    });
    return Array.from(counts.entries());
  }, [editableSegments]);

  const filteredSegmentIndices = useMemo(() => {
    const q = segmentSearch.trim().toLowerCase();
    return editableSegments
      .map((seg, idx) => ({ seg, idx }))
      .filter(({ seg, idx }) => {
        if (onlyWarnings && (cueMetricsList[idx]?.issues.length || 0) === 0) {
          return false;
        }
        if (!q) return true;
        return (
          (seg.sourceText || '').toLowerCase().includes(q) ||
          (seg.translatedText || '').toLowerCase().includes(q) ||
          (seg.speaker || '').toLowerCase().includes(q) ||
          (seg.start || '').toLowerCase().includes(q) ||
          String(idx + 1) === q
        );
      })
      .map(({ idx }) => idx);
  }, [editableSegments, segmentSearch, onlyWarnings, cueMetricsList]);

  const hasUnnormalizedKurdish = useMemo(() => {
    if (targetLang !== Language.KURDISH) return false;
    return editableSegments.some((seg) => /[\u0643\u064A\u0649]/.test(seg.translatedText || ''));
  }, [editableSegments, targetLang]);

  const importedDurationSec = useMemo(() => {
    if (importedCues.length === 0) return 0;
    const last = importedCues[importedCues.length - 1];
    return Math.max(0, last.endMs / 1000);
  }, [importedCues]);

  const handleCopyActive = async () => {
    const textToCopy =
      viewTab === 'subtitles'
        ? subtitleFormat === 'srt'
          ? liveSrt
          : liveVtt
        : fullTranslatedText;
    if (!textToCopy) return;
    const ok = await copyTextToClipboard(textToCopy);
    if (!ok) {
      showToast('نەتوانرا کۆپی بکرێت.', 'error');
      return;
    }
    setCopied(true);
    showToast('کۆپی کرا.', 'success');
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 2000);
  };

  const handleSaveToLibrary = async () => {
    if (!result) return;
    setSaving(true);
    try {
      await saveTranslation({
        source_content:
          sourceTab === 'subtitle'
            ? subtitleFileName || 'subtitles'
            : mediaFile?.name || youtubeUrl || 'تۆماری دەنگ',
        translated_content: fullTranslatedText,
        source_lang: sourceLang,
        target_lang: targetLang,
        input_type: result.mediaType,
      });
      setSaveSuccess(true);
      showToast('لە کتێبخانە پاشەکەوت کرا.', 'success');
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch {
      setError('نەتوانرا لە کتێبخانە پاشەکەوت بکرێت.');
    } finally {
      setSaving(false);
    }
  };

  const canProcess =
    sourceTab === 'subtitle'
      ? importedCues.length > 0
      : sourceTab === 'youtube'
      ? !!youtubeUrl.trim()
      : sourceTab === 'record'
      ? !!recordedBlob && !isRecording
      : !!mediaFile;

  const targetDir = getLanguageDirection(targetLang);

  return (
    <div className="flex flex-col gap-5 animate-fade-in">
      {/* Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-4">
        <div className="flex flex-col lg:flex-row lg:items-end gap-4">
          <div className="flex-1 min-w-0">
            <LanguageSelector
              sourceLang={sourceLang}
              targetLang={targetLang}
              onSourceChange={setSourceLang}
              onTargetChange={setTargetLang}
              onSwap={() => {
                const swapped = swapLanguagePair(sourceLang, targetLang);
                if (swapped) {
                  setSourceLang(swapped.sourceLang);
                  setTargetLang(swapped.targetLang);
                }
              }}
            />
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-end gap-2.5 shrink-0">
            {/* Segmented Mode Selector */}
            <div className="flex flex-col">
              <span className="text-xs font-medium text-slate-500 mb-1.5">جۆری کار</span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg h-11">
                <button
                  type="button"
                  onClick={() => setMode('translate')}
                  className={`px-3 h-full rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === 'translate'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  دەق و وەرگێڕان
                </button>
                <button
                  type="button"
                  onClick={() => setMode('transcribe')}
                  className={`px-3 h-full rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === 'transcribe'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  تەنها نووسینەوە
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGlossary(true)}
              className={`h-11 px-3.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                activeGlossaryCount > 0
                  ? 'border-[#7F1D1D]/40 bg-[#7F1D1D]/5 text-[#7F1D1D]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
              title="فەرهەنگۆکی زاراوە چەسپاوەکان"
            >
              <BookMarked className="w-4 h-4 shrink-0" />
              <span>فەرهەنگۆک</span>
              {activeGlossaryCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] font-semibold">
                  ({activeGlossaryCount})
                </span>
              )}
            </button>
          </div>
        </div>

        {mode === 'translate' && (
          <RegisterSelector
            style={style}
            onStyleChange={setStyle}
            domain={domain}
            onDomainChange={setDomain}
            poetryOptions={poetryOptions}
            onPoetryOptionsChange={setPoetryOptions}
            compact
          />
        )}
      </div>

      {/* Restorable Checkpoint Banner */}
      {!result && !loading && restorableDraft && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
          <span>
            دواهەمین ئەنجامی وەرگێڕدراو ({restorableDraft.segments.length} بڕگە) پاشەکەوت کراوە و دەتوانیت بیگەڕێنیتەوە.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSourceLang(restorableDraft.sourceLang);
                setTargetLang(restorableDraft.targetLang);
                setMode(restorableDraft.mode);
                setResult(restorableDraft.result);
                setEditableSegments(restorableDraft.segments);
                setViewTab(restorableDraft.segments.length > 0 ? 'segments' : 'full');
                setRestorableDraft(null);
                showToast('دواهەمین ئەنجام گەڕێندرایەوە.', 'success');
              }}
              className="px-3 py-1 bg-[#7F1D1D] hover:bg-[#681616] text-white rounded-md font-medium"
            >
              گەڕاندنەوە
            </button>
            <button
              type="button"
              onClick={() => {
                setRestorableDraft(null);
                try {
                  localStorage.removeItem(MEDIA_DRAFT_STORAGE_KEY);
                } catch {
                  // ignore
                }
              }}
              className="px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 rounded-md"
            >
              پاککردنەوە
            </button>
          </div>
        </div>
      )}

      {/* Main Side-by-Side Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <MediaInputTabs
          sourceTab={sourceTab}
          onSourceTabChange={setSourceTab}
          mode={mode}
          identifySpeakers={identifySpeakers}
          onIdentifySpeakersChange={setIdentifySpeakers}
          mediaFile={mediaFile}
          mediaKind={mediaKind}
          mediaPreviewUrl={mediaPreviewUrl}
          fileInputRef={fileInputRef}
          isDragging={isDragging}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setIsDragging(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleSelectFile(f);
          }}
          onSelectFile={handleSelectFile}
          onClearMediaFile={() => {
            setMediaFile(null);
            setResult(null);
            setEditableSegments([]);
          }}
          isRecording={isRecording}
          recordingSeconds={recordingSeconds}
          micLevels={micLevels}
          recordError={recordError}
          recordedBlob={recordedBlob}
          onStartRecording={startRecording}
          onStopRecording={stopRecording}
          onClearRecording={clearRecording}
          mediaPlayerRef={mediaPlayerRef}
          onTimeUpdate={setCurrentPlayTime}
          activeSubtitleText={
            activeCueIndex >= 0
              ? (mode === 'transcribe'
                  ? editableSegments[activeCueIndex]?.sourceText
                  : editableSegments[activeCueIndex]?.translatedText) || ''
              : ''
          }
          activeSubtitleSource={
            activeCueIndex >= 0 ? editableSegments[activeCueIndex]?.sourceText || '' : ''
          }
          showBilingualOverlay={bilingualSubtitles && mode !== 'transcribe'}
          targetDir={targetDir}
          youtubeUrl={youtubeUrl}
          onYoutubeUrlChange={setYoutubeUrl}
          subtitleInputRef={subtitleInputRef}
          subtitleFileName={subtitleFileName}
          importedFormat={importedFormat}
          importedCues={importedCues}
          importedDurationSec={importedDurationSec}
          subtitlePaste={subtitlePaste}
          onSelectSubtitleFile={handleSelectSubtitleFile}
          onParseSubtitlePaste={handleParseSubtitlePaste}
          onClearSubtitles={() => {
            setSubtitlePaste('');
            setSubtitleFileName(null);
            setImportedCues([]);
            setImportedFormat(null);
          }}
          loading={loading}
          canProcess={canProcess}
          elapsedSec={elapsedSec}
          subtitleProgress={subtitleProgress}
          onCancel={handleCancel}
          onProcessMedia={handleProcessMedia}
        />

        <MediaOutputPanel
          viewTab={viewTab}
          onViewTabChange={setViewTab}
          result={result}
          mode={mode}
          targetLang={targetLang}
          targetDir={targetDir}
          loading={loading}
          loadingLabel={loadingLabel}
          elapsedSec={elapsedSec}
          subtitleProgress={subtitleProgress}
          error={error}
          retryAfterSeconds={retryAfterSeconds}
          onRetry={handleProcessMedia}
          editableSegments={editableSegments}
          filteredSegmentIndices={filteredSegmentIndices}
          cueMetricsList={cueMetricsList}
          activeCueIndex={activeCueIndex}
          warningCueCount={warningCueCount}
          segmentSearch={segmentSearch}
          onSegmentSearchChange={setSegmentSearch}
          onlyWarnings={onlyWarnings}
          onToggleOnlyWarnings={() => setOnlyWarnings((prev) => !prev)}
          onOpenWarningSegments={() => {
            setViewTab('segments');
            setOnlyWarnings((prev) => !prev);
          }}
          onResetFilters={() => {
            setSegmentSearch('');
            setOnlyWarnings(false);
          }}
          hasUnnormalizedKurdish={hasUnnormalizedKurdish}
          onNormalizeAllCues={handleNormalizeAllCues}
          uniqueSpeakers={uniqueSpeakers}
          editingSpeaker={editingSpeaker}
          speakerDraft={speakerDraft}
          onStartEditSpeaker={(speakerName) => {
            setEditingSpeaker(speakerName);
            setSpeakerDraft(speakerName);
          }}
          onSpeakerDraftChange={setSpeakerDraft}
          onRenameSpeaker={handleRenameSpeaker}
          onCancelEditSpeaker={() => {
            setEditingSpeaker(null);
            setSpeakerDraft('');
          }}
          onSeek={handleSeek}
          onSegmentEdit={handleSegmentEdit}
          fullTranslatedText={fullTranslatedText}
          subtitleFormat={subtitleFormat}
          onSubtitleFormatChange={setSubtitleFormat}
          bilingualSubtitles={bilingualSubtitles}
          onBilingualSubtitlesChange={setBilingualSubtitles}
          liveSrt={liveSrt}
          liveVtt={liveVtt}
          copied={copied}
          onCopyActive={handleCopyActive}
          saving={saving}
          saveSuccess={saveSuccess}
          onSaveToLibrary={handleSaveToLibrary}
        />
      </div>

      {showGlossary && (
        <GlossaryDrawer
          terms={glossaryTerms}
          onChange={setGlossaryTerms}
          onClose={() => setShowGlossary(false)}
          onNotify={showToast}
          sourceText={result?.fullSourceTranscript || importedCues.map((c) => c.text).join(' ')}
          sourceLang={sourceLang}
          targetLang={targetLang}
        />
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
};
