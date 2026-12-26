import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  splitUtf8IntoChunks,
  JobArtifactsStore,
} from "../server/persistence/jobArtifactsStore";
import {
  matchDictionaryTerms,
  mergeGlossaryWithDictionary,
  buildDictionaryDirective,
  searchDictionary,
  getDictionaryStats,
} from "../server/kurdishDictionary";
import { JobsRepository } from "../server/persistence/jobsRepository";
import {
  LongFormJobWorker,
  verifyLongFormIntegrity,
} from "../server/jobWorker";
import { adminDb } from "../server/firebaseAdmin";

describe("5-Issue Readiness Upgrade: Artifacts, Dictionary & Long-Form E2E", () => {
  let tempDir: string;
  const originalJobsDir = process.env.JOBS_DATA_DIR;
  const originalCheckpointDir = process.env.CHECKPOINT_DIR;
  const originalJobsStore = process.env.JOBS_STORE;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), "mam-werger-e2e-"));
    process.env.JOBS_DATA_DIR = tempDir;
    process.env.CHECKPOINT_DIR = tempDir;
    process.env.JOBS_STORE = "file";
  });

  afterAll(() => {
    if (originalJobsDir === undefined) delete process.env.JOBS_DATA_DIR;
    else process.env.JOBS_DATA_DIR = originalJobsDir;
    if (originalCheckpointDir === undefined) delete process.env.CHECKPOINT_DIR;
    else process.env.CHECKPOINT_DIR = originalCheckpointDir;
    if (originalJobsStore === undefined) delete process.env.JOBS_STORE;
    else process.env.JOBS_STORE = originalJobsStore;
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("splits large UTF-8 Kurdish/Arabic/English text cleanly without corrupting multi-byte characters", () => {
    const sampleUnit = "ئەم دەقە بۆ تاقیکردنەوەی پاراستنی تێکست و ژمارەکانە (2026) — الذكاء الاصطناعي [1].\n";
    const largeText = sampleUnit.repeat(12_000); // > 1.3 MB UTF-8
    const chunks = splitUtf8IntoChunks(largeText, 200_000);
    expect(chunks.length).toBeGreaterThan(4);
    for (const chunk of chunks) {
      expect(Buffer.byteLength(chunk, "utf8")).toBeLessThanOrEqual(200_000);
    }
    expect(chunks.join("")).toBe(largeText);
  });

  it("refuses silent local-disk fallback in production inside JobArtifactsStore", async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const err = Object.assign(new Error("PERMISSION_DENIED: missing IAM"), { code: 7 });
    const spy = vi.spyOn(adminDb, "collection").mockImplementation(() => {
      throw err;
    });
    const errLog = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      process.env.NODE_ENV = "production";
      const store = new JobArtifactsStore("firestore", "worker_test_prod");
      await expect(store.saveSourceText("job_prod_check_1", "Hello")).rejects.toThrow(
        /PERMISSION_DENIED/i
      );
      expect(store.getMode()).toBe("firestore");
      expect(errLog).toHaveBeenCalledWith(
        expect.stringContaining("refusing silent fallback"),
        expect.anything()
      );
    } finally {
      if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = originalNodeEnv;
      spy.mockRestore();
      errLog.mockRestore();
    }
  });

  it("matches English and Arabic Kurdish Sorani lexicon terms and lets user glossary override defaults", () => {
    const stats = getDictionaryStats();
    expect(stats.totalEntries).toBeGreaterThan(150);
    expect(stats.bySourceLang.en).toBeGreaterThan(100);
    expect(stats.bySourceLang.ar).toBeGreaterThan(40);

    const enMatches = matchDictionaryTerms(
      "This thesis examines epistemology, artificial intelligence, and empirical evidence in governance.",
      { targetLang: "Kurdish (Sorani)", domain: "academic", limit: 15 }
    );
    expect(enMatches.some((m) => m.source === "epistemology" && m.target === "زانستناسی")).toBe(true);
    expect(enMatches.some((m) => m.source === "artificial intelligence")).toBe(true);

    // Arabic variant normalization (ي -> ی, ك -> ک)
    const arMatches = matchDictionaryTerms("دراسة سيادة القانون وحقوق الإنسان والتنمية المستدامة", {
      targetLang: "Kurdish (Sorani)",
      domain: "legal",
      limit: 10,
    });
    expect(arMatches.some((m) => m.source === "سيادة القانون")).toBe(true);

    // User glossary override MUST win over built-in default
    const merged = mergeGlossaryWithDictionary(
      [{ source: "epistemology", target: "مەعریفەتناسی" }],
      enMatches,
      20
    );
    const epi = merged.find((item) => item.source.toLowerCase() === "epistemology");
    expect(epi?.target).toBe("مەعریفەتناسی");

    const directive = buildDictionaryDirective(enMatches.slice(0, 3));
    expect(directive).toContain("BUILT-IN KURDISH (SORANI) LEXICON");
    expect(searchDictionary("دەستوور", { domain: "legal" }).length).toBeGreaterThanOrEqual(1);
  });

  it("processes a large multi-chapter book with simulated crash, checkpoint resume, and 100% integrity verification", async () => {
    const repo = new JobsRepository("file");
    const artifacts = new JobArtifactsStore("file", "worker_e2e_1");

    const chapters: string[] = [];
    for (let c = 1; c <= 6; c++) {
      chapters.push(
        `Chapter ${c}: Empirical analysis of sovereignty and epistemology in ${2020 + c} reached ${80 + c}% accuracy [${c}]. ` +
          `Further methodology and peer review confirmed the findings in dataset ${1000 + c}. ` +
          `Repeated reference data remains consistent across all ${c * 10} pages of analysis.`
      );
    }
    const bookText = chapters.join("\n\n");

    const job = await repo.createJob({
      userId: "e2e_user",
      type: "PDF",
      priority: "high",
      maxAttempts: 3,
      metadata: {
        title: "E2E Multi-Chapter Verification Book",
        sourceLang: "English",
        targetLang: "Kurdish (Sorani)",
        domain: "academic",
        chunkSize: 400,
      },
    });

    await artifacts.saveSourceText(job.id, bookText);

    // Pass 1: fail intentionally on chunk 3 to simulate transient outage / crash
    let callsPass1 = 0;
    const crashingWorker = new LongFormJobWorker({
      repo,
      artifacts,
      enableAutoRepair: false,
      translateChunk: async (input) => {
        callsPass1 += 1;
        if (input.chunkIndex === 2) {
          throw new Error("Simulated transient network failure");
        }
        return {
          translatedText: `وەرگێڕان: ${input.chunkText}`,
          modelUsed: "mock-e2e-model",
        };
      },
    });

    const failed = await crashingWorker.processJob(job.id, "e2e_user");
    expect(failed?.status).toBe("queued"); // Retries remain (attempts=1 < 3)
    expect(callsPass1).toBe(3);

    const midCheckpoint = await repo.getCheckpoint(job.id, "e2e_user");
    expect(midCheckpoint?.completedSegments).toEqual(["seg_0", "seg_1"]);

    // Pass 2: resume from checkpoint — MUST NOT retranslate seg_0 or seg_1
    const retranslatedIndices: number[] = [];
    const resumingWorker = new LongFormJobWorker({
      repo,
      artifacts,
      enableAutoRepair: false,
      translateChunk: async (input) => {
        retranslatedIndices.push(input.chunkIndex);
        return {
          translatedText: `وەرگێڕان: ${input.chunkText}`,
          modelUsed: "mock-e2e-model",
        };
      },
    });

    const completed = await resumingWorker.processJob(job.id, "e2e_user");
    expect(completed?.status).toBe("completed");
    expect(retranslatedIndices).not.toContain(0);
    expect(retranslatedIndices).not.toContain(1);
    expect(retranslatedIndices).toContain(2);

    const output = await artifacts.loadOutputText(job.id);
    expect(output).toBeTruthy();

    const qa = verifyLongFormIntegrity(
      bookText,
      output!,
      completed?.result?.qa?.totalChunks,
      completed?.result?.qa?.completedChunks
    );
    expect(qa.integrityPassed).toBe(true);
    expect(qa.missingNumbers).toEqual([]);
    expect(qa.missingCitations).toEqual([]);
  });
});
