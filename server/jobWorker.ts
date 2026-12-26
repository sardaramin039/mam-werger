import { createHash } from "node:crypto";
import path from "node:path";
import {
  chunkTextMultilingual,
  extractContextTail,
} from "../lib/documentExtractors";
import {
  jobsRepository,
  JobsRepository,
  TranslationJob,
} from "./persistence/jobsRepository";
import {
  jobArtifactsStore,
  JobArtifactsStore,
  getJobDataDir,
  getSourcesDir,
  sanitizeJobIdForPath,
  resolveArtifactFilePath,
  QueueRef,
} from "./persistence/jobArtifactsStore";
import { buildSystemInstruction } from "./prompts";
import { getModelChainForTask, getThinkingLevel, ModelTask } from "./modelConfig";
import { executeInteractionWithModelChain } from "./textPipeline";
import { sanitizeUntrustedPromptMarkers } from "./requestValidation";
import { logUsage } from "./usageLogger";
import {
  buildMaskingDirective,
  maskImmutableTokens,
  unmaskImmutableTokens,
} from "./tokenMasking";
import { postProcessKurdishSorani } from "./kurdishPostProcessor";
import { buildFewShotBlock } from "./fewShotExamples";
import { runAcademicTwoPassTranslation } from "./academicRefiner";
import { termAppearsInText, normalizeForMatch } from "../services/glossaryService";
import { matchDictionaryTerms, buildDictionaryDirective } from "./kurdishDictionary";

export interface GlossaryPair {
  source: string;
  target: string;
  context?: string;
}

export interface EntityPair {
  source: string;
  target: string;
  type?: string;
}

export interface ChunkTranslationInput {
  chunkText: string;
  chunkIndex: number;
  totalChunks: number;
  previousSourceTail: string;
  previousTargetTail: string;
  nextSourcePreview?: string;
  sourceLang: string;
  targetLang: string;
  style: string;
  domain: string;
  instructions: string;
  glossary?: GlossaryPair[];
  entities?: EntityPair[];
  deepAudit?: boolean;
  repairFeedback?: string[];
  draftForRepair?: string;
}

export interface ChunkTranslationOutput {
  translatedText: string;
  modelUsed: string;
  sdkUsage?: any;
}

export interface ChunkIntegrityAudit {
  missingNumbers: string[];
  missingCitations: string[];
  missingGlossaryTerms: string[];
  defectCount: number;
}

export interface LongFormIntegrityReport {
  sourceWordCount: number;
  translatedWordCount: number;
  totalChunks: number;
  completedChunks: number;
  missingNumbers: string[];
  missingCitations: string[];
  missingGlossaryTerms?: string[];
  repairedChunks?: number;
  integrityPassed: boolean;
}

export type { QueueRef };
export type ChunkTranslatorFn = (input: ChunkTranslationInput) => Promise<ChunkTranslationOutput>;

const SAFE_JOB_ID_REGEX = /^[a-zA-Z0-9_-]{4,120}$/;

export { getJobDataDir, sanitizeJobIdForPath };

export function resolveJobSourcePath(jobId: string): string {
  return resolveArtifactFilePath(jobId, ".txt");
}

export function saveJobSourceText(jobId: string, content: string): string {
  return jobArtifactsStore.saveSourceTextSync(jobId, content);
}

export function loadJobSourceText(jobId: string): string | null {
  return jobArtifactsStore.loadSourceTextSync(jobId);
}

export function deleteJobSourceText(jobId: string): void {
  jobArtifactsStore.deleteSourceTextSync(jobId);
}

export function sanitizeDownloadFileName(rawTitle: string, ext: string): string {
  const safeExt = ext.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "txt";
  const base = String(rawTitle || "translation")
    .replace(/[\r\n\0/\\:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 80);
  return `${base || "translation"}.${safeExt}`;
}

const normalizeDigitsToAscii = (value: string): string =>
  value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

export function verifyLongFormIntegrity(
  sourceText: string,
  translatedText: string,
  totalChunks: number,
  completedChunks: number
): LongFormIntegrityReport {
  const countWords = (t: string) =>
    t.trim() ? t.trim().split(/\s+/).filter(Boolean).length : 0;

  const numericTokenRegex = /(?<![\d.])\d+(?:[.,]\d+)?%?(?!\d)/g;
  const srcMatches: string[] = normalizeDigitsToAscii(sourceText).match(numericTokenRegex) ?? [];
  const tgtMatches: string[] = normalizeDigitsToAscii(translatedText).match(numericTokenRegex) ?? [];
  const srcNumbers = new Set<string>(
    srcMatches.filter((n) => n.length >= 2 || n.includes("%"))
  );
  const tgtNumbers = new Set<string>(tgtMatches);

  const missingNumbers: string[] = [];
  for (const num of srcNumbers) {
    if (!tgtNumbers.has(num)) {
      missingNumbers.push(num);
    }
    if (missingNumbers.length >= 25) break;
  }

  const citationRegex = /\[\d+(?:\s*[-–,]\s*\d+)*\]/g;
  const srcCitations = new Set(normalizeDigitsToAscii(sourceText).match(citationRegex) || []);
  const tgtCitations = new Set(normalizeDigitsToAscii(translatedText).match(citationRegex) || []);

  const missingCitations: string[] = [];
  for (const cit of srcCitations) {
    if (!tgtCitations.has(cit)) {
      missingCitations.push(cit);
    }
    if (missingCitations.length >= 25) break;
  }

  const integrityPassed =
    completedChunks === totalChunks &&
    missingNumbers.length === 0 &&
    missingCitations.length === 0;

  return {
    sourceWordCount: countWords(sourceText),
    translatedWordCount: countWords(translatedText),
    totalChunks,
    completedChunks,
    missingNumbers,
    missingCitations,
    integrityPassed,
  };
}

export function filterRelevantGlossary(
  chunkText: string,
  glossary?: GlossaryPair[]
): GlossaryPair[] {
  if (!chunkText || !glossary || glossary.length === 0) return [];
  return glossary
    .filter((entry) => entry?.source?.trim() && entry?.target?.trim())
    .filter((entry) => termAppearsInText(chunkText, entry.source))
    .slice(0, 60);
}

export function filterRelevantEntities(
  chunkText: string,
  entities?: EntityPair[]
): EntityPair[] {
  if (!chunkText || !entities || entities.length === 0) return [];
  return entities
    .filter((entry) => entry?.source?.trim() && entry?.target?.trim())
    .filter((entry) => termAppearsInText(chunkText, entry.source))
    .slice(0, 40);
}

export function auditChunkIntegrity(
  sourceChunk: string,
  translatedChunk: string,
  glossary?: GlossaryPair[],
  entities?: EntityPair[]
): ChunkIntegrityAudit {
  const numericTokenRegex = /(?<![\d.])\d+(?:[.,]\d+)?%?(?!\d)/g;
  const srcMatches: string[] = normalizeDigitsToAscii(sourceChunk).match(numericTokenRegex) ?? [];
  const tgtMatches: string[] = normalizeDigitsToAscii(translatedChunk).match(numericTokenRegex) ?? [];
  const srcNumbers = new Set<string>(
    srcMatches.filter((n) => n.length >= 2 || n.includes("%"))
  );
  const tgtNumbers = new Set<string>(tgtMatches);

  const missingNumbers: string[] = [];
  for (const num of srcNumbers) {
    if (!tgtNumbers.has(num)) missingNumbers.push(num);
    if (missingNumbers.length >= 15) break;
  }

  const citationRegex = /\[\d+(?:\s*[-–,]\s*\d+)*\]/g;
  const srcCitations = new Set(normalizeDigitsToAscii(sourceChunk).match(citationRegex) || []);
  const tgtCitations = new Set(normalizeDigitsToAscii(translatedChunk).match(citationRegex) || []);

  const missingCitations: string[] = [];
  for (const cit of srcCitations) {
    if (!tgtCitations.has(cit)) missingCitations.push(cit);
    if (missingCitations.length >= 15) break;
  }

  const missingGlossaryTerms: string[] = [];
  const combinedLocked = [
    ...(glossary || []).map((g) => ({ source: g.source, target: g.target })),
    ...(entities || []).map((e) => ({ source: e.source, target: e.target })),
  ];
  for (const entry of combinedLocked) {
    if (!entry.source?.trim() || !entry.target?.trim()) continue;
    if (termAppearsInText(sourceChunk, entry.source) && !termAppearsInText(translatedChunk, entry.target)) {
      missingGlossaryTerms.push(`${entry.source.trim()} → ${entry.target.trim()}`);
      if (missingGlossaryTerms.length >= 20) break;
    }
  }

  return {
    missingNumbers,
    missingCitations,
    missingGlossaryTerms,
    defectCount:
      missingNumbers.length + missingCitations.length + missingGlossaryTerms.length,
  };
}

function buildLockedTermsPromptBlock(
  glossary?: GlossaryPair[],
  entities?: EntityPair[]
): string {
  const lines: string[] = [];
  if (glossary && glossary.length > 0) {
    lines.push("[LOCKED TERMINOLOGY — USE THESE EXACT TARGET EQUIVALENTS]");
    for (const g of glossary) {
      lines.push(
        `- "${sanitizeUntrustedPromptMarkers(g.source)}" → "${sanitizeUntrustedPromptMarkers(g.target)}"${
          g.context ? ` (${sanitizeUntrustedPromptMarkers(g.context)})` : ""
        }`
      );
    }
    lines.push("[END LOCKED TERMINOLOGY]");
  }
  if (entities && entities.length > 0) {
    lines.push("[LOCKED ENTITIES & PROPER NOUNS — USE IDENTICAL CANONICAL FORMS]");
    for (const e of entities) {
      lines.push(
        `- "${sanitizeUntrustedPromptMarkers(e.source)}" → "${sanitizeUntrustedPromptMarkers(e.target)}"${
          e.type ? ` [${sanitizeUntrustedPromptMarkers(e.type)}]` : ""
        }`
      );
    }
    lines.push("[END LOCKED ENTITIES]");
  }
  return lines.join("\n");
}

function resolveTaskForStyle(style: string, domain: string): ModelTask {
  const s = `${style} ${domain}`.toLowerCase();
  if (/poet|هۆنراوە|شیعر|verse/.test(s)) return "translate_poetic";
  if (/academ|legal|ئەکادیمی|یاسایی|زانستی/.test(s)) return "translate_academic";
  return "translate_standard";
}

export const defaultChunkTranslator: ChunkTranslatorFn = async (input) => {
  const task = resolveTaskForStyle(input.style, input.domain);
  const safeSourceLang = sanitizeUntrustedPromptMarkers(input.sourceLang || "Auto-Detect");
  const safeTargetLang = sanitizeUntrustedPromptMarkers(input.targetLang || "Kurdish (Sorani)");
  const safeDomain = sanitizeUntrustedPromptMarkers(input.domain || "academic");
  const safeInstructions = sanitizeUntrustedPromptMarkers(input.instructions || "");
  const isRepair = Boolean(input.repairFeedback && input.repairFeedback.length > 0 && input.draftForRepair);

  const userLockedKeys = new Set(
    (input.glossary || []).map((g) => normalizeForMatch(g.source)).filter(Boolean)
  );
  const dictMatches = matchDictionaryTerms(input.chunkText, {
    targetLang: input.targetLang,
    domain: input.domain,
    limit: 18,
  }).filter((m) => !userLockedKeys.has(normalizeForMatch(m.source)));
  const dictDirective = buildDictionaryDirective(dictMatches);

  const combinedGlossary: GlossaryPair[] = [
    ...(input.glossary || []),
    ...(input.entities || []).map((e) => ({
      source: e.source,
      target: e.target,
      context: e.type,
    })),
  ];

  // Optional two-pass adversarial academic refinement (when not already in targeted repair)
  if (!isRepair && input.deepAudit && task === "translate_academic") {
    const refined = await runAcademicTwoPassTranslation({
      sourceText: sanitizeUntrustedPromptMarkers(input.chunkText),
      sourceLang: safeSourceLang,
      targetLang: safeTargetLang,
      style: input.style,
      domain: safeDomain,
      instructions: [
        safeInstructions,
        dictDirective,
        input.previousSourceTail
          ? `[PREVIOUS SOURCE TAIL — DO NOT RE-TRANSLATE]\n${sanitizeUntrustedPromptMarkers(input.previousSourceTail)}`
          : "",
        input.previousTargetTail
          ? `[PREVIOUS TRANSLATION TAIL — MATCH TONE & TERMINOLOGY]\n${sanitizeUntrustedPromptMarkers(input.previousTargetTail)}`
          : "",
        input.nextSourcePreview
          ? `[NEXT CHUNK PREVIEW — FOR CONTEXT ONLY, DO NOT TRANSLATE]\n${sanitizeUntrustedPromptMarkers(input.nextSourcePreview)}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      glossary: combinedGlossary,
      totalBudgetMs: 150_000,
    });
    return {
      translatedText: refined.translation,
      modelUsed: refined.modelUsed,
      sdkUsage: refined.sdkUsage,
    };
  }

  const models = getModelChainForTask(task);
  const thinkingLevel = getThinkingLevel(task, false);
  const systemInstruction = buildSystemInstruction({
    taskMode: "translate",
    register: input.style,
    targetLang: input.targetLang,
    domain: input.domain,
  });

  const safeChunkRaw = sanitizeUntrustedPromptMarkers(input.chunkText);
  const { maskedText, tokens } = maskImmutableTokens(safeChunkRaw);
  const maskingDirective = buildMaskingDirective(tokens);
  const lockedTermsBlock = buildLockedTermsPromptBlock(input.glossary, input.entities);
  const fewShotBlock =
    input.chunkIndex === 0 && !isRepair
      ? buildFewShotBlock({
          register: input.style,
          domain: input.domain,
          targetLang: input.targetLang,
          maxExamples: 1,
        })
      : "";

  const safePrevSource = sanitizeUntrustedPromptMarkers(input.previousSourceTail);
  const safePrevTarget = sanitizeUntrustedPromptMarkers(input.previousTargetTail);
  const safeNextPreview = sanitizeUntrustedPromptMarkers(input.nextSourcePreview || "");

  const contextSection =
    safePrevSource || safePrevTarget || safeNextPreview
      ? `\n[REFERENCE CONTEXT — DO NOT RE-TRANSLATE OR INCLUDE IN OUTPUT]\n${
          safePrevSource ? `Previous Source Tail:\n${safePrevSource}\n` : ""
        }${safePrevTarget ? `Previous Translation Tail:\n${safePrevTarget}\n` : ""}${
          safeNextPreview ? `Next Chunk Preview (for disambiguation only):\n${safeNextPreview}\n` : ""
        }[END REFERENCE CONTEXT]\n`
      : "";

  const instructionSection = safeInstructions
    ? `\nAdditional User Instructions:\n${safeInstructions}\n`
    : "";

  const repairSection = isRepair
    ? [
        "[TARGETED REPAIR REQUIRED — FIX ONLY THE LISTED DEFECTS IN THE DRAFT]",
        ...input.repairFeedback!.map((msg) => `- ${msg}`),
        "--- CURRENT DRAFT TO REPAIR ---",
        sanitizeUntrustedPromptMarkers(input.draftForRepair || ""),
        "--- END DRAFT ---",
      ].join("\n")
    : "";

  const prompt = [
    isRepair
      ? `Repair the translation of chunk ${input.chunkIndex + 1} of ${input.totalChunks} (${safeSourceLang} → ${safeTargetLang}) fixing EVERY missing item while keeping all accurate sentences intact.`
      : `Translate chunk ${input.chunkIndex + 1} of ${input.totalChunks} from ${safeSourceLang} into ${safeTargetLang}.`,
    `Domain: ${safeDomain}. Style: ${input.style}.`,
    `Preserve ALL numbers, dates, citations ([1], [2]), headings, lists, tables, footnotes, and paragraph breaks verbatim.`,
    `Output ONLY the translated text for the current chunk with no commentary.`,
    fewShotBlock,
    lockedTermsBlock,
    dictDirective,
    maskingDirective,
    instructionSection,
    contextSection,
    repairSection,
    `--- SOURCE CONTENT TO TRANSLATE ---`,
    maskedText,
    `--- END OF SOURCE CONTENT ---`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const res = await executeInteractionWithModelChain({
    input: prompt,
    systemInstruction,
    models,
    thinkingLevel,
    totalBudgetMs: 140_000,
    perModelTimeoutMs: 70_000,
  });

  const unmasked = unmaskImmutableTokens(res.outputText, tokens);
  const normalized = postProcessKurdishSorani(unmasked.text, { targetLang: input.targetLang });

  return {
    translatedText: normalized.text,
    modelUsed: res.modelUsed,
    sdkUsage: res.sdkUsage,
  };
};

export class LongFormJobWorker {
  private repo: JobsRepository;
  private artifacts: JobArtifactsStore;
  private translateChunk: ChunkTranslatorFn;
  private queue: QueueRef[] = [];
  private activeJobIds = new Set<string>();
  private running = false;
  private stopped = false;
  private maxConcurrent: number;
  private enableAutoRepair: boolean;

  constructor(options?: {
    repo?: JobsRepository;
    artifacts?: JobArtifactsStore;
    translateChunk?: ChunkTranslatorFn;
    maxConcurrent?: number;
    enableAutoRepair?: boolean;
  }) {
    this.repo = options?.repo ?? jobsRepository;
    this.artifacts = options?.artifacts ?? jobArtifactsStore;
    this.translateChunk = options?.translateChunk ?? defaultChunkTranslator;
    this.maxConcurrent = Math.max(1, options?.maxConcurrent ?? 1);
    this.enableAutoRepair = options?.enableAutoRepair ?? true;
  }

  public start(): void {
    this.stopped = false;
    if (this.artifacts.getMode() === "file") {
      const persisted = this.artifacts.loadLocalQueue();
      for (const ref of persisted) {
        if (!this.hasRef(ref.jobId)) {
          this.queue.push(ref);
        }
      }
      this.drain();
      return;
    }

    // In Firestore mode, recover queued or expired-lease entries asynchronously
    void this.artifacts
      .listRecoverableQueue()
      .then((persisted) => {
        if (this.stopped) return;
        for (const ref of persisted) {
          if (!this.hasRef(ref.jobId)) {
            this.queue.push(ref);
          }
        }
        this.drain();
      })
      .catch((err) => {
        console.error("[JobWorker] Failed to recover durable queue from Firestore:", err);
      });
  }

  public stop(): void {
    this.stopped = true;
    this.persistQueue();
  }

  private hasRef(jobId: string): boolean {
    return (
      this.activeJobIds.has(jobId) || this.queue.some((item) => item.jobId === jobId)
    );
  }

  private persistQueue(): void {
    if (this.artifacts.getMode() === "file") {
      this.artifacts.saveLocalQueue([...this.queue]);
    }
  }

  public enqueue(jobId: string, userId: string): void {
    if (!SAFE_JOB_ID_REGEX.test(jobId)) return;
    if (this.hasRef(jobId)) return;
    const ref: QueueRef = { jobId, userId };
    this.queue.push(ref);
    this.persistQueue();
    if (this.artifacts.getMode() === "firestore") {
      void this.artifacts.enqueueDurable(ref).catch((err) => {
        console.error(`[JobWorker] Failed to persist queue entry for job=${jobId}:`, err);
      });
    }
    if (!this.stopped) {
      this.drain();
    }
  }

  public async enqueueAsync(jobId: string, userId: string): Promise<void> {
    if (!SAFE_JOB_ID_REGEX.test(jobId)) return;
    const ref: QueueRef = { jobId, userId };
    await this.artifacts.enqueueDurable(ref);
    if (!this.hasRef(jobId)) {
      this.queue.push(ref);
      this.persistQueue();
    }
    if (!this.stopped) {
      this.drain();
    }
  }

  private drain(): void {
    if (this.stopped) return;
    while (this.activeJobIds.size < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.activeJobIds.add(next.jobId);
      this.persistQueue();
      this.running = true;

      void (async () => {
        let shouldRequeue = false;
        try {
          const claimed = await this.artifacts.claimLease(next.jobId);
          if (!claimed) {
            return;
          }
          const result = await this.processJob(next.jobId, next.userId);
          if (this.stopped && result && result.status !== "completed" && result.status !== "cancelled" && result.status !== "paused") {
            shouldRequeue = true;
          }
        } catch (err) {
          console.error(`[JobWorker] Unexpected error on job=${next.jobId}:`, err);
        } finally {
          await this.artifacts.releaseQueueEntry(next.jobId, shouldRequeue).catch(() => {});
          this.activeJobIds.delete(next.jobId);
          this.running = this.activeJobIds.size > 0;
          this.drain();
        }
      })();
    }
  }

  public async processJob(jobId: string, userId: string): Promise<TranslationJob | null> {
    const job = await this.repo.getJob(jobId, userId);
    if (!job) return null;
    if (job.status === "completed" || job.status === "cancelled" || job.status === "paused") {
      return job;
    }

    const sourceText = await this.artifacts.loadSourceText(jobId);
    if (!sourceText || !sourceText.trim()) {
      return this.repo.failJob(
        jobId,
        userId,
        "SOURCE_NOT_FOUND",
        "دەقی سەرچاوەی ئەم کارە نەدۆزرایەوە."
      );
    }

    const sourceLang = String(job.metadata?.sourceLang || job.metadata?.sourceLanguage || "Auto-Detect");
    const targetLang = String(job.metadata?.targetLang || job.metadata?.targetLanguage || "Kurdish (Sorani)");
    const style = String(job.metadata?.style || "Formal");
    const domain = String(job.metadata?.domain || "academic");
    const instructions = String(job.metadata?.instructions || "");
    const chunkSize = Math.min(8000, Math.max(400, Number(job.metadata?.chunkSize || 4200)));
    const glossary: GlossaryPair[] = Array.isArray(job.metadata?.glossary)
      ? job.metadata.glossary
      : [];
    const entities: EntityPair[] = Array.isArray(job.metadata?.entities)
      ? job.metadata.entities
      : [];
    const deepAudit = Boolean(job.metadata?.deepAudit);

    const chunks = chunkTextMultilingual(sourceText, chunkSize);
    if (chunks.length === 0) {
      return this.repo.failJob(jobId, userId, "EMPTY_SOURCE", "دەقی سەرچاوە بەتاڵە.");
    }

    const sourceHash =
      String(job.metadata?.sourceHash || "") ||
      createHash("sha256").update(sourceText, "utf8").digest("hex");

    const existingCheckpoint = await this.repo.getCheckpoint(jobId, userId);
    const completedSet = new Set<string>(existingCheckpoint?.completedSegments || []);
    const translatedNodes: Record<string, string> = {
      ...(existingCheckpoint?.translatedNodes || {}),
    };

    const initialDone = chunks.reduce(
      (acc, _c, idx) => acc + (completedSet.has(`seg_${idx}`) && translatedNodes[`seg_${idx}`] ? 1 : 0),
      0
    );
    const initialPct = Math.min(95, Math.max(1, Math.round((initialDone / chunks.length) * 95)));

    await this.repo.updateProgress(jobId, userId, initialPct, {
      stage: "translation",
      totalChunks: chunks.length,
      completedChunks: initialDone,
      sourceLang,
      targetLang,
      style,
      domain,
    });

    let lastModelUsed = String(job.metadata?.modelUsed || "");
    let repairedChunks = 0;

    for (let i = 0; i < chunks.length; i++) {
      if (this.stopped) {
        this.queue.unshift({ jobId, userId });
        this.persistQueue();
        return this.repo.getJob(jobId, userId);
      }

      const fresh = await this.repo.getJob(jobId, userId);
      if (!fresh || fresh.status === "paused" || fresh.status === "cancelled") {
        await this.repo.saveCheckpoint({
          jobId,
          documentId: job.documentId || jobId,
          userId,
          idempotencyKey: `${sourceHash}_seg_${i}_v1`,
          lastCompletedSegmentIndex: Math.max(-1, completedSet.size - 1),
          completedSegments: Array.from(completedSet),
          translatedNodes,
          checksum: createHash("sha256")
            .update(JSON.stringify(translatedNodes), "utf8")
            .digest("hex"),
          status: fresh?.status === "paused" ? "paused" : "failed",
          updatedAt: new Date().toISOString(),
        });
        return fresh;
      }

      const segId = `seg_${i}`;
      if (completedSet.has(segId) && translatedNodes[segId]) {
        continue;
      }

      const prevSourceTail = i > 0 ? extractContextTail(chunks[i - 1], 320) : "";
      const prevTargetTail =
        i > 0 && translatedNodes[`seg_${i - 1}`]
          ? extractContextTail(translatedNodes[`seg_${i - 1}`], 320)
          : "";
      const nextSourcePreview = i + 1 < chunks.length ? chunks[i + 1].slice(0, 240).trim() : "";
      const chunkGlossary = filterRelevantGlossary(chunks[i], glossary);
      const chunkEntities = filterRelevantEntities(chunks[i], entities);

      const startMs = Date.now();
      try {
        const res = await this.translateChunk({
          chunkText: chunks[i],
          chunkIndex: i,
          totalChunks: chunks.length,
          previousSourceTail: prevSourceTail,
          previousTargetTail: prevTargetTail,
          nextSourcePreview,
          sourceLang,
          targetLang,
          style,
          domain,
          instructions,
          glossary: chunkGlossary,
          entities: chunkEntities,
          deepAudit,
        });

        let cleanOut = String(res.translatedText || "").trim();
        if (!cleanOut) {
          throw new Error(`بەشی ${i + 1} وەڵامێکی بەتاڵی گەڕاندەوە.`);
        }

        // Targeted single-chunk auto-repair if deterministic audit spots missing numbers, citations, or locked terms
        if (this.enableAutoRepair) {
          const audit = auditChunkIntegrity(chunks[i], cleanOut, chunkGlossary, chunkEntities);
          if (audit.defectCount > 0) {
            const feedback: string[] = [];
            if (audit.missingNumbers.length > 0) {
              feedback.push(`Missing exact numbers/percentages: ${audit.missingNumbers.join(", ")}`);
            }
            if (audit.missingCitations.length > 0) {
              feedback.push(`Missing exact citations: ${audit.missingCitations.join(", ")}`);
            }
            if (audit.missingGlossaryTerms.length > 0) {
              feedback.push(`Missing locked terms/entities: ${audit.missingGlossaryTerms.join(" ; ")}`);
            }
            try {
              const repairRes = await this.translateChunk({
                chunkText: chunks[i],
                chunkIndex: i,
                totalChunks: chunks.length,
                previousSourceTail: prevSourceTail,
                previousTargetTail: prevTargetTail,
                nextSourcePreview,
                sourceLang,
                targetLang,
                style,
                domain,
                instructions,
                glossary: chunkGlossary,
                entities: chunkEntities,
                repairFeedback: feedback,
                draftForRepair: cleanOut,
              });
              const candidate = String(repairRes.translatedText || "").trim();
              if (candidate) {
                const reAudit = auditChunkIntegrity(chunks[i], candidate, chunkGlossary, chunkEntities);
                if (reAudit.defectCount < audit.defectCount) {
                  cleanOut = candidate;
                  lastModelUsed = repairRes.modelUsed;
                  repairedChunks += 1;
                }
              }
            } catch {
              // Preserve initial draft if repair call fails transiently
            }
          }
        }

        lastModelUsed = lastModelUsed || res.modelUsed;
        translatedNodes[segId] = cleanOut;
        completedSet.add(segId);

        logUsage({
          userId,
          route: "/api/long-form/worker",
          taskMode: resolveTaskForStyle(style, domain),
          model: res.modelUsed,
          inputChars: chunks[i].length,
          outputChars: cleanOut.length,
          sdkUsage: res.sdkUsage,
          latencyMs: Date.now() - startMs,
          status: "success",
        });

        const doneCount = completedSet.size;
        const pct = Math.min(95, Math.max(1, Math.round((doneCount / chunks.length) * 95)));

        await this.repo.saveCheckpoint({
          jobId,
          documentId: job.documentId || jobId,
          userId,
          idempotencyKey: `${sourceHash}_${segId}_v1`,
          lastCompletedSegmentIndex: i,
          completedSegments: Array.from(completedSet),
          translatedNodes,
          checksum: createHash("sha256")
            .update(JSON.stringify(translatedNodes), "utf8")
            .digest("hex"),
          status: "in_progress",
          updatedAt: new Date().toISOString(),
        });

        await this.repo.updateProgress(jobId, userId, pct, {
          stage: "translation",
          totalChunks: chunks.length,
          completedChunks: doneCount,
          modelUsed: lastModelUsed,
        });
      } catch (err: any) {
        logUsage({
          userId,
          route: "/api/long-form/worker",
          taskMode: resolveTaskForStyle(style, domain),
          model: lastModelUsed || "unknown",
          inputChars: chunks[i].length,
          outputChars: 0,
          latencyMs: Date.now() - startMs,
          status: "error",
        });

        await this.repo.saveCheckpoint({
          jobId,
          documentId: job.documentId || jobId,
          userId,
          idempotencyKey: `${sourceHash}_${segId}_v1`,
          lastCompletedSegmentIndex: Math.max(-1, i - 1),
          completedSegments: Array.from(completedSet),
          translatedNodes,
          checksum: createHash("sha256")
            .update(JSON.stringify(translatedNodes), "utf8")
            .digest("hex"),
          status: "failed",
          updatedAt: new Date().toISOString(),
        });

        const failedJob = await this.repo.failJob(
          jobId,
          userId,
          "CHUNK_TRANSLATION_FAILED",
          err?.message || `هەڵە لە وەرگێڕانی بەشی ${i + 1} ڕوویدا.`
        );
        return failedJob;
      }
    }

    const orderedParts: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      orderedParts.push(translatedNodes[`seg_${i}`] || "");
    }
    const fullTranslation = orderedParts.filter(Boolean).join("\n\n").trim();

    const baseQa = verifyLongFormIntegrity(
      sourceText,
      fullTranslation,
      chunks.length,
      completedSet.size
    );
    const globalLockedAudit = auditChunkIntegrity(sourceText, fullTranslation, glossary, entities);
    const qa: LongFormIntegrityReport = {
      ...baseQa,
      repairedChunks,
      ...(globalLockedAudit.missingGlossaryTerms.length > 0
        ? { missingGlossaryTerms: globalLockedAudit.missingGlossaryTerms }
        : {}),
      integrityPassed:
        baseQa.integrityPassed && globalLockedAudit.missingGlossaryTerms.length === 0,
    };

    // Save assembled output through jobArtifactsStore (chunked Firestore in prod, atomic file locally)
    await this.artifacts.saveOutputText(jobId, fullTranslation);

    await this.repo.saveCheckpoint({
      jobId,
      documentId: job.documentId || jobId,
      userId,
      idempotencyKey: `${sourceHash}_done_v1`,
      lastCompletedSegmentIndex: chunks.length - 1,
      completedSegments: Array.from(completedSet),
      translatedNodes,
      checksum: createHash("sha256").update(fullTranslation, "utf8").digest("hex"),
      status: "completed",
      updatedAt: new Date().toISOString(),
    });

    const completedJob = await this.repo.completeJob(jobId, userId, {
      title: job.metadata?.title || jobId,
      sourceLang,
      targetLang,
      style,
      domain,
      modelUsed: lastModelUsed,
      qa,
      preview: fullTranslation.slice(0, 800),
      hasOutputFile: true,
    });

    return completedJob;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getQueueLength(): number {
    return this.queue.length;
  }
}

export function loadJobOutputText(jobId: string): string | null {
  return jobArtifactsStore.loadOutputTextSync(jobId);
}

export const jobWorker = new LongFormJobWorker();
