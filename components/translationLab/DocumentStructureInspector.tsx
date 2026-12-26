import React, { useState } from 'react';
import {
  FileText,
  Layers,
  ChevronRight,
  ChevronDown,
  Copy,
  Check,
  Loader2,
  Box,
  FileCheck2,
} from 'lucide-react';
import {
  PDFStructureProfile,
  DOCXStructureProfile,
  PageBlock,
} from '../../services/longDocument/documentTypes';

interface DocumentStructureInspectorProps {
  pdfProfile?: PDFStructureProfile;
  docxProfile?: DOCXStructureProfile;
  pageBlocks?: PageBlock[];
  activeFormat?: 'pdf' | 'docx' | 'blocks';
  onFormatChange?: (format: 'pdf' | 'docx' | 'blocks') => void;
  documentTitle?: string;
  isParsingStructure?: boolean;
}

export const DocumentStructureInspector: React.FC<DocumentStructureInspectorProps> = ({
  pdfProfile,
  docxProfile,
  pageBlocks,
  activeFormat = 'pdf',
  onFormatChange,
  documentTitle = 'بەڵگەنامە',
  isParsingStructure = false,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<'pdf' | 'docx' | 'blocks'>(activeFormat);
  const [blockFilter, setBlockFilter] = useState<string>('all');
  const [expandedNodes, setExpandedNodes] = useState<Record<string, boolean>>({
    pdf_pages: true,
    pdf_text: true,
    docx_headings: true,
    docx_tables: true,
    docx_footnotes: true,
  });
  const [copied, setCopied] = useState(false);

  const currentFormat = onFormatChange ? activeFormat : selectedFormat;
  const setFormat = (fmt: 'pdf' | 'docx' | 'blocks') => {
    setSelectedFormat(fmt);
    onFormatChange?.(fmt);
  };

  const toggleNode = (nodeKey: string) => {
    setExpandedNodes((prev) => ({ ...prev, [nodeKey]: !prev[nodeKey] }));
  };

  const blocks = pageBlocks || pdfProfile?.pageBlocks || [];

  const handleCopyJSON = async () => {
    const payload =
      currentFormat === 'pdf'
        ? pdfProfile || null
        : currentFormat === 'docx'
        ? docxProfile || null
        : blocks;
    if (!payload) return;
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (isParsingStructure) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 flex items-center justify-center gap-2.5 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-[#7F1D1D]" />
        <span>خوێندنەوەی پێکهاتەی {documentTitle}...</span>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-4 h-4 text-[#7F1D1D] shrink-0" />
          <h3 className="text-sm font-semibold text-slate-900 truncate">پێکهاتەی بەڵگەنامە</h3>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setFormat('pdf')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                currentFormat === 'pdf' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setFormat('docx')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                currentFormat === 'docx' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>DOCX</span>
            </button>
            <button
              type="button"
              onClick={() => setFormat('blocks')}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                currentFormat === 'blocks' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              <span>بەشەکان</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopyJSON}
            className="flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-lg"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'کۆپی کرا' : 'JSON'}</span>
          </button>
        </div>
      </div>

      {/* Content */}
      {currentFormat === 'blocks' && (
        <div className="space-y-3">
          {blocks.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">
              هیچ پێکهاتەیەکی دەق بۆ ئەم فایلە نەدۆزرایەوە.
            </p>
          ) : (
            <>
              <div className="flex items-center gap-1.5 flex-wrap">
                {['all', 'heading', 'paragraph', 'table', 'figure', 'footnote', 'citation'].map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setBlockFilter(type)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                      blockFilter === type
                        ? 'bg-[#7F1D1D] text-white border-[#7F1D1D]'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {type === 'all' ? 'هەمووی' : type}
                  </button>
                ))}
              </div>
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {blocks
                  .filter((b) => blockFilter === 'all' || b.type === blockFilter)
                  .map((block, idx) => (
                    <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span className="font-medium text-slate-800">{block.type}</span>
                        <span className="font-mono tabular-nums">لاپەڕە {block.pageNumber}</span>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed line-clamp-3" dir="auto">
                        {block.text}
                      </p>
                    </div>
                  ))}
              </div>
            </>
          )}
        </div>
      )}

      {currentFormat === 'pdf' && (
        <div className="space-y-2 text-xs">
          {!pdfProfile ? (
            <p className="text-slate-500 text-center py-6">
              زانیاری PDF بۆ ئەم فایلە بەردەست نییە.
            </p>
          ) : (
            <>
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleNode('pdf_pages')}
                  className="w-full px-3 py-2.5 bg-slate-50 flex items-center justify-between text-slate-800 font-medium"
                >
                  <span className="flex items-center gap-1.5">
                    {expandedNodes.pdf_pages ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    لاپەڕەکان
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">{pdfProfile.pageCount}</span>
                </button>
                {expandedNodes.pdf_pages && (
                  <div className="p-3 text-slate-600 space-y-1 font-mono tabular-nums" dir="ltr">
                    <p>Title: {pdfProfile.metadata.title}</p>
                    <p>Pages: {pdfProfile.pageCount}</p>
                    <p>PDF Version: {pdfProfile.metadata.pdfVersion}</p>
                  </div>
                )}
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleNode('pdf_text')}
                  className="w-full px-3 py-2.5 bg-slate-50 flex items-center justify-between text-slate-800 font-medium"
                >
                  <span className="flex items-center gap-1.5">
                    {expandedNodes.pdf_text ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    چینی دەق و وێنە
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {pdfProfile.textLayer.length} دەق · {pdfProfile.images.length} وێنە
                  </span>
                </button>
                {expandedNodes.pdf_text && (
                  <div className="p-3 text-slate-600 space-y-1">
                    <p>فۆنتە دۆزراوەکان: {pdfProfile.fonts.length}</p>
                    <p>بەستەر و نیشانەکان: {pdfProfile.embeddedObjects.length}</p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {currentFormat === 'docx' && (
        <div className="space-y-2 text-xs">
          {!docxProfile ? (
            <p className="text-slate-500 text-center py-6">
              زانیاری Word (.docx) بۆ ئەم فایلە بەردەست نییە.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">پاراگراف</div>
                  <div className="text-base font-semibold text-slate-900 font-mono tabular-nums">
                    {docxProfile.paragraphs.length}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">سەردێڕ</div>
                  <div className="text-base font-semibold text-slate-900 font-mono tabular-nums">
                    {docxProfile.headings.length}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">خشتە</div>
                  <div className="text-base font-semibold text-slate-900 font-mono tabular-nums">
                    {docxProfile.tables.length}
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">پەراوێز</div>
                  <div className="text-base font-semibold text-slate-900 font-mono tabular-nums">
                    {docxProfile.footnotes.length + docxProfile.endnotes.length}
                  </div>
                </div>
              </div>
              {docxProfile.headings.length > 0 && (
                <div className="border border-slate-200 rounded-lg p-3 space-y-1">
                  <p className="font-medium text-slate-800 mb-1.5">سەردێڕە سەرەکییەکان</p>
                  {docxProfile.headings.slice(0, 8).map((h, i) => (
                    <p key={i} className="text-slate-600 truncate">
                      H{h.level} · {h.text}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
