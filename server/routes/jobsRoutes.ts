import { Router, Response } from "express";
import { requireAuth, AuthenticatedRequest } from "../../middleware/auth";
import {
  jobsRepository,
  JobForbiddenError,
  JobNotFoundError,
  JobTransitionAction,
  JobTransitionError,
} from "../persistence/jobsRepository";
import {
  jobWorker,
  sanitizeDownloadFileName,
} from "../jobWorker";
import { jobArtifactsStore } from "../persistence/jobArtifactsStore";
import {
  createJobRequestSchema,
  submitBookRequestSchema,
} from "../requestValidation";
import { buildContentDisposition } from "../../lib/liveIntegrity";

const jobsRoutes = Router();

function sendJobError(res: Response, err: any, fallbackMessage: string): void {
  if (err instanceof JobNotFoundError) {
    res.status(404).json({ error: "Job not found" });
    return;
  }
  if (err instanceof JobForbiddenError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof JobTransitionError) {
    res.status(409).json({
      error: err.message,
      currentStatus: err.currentStatus,
      action: err.action,
    });
    return;
  }
  const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
  res.status(status).json({ error: err?.message || fallbackMessage });
}

function handleJobTransition(action: JobTransitionAction) {
  return async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const job = await jobsRepository.transitionJob(String(req.params.id), userId, action);
      if (action === "resume" || action === "retry") {
        await jobWorker.enqueueAsync(job.id, userId);
      }
      res.json({ job });
    } catch (err: any) {
      sendJobError(res, err, `Failed to ${action} job`);
    }
  };
}

// Long-Form Engine API Routes (Protected)
jobsRoutes.get(
  "/long-form/storage-status",
  requireAuth,
  (_req: AuthenticatedRequest, res: Response) => {
    const mode = jobsRepository.getMode();
    const artifactsMode = jobArtifactsStore.getMode();
    res.json({
      mode,
      artifactsMode,
      persistentCloud: mode === "firestore" && artifactsMode === "firestore",
    });
  }
);

jobsRoutes.post(
  "/long-form/submit-book",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const parsed = submitBookRequestSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "داواکارییەکە ناتەواوە یان قەبارەی دەقەکە زۆرە.",
          details: parsed.error.issues.map((i) => i.message).slice(0, 5),
        });
      }

      const {
        title,
        fileType,
        content,
        projectId,
        sourceLang,
        targetLang,
        style,
        domain,
        instructions,
        chunkSize,
        glossary,
        entities,
        deepAudit,
      } = parsed.data;

      const normalizedExt = String(fileType || "txt").toLowerCase();
      const jobType =
        normalizedExt === "pdf"
          ? "PDF"
          : normalizedExt === "docx" || normalizedExt === "doc"
          ? "DOCX"
          : "TRANSLATION";

      const job = await jobsRepository.createJob({
        userId,
        projectId,
        type: jobType,
        priority: "high",
        maxAttempts: 3,
        metadata: {
          title,
          fileType: fileType || "txt",
          sourceLang,
          targetLang,
          style,
          domain,
          instructions,
          chunkSize,
          sourceChars: content.length,
          ...(glossary && glossary.length > 0 ? { glossary } : {}),
          ...(entities && entities.length > 0 ? { entities } : {}),
          deepAudit: Boolean(deepAudit),
        },
      });

      const sourceHash = await jobArtifactsStore.saveSourceText(job.id, content);
      await jobsRepository.updateProgress(job.id, userId, 0, {
        sourceHash,
        hasSourceFile: true,
      });

      await jobWorker.enqueueAsync(job.id, userId);

      res.json({
        jobId: job.id,
        status: "queued",
        sourceChars: content.length,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to submit long document job" });
    }
  }
);

jobsRoutes.post(
  "/long-form/submit-video",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    const { title, durationSeconds, projectId } = req.body || {};
    const cleanTitle = typeof title === "string" ? title.trim().slice(0, 200) : "";
    const parsedDuration = Number(durationSeconds);
    if (!cleanTitle || !Number.isFinite(parsedDuration) || parsedDuration <= 0 || parsedDuration > 604_800) {
      return res.status(400).json({
        error: "ناونیشانی ڤیدیۆ یان ماوەکەی دروست نییە (دەبێت ژمارەیەکی ئەرێنی بێت).",
      });
    }
    if (projectId !== undefined && (typeof projectId !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(projectId))) {
      return res.status(400).json({ error: "ناسنامەی پڕۆژەکە دروست نییە." });
    }
    // Fail explicitly rather than persisting an orphan VIDEO job that no worker consumes.
    return res.status(501).json({
      error: "کاری پاشبنەمای ڤیدیۆی درێژ هێشتا بەم خزمەتگوزارییە ناچێتە ڕیز. تکایە بەشی ستۆدیۆی میدیا (YouTube یان SRT/VTT) بەکاربهێنە.",
    });
  }
);

jobsRoutes.get(
  "/long-form/job-status/:id",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const job = await jobsRepository.getJob(String(req.params.id), userId);
      if (!job) {
        return res.status(404).json({ error: "Job not found" });
      }
      res.json({ job });
    } catch (err: any) {
      sendJobError(res, err, "Forbidden");
    }
  }
);

// Industrial Long-Form Translation Jobs Endpoints
jobsRoutes.post(
  "/translation/jobs",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const parsed = createJobRequestSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: "داتای کارە نوێیەکە دروست نییە.",
          details: parsed.error.issues.map((i) => i.message).slice(0, 5),
        });
      }
      const { type, metadata, priority, projectId } = parsed.data;
      const job = await jobsRepository.createJob({
        userId,
        projectId,
        type,
        priority,
        maxAttempts: 3,
        metadata,
      });
      res.json({ jobId: job.id, status: job.status });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to create translation job" });
    }
  }
);

jobsRoutes.get(
  "/translation/jobs",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const jobs = await jobsRepository.listUserJobs(userId);
      res.json({
        jobs: jobs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to list jobs" });
    }
  }
);

jobsRoutes.get(
  "/translation/jobs/:id",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const job = await jobsRepository.getJob(String(req.params.id), userId);
      if (!job) return res.status(404).json({ error: "Job not found" });
      res.json({ job });
    } catch (err: any) {
      sendJobError(res, err, "Forbidden");
    }
  }
);

jobsRoutes.get(
  "/translation/jobs/:id/result",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const jobId = String(req.params.id);
      const job = await jobsRepository.getJob(jobId, userId);
      if (!job) return res.status(404).json({ error: "Job not found" });

      const outputText = await jobArtifactsStore.loadOutputText(jobId);
      const sourceText =
        req.query.includeSource === "1" ? await jobArtifactsStore.loadSourceText(jobId) : null;

      if (!outputText) {
        const checkpoint = await jobsRepository.getCheckpoint(jobId, userId);
        const partial = checkpoint
          ? Object.keys(checkpoint.translatedNodes)
              .sort((a, b) => {
                const ai = Number(a.replace(/\D/g, "")) || 0;
                const bi = Number(b.replace(/\D/g, "")) || 0;
                return ai - bi;
              })
              .map((k) => checkpoint.translatedNodes[k])
              .join("\n\n")
          : "";
        return res.json({
          jobId: job.id,
          status: job.status,
          translatedText: partial,
          partial: true,
          sourceText: sourceText || undefined,
          qa: job.result?.qa || null,
          title: job.metadata?.title || job.id,
          sourceLang: job.metadata?.sourceLang || job.metadata?.sourceLanguage || "",
          targetLang: job.metadata?.targetLang || job.metadata?.targetLanguage || "",
        });
      }

      res.json({
        jobId: job.id,
        status: job.status,
        translatedText: outputText,
        partial: false,
        sourceText: sourceText || undefined,
        qa: job.result?.qa || null,
        title: job.metadata?.title || job.id,
        sourceLang: job.metadata?.sourceLang || job.metadata?.sourceLanguage || "",
        targetLang: job.metadata?.targetLang || job.metadata?.targetLanguage || "",
      });
    } catch (err: any) {
      sendJobError(res, err, "Failed to load job result");
    }
  }
);

jobsRoutes.get(
  "/translation/jobs/:id/export",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const jobId = String(req.params.id);
      const job = await jobsRepository.getJob(jobId, userId);
      if (!job) return res.status(404).json({ error: "Job not found" });

      const format = String(req.query.format || "txt").toLowerCase();
      if (format !== "txt" && format !== "md") {
        return res.status(400).json({ error: "Unsupported export format. Use txt or md." });
      }

      const outputText = await jobArtifactsStore.loadOutputText(jobId);
      if (!outputText) {
        return res.status(409).json({ error: "هێشتا ئەنجامی ئەم کارە ئامادە نییە." });
      }

      const fileName = sanitizeDownloadFileName(
        String(job.metadata?.title || job.id),
        format
      );
      const mime =
        format === "md"
          ? "text/markdown; charset=utf-8"
          : "text/plain; charset=utf-8";

      res.setHeader("Content-Type", mime);
      res.setHeader("Content-Disposition", buildContentDisposition(fileName));
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(outputText);
    } catch (err: any) {
      sendJobError(res, err, "Failed to export job result");
    }
  }
);

jobsRoutes.post("/translation/jobs/:id/pause", requireAuth, handleJobTransition("pause"));
jobsRoutes.post("/translation/jobs/:id/resume", requireAuth, handleJobTransition("resume"));
jobsRoutes.post("/translation/jobs/:id/cancel", requireAuth, handleJobTransition("cancel"));
jobsRoutes.post("/translation/jobs/:id/retry", requireAuth, handleJobTransition("retry"));

jobsRoutes.get(
  "/translation/jobs/:id/progress",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const userId = req.user!.id;
      const job = await jobsRepository.getJob(String(req.params.id), userId);
      if (!job) return res.status(404).json({ error: "Job not found" });
      res.json({
        jobId: job.id,
        progress: job.progress,
        status: job.status,
        pipelineState: job.pipelineState,
        metadata: job.metadata,
        result: job.result,
      });
    } catch (err: any) {
      sendJobError(res, err, "Forbidden");
    }
  }
);

export { jobsRoutes };
