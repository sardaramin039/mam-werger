import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  FileCode2,
  FolderOpen,
  Search,
  Download,
  Copy,
  Check,
  Loader2,
  ArrowRight,
  Lock,
  RefreshCw,
  X,
  FileText,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getFirebaseAuthHeaders } from '../../lib/authHeaders';
import { copyTextToClipboard } from '../../lib/clipboard';
import { exportCodebaseToPdf, CodePdfFile } from '../../lib/exportCodePdf';

interface SourceFileEntry {
  path: string;
  folder: string;
  name: string;
  ext: string;
  sizeBytes: number;
}

interface FolderSummary {
  folder: string;
  count: number;
  totalBytes: number;
}

interface SourceFileDetail extends SourceFileEntry {
  content: string;
  truncated: boolean;
  lineCount: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const AppSourcePanel: React.FC = () => {
  const { user, authReady, signInWithGoogle } = useAuth();
  const [files, setFiles] = useState<SourceFileEntry[]>([]);
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<SourceFileDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const copyTimerRef = useRef<number | null>(null);
  const statusTimerRef = useRef<number | null>(null);
  const readSeqRef = useRef(0);

  const showTempStatus = (msg: string) => {
    setExportStatus(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      statusTimerRef.current = null;
      setExportStatus(null);
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  const loadFileList = async () => {
    if (!user) return;
    setLoadingList(true);
    setError(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/source-files/list', { headers });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || 'نەتوانرا لیستی فایلەکانی ئەپ بار بکرێت.');
      }
      const data = await res.json();
      setFiles(Array.isArray(data.files) ? data.files : []);
      setFolders(Array.isArray(data.folders) ? data.folders : []);
      setTotalBytes(Number(data.totalBytes || 0));
    } catch (err: any) {
      setError(err?.message || 'نەتوانرا لیستی فایلەکانی ئەپ بار بکرێت.');
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setFiles([]);
      setFolders([]);
      setTotalBytes(0);
      setSelectedPath(null);
      setSelectedDetail(null);
      return;
    }
    loadFileList();
  }, [authReady, user?.uid]);

  const handleSelectFile = async (entry: SourceFileEntry) => {
    setSelectedPath(entry.path);
    setLoadingDetail(true);
    setError(null);
    const seq = ++readSeqRef.current;
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch(`/api/source-files/read?path=${encodeURIComponent(entry.path)}`, {
        headers,
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || 'نەتوانرا ئەم فایلە بخوێنرێتەوە.');
      }
      const detail = (await res.json()) as SourceFileDetail;
      if (seq !== readSeqRef.current) return;
      setSelectedDetail(detail);
    } catch (err: any) {
      if (seq !== readSeqRef.current) return;
      setError(err?.message || 'نەتوانرا ئەم فایلە بخوێنرێتەوە.');
      setSelectedDetail(null);
    } finally {
      if (seq === readSeqRef.current) setLoadingDetail(false);
    }
  };

  const handleCopyCode = async () => {
    if (!selectedDetail?.content) return;
    const ok = await copyTextToClipboard(selectedDetail.content);
    if (!ok) {
      setError('نەتوانرا کۆدەکە کۆپی بکرێت.');
      return;
    }
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1800);
  };

  const handleExportSinglePdf = () => {
    if (!selectedDetail) return;
    exportCodebaseToPdf({
      title: `MAM WERGÊR — ${selectedDetail.path}`,
      subtitle: 'سەرچاوە کۆدی هەڵبژێردراو لە کتێبخانەی ئەپ',
      files: [
        {
          path: selectedDetail.path,
          folder: selectedDetail.folder,
          sizeBytes: selectedDetail.sizeBytes,
          lineCount: selectedDetail.lineCount,
          content: selectedDetail.content,
          truncated: selectedDetail.truncated,
        },
      ],
    });
    showTempStatus('پەنجەرەی داگرتنی PDF کرایەوە.');
  };

  const handleExportBundlePdf = async (targetFolder: string) => {
    if (!user || exportingPdf) return;
    setExportingPdf(true);
    setError(null);
    try {
      const headers = await getFirebaseAuthHeaders();
      const res = await fetch('/api/source-files/bundle', {
        method: 'POST',
        headers,
        body: JSON.stringify({ folder: targetFolder }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || 'نەتوانرا فایلەکان بۆ PDF کۆ بکرێنەوە.');
      }
      const data = await res.json();
      const bundledFiles: CodePdfFile[] = Array.isArray(data.files) ? data.files : [];
      if (bundledFiles.length === 0) {
        throw new Error('هیچ فایلێک بۆ داگرتن نەدۆزرایەوە.');
      }
      const isAll = targetFolder === 'all';
      exportCodebaseToPdf({
        title: isAll
          ? 'MAM WERGÊR — هەموو کۆد و فایلەکانی ئەپ'
          : `MAM WERGÊR — فۆڵدەری ${targetFolder}`,
        subtitle: 'سەرچاوە کۆدی پارێزراوی ئەپڵیکەیشن (بێ فایلە نهێنییەکانی .env)',
        files: bundledFiles,
        skippedCount: Number(data.skippedCount || 0),
      });
      showTempStatus(
        `${bundledFiles.length} فایل ئامادەکرا — لە پەنجەرەی چاپ «Save as PDF» هەڵبژێرە.`
      );
    } catch (err: any) {
      setError(err?.message || 'نەتوانرا PDF دروست بکرێت.');
    } finally {
      setExportingPdf(false);
    }
  };

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      if (selectedFolder !== 'all' && f.folder !== selectedFolder) return false;
      if (!q) return true;
      return f.path.toLowerCase().includes(q) || f.name.toLowerCase().includes(q);
    });
  }, [files, selectedFolder, searchQuery]);

  if (!authReady) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500 text-sm gap-2 bg-white rounded-xl border border-slate-200">
        <Loader2 className="w-5 h-5 animate-spin text-[#7F1D1D]" />
        <span>چاوەڕوانی پشکنینی هەژمار...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="bg-white rounded-xl border border-slate-200 p-10 flex flex-col items-center justify-center text-center gap-4">
        <div className="w-12 h-12 rounded-xl bg-[#7F1D1D]/10 text-[#7F1D1D] flex items-center justify-center">
          <Lock className="w-6 h-6" />
        </div>
        <div className="space-y-1 max-w-md">
          <h3 className="text-base font-semibold text-slate-900">کۆد و فایلەکانی ئەپ</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            بۆ بینین و داگرتنی فایل و کۆدەکانی ئەپەکە وەک PDF، تکایە سەرەتا بە ئەکاونتی Google بچۆ ژوورەوە.
          </p>
        </div>
        <button
          type="button"
          onClick={() => signInWithGoogle()}
          className="px-4 py-2.5 rounded-lg bg-[#7F1D1D] text-white text-sm font-medium hover:bg-[#681616] transition-colors"
        >
          چوونەژوورەوە بە Google
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col gap-3">
      {/* Top Action Bar */}
      <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#7F1D1D]/10 text-[#7F1D1D] flex items-center justify-center shrink-0">
            <FileCode2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 truncate">فایل و کۆدەکانی ئەپ</h2>
            <p className="text-xs text-slate-500 tabular-nums">
              {files.length.toLocaleString()} فایل · <span dir="ltr">{formatBytes(totalBytes)}</span> · بێ فایلە نهێنییەکانی <span dir="ltr">.env</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {selectedFolder !== 'all' && (
            <button
              type="button"
              disabled={exportingPdf || loadingList}
              onClick={() => handleExportBundlePdf(selectedFolder)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-medium text-[#7F1D1D] bg-[#7F1D1D]/5 border border-[#7F1D1D]/20 hover:bg-[#7F1D1D]/10 disabled:opacity-50 transition-colors min-h-[38px] whitespace-nowrap"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>PDFی فۆڵدەری <span dir="ltr">{selectedFolder}</span></span>
            </button>
          )}
          <button
            type="button"
            disabled={exportingPdf || loadingList || files.length === 0}
            onClick={() => handleExportBundlePdf('all')}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium text-white bg-[#7F1D1D] hover:bg-[#681616] disabled:opacity-50 transition-colors min-h-[38px] whitespace-nowrap"
          >
            {exportingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Download className="w-4 h-4 shrink-0" />
            )}
            <span>{exportingPdf ? 'خەریکی ئامادەکردنی PDF...' : 'داگرتنی هەمووی وەک PDF'}</span>
          </button>
          <button
            type="button"
            onClick={loadFileList}
            disabled={loadingList}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors min-h-[38px] min-w-[38px] flex items-center justify-center"
            aria-label="نوێکردنەوە"
          >
            <RefreshCw className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {exportStatus && (
        <div className="px-4 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {exportStatus}
        </div>
      )}

      {error && (
        <div className="px-4 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Main Split Explorer */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[500px]">
        {/* File List Pane */}
        <section
          className={`${
            selectedPath ? 'hidden lg:flex' : 'flex'
          } lg:col-span-4 bg-white rounded-xl border border-slate-200 flex-col overflow-hidden min-h-[420px] lg:max-h-[calc(100dvh-12rem)]`}
        >
          <div className="p-3 border-b border-slate-100 space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="گەڕان بە دوای ناوی فایل..."
                className="w-full pr-9 pl-9 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-[#7F1D1D] focus:outline-none min-h-[38px]"
                dir="rtl"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  aria-label="پاککردنەوە"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedFolder('all')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                  selectedFolder === 'all'
                    ? 'bg-[#7F1D1D] text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                هەمووی ({files.length})
              </button>
              {folders.map((f) => (
                <button
                  key={f.folder}
                  type="button"
                  onClick={() => setSelectedFolder(f.folder)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                    selectedFolder === f.folder
                      ? 'bg-[#7F1D1D] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                  dir="ltr"
                >
                  {f.folder} ({f.count})
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {loadingList ? (
              <div className="flex items-center justify-center py-12 text-slate-500 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#7F1D1D]" />
                <span>بارکردنی فایلەکان...</span>
              </div>
            ) : filteredFiles.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-sm">
                هیچ فایلێک نەدۆزرایەوە.
              </div>
            ) : (
              filteredFiles.map((file) => {
                const isSelected = selectedPath === file.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => handleSelectFile(file)}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors hover:bg-slate-50 flex items-center justify-between gap-2 ${
                      isSelected ? 'bg-[#7F1D1D]/[0.06] border-r-2 border-[#7F1D1D]' : ''
                    }`}
                    dir="ltr"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-[#7F1D1D]' : 'text-slate-400'
                        }`}
                      />
                      <span
                        className={`text-xs font-mono truncate ${
                          isSelected ? 'text-[#7F1D1D] font-semibold' : 'text-slate-800'
                        }`}
                      >
                        {file.path}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                      {formatBytes(file.sizeBytes)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Code Preview Pane */}
        <section
          className={`${
            selectedPath ? 'flex' : 'hidden lg:flex'
          } lg:col-span-8 bg-white rounded-xl border border-slate-200 flex-col overflow-hidden min-h-[420px] lg:max-h-[calc(100dvh-12rem)]`}
        >
          {selectedPath ? (
            <>
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPath(null);
                      setSelectedDetail(null);
                    }}
                    className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
                    aria-label="گەڕانەوە"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <div className="min-w-0" dir="ltr">
                    <div className="text-xs sm:text-sm font-mono font-semibold text-slate-900 truncate">
                      {selectedPath}
                    </div>
                    {selectedDetail && (
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {selectedDetail.lineCount.toLocaleString()} lines ·{' '}
                        {formatBytes(selectedDetail.sizeBytes)}
                        {selectedDetail.truncated ? ' · truncated' : ''}
                      </div>
                    )}
                  </div>
                </div>

                {selectedDetail && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleExportSinglePdf}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#7F1D1D] bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors min-h-[34px] whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span>داگرتنی PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors min-h-[34px] whitespace-nowrap"
                    >
                      {copied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                      <span>{copied ? 'کۆپی کرا' : 'کۆپی'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-auto bg-slate-950 text-slate-100" dir="ltr">
                {loadingDetail ? (
                  <div className="flex items-center justify-center py-20 text-slate-400 text-sm gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading file...</span>
                  </div>
                ) : selectedDetail ? (
                  <pre className="p-4 text-[12px] leading-relaxed font-mono whitespace-pre-wrap break-words m-0">
                    <code>{selectedDetail.content}</code>
                  </pre>
                ) : (
                  <div className="flex items-center justify-center py-20 text-slate-400 text-sm">
                    فایلەکە نەخوێندرایەوە.
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 gap-2">
              <FolderOpen className="w-9 h-9 text-slate-300" />
              <p className="text-sm text-slate-600">
                فایلێک لە لیستەکە هەڵبژێرە بۆ بینینی کۆدەکەی یان دوگمەی «داگرتنی هەمووی وەک PDF» دابگرە.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
