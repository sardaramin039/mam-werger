import React, { useState, useEffect } from 'react';
import { X, Upload, Loader2 } from 'lucide-react';
import mammoth from 'mammoth';
import { submitLongFormBook } from '../../services/longFormJobClient';
import { loadGlossary } from '../../services/glossaryService';
import {
  extractTextFromEpubBuffer,
  extractTextFromRtfString,
  htmlToStructuredMarkdown,
} from '../../lib/documentExtractors';

interface SubmitBookModalProps {
  open: boolean;
  onClose: () => void;
  onSubmitted: () => Promise<void>;
  onError: (msg: string | null) => void;
}

export function SubmitBookModal({ open, onClose, onSubmitted, onError }: SubmitBookModalProps) {
  const [bookTitle, setBookTitle] = useState('');
  const [bookContent, setBookContent] = useState('');
  const [bookFileType, setBookFileType] = useState('txt');
  const [bookSourceLang, setBookSourceLang] = useState('English');
  const [bookTargetLang, setBookTargetLang] = useState('Kurdish (Sorani)');
  const [bookStyle, setBookStyle] = useState('Academic');
  const [bookDomain, setBookDomain] = useState('academic');
  const [bookInstructions, setBookInstructions] = useState('');
  const [useGlossary, setUseGlossary] = useState(true);
  const [deepAudit, setDeepAudit] = useState(false);
  const [glossaryCount, setGlossaryCount] = useState(0);
  const [bookExtracting, setBookExtracting] = useState(false);
  const [bookSubmitting, setBookSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const enabledTerms = loadGlossary().filter((t) => t.enabled && t.source.trim() && t.target.trim());
    setGlossaryCount(enabledTerms.length);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleBookFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBookExtracting(true);
    onError(null);
    try {
      const name = file.name.toLowerCase();
      const baseTitle = file.name.replace(/\.[^.]+$/, '');
      if (!bookTitle.trim()) setBookTitle(baseTitle);

      let extracted = '';
      if (name.endsWith('.docx')) {
        setBookFileType('docx');
        const buf = await file.arrayBuffer();
        const htmlRes = await mammoth.convertToHtml({ arrayBuffer: buf });
        extracted = htmlToStructuredMarkdown(htmlRes.value || '');
        if (!extracted.trim()) {
          const rawRes = await mammoth.extractRawText({ arrayBuffer: buf });
          extracted = (rawRes.value || '').trim();
        }
      } else if (name.endsWith('.epub')) {
        setBookFileType('epub');
        extracted = await extractTextFromEpubBuffer(await file.arrayBuffer());
      } else if (name.endsWith('.rtf')) {
        setBookFileType('rtf');
        extracted = extractTextFromRtfString(await file.text());
      } else {
        setBookFileType(name.endsWith('.md') ? 'md' : 'txt');
        extracted = await file.text();
      }

      if (!extracted.trim()) {
        throw new Error('هیچ دەقێکی خوێندراو لەم فایلەدا نەدۆزرایەوە.');
      }
      setBookContent(extracted);
    } catch (err: any) {
      onError(err?.message || 'نەتوانرا دەق لە فایلەکە دەربێنرێت.');
    } finally {
      setBookExtracting(false);
      e.target.value = '';
    }
  };

  const handleSubmitBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookTitle.trim() || !bookContent.trim()) return;
    setBookSubmitting(true);
    onError(null);
    try {
      const enabledTerms = useGlossary
        ? loadGlossary()
            .filter((t) => t.enabled && t.source.trim() && t.target.trim())
            .slice(0, 500)
            .map((t) => ({
              source: t.source.trim(),
              target: t.target.trim(),
              ...(t.note?.trim() ? { context: t.note.trim().slice(0, 500) } : {}),
            }))
        : [];

      await submitLongFormBook({
        title: bookTitle.trim(),
        content: bookContent.trim(),
        fileType: bookFileType,
        sourceLang: bookSourceLang,
        targetLang: bookTargetLang,
        style: bookStyle,
        domain: bookDomain,
        instructions: bookInstructions.trim(),
        ...(enabledTerms.length > 0 ? { glossary: enabledTerms } : {}),
        deepAudit,
      });
      setBookTitle('');
      setBookContent('');
      setBookInstructions('');
      onClose();
      await onSubmitted();
    } catch (err: any) {
      onError(err?.message || 'نەتوانرا کتێبەکە بنێردرێت.');
    } finally {
      setBookSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ناردنی کتێب یان دەقی درێژ"
        className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 max-w-2xl w-full max-h-[92dvh] overflow-y-auto p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-200">
          <h3 className="text-base font-semibold text-slate-900">
            ناردنی کتێب یان دەقی درێژ بۆ باکگراوند
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-900 p-2 rounded-lg hover:bg-slate-100"
            aria-label="داخستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmitBook} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              ناونیشانی کتێب / بەڵگەنامە *
            </label>
            <input
              type="text"
              required
              value={bookTitle}
              onChange={(e) => setBookTitle(e.target.value)}
              placeholder="بۆ نموونە: مێژووی فەلسەفە - بەشی ١"
              className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-[#7F1D1D]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">سەرچاوە</label>
              <select
                value={bookSourceLang}
                onChange={(e) => setBookSourceLang(e.target.value)}
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900"
              >
                <option value="Auto-Detect">خۆکار (Auto)</option>
                <option value="English">English</option>
                <option value="Arabic">Arabic</option>
                <option value="Persian">Persian</option>
                <option value="Turkish">Turkish</option>
                <option value="Kurdish (Sorani)">Kurdish (Sorani)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">مەبەست</label>
              <select
                value={bookTargetLang}
                onChange={(e) => setBookTargetLang(e.target.value)}
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900"
              >
                <option value="Kurdish (Sorani)">Kurdish (Sorani)</option>
                <option value="Kurdish (Kurmanji)">Kurdish (Kurmanji)</option>
                <option value="English">English</option>
                <option value="Arabic">Arabic</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">شێواز</label>
              <select
                value={bookStyle}
                onChange={(e) => {
                  setBookStyle(e.target.value);
                  setBookDomain(e.target.value === 'Poetic' ? 'literary' : e.target.value.toLowerCase());
                }}
                className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 bg-white text-slate-900"
              >
                <option value="Academic">ئەکادیمی</option>
                <option value="Formal">فەرمی</option>
                <option value="Simplified">سادە و ڕوون</option>
                <option value="Poetic">ئەدەبی / هۆنراوە</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-xs font-medium text-slate-700">
                دەقەکە لێرە دابنێ یان فایل هەڵبژێرە (.txt, .md, .docx, .epub, .rtf) *
              </label>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded-md text-xs font-medium text-slate-700 cursor-pointer">
                {bookExtracting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>{bookExtracting ? 'دەرهێنان...' : 'بارکردنی فایل'}</span>
                <input
                  type="file"
                  accept=".txt,.md,.docx,.epub,.rtf"
                  onChange={handleBookFileSelect}
                  className="hidden"
                />
              </label>
            </div>
            <textarea
              required
              rows={8}
              value={bookContent}
              onChange={(e) => setBookContent(e.target.value)}
              placeholder="دەقی درێژی کتێب یان لێکۆڵینەوەکە لێرە دابنێ..."
              className="w-full text-xs sm:text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-[#7F1D1D]"
            />
            {bookContent && (
              <p className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                {bookContent.length.toLocaleString()} پیت ·{' '}
                {bookContent.trim().split(/\s+/).filter(Boolean).length.toLocaleString()} وشە
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              ڕێنمایی زیادە (ئارەزوومەندانە)
            </label>
            <input
              type="text"
              value={bookInstructions}
              onChange={(e) => setBookInstructions(e.target.value)}
              placeholder="بۆ نموونە: زاراوە فەلسەفییەکان وەک خۆی بهێڵەرەوە..."
              className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2 text-slate-900 focus:outline-none focus:border-[#7F1D1D]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useGlossary}
                onChange={(e) => setUseGlossary(e.target.checked)}
                className="accent-[#7F1D1D]"
              />
              <span>بەکارهێنانی فەرهەنگی قفڵکراو ({glossaryCount} زاراوە)</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={deepAudit}
                onChange={(e) => setDeepAudit(e.target.checked)}
                className="accent-[#7F1D1D]"
              />
              <span>پێداچوونەوەی دوو قۆناغی (وردبینیی قووڵتر)</span>
            </label>
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              پاشگەزبوونەوە
            </button>
            <button
              type="submit"
              disabled={bookSubmitting || bookExtracting || !bookTitle.trim() || !bookContent.trim()}
              className="bg-[#7F1D1D] text-white px-5 py-2.5 rounded-lg text-sm font-medium hover:bg-[#681616] transition-colors disabled:opacity-50"
            >
              {bookSubmitting ? 'دەنێردرێت...' : 'ناردن بۆ وەرگێڕانی باکگراوند'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
