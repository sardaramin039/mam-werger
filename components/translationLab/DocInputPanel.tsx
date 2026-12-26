import React from 'react';
import {
  CheckCheck,
  FileText,
  Layers,
  Link as LinkIcon,
  Trash2,
  Upload,
} from 'lucide-react';
import { DocumentStructureInspector } from './DocumentStructureInspector';
import { LabActionBar } from './LabActionBar';
import {
  DOCXStructureProfile,
  PDFStructureProfile,
  PageBlock,
} from '../../services/longDocument/documentTypes';

export type DocSubTab = 'text' | 'file' | 'link';

interface DocInputPanelProps {
  docTab: DocSubTab;
  onDocTabChange: (tab: DocSubTab) => void;
  textContent: string;
  onTextContentChange: (value: string) => void;
  onClearText: () => void;
  onNormalizeInput: () => void;
  docFile: File | null;
  docInputRef: React.RefObject<HTMLInputElement | null>;
  isDragging: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onSelectDocFile: (file: File) => void;
  onClearDocFile: () => void;
  isParsingStructure: boolean;
  showStructure: boolean;
  onToggleStructure: () => void;
  pdfProfile?: PDFStructureProfile;
  docxProfile?: DOCXStructureProfile;
  pageBlocks?: PageBlock[];
  linkContent: string;
  onLinkContentChange: (value: string) => void;
  instructions: string;
  onInstructionsChange: (value: string) => void;
  wordCount: number;
  charCount: number;
  loading: boolean;
  canTranslate: boolean;
  onTranslate: () => void;
  onCancelTranslation: () => void;
}

export const DocInputPanel: React.FC<DocInputPanelProps> = ({
  docTab,
  onDocTabChange,
  textContent,
  onTextContentChange,
  onClearText,
  onNormalizeInput,
  docFile,
  docInputRef,
  isDragging,
  onDragOver,
  onDragLeave,
  onDrop,
  onSelectDocFile,
  onClearDocFile,
  isParsingStructure,
  showStructure,
  onToggleStructure,
  pdfProfile,
  docxProfile,
  pageBlocks,
  linkContent,
  onLinkContentChange,
  instructions,
  onInstructionsChange,
  wordCount,
  charCount,
  loading,
  canTranslate,
  onTranslate,
  onCancelTranslation,
}) => {
  return (
    <>
      {/* Segmented Input Mode Tabs */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => onDocTabChange('text')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              docTab === 'text'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span>نووسینی دەق</span>
          </button>
          <button
            type="button"
            onClick={() => onDocTabChange('file')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              docTab === 'file'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>بارکردنی فایل</span>
          </button>
          <button
            type="button"
            onClick={() => onDocTabChange('link')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              docTab === 'link'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <LinkIcon className="w-3.5 h-3.5 shrink-0" />
            <span>بەستەر</span>
          </button>
        </div>

        {docTab === 'text' && textContent && (
          <div className="flex items-center gap-1 shrink-0">
            {/[\u0600-\u06FF]/.test(textContent) && (
              <button
                type="button"
                onClick={onNormalizeInput}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-[#7F1D1D] hover:bg-slate-200/70 rounded-md transition-colors whitespace-nowrap"
                title="چاککردنی پیتە عەرەبییەکان بۆ کوردی سۆرانی (ك→ک، ي→ی)"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">ڕێنووس</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClearText}
              className="p-1.5 text-slate-400 hover:text-red-700 rounded-md transition-colors"
              title="پاککردنەوەی دەق"
              aria-label="پاککردنەوەی دەق"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Input Body */}
      <div className="flex-1 p-4 flex flex-col gap-3">
        {docTab === 'text' && (
          <textarea
            value={textContent}
            onChange={(e) => onTextContentChange(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canTranslate && !loading) {
                e.preventDefault();
                onTranslate();
              }
            }}
            placeholder="دەقەکەت لێرە بنووسە یان لکێنە... (Ctrl+Enter بۆ وەرگێڕانی خێرا)"
            className="flex-1 min-h-[240px] w-full p-3 bg-white border border-slate-200 rounded-lg text-[15px] reading-prose text-slate-900 placeholder:text-slate-400 resize-y focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
          />
        )}

        {docTab === 'file' && (
          <>
            <input
              ref={docInputRef}
              type="file"
              accept=".pdf,.docx,.doc,.txt,.md,.rtf,.epub,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onSelectDocFile(file);
                e.target.value = '';
              }}
              className="hidden"
            />
            <div
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              onClick={() => docInputRef.current?.click()}
              className={`flex-1 min-h-[240px] border border-dashed rounded-lg p-6 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-[#7F1D1D] bg-[#7F1D1D]/5'
                  : 'border-slate-300 bg-slate-50/50 hover:border-slate-400 hover:bg-slate-50'
              }`}
            >
              {!docFile ? (
                <>
                  <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-600 mb-3">
                    <Upload className="w-5 h-5" />
                  </div>
                  <p className="text-sm font-semibold text-slate-900 mb-1">
                    فایلەکەت ڕابکێشە ئێرە یان کلیک بکە بۆ هەڵبژاردن
                  </p>
                  <p className="text-xs text-slate-500 font-mono">
                    PDF · DOCX · TXT · MD · RTF · EPUB
                  </p>
                </>
              ) : (
                <div className="flex flex-col items-center gap-2 max-w-full">
                  <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-[#7F1D1D]">
                    <FileText className="w-6 h-6" />
                  </div>
                  <p className="text-sm font-semibold text-slate-900 break-all px-2">
                    {docFile.name}
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {(docFile.size / (1024 * 1024)).toFixed(2)} MB
                    {isParsingStructure ? ' · خوێندنەوەی پێکهاتە...' : ''}
                  </p>
                  <div className="flex items-center gap-2 mt-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClearDocFile();
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md"
                    >
                      لابردن
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStructure();
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md flex items-center gap-1.5"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>{showStructure ? 'شاردنەوەی پێکهاتە' : 'پێکهاتەی فایل'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {showStructure && docFile && (
              <div className="pt-2">
                <DocumentStructureInspector
                  activeFormat={docFile.name.toLowerCase().endsWith('.docx') ? 'docx' : 'pdf'}
                  documentTitle={docFile.name}
                  pdfProfile={pdfProfile}
                  docxProfile={docxProfile}
                  pageBlocks={pageBlocks}
                  isParsingStructure={isParsingStructure}
                />
              </div>
            )}
          </>
        )}

        {docTab === 'link' && (
          <div className="flex-1 flex flex-col gap-3">
            <label htmlFor="link-url-input" className="text-xs font-medium text-slate-600">
              بەستەری ماڵپەڕ یان وتار
            </label>
            <input
              id="link-url-input"
              type="url"
              dir="ltr"
              value={linkContent}
              onChange={(e) => onLinkContentChange(e.target.value)}
              placeholder="https://example.com/article"
              className="h-11 w-full px-3.5 bg-white border border-slate-200 rounded-lg text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
            />
            <p className="text-xs text-slate-500 leading-relaxed">
              بۆ وەرگێڕانی ڤیدیۆی یوتیوب یان فایلە دەنگییەکان، دەتوانیت بچیتە بەشی «دەنگ و ڤیدیۆ».
            </p>
          </div>
        )}

        {/* Optional note */}
        <input
          type="text"
          value={instructions}
          onChange={(e) => onInstructionsChange(e.target.value)}
          placeholder="ڕێنمایی تایبەت (ئارەزوومەندانە، وەک: زاراوەی ئەکادیمی بپارێزە)..."
          className="h-10 w-full px-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#7F1D1D]/20 focus:border-[#7F1D1D]"
        />
      </div>

      <LabActionBar
        loading={loading}
        canTranslate={canTranslate}
        translateLabel="وەرگێڕان"
        onTranslate={onTranslate}
        onCancel={onCancelTranslation}
        leftContent={
          <div className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap truncate">
            {docTab === 'text' ? (
              <>
                {wordCount} وشە · {charCount} پیت
              </>
            ) : docTab === 'file' && docFile ? (
              docFile.name
            ) : (
              'ئامادە بۆ وەرگێڕان'
            )}
          </div>
        }
      />
    </>
  );
};
