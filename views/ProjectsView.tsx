import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  X,
  FolderKanban,
  Loader2,
  Trash2,
  Cloud,
  AlertCircle,
  Pause,
  Play,
  RotateCcw,
  Square,
  RefreshCw,
  FileDown,
  BookOpen,
  CheckCircle2,
} from 'lucide-react';
import { TranslationProject } from '../src/types/database';
import { DatabaseService } from '../services/dbService';
import { useAuth } from '../contexts/AuthContext';
import {
  ServerTranslationJob,
  listServerJobs,
  getServerJobResult,
  downloadServerJobText,
  controlServerJob,
} from '../services/longFormJobClient';
import { exportToWord, exportBilingualToWord, exportToPdf } from '../lib/exportUtils';
import { SubmitBookModal } from '../components/projects/SubmitBookModal';
import { SIGNED_OUT_EVENT } from '../lib/userCache';

const STATUS_LABELS: Record<string, string> = {
  COMPLETED: 'تەواوکراو',
  IN_PROGRESS: 'لە پرۆسەدایە',
  PENDING: 'چاوەڕوان',
  FAILED: 'هەڵە',
};

const STATUS_DOT: Record<string, string> = {
  COMPLETED: 'text-emerald-700',
  IN_PROGRESS: 'text-amber-700',
  PENDING: 'text-slate-500',
  FAILED: 'text-[#7F1D1D]',
};

export function ProjectsView() {
  const { user, authReady, signInWithGoogle } = useAuth();
  const [projects, setProjects] = useState<TranslationProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [sourceLang, setSourceLang] = useState('English');
  const [targetLang, setTargetLang] = useState('Kurdish (Sorani)');
  const [domain, setDomain] = useState('academic');
  const [isCreating, setIsCreating] = useState(false);

  // Live background long-form jobs queue state
  const [jobs, setJobs] = useState<ServerTranslationJob[]>([]);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [jobActionId, setJobActionId] = useState<string | null>(null);
  const [exportingJobId, setExportingJobId] = useState<string | null>(null);

  // Submit long-form book/document modal state
  const [showBookModal, setShowBookModal] = useState(false);
  const refreshTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  const fetchJobs = async (silent = false) => {
    if (!silent) setJobsLoading(true);
    try {
      const list = await listServerJobs();
      setJobs(list);
    } catch (err: any) {
      if (!silent) {
        setErrorMsg(err?.message || 'نەتوانرا لیستی کارە درێژەکان بار بکرێت.');
      }
    } finally {
      if (!silent) setJobsLoading(false);
    }
  };

  const handleJobAction = async (jobId: string, action: 'pause' | 'resume' | 'cancel' | 'retry') => {
    setJobActionId(jobId);
    setErrorMsg(null);
    try {
      const updated = await controlServerJob(jobId, action);
      setJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
      if (action === 'resume' || action === 'retry') {
        if (refreshTimerRef.current !== null) {
          window.clearTimeout(refreshTimerRef.current);
        }
        refreshTimerRef.current = window.setTimeout(() => {
          refreshTimerRef.current = null;
          fetchJobs(true);
        }, 1200);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'نەتوانرا دۆخی کارەکە بگۆڕدرێت.');
    } finally {
      setJobActionId(null);
    }
  };

  const handleExportJob = async (
    job: ServerTranslationJob,
    format: 'docx' | 'bilingual-docx' | 'pdf' | 'txt' | 'md'
  ) => {
    setExportingJobId(`${job.id}:${format}`);
    setErrorMsg(null);
    try {
      const title = String(job.metadata?.title || job.id);
      if (format === 'txt' || format === 'md') {
        await downloadServerJobText(job.id, format, title);
        return;
      }

      const needSource = format === 'bilingual-docx';
      const data = await getServerJobResult(job.id, needSource);
      if (!data.translatedText.trim()) {
        throw new Error('هێشتا ئەنجامی ئەم کارە بەتاڵە.');
      }
      const qa = data.qa;
      const missingCount =
        (qa?.missingNumbers?.length || 0) +
        (qa?.missingCitations?.length || 0) +
        (qa?.missingGlossaryTerms?.length || 0);
      const hasFullCoverage =
        Boolean(qa) && qa!.totalChunks > 0 && qa!.completedChunks === qa!.totalChunks;
      const qaScore =
        qa && qa.integrityPassed && hasFullCoverage && missingCount === 0
          ? 100
          : qa && hasFullCoverage
          ? Math.max(0, 100 - missingCount * 10)
          : undefined;
      if (format === 'docx') {
        await exportToWord(data.translatedText, title, undefined, {
          title,
          sourceLang: data.sourceLang,
          targetLang: data.targetLang,
          qaScore,
        });
      } else if (format === 'bilingual-docx') {
        await exportBilingualToWord({
          sourceContent: data.sourceText || '',
          translatedContent: data.translatedText,
          sourceLang: data.sourceLang,
          targetLang: data.targetLang,
          title: `${title} — دووستوونی`,
          fileName: `${title}_bilingual.docx`,
          qaScore,
        });
      } else if (format === 'pdf') {
        exportToPdf({
          translatedContent: data.translatedText,
          sourceLang: data.sourceLang,
          targetLang: data.targetLang,
          title,
          qaScore,
        });
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'هەڵە لە داگرتنی فایلەکە ڕوویدا.');
    } finally {
      setExportingJobId(null);
    }
  };

  const fetchProjects = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await DatabaseService.listProjects();
      setProjects(Array.isArray(data) ? data : []);
    } catch {
      setErrorMsg('نەتوانرا پڕۆژەکان لە هەور بار بکرێن.');
      setProjects([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!showModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showModal]);

  useEffect(() => {
    if (!authReady) return;
    fetchProjects();
    fetchJobs();
  }, [authReady, user?.uid]);

  useEffect(() => {
    const onSignedOut = () => {
      setProjects([]);
      setJobs([]);
    };
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, []);

  // Poll only while at least one job is queued or actively processing
  const hasActiveJob = jobs.some((j) => j.status === 'queued' || j.status === 'processing');
  useEffect(() => {
    if (!hasActiveJob || !authReady || !user) return;
    const timer = window.setInterval(() => {
      fetchJobs(true);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, authReady, user?.uid]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;

    setIsCreating(true);
    setErrorMsg(null);
    try {
      const newProjData: Partial<TranslationProject> & { domain?: string } = {
        name: newProjectName.trim(),
        description: newProjectDescription.trim() || undefined,
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        domain,
        status: 'PENDING',
        totalSegments: 0,
        completedSegments: 0,
        failedSegments: 0,
      };

      const newId = await DatabaseService.createProject(newProjData);
      const createdItem: TranslationProject & { domain?: string } = {
        id: newId,
        name: newProjData.name!,
        description: newProjData.description,
        sourceLanguage: sourceLang,
        targetLanguage: targetLang,
        domain,
        status: 'PENDING',
        totalSegments: 0,
        completedSegments: 0,
        failedSegments: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      setProjects((prev) => [createdItem, ...prev]);
      setShowModal(false);
      setNewProjectName('');
      setNewProjectDescription('');
    } catch {
      setErrorMsg('نەتوانرا پڕۆژە نوێیەکە پاشەکەوت بکرێت.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    setErrorMsg(null);
    try {
      await DatabaseService.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setConfirmDeleteId(null);
    } catch {
      setErrorMsg('نەتوانرا پڕۆژەکە بسڕدرێتەوە.');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-semibold text-slate-900">پڕۆژە گەورەکانت</h2>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-slate-500 mt-0.5">
            <span>کتێب و بەڵگەنامە درێژەکانت لێرە ڕێک بخە و پێشکەوتنەکەیان بشۆپێنە.</span>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-xs">
              <Cloud className={`w-3.5 h-3.5 shrink-0 ${user ? 'text-emerald-600' : 'text-slate-400'}`} />
              {user ? (
                <span className="text-emerald-700">هاوکاتکراو لەگەڵ هەور</span>
              ) : (
                <button
                  type="button"
                  onClick={() => signInWithGoogle()}
                  className="text-[#7F1D1D] font-medium hover:underline"
                >
                  پاشەکەوتی ناوخۆیی · چوونەژوورەوە
                </button>
              )}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            id="btn-submit-longform-book"
            type="button"
            onClick={() => setShowBookModal(true)}
            className="inline-flex items-center justify-center gap-2 bg-white border border-slate-300 text-slate-800 px-3.5 py-2.5 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap min-h-[44px]"
          >
            <BookOpen className="w-4 h-4 text-[#7F1D1D] shrink-0" />
            <span>ناردنی کتێب / دەق</span>
          </button>
          <button
            id="btn-new-project-modal"
            type="button"
            onClick={() => setShowModal(true)}
            className="inline-flex items-center justify-center gap-2 bg-[#7F1D1D] text-white px-4 py-2.5 rounded-lg text-sm font-medium hover:bg-[#681616] transition-colors whitespace-nowrap min-h-[44px]"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>پڕۆژەی نوێ</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs sm:text-sm text-red-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-[#7F1D1D] shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-[#7F1D1D]" />
          <p className="text-sm">بارکردنی پڕۆژەکان...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <button
            id="card-create-first-project"
            type="button"
            onClick={() => setShowModal(true)}
            className="border border-dashed border-slate-300 rounded-xl p-6 bg-white hover:border-[#7F1D1D]/50 hover:bg-slate-50 transition-colors flex flex-col items-center justify-center text-center min-h-[190px] gap-2"
          >
            <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center">
              <Plus className="w-5 h-5" />
            </div>
            <span className="font-semibold text-sm text-slate-900">دروستکردنی پڕۆژەی نوێ</span>
            <span className="text-xs text-slate-500 max-w-[240px]">
              گونجاوە بۆ کتێب و لێکۆڵینەوە درێژەکان
            </span>
          </button>

          {projects.length === 0 && (
            <div className="sm:col-span-1 lg:col-span-2 bg-white rounded-xl border border-slate-200 p-8 flex flex-col items-center justify-center text-center gap-2 min-h-[190px]">
              <FolderKanban className="w-7 h-7 text-slate-300" />
              <p className="text-sm text-slate-600 font-medium">هێشتا هیچ پڕۆژەیەکت دروست نەکردووە</p>
              <p className="text-xs text-slate-400">
                دەتوانیت یەکەم پڕۆژەت لێرەوە دەست پێ بکەیت.
              </p>
            </div>
          )}

          {projects.map((proj) => {
            const progress =
              proj.totalSegments > 0
                ? Math.round((proj.completedSegments / proj.totalSegments) * 100)
                : proj.status === 'COMPLETED'
                ? 100
                : 0;

            return (
              <div
                key={proj.id}
                id={`project-card-${proj.id}`}
                className="bg-white rounded-xl border border-slate-200 p-5 flex flex-col justify-between gap-4 hover:border-slate-300 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs mb-2.5">
                    <span className="text-slate-500 truncate">
                      {proj.sourceLanguage} · {proj.targetLanguage}
                    </span>
                    <span className={`font-medium shrink-0 ${STATUS_DOT[proj.status] || 'text-slate-500'}`}>
                      {STATUS_LABELS[proj.status] || proj.status}
                    </span>
                  </div>
                  <h3 className="font-semibold text-slate-900 text-base line-clamp-1">{proj.name}</h3>
                  {proj.description && (
                    <p className="text-xs text-slate-500 mt-1.5 line-clamp-2 leading-relaxed">
                      {proj.description}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100">
                  <div className="flex justify-between items-center text-xs text-slate-500 mb-1.5">
                    <span>پێشکەوتن</span>
                    <span className="font-semibold text-slate-800 font-mono tabular-nums">{progress}%</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden mb-2.5">
                    <div
                      className="bg-[#7F1D1D] h-1.5 rounded-full transition-all duration-300"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <div className="flex justify-between items-center text-xs text-slate-400 tabular-nums">
                    <span>{proj.totalSegments} بەش</span>
                    <div className="flex items-center gap-2">
                      <span>{new Date(proj.createdAt).toLocaleDateString()}</span>
                      {confirmDeleteId === proj.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteProject(proj.id)}
                            className="text-[#7F1D1D] font-semibold hover:underline"
                          >
                            دڵنیام
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-slate-500 hover:text-slate-800"
                          >
                            نەخێر
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(proj.id)}
                          className="p-1 text-slate-400 hover:text-[#7F1D1D] rounded"
                          aria-label="سڕینەوەی پڕۆژە"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Live Long-Form Jobs Queue Controls */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              کۆنترۆڵی کارە درێژەکان (کتێب و ڤیدیۆی درێژ)
            </h3>
            <p className="text-xs text-slate-500">
              وەستاندن، بەردەوامبوون، هەوڵدانەوە و هەڵوەشاندنەوەی کارەکان لە سێرڤەرەوە
            </p>
          </div>
          <button
            type="button"
            onClick={() => fetchJobs(false)}
            disabled={jobsLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${jobsLoading ? 'animate-spin' : ''}`} />
            <span>نوێکردنەوە</span>
          </button>
        </div>

        {jobs.length === 0 ? (
          <div className="px-5 py-6 text-xs text-slate-500 text-center">
            لە ئێستادا هیچ کارێکی پاشبنەما لە سڕەدا نییە. کاتێک کتێب یان بەڵگەنامەیەکی درێژ بە «ناردنی کتێب / دەق» دەنێریت، لێرە دەردەکەوێت و دەتوانیت کۆنترۆڵی بکەیت.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {jobs.map((job) => {
              const title = String(job.metadata?.title || job.id);
              const busy = jobActionId === job.id;
              const jobStatusLabel: Record<string, string> = {
                queued: 'لە چاوەڕوانیدا',
                processing: 'خەریکی کارکردن',
                paused: 'وەستێنراوە',
                completed: 'تەواوبوو',
                failed: 'هەڵە',
                cancelled: 'هەڵوەشایەوە',
              };
              return (
                <div
                  key={job.id}
                  className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-slate-900 truncate">{title}</span>
                      <span className="text-[11px] font-mono text-slate-500">{job.type}</span>
                      <span
                        className={`text-xs font-medium ${
                          job.status === 'completed'
                            ? 'text-emerald-700'
                            : job.status === 'failed' || job.status === 'cancelled'
                            ? 'text-[#7F1D1D]'
                            : job.status === 'paused'
                            ? 'text-amber-700'
                            : 'text-slate-600'
                        }`}
                      >
                        · {jobStatusLabel[job.status] || job.status}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2.5 flex-wrap">
                      <div className="flex-1 min-w-[120px] max-w-xs h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#7F1D1D] transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(0, job.progress || 0))}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {Math.round(job.progress || 0)}%
                      </span>
                      {typeof job.metadata?.totalChunks === 'number' && job.metadata.totalChunks > 0 && (
                        <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {job.metadata.completedChunks || 0}/{job.metadata.totalChunks} بەش
                        </span>
                      )}
                      {job.result?.qa && (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                            job.result.qa.integrityPassed ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          {job.result.qa.integrityPassed
                            ? `${job.result.qa.translatedWordCount} وشە · پشتڕاستکراو`
                            : `ژمارە/سەرچاوەی ونبوو: ${
                                job.result.qa.missingNumbers.length +
                                job.result.qa.missingCitations.length
                              }`}
                        </span>
                      )}
                    </div>
                    {job.status === 'failed' && job.errorMessage && (
                      <p className="mt-1.5 text-[11px] text-[#7F1D1D] line-clamp-2">
                        {job.errorMessage}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                    {job.status === 'completed' && job.result?.hasOutputFile && (
                      <>
                        {(['docx', 'pdf', 'txt', 'md'] as const).map((fmt) => {
                          const exporting = exportingJobId === `${job.id}:${fmt}`;
                          return (
                            <button
                              key={fmt}
                              type="button"
                              disabled={Boolean(exportingJobId)}
                              onClick={() => handleExportJob(job, fmt)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 bg-slate-50 border border-slate-200 hover:border-[#7F1D1D]/40 hover:text-[#7F1D1D] text-slate-700 text-[11px] font-mono uppercase rounded-md disabled:opacity-50"
                            >
                              {exporting ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <FileDown className="w-3 h-3" />
                              )}
                              <span>{fmt}</span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          disabled={Boolean(exportingJobId)}
                          onClick={() => handleExportJob(job, 'bilingual-docx')}
                          className="inline-flex items-center gap-1 px-2 py-1.5 bg-white border border-red-200 hover:bg-red-50 text-[#7F1D1D] text-[11px] font-medium rounded-md disabled:opacity-50"
                        >
                          <FileDown className="w-3 h-3" />
                          <span>دووستوونی</span>
                        </button>
                      </>
                    )}
                    {(job.status === 'queued' || job.status === 'processing') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleJobAction(job.id, 'pause')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md disabled:opacity-50"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        <span>وەستاندن</span>
                      </button>
                    )}
                    {job.status === 'paused' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleJobAction(job.id, 'resume')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#7F1D1D] hover:bg-[#681616] text-white text-xs font-medium rounded-md disabled:opacity-50"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>بەردەوامبوون</span>
                      </button>
                    )}
                    {(job.status === 'failed' || job.status === 'cancelled') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleJobAction(job.id, 'retry')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-md disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>هەوڵدانەوە</span>
                      </button>
                    )}
                    {job.status !== 'completed' && job.status !== 'cancelled' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleJobAction(job.id, 'cancel')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-red-200 hover:bg-red-50 text-[#7F1D1D] text-xs font-medium rounded-md disabled:opacity-50"
                      >
                        <Square className="w-3 h-3" />
                        <span>هەڵوەشاندنەوە</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-0 sm:p-4"
          onClick={() => setShowModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="پڕۆژەی نوێ"
            className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 max-w-lg w-full max-h-[92dvh] overflow-y-auto p-5 sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">پڕۆژەی نوێ</h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-slate-500 hover:text-slate-900 p-2 rounded-lg hover:bg-slate-100 min-h-[40px] min-w-[40px] flex items-center justify-center"
                aria-label="داخستن"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  ناوی پڕۆژە *
                </label>
                <input
                  type="text"
                  required
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="بۆ نموونە: وەرگێڕانی کتێبی مێژوو..."
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-[#7F1D1D] min-h-[44px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  تێبینی (ئارەزوومەندانە)
                </label>
                <textarea
                  rows={2}
                  value={newProjectDescription}
                  onChange={(e) => setNewProjectDescription(e.target.value)}
                  placeholder="وەسفی کورت لەسەر پڕۆژەکە..."
                  className="w-full text-sm border border-slate-300 rounded-lg px-3.5 py-2.5 text-slate-900 focus:outline-none focus:border-[#7F1D1D]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    زمانی سەرچاوە
                  </label>
                  <select
                    value={sourceLang}
                    onChange={(e) => setSourceLang(e.target.value)}
                    className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 text-slate-900 bg-white focus:outline-none focus:border-[#7F1D1D] min-h-[44px]"
                  >
                    <option value="English">English</option>
                    <option value="Arabic">Arabic (عربي)</option>
                    <option value="Persian">Persian (فارسی)</option>
                    <option value="Turkish">Turkish (Türkçe)</option>
                    <option value="Kurdish (Sorani)">Kurdish (Sorani)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    زمانی مەبەست
                  </label>
                  <select
                    value={targetLang}
                    onChange={(e) => setTargetLang(e.target.value)}
                    className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 text-slate-900 bg-white focus:outline-none focus:border-[#7F1D1D] min-h-[44px]"
                  >
                    <option value="Kurdish (Sorani)">Kurdish (Sorani - سۆرانی)</option>
                    <option value="Kurdish (Kurmanji)">Kurdish (Kurmanji - کورمانجی)</option>
                    <option value="English">English</option>
                    <option value="Arabic">Arabic (عربي)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  بوار
                </label>
                <select
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2.5 text-slate-900 bg-white focus:outline-none focus:border-[#7F1D1D] min-h-[44px]"
                >
                  <option value="academic">ئەکادیمی</option>
                  <option value="religious">ئایینی و مێژوویی</option>
                  <option value="legal">یاسایی</option>
                  <option value="literary">ئەدەبی</option>
                  <option value="general">گشتی</option>
                </select>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2.5 text-sm text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 min-h-[44px]"
                >
                  پاشگەزبوونەوە
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="bg-[#7F1D1D] text-white px-5 py-2.5 rounded-lg text-sm font-medium hover:bg-[#681616] transition-colors disabled:opacity-50 min-h-[44px]"
                >
                  {isCreating ? 'دروست دەکرێت...' : 'دروستکردن'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <SubmitBookModal
        open={showBookModal}
        onClose={() => setShowBookModal(false)}
        onSubmitted={() => fetchJobs(false)}
        onError={setErrorMsg}
      />
    </div>
  );
}
