import React, { useState, useRef, useEffect, useMemo } from 'react';
import { BookMarked, Columns2 } from 'lucide-react';
import {
  Language,
  SourceLanguage,
  InputType,
  QualityMode,
  HistoryItem,
  TranslationStyle,
  TranslationQualityReport,
  swapLanguagePair,
} from '../types';
import {
  translateContent,
  translateLargeContent,
  TranslationResult,
  extractTextFromImage,
} from '../services/geminiService';
import { saveTranslation } from '../services/libraryService';
import { LanguageSelector } from '../components/LanguageSelector';
import { ResponseDisplay } from '../components/ResponseDisplay';
import { QAReportModal } from '../components/translationLab/QAReportModal';
import { GlossaryDrawer } from '../components/translationLab/GlossaryDrawer';
import { CompareRegistersModal } from '../components/translationLab/CompareRegistersModal';
import { DocInputPanel, DocSubTab } from '../components/translationLab/DocInputPanel';
import { ImageOcrPanel } from '../components/translationLab/ImageOcrPanel';
import { Toast, ToastMessage } from '../components/Toast';
import { RegisterSelector } from '../components/RegisterSelector';
import {
  DEFAULT_POETRY_OPTIONS,
  PoetryOptions,
} from '../services/translationStyleRules';
import { TranslationQAEngine } from '../services/translationQAEngine';
import { KurdishLanguageEngine } from '../services/kurdishEngine';
import { buildGlossaryDirective, termAppearsInText } from '../services/glossaryService';
import { useGlossaryState } from '../hooks/useGlossaryState';
import { useObjectUrl } from '../hooks/useObjectUrl';
import { ClientDocumentParser } from '../services/clientDocumentParser';
import {
  PDFStructureProfile,
  DOCXStructureProfile,
  PageBlock,
} from '../services/longDocument/documentTypes';
import { extractRetryAfterSeconds } from '../lib/apiErrors';
import { SIGNED_OUT_EVENT } from '../lib/userCache';

interface TranslationLabProps {
  studioMode: 'text-doc' | 'image';
  history: HistoryItem[];
  onAddHistory: (item: HistoryItem) => void;
  selectedHistoryItem?: HistoryItem | null;
  onClearSelectedHistory?: () => void;
}

export const TranslationLab: React.FC<TranslationLabProps> = ({
  studioMode,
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
  const [docTab, setDocTab] = useState<DocSubTab>('text');
  const [style, setStyle] = useState<TranslationStyle>(() => {
    const saved = localStorage.getItem('saved_translation_style') as TranslationStyle | null;
    if (saved && Object.values(TranslationStyle).includes(saved)) {
      return saved;
    }
    return TranslationStyle.ACADEMIC;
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
  const [quality, setQuality] = useState<QualityMode>(QualityMode.HIGH_FIDELITY);
  const [selectedVoice, setSelectedVoice] = useState<string>(
    () => localStorage.getItem('saved_voice_name') || 'Kore'
  );
  const [describeImage, setDescribeImage] = useState(false);

  // Inputs
  const [textContent, setTextContent] = useState(() =>
    studioMode === 'text-doc' ? localStorage.getItem('saved_text_content') || '' : ''
  );
  const [linkContent, setLinkContent] = useState(() =>
    studioMode === 'text-doc' ? localStorage.getItem('saved_link_content') || '' : ''
  );
  const [instructions, setInstructions] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const imagePreviewUrl = useObjectUrl(imageFile);

  // OCR state for Image Studio
  const [extractedOcrText, setExtractedOcrText] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [autoTranslateAfterOcr, setAutoTranslateAfterOcr] = useState<boolean>(() => {
    const saved = localStorage.getItem('saved_auto_translate_ocr');
    return saved === null ? true : saved === 'true';
  });

  // Structure inspection
  const [pdfProfile, setPdfProfile] = useState<PDFStructureProfile | undefined>(undefined);
  const [docxProfile, setDocxProfile] = useState<DOCXStructureProfile | undefined>(undefined);
  const [pageBlocks, setPageBlocks] = useState<PageBlock[] | undefined>(undefined);
  const [isParsingStructure, setIsParsingStructure] = useState(false);
  const [showStructure, setShowStructure] = useState(false);

  // Output & UX state
  const [output, setOutput] = useState('');
  const [phonetics, setPhonetics] = useState<string | undefined>(undefined);
  const [lastSourceContent, setLastSourceContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState('');
  const [batchProgress, setBatchProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [qaReport, setQaReport] = useState<TranslationQualityReport | null>(null);
  const [showQAModal, setShowQAModal] = useState(false);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const { glossaryTerms, setGlossaryTerms, activeGlossaryCount } = useGlossaryState();
  const [showGlossary, setShowGlossary] = useState(false);
  const [useDeepThinking, setUseDeepThinking] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const docInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const notify = (text: string, tone: 'success' | 'info' | 'error' = 'info') => {
    setToast({ id: Date.now(), text, tone });
  };

  const countNormalizedChanges = (before: string, after: string): number => {
    let diff = 0;
    const len = Math.max(before.length, after.length);
    for (let i = 0; i < len; i++) {
      if (before[i] !== after[i]) diff++;
    }
    return diff;
  };

  const handleNormalizeInput = () => {
    if (!textContent.trim()) return;
    const normalized = KurdishLanguageEngine.normalizeKurdishText(textContent);
    const changes = countNormalizedChanges(textContent, normalized);
    setTextContent(normalized);
    if (changes > 0) {
      notify(`${changes} پیتی عەرەبی/ناتەواو بۆ کوردی سۆرانی ڕاست کرایەوە.`, 'success');
    } else {
      notify('ڕێنووسی دەقەکە خۆی ڕاستە.', 'info');
    }
  };

  const handleNormalizeOutput = () => {
    if (!output.trim()) return;
    const normalized = KurdishLanguageEngine.normalizeKurdishText(output);
    const changes = countNormalizedChanges(output, normalized);
    setOutput(normalized);
    if (lastSourceContent.trim()) {
      setQaReport(
        TranslationQAEngine.inspectTranslation(lastSourceContent, normalized, {
          userGlossary: glossaryTerms,
          targetLang,
        })
      );
    }
    if (changes > 0) {
      notify(`${changes} پیت لە وەرگێڕانەکەدا ڕاست کرایەوە.`, 'success');
    } else {
      notify('ڕێنووسی وەرگێڕانەکە تەواوە.', 'info');
    }
  };

  const handleCancelTranslation = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
    setLoadingStatus('');
    notify('وەرگێڕان هەڵوەشایەوە.', 'info');
  };

  const handleRetranslateSegment = async (
    sourceSegment: string,
    _currentSegment: string,
    overrideStyle: TranslationStyle
  ): Promise<string> => {
    try {
      const glossaryBlock = buildGlossaryDirective(glossaryTerms, sourceSegment);
      const res = await translateContent(
        sourceSegment,
        'text',
        sourceLang,
        targetLang,
        glossaryBlock || 'Re-translate ONLY this single paragraph accurately and completely.',
        overrideStyle === TranslationStyle.POETIC || useDeepThinking,
        false,
        QualityMode.HIGH_FIDELITY,
        overrideStyle,
        false,
        undefined,
        undefined,
        true,
        false,
        undefined,
        domain,
        poetryOptions
      );
      notify('بڕگەکە بە سەرکەوتوویی دووبارە وەرگێڕدرا.', 'success');
      return res.translation;
    } catch (err: any) {
      const msg = err?.message || 'نەتوانرا بڕگەکە دووبارە وەربگێڕدرێت.';
      setError(msg);
      notify(msg, 'error');
      return '';
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem('saved_auto_translate_ocr', String(autoTranslateAfterOcr));
    } catch {
      // Ignore storage quota errors
    }
  }, [autoTranslateAfterOcr]);

  useEffect(() => {
    if (studioMode !== 'text-doc') return;
    try {
      localStorage.setItem('saved_source_lang', sourceLang);
      localStorage.setItem('saved_target_lang', targetLang);
      // Cap persisted draft size to avoid QuotaExceededError on large books
      if (textContent.length <= 200_000) {
        localStorage.setItem('saved_text_content', textContent);
      }
      localStorage.setItem('saved_link_content', linkContent);
      localStorage.setItem('saved_voice_name', selectedVoice);
      localStorage.setItem('saved_translation_style', style);
      localStorage.setItem('saved_translation_domain', domain);
      localStorage.setItem('saved_poetry_options', JSON.stringify(poetryOptions));
    } catch {
      // Ignore storage quota errors
    }
  }, [studioMode, sourceLang, targetLang, textContent, linkContent, selectedVoice, style, domain, poetryOptions]);

  // Abort any in-flight request when unmounting
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (selectedHistoryItem) {
      const src = selectedHistoryItem.sourceContent || '';
      const tgt = selectedHistoryItem.translatedContent || '';
      setOutput(tgt);
      setPhonetics(selectedHistoryItem.phoneticTranscription);
      setLastSourceContent(src);
      if (studioMode === 'text-doc' && selectedHistoryItem.inputType === 'text' && src) {
        setTextContent(src);
        setDocTab('text');
      }
      setSourceLang(selectedHistoryItem.sourceLang);
      setTargetLang(selectedHistoryItem.targetLang);
      setQaReport(
        src.trim() && tgt.trim()
          ? TranslationQAEngine.inspectTranslation(src, tgt, {
              userGlossary: glossaryTerms,
              targetLang: selectedHistoryItem.targetLang,
            })
          : null
      );
      onClearSelectedHistory?.();
    }
  }, [selectedHistoryItem, onClearSelectedHistory, studioMode, glossaryTerms]);

  useEffect(() => {
    const onSignedOut = () => {
      setTextContent('');
      setLinkContent('');
      setInstructions('');
      setOutput('');
      setPhonetics(undefined);
      setLastSourceContent('');
      setQaReport(null);
      setGlossaryTerms([]);
      setDocFile(null);
      setImageFile(null);
      setExtractedOcrText('');
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, [setGlossaryTerms]);

  const handleSelectDocFile = async (file: File) => {
    setError(null);
    setOutput('');
    setPhonetics(undefined);
    setQaReport(null);
    setPdfProfile(undefined);
    setDocxProfile(undefined);
    setPageBlocks(undefined);
    setDocFile(file);
    setDocTab('file');

    if (file.type.startsWith('image/')) {
      setImageFile(file);
    }

    setIsParsingStructure(true);
    try {
      const parsed = await ClientDocumentParser.parseFile(file);
      if (parsed.pdfProfile) setPdfProfile(parsed.pdfProfile);
      if (parsed.docxProfile) setDocxProfile(parsed.docxProfile);
      if (parsed.pageBlocks) setPageBlocks(parsed.pageBlocks);
    } catch {
      // Structure parsing is optional enrichment
    } finally {
      setIsParsingStructure(false);
    }
  };

  const handleNormalizeOcrText = () => {
    if (!extractedOcrText.trim()) return;
    const normalized = KurdishLanguageEngine.normalizeKurdishText(extractedOcrText);
    const changes = countNormalizedChanges(extractedOcrText, normalized);
    setExtractedOcrText(normalized);
    if (changes > 0) {
      notify(`${changes} پیت لە دەقی OCR ڕاست کرایەوە.`, 'success');
    } else {
      notify('ڕێنووسی دەقی OCR تەواوە.', 'info');
    }
  };

  const translateImageNow = async (
    targetImageFile: File,
    ocrText: string
  ) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setBatchProgress(15);
    setLoadingStatus('خەریکی وەرگێڕانی وێنە و دەقەکەی...');
    try {
      const useImageFile = describeImage || !ocrText.trim();
      const glossaryBlock = buildGlossaryDirective(glossaryTerms, ocrText);
      const baseDirective = describeImage
        ? instructions || 'Translate visible text and accurately describe diagrams/content.'
        : instructions || 'Translate completely and faithfully, preserving numbers, headings, and layout.';
      const directive = glossaryBlock ? `${baseDirective}\n\n${glossaryBlock}` : baseDirective;

      const result = await translateContent(
        useImageFile ? targetImageFile : ocrText,
        useImageFile ? 'file' : 'text',
        sourceLang,
        targetLang,
        directive,
        useDeepThinking,
        false,
        quality,
        style,
        false,
        (prog, st) => {
          setBatchProgress(prog);
          if (st) setLoadingStatus(st);
        },
        undefined,
        true,
        false,
        controller.signal,
        domain,
        poetryOptions,
        describeImage ? 'describe' : 'translate'
      );

      const realSource = ocrText.trim() || result.sourceContent || '';
      const srcLabel = realSource || targetImageFile.name || 'وێنە';
      setOutput(result.translation);
      setPhonetics(result.phonetics);
      setLastSourceContent(srcLabel);
      setQaReport(
        realSource
          ? TranslationQAEngine.inspectTranslation(realSource, result.translation, {
              userGlossary: glossaryTerms,
              targetLang,
            })
          : null
      );

      onAddHistory({
        id: Date.now().toString(),
        sourceContent: srcLabel,
        translatedContent: result.translation,
        phoneticTranscription: result.phonetics,
        sourceLang,
        targetLang,
        inputType: 'live',
        timestamp: Date.now(),
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'هەڵەیەک ڕوویدا لە کاتی وەرگێڕانی وێنەکە.');
        setRetryAfterSeconds(extractRetryAfterSeconds(err));
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoading(false);
    }
  };

  const runImageOcr = async (file: File, shouldAutoTranslate = false) => {
    setOcrLoading(true);
    setOcrError(null);
    setOcrStatus('خوێندنەوەی دەقی وێنەکە بە Gemini Vision...');
    try {
      const text = await extractTextFromImage(file, (progress, status) => {
        setOcrStatus(status || `خوێندنەوەی دەق: ${Math.round(progress)}%`);
      });
      const cleaned = (text || '').trim();
      if (cleaned.length > 0) {
        setExtractedOcrText(cleaned);
        setOcrStatus('دەقی وێنەکە بە سەرکەوتوویی دەرهێنرا.');
        if (shouldAutoTranslate) {
          setOcrLoading(false);
          await translateImageNow(file, cleaned);
          return;
        }
      } else {
        setOcrError('هیچ دەقێکی خوێندراو لەم وێنەیەدا نەدۆزرایەوە. دەتوانیت هەڵبژاردەی وەسفی وێنە چالاک بکەیت.');
      }
    } catch (err: any) {
      setOcrError(err?.message || 'هەڵەیەک ڕوویدا لە کاتی خوێندنەوەی وێنەکە.');
    } finally {
      setOcrLoading(false);
    }
  };

  const handleSelectImageFile = (file: File) => {
    const isImageFile =
      file.type.startsWith('image/') ||
      /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name || '');
    if (!isImageFile) {
      setError('تکایە فایلێکی وێنە هەڵبژێرە (PNG، JPG، WEBP، GIF).');
      return;
    }
    setError(null);
    setOcrError(null);
    setExtractedOcrText('');
    setOutput('');
    setPhonetics(undefined);
    setQaReport(null);
    setImageFile(file);
    void runImageOcr(file, autoTranslateAfterOcr);
  };

  const handleSelectImageFileRef = useRef(handleSelectImageFile);
  useEffect(() => {
    handleSelectImageFileRef.current = handleSelectImageFile;
  });

  // Support Ctrl+V image pasting inside Image OCR studio
  useEffect(() => {
    if (studioMode !== 'image') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
            const pastedFile = new File([blob], `pasted_${Date.now()}.${ext}`, {
              type: blob.type || 'image/png',
            });
            handleSelectImageFileRef.current(pastedFile);
            notify('وێنەکە لە clipboardـەوە بار کرا.', 'info');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [studioMode]);

  const handleTranslate = async () => {
    setError(null);
    setRetryAfterSeconds(0);
    setSaveSuccess(false);

    // IMAGE STUDIO FLOW
    if (studioMode === 'image') {
      if (!imageFile && !extractedOcrText.trim()) {
        setError('تکایە سەرەتا وێنەیەک بار بکە.');
        return;
      }

      if (imageFile) {
        await translateImageNow(imageFile, extractedOcrText);
        return;
      }

      const fallbackFile = new File([], 'ocr_text.txt', { type: 'text/plain' });
      await translateImageNow(fallbackFile, extractedOcrText);
      return;
    }

    // TEXT & DOCUMENT STUDIO FLOW
    let content: string | File = '';
    let activeInputType: InputType = docTab;

    if (docTab === 'text') {
      if (!textContent.trim()) {
        setError('تکایە دەقێک بنووسە یان لکێنە بۆ وەرگێڕان.');
        return;
      }
      content = textContent;
    } else if (docTab === 'link') {
      if (!linkContent.trim()) {
        setError('تکایە بەستەرێکی دروست بنووسە.');
        return;
      }
      content = linkContent.trim();
    } else if (docTab === 'file') {
      if (!docFile) {
        setError('تکایە فایلێک بار بکە (PDF، DOCX، TXT یان وێنە).');
        return;
      }
      content = docFile;
      activeInputType = 'file';
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    setBatchProgress(10);
    setLoadingStatus('ئامادەکردن و شیکردنەوەی سەرچاوە...');

    try {
      const glossaryBlock = buildGlossaryDirective(
        glossaryTerms,
        typeof content === 'string' ? content : undefined
      );
      const mergedInstructions = glossaryBlock
        ? `${instructions ? `${instructions}\n\n` : ''}${glossaryBlock}`
        : instructions;

      const lowerName = docFile?.name?.toLowerCase() || '';
      const isDocumentFile =
        docTab === 'file' &&
        docFile &&
        (lowerName.endsWith('.pdf') ||
          lowerName.endsWith('.docx') ||
          lowerName.endsWith('.txt') ||
          lowerName.endsWith('.md') ||
          lowerName.endsWith('.rtf') ||
          lowerName.endsWith('.epub') ||
          docFile.type === 'application/pdf' ||
          docFile.type.includes('document') ||
          docFile.type.includes('text'));
      const chunkThreshold = style === TranslationStyle.POETIC ? 12000 : 3800;
      const isLongText = docTab === 'text' && textContent.length > chunkThreshold;

      let result: TranslationResult;
      if (isDocumentFile || isLongText) {
        result = await translateLargeContent(
          content,
          activeInputType,
          sourceLang,
          targetLang,
          mergedInstructions,
          (prog, st) => {
            setBatchProgress(prog);
            if (st) setLoadingStatus(st);
          },
          useDeepThinking,
          false,
          quality,
          style,
          undefined,
          false,
          true,
          false,
          (partialText) => {
            setOutput(partialText);
            setLastSourceContent(typeof content === 'string' ? content : docFile?.name || 'فایل');
          },
          controller.signal,
          domain,
          poetryOptions
        );
      } else {
        result = await translateContent(
          content,
          activeInputType,
          sourceLang,
          targetLang,
          mergedInstructions,
          useDeepThinking,
          false,
          quality,
          style,
          false,
          (prog, st) => {
            setBatchProgress(prog);
            if (st) setLoadingStatus(st);
          },
          undefined,
          true,
          false,
          controller.signal,
          domain,
          poetryOptions
        );
      }

      const extractedSource =
        (typeof content === 'string' ? content : result.sourceContent || '').trim();
      const srcLabel = extractedSource || docFile?.name || 'فایل';
      setOutput(result.translation);
      setPhonetics(result.phonetics);
      setLastSourceContent(srcLabel);
      setQaReport(
        extractedSource
          ? TranslationQAEngine.inspectTranslation(extractedSource, result.translation, {
              userGlossary: glossaryTerms,
              targetLang,
            })
          : null
      );

      if (result.failedChunks && result.failedChunks.length > 0) {
        notify(
          `ئاگاداری: ${result.failedChunks.length} بەش وەرنەگێڕدران و دەقی سەرەکییان پارێزراوە (بەشەکان: ${result.failedChunks.join(', ')}).`,
          'error'
        );
      }

      onAddHistory({
        id: Date.now().toString(),
        sourceContent: srcLabel,
        translatedContent: result.translation,
        phoneticTranscription: result.phonetics,
        sourceLang,
        targetLang,
        inputType: activeInputType,
        timestamp: Date.now(),
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setError(err?.message || 'هەڵەیەک ڕوویدا لە کاتی وەرگێڕاندا.');
        setRetryAfterSeconds(extractRetryAfterSeconds(err));
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setLoading(false);
    }
  };

  const handleSaveToLibrary = async () => {
    if (!output) return;
    setSaving(true);
    try {
      await saveTranslation({
        source_content: lastSourceContent || textContent || imageFile?.name || 'دەق',
        translated_content: output,
        source_lang: sourceLang,
        target_lang: targetLang,
        input_type: studioMode === 'image' ? 'file' : docTab,
      });
      setSaveSuccess(true);
      notify('لە کتێبخانە پاشەکەوت کرا.', 'success');
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch {
      setError('نەتوانرا لە کتێبخانە پاشەکەوت بکرێت.');
    } finally {
      setSaving(false);
    }
  };

  const activeSourceForGlossary =
    studioMode === 'image' ? extractedOcrText || lastSourceContent : textContent || lastSourceContent;
  const matchedGlossaryCount = useMemo(() => {
    if (!activeSourceForGlossary.trim() || glossaryTerms.length === 0) return 0;
    return glossaryTerms.filter(
      (t) => t.enabled !== false && t.source.trim() && termAppearsInText(activeSourceForGlossary, t.source)
    ).length;
  }, [activeSourceForGlossary, glossaryTerms]);

  const wordCount = textContent.trim() ? textContent.trim().split(/\s+/).length : 0;
  const charCount = textContent.length;
  const canTranslate =
    studioMode === 'image'
      ? !!imageFile || !!extractedOcrText.trim()
      : docTab === 'text'
      ? !!textContent.trim()
      : docTab === 'link'
      ? !!linkContent.trim()
      : !!docFile;

  return (
    <div className="flex flex-col gap-5 animate-fade-in">
      {/* Compact Language & Register Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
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
            <div className="flex flex-col min-w-[135px] flex-1 sm:flex-none">
              <label htmlFor="quality-select" className="text-xs font-medium text-slate-500 mb-1.5">
                دۆخی زیرەکی
              </label>
              <select
                id="quality-select"
                value={useDeepThinking ? 'deep' : 'fast'}
                onChange={(e) => {
                  const deep = e.target.value === 'deep';
                  setUseDeepThinking(deep);
                  setQuality(deep ? QualityMode.HIGH_FIDELITY : QualityMode.STANDARD);
                }}
                className="h-11 bg-white border border-slate-200 hover:border-slate-300 rounded-lg px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
              >
                <option value="fast">خێرا و ڕاستەوخۆ</option>
                <option value="deep">ئەکادیمی قووڵ</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowCompareModal(true)}
              className="h-11 inline-flex items-center justify-center gap-1.5 px-3.5 bg-white border border-slate-200 hover:border-[#7F1D1D]/40 hover:bg-slate-50 rounded-lg text-sm font-medium text-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="بەراوردی هەر چوار شێوازەکە پێکەوە"
            >
              <Columns2 className="w-4 h-4 text-[#7F1D1D] shrink-0" />
              <span>٤ شێواز</span>
            </button>

            <button
              type="button"
              onClick={() => setShowGlossary(true)}
              className="h-11 inline-flex items-center justify-center gap-1.5 px-3.5 bg-white border border-slate-200 hover:border-[#7F1D1D]/40 hover:bg-slate-50 rounded-lg text-sm font-medium text-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="فەرهەنگۆکی قفڵکراو"
            >
              <BookMarked className="w-4 h-4 text-[#7F1D1D] shrink-0" />
              <span>فەرهەنگۆک</span>
              {activeGlossaryCount > 0 && (
                <span
                  className="text-xs text-[#7F1D1D] font-mono tabular-nums font-semibold"
                  title={
                    matchedGlossaryCount > 0
                      ? `${matchedGlossaryCount} زاراوە لە دەقەکەی ئێستادا دۆزرایەوە`
                      : `${activeGlossaryCount} زاراوەی قفڵکراو`
                  }
                >
                  {matchedGlossaryCount > 0
                    ? `${matchedGlossaryCount}/${activeGlossaryCount}`
                    : activeGlossaryCount}
                </span>
              )}
            </button>

            <div className="flex flex-col min-w-[130px] flex-1 sm:flex-none">
              <label htmlFor="voice-select" className="text-xs font-medium text-slate-500 mb-1.5">
                دەنگی خوێندنەوە
              </label>
              <select
                id="voice-select"
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value)}
                className="h-11 bg-white border border-slate-200 hover:border-slate-300 rounded-lg px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
              >
                <option value="Kore">Kore (هێمن)</option>
                <option value="Charon">Charon (فەرمی)</option>
                <option value="Puck">Puck (گەنج)</option>
                <option value="Fenrir">Fenrir (ئەکادیمی)</option>
              </select>
            </div>
          </div>
        </div>

        <RegisterSelector
          style={style}
          onStyleChange={setStyle}
          domain={domain}
          onDomainChange={setDomain}
          poetryOptions={poetryOptions}
          onPoetryOptionsChange={setPoetryOptions}
        />
      </div>

      {/* Main Side-by-Side Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Input Column (Right side in RTL) */}
        <div className="bg-white border border-slate-200 rounded-xl flex flex-col min-h-[420px] overflow-hidden">
          {studioMode === 'text-doc' ? (
            <DocInputPanel
              docTab={docTab}
              onDocTabChange={setDocTab}
              textContent={textContent}
              onTextContentChange={setTextContent}
              onClearText={() => setTextContent('')}
              onNormalizeInput={handleNormalizeInput}
              docFile={docFile}
              docInputRef={docInputRef}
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
                const file = e.dataTransfer.files?.[0];
                if (file) handleSelectDocFile(file);
              }}
              onSelectDocFile={handleSelectDocFile}
              onClearDocFile={() => {
                setDocFile(null);
                setPdfProfile(undefined);
                setDocxProfile(undefined);
                setPageBlocks(undefined);
              }}
              isParsingStructure={isParsingStructure}
              showStructure={showStructure}
              onToggleStructure={() => setShowStructure((prev) => !prev)}
              pdfProfile={pdfProfile}
              docxProfile={docxProfile}
              pageBlocks={pageBlocks}
              linkContent={linkContent}
              onLinkContentChange={setLinkContent}
              instructions={instructions}
              onInstructionsChange={setInstructions}
              wordCount={wordCount}
              charCount={charCount}
              loading={loading}
              canTranslate={canTranslate}
              onTranslate={handleTranslate}
              onCancelTranslation={handleCancelTranslation}
            />
          ) : (
            <ImageOcrPanel
              imageFile={imageFile}
              imagePreviewUrl={imagePreviewUrl}
              imageInputRef={imageInputRef}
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
                const file = e.dataTransfer.files?.[0];
                if (file) handleSelectImageFile(file);
              }}
              onSelectImageFile={handleSelectImageFile}
              onClearImage={() => {
                setImageFile(null);
                setExtractedOcrText('');
                setOcrError(null);
                setOcrStatus('');
              }}
              onRunImageOcr={(file) => runImageOcr(file, autoTranslateAfterOcr)}
              ocrLoading={ocrLoading}
              ocrStatus={ocrStatus}
              ocrError={ocrError}
              extractedOcrText={extractedOcrText}
              onExtractedOcrTextChange={setExtractedOcrText}
              onNormalizeOcrText={handleNormalizeOcrText}
              autoTranslateAfterOcr={autoTranslateAfterOcr}
              onAutoTranslateAfterOcrChange={setAutoTranslateAfterOcr}
              describeImage={describeImage}
              onDescribeImageChange={setDescribeImage}
              loading={loading}
              canTranslate={canTranslate}
              onTranslate={handleTranslate}
              onCancelTranslation={handleCancelTranslation}
            />
          )}
        </div>

        {/* Output Column (Left side in RTL) */}
        <ResponseDisplay
          content={output}
          phonetics={phonetics}
          sourceContent={lastSourceContent}
          loading={loading}
          loadingStatus={loadingStatus}
          progress={batchProgress}
          error={error}
          retryAfterSeconds={retryAfterSeconds}
          sourceLang={sourceLang}
          targetLang={targetLang}
          selectedVoice={selectedVoice}
          saving={saving}
          saveSuccess={saveSuccess}
          onSave={handleSaveToLibrary}
          onOpenQAReport={qaReport ? () => setShowQAModal(true) : undefined}
          onRetry={handleTranslate}
          onNormalizeOutput={targetLang === Language.KURDISH ? handleNormalizeOutput : undefined}
          onCopyNotify={() => notify('وەرگێڕان کۆپی کرا.', 'success')}
          onUpdateContent={setOutput}
          onRetranslateSegment={handleRetranslateSegment}
          onOpenCompare={() => setShowCompareModal(true)}
          activeStyle={style}
          emptyHint={
            studioMode === 'image'
              ? 'وێنەیەک بار بکە، دەقەکەی دەردەهێنرێت و وەرگێڕانەکە لێرە پیشان دەدرێت.'
              : 'دەقێک بنووسە یان فایلی PDF/Word/TXT بار بکە، ئەنجامەکە لێرە پیشان دەدرێت.'
          }
        />
      </div>

      {/* QA Report Modal */}
      {showQAModal && qaReport && (
        <QAReportModal report={qaReport} onClose={() => setShowQAModal(false)} />
      )}

      {/* 4-Register Side-by-Side Comparison Modal */}
      {showCompareModal && (
        <CompareRegistersModal
          initialText={studioMode === 'image' ? extractedOcrText || lastSourceContent : textContent || lastSourceContent}
          sourceLang={sourceLang}
          targetLang={targetLang}
          domain={domain}
          poetryOptions={poetryOptions}
          glossaryDirective={buildGlossaryDirective(
            glossaryTerms,
            studioMode === 'image' ? extractedOcrText || lastSourceContent : textContent || lastSourceContent
          )}
          onApply={(chosenText, chosenStyle) => {
            setOutput(chosenText);
            setStyle(chosenStyle);
            const src =
              (studioMode === 'image' ? extractedOcrText : textContent) || lastSourceContent;
            if (src) {
              setLastSourceContent(src);
              setQaReport(
                TranslationQAEngine.inspectTranslation(src, chosenText, {
                  userGlossary: glossaryTerms,
                  targetLang,
                })
              );
            }
            notify('ئەنجامی هەڵبژێردراو جێگیر کرا.', 'success');
          }}
          onClose={() => setShowCompareModal(false)}
          onNotify={notify}
        />
      )}

      {/* Personal Terminology Lock Drawer */}
      {showGlossary && (
        <GlossaryDrawer
          terms={glossaryTerms}
          onChange={setGlossaryTerms}
          onClose={() => setShowGlossary(false)}
          onNotify={notify}
          sourceText={
            studioMode === 'image'
              ? extractedOcrText || lastSourceContent
              : textContent || lastSourceContent
          }
          sourceLang={sourceLang}
          targetLang={targetLang}
        />
      )}

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
};
