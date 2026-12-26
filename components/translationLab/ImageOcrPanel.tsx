import React, { useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Image as ImageIcon,
  Loader2,
  ScanText,
  Sparkles,
  X,
} from 'lucide-react';
import { LabActionBar } from './LabActionBar';

interface ImageOcrPanelProps {
  imageFile: File | null;
  imagePreviewUrl: string | null;
  imageInputRef: React.RefObject<HTMLInputElement | null>;
  isDragging: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onSelectImageFile: (file: File) => void;
  onClearImage: () => void;
  onRunImageOcr: (file: File) => void;
  ocrLoading: boolean;
  ocrStatus: string;
  ocrError: string | null;
  extractedOcrText: string;
  onExtractedOcrTextChange: (value: string) => void;
  onNormalizeOcrText?: () => void;
  autoTranslateAfterOcr: boolean;
  onAutoTranslateAfterOcrChange: (checked: boolean) => void;
  describeImage: boolean;
  onDescribeImageChange: (checked: boolean) => void;
  loading: boolean;
  canTranslate: boolean;
  onTranslate: () => void;
  onCancelTranslation: () => void;
}

export const ImageOcrPanel: React.FC<ImageOcrPanelProps> = ({
  imageFile,
  imagePreviewUrl,
  imageInputRef,
  isDragging,
  onDragOver,
  onDragLeave,
  onDrop,
  onSelectImageFile,
  onClearImage,
  onRunImageOcr,
  ocrLoading,
  ocrStatus,
  ocrError,
  extractedOcrText,
  onExtractedOcrTextChange,
  onNormalizeOcrText,
  autoTranslateAfterOcr,
  onAutoTranslateAfterOcrChange,
  describeImage,
  onDescribeImageChange,
  loading,
  canTranslate,
  onTranslate,
  onCancelTranslation,
}) => {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [copiedOcr, setCopiedOcr] = useState(false);

  const hasArabicLeaks = /[\u0643\u064A\u0649]/.test(extractedOcrText);

  const handleCopyOcr = async () => {
    if (!extractedOcrText.trim()) return;
    try {
      await navigator.clipboard.writeText(extractedOcrText);
      setCopiedOcr(true);
      window.setTimeout(() => setCopiedOcr(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <>
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2">
          <ImageIcon className="w-4 h-4 text-[#7F1D1D] shrink-0" />
          <span className="text-sm font-semibold text-slate-900">وێنەی سەرچاوە و OCR</span>
        </div>
        {imageFile && (
          <button
            type="button"
            onClick={onClearImage}
            className="flex items-center gap-1 text-xs text-red-700 hover:text-red-900 font-medium"
          >
            <X className="w-3.5 h-3.5" />
            <span>لابردنی وێنە</span>
          </button>
        )}
      </div>

      <div className="flex-1 p-4 flex flex-col gap-3">
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onSelectImageFile(file);
            e.target.value = '';
          }}
          className="hidden"
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onSelectImageFile(file);
            e.target.value = '';
          }}
          className="hidden"
        />

        {!imageFile ? (
          <div
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onClick={() => imageInputRef.current?.click()}
            className={`flex-1 min-h-[260px] border border-dashed rounded-lg p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-[#7F1D1D] bg-[#7F1D1D]/5'
                : 'border-slate-300 bg-slate-50/50 hover:border-slate-400 hover:bg-slate-50'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-600 mb-3">
              <ImageIcon className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-slate-900 mb-1">
              وێنەکەت ڕابکێشە، کلیک بکە، یان بە <span className="font-mono" dir="ltr">Ctrl+V</span> بلکێنە
            </p>
            <p className="text-xs text-slate-500 font-mono mb-3">
              PNG · JPG · WEBP · پەڕەی سکێنکراو · هێڵکاری · دەسنووس
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  cameraInputRef.current?.click();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:border-[#7F1D1D]/40 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-700"
              >
                <Camera className="w-3.5 h-3.5 text-[#7F1D1D]" />
                <span>وێنەگرتن بە کامێرا</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 flex-1">
            {imagePreviewUrl && (
              <div className="relative bg-slate-50 border border-slate-200 rounded-lg p-2 flex items-center justify-center">
                <img
                  src={imagePreviewUrl}
                  alt={imageFile.name}
                  referrerPolicy="no-referrer"
                  className="max-h-56 w-auto rounded object-contain"
                />
              </div>
            )}

            <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
              <span className="truncate font-mono tabular-nums">
                {imageFile.name} · {(imageFile.size / (1024 * 1024)).toFixed(2)} MB
              </span>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={ocrLoading}
                  className="flex items-center gap-1 text-slate-600 hover:text-[#7F1D1D] font-medium whitespace-nowrap disabled:opacity-50"
                  title="وێنەیەکی نوێ بە کامێرا بگرە"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">کامێرا</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRunImageOcr(imageFile)}
                  disabled={ocrLoading}
                  className="flex items-center gap-1.5 text-slate-700 hover:text-[#7F1D1D] font-medium whitespace-nowrap disabled:opacity-50"
                >
                  <ScanText className="w-3.5 h-3.5" />
                  <span>{ocrLoading ? 'خوێندنەوە...' : 'دووبارە خوێندنەوەی OCR'}</span>
                </button>
              </div>
            </div>

            {ocrLoading && (
              <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#7F1D1D] shrink-0" />
                <span>{ocrStatus || 'خوێندنەوەی دەقی وێنەکە...'}</span>
              </div>
            )}

            {ocrError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {ocrError}
              </p>
            )}

            <div className="flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="ocr-text-area" className="text-xs font-medium text-slate-600">
                  دەقی دەرهێنراو (دەتوانیت پێش وەرگێڕان دەستکاری بکەیت)
                </label>
                {extractedOcrText.trim() && (
                  <div className="flex items-center gap-2 shrink-0">
                    {hasArabicLeaks && onNormalizeOcrText && (
                      <button
                        type="button"
                        onClick={onNormalizeOcrText}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7F1D1D] hover:underline"
                        title="چاککردنی پیتە عەرەبییەکان بۆ ڕێنووسی سۆرانی"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>ڕێنووس</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCopyOcr}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                    >
                      {copiedOcr ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>کۆپی کرا</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>کۆپی</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
              <textarea
                id="ocr-text-area"
                dir="auto"
                value={extractedOcrText}
                onChange={(e) => onExtractedOcrTextChange(e.target.value)}
                placeholder="دەقی ناو وێنەکە لێرە دەردەکەوێت..."
                rows={5}
                className="w-full p-3 bg-white border border-slate-200 rounded-lg text-sm reading-prose text-slate-900 placeholder:text-slate-400 resize-y focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoTranslateAfterOcr}
                  onChange={(e) => onAutoTranslateAfterOcrChange(e.target.checked)}
                  className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D]"
                />
                <span>وەرگێڕانی ڕاستەوخۆ بە ئۆتۆماتیکی دوای ناسینەوەی دەق (OCR)</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={describeImage}
                  onChange={(e) => onDescribeImageChange(e.target.checked)}
                  className="rounded border-slate-300 text-[#7F1D1D] focus:ring-[#7F1D1D]"
                />
                <span>وەسفی وێنە و هێڵکارییەکانیش لەگەڵ وەرگێڕانەکە زیاد بکە</span>
              </label>
            </div>
          </div>
        )}
      </div>

      <LabActionBar
        loading={loading}
        canTranslate={canTranslate}
        translateLabel="وەرگێڕانی وێنە"
        onTranslate={onTranslate}
        onCancel={onCancelTranslation}
        leftContent={
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 underline-offset-4 hover:underline whitespace-nowrap"
          >
            {imageFile ? 'گۆڕینی وێنە' : 'هەڵبژاردنی وێنە'}
          </button>
        }
      />
    </>
  );
};
