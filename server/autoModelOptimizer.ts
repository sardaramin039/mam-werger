import fs from "node:fs";
import path from "node:path";
import {
  AllKeysUnavailableError,
  withGeminiRotation,
  extractReadableGeminiError,
} from "./geminiKeyPool";

export type OptimizerTaskKey = "ocr" | "ocr_pdf" | "translate";

export interface ModelBenchmarkResult {
  model: string;
  available: boolean;
  pdfSupported: boolean;
  pdfMs: number | null;
  pdfExact: boolean;
  visionSupported: boolean;
  visionMs: number | null;
  translateSupported: boolean;
  translateMs: number | null;
  translateNumericOk: boolean;
  translateCitationOk: boolean;
  translateKurdishOk: boolean;
  translateCleanOutput: boolean;
  ocrScore: number;
  pdfScore: number;
  translateScore: number;
  lastError?: string;
}

export interface OptimizerReport {
  version: 1;
  lastRunAt: string;
  nextRunAt: string;
  reason: "startup" | "weekly" | "manual";
  durationMs: number;
  discoveredModelCount: number;
  benchmarkedModelCount: number;
  rankings: Record<OptimizerTaskKey, string[]>;
  winners: Record<OptimizerTaskKey, string>;
  results: ModelBenchmarkResult[];
}

const WEEKLY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const STARTUP_DELAY_MS = 8_000;
const PER_PROBE_TIMEOUT_MS = 25_000;
const MAX_CANDIDATES_PER_RUN = 12;
const REPORT_FILE = path.join(process.cwd(), ".data", "model-optimizer.json");

const BASELINE_CANDIDATES = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.7-flash",
  "gemini-3.8-flash",
  "gemini-helium",
  "gemini-4-helium",
  "gemini-4-hydrogen",
  "gemini-4-carbon",
];

const EXCLUDED_MODEL_PATTERN =
  /embedding|tts|imagen|veo|lyria|aqa|robotics|transcribe|audio|live|customtools|omni|banana|image|computer-use|deep-research|learnlm|gemma/i;

// 64x64 blank PNG for fast vision connectivity/latency probing
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAQElEQVR4nO3BAQ0AAADCoPdPbQ8HFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAfwaKAAAB1lS8WQAAAABJRU5ErkJggg==";

let cachedReport: OptimizerReport | null = null;
let loadedFromDisk = false;
let weeklyTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let inFlightRun: Promise<OptimizerReport> | null = null;

/**
 * Generates a minimal valid 1-page PDF containing readable text for real native PDF probing.
 */
export function buildBenchmarkPdfBase64(text: string): string {
  const esc = text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream = `BT /F1 18 Tf 50 700 Td (${esc}) Tj ET`;
  const objs = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
    `4 0 obj << /Length ${Buffer.byteLength(stream, "utf8")} >> stream\n${stream}\nendstream endobj\n`,
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8").toString("base64");
}

/**
 * Normalizes Eastern Arabic (٠-٩), Persian (۰-۹), and Arabic decimal separator (٫)
 * to ASCII digits so fidelity scoring accurately credits localized Kurdish numerals.
 */
export function normalizeDigitsToAscii(text: string): string {
  const eastern = "٠١٢٣٤٥٦٧٨٩";
  const persian = "۰۱۲۳۴۵۶۷۸۹";
  return (text || "")
    .replace(/[٠-٩]/g, (ch) => String(eastern.indexOf(ch)))
    .replace(/[۰-۹]/g, (ch) => String(persian.indexOf(ch)))
    .replace(/٫/g, ".");
}

export function evaluateKurdishTranslationSample(outputText: string): {
  numericOk: boolean;
  citationOk: boolean;
  kurdishOk: boolean;
  cleanOutput: boolean;
} {
  const raw = (outputText || "").trim();
  const normalized = normalizeDigitsToAscii(raw);
  const numericOk = normalized.includes("2026") && normalized.includes("68.4");
  const citationOk = normalized.includes("[1]");
  const kurdishOk = /[\u0600-\u06FF]/.test(raw) && /[کێڕڵۆە]/.test(raw);
  const chattyPrefix = /^(لێرەدا|ئەمە وەرگێڕان|فەرموو|here is|translation:)/i.test(raw);
  return {
    numericOk,
    citationOk,
    kurdishOk,
    cleanOutput: !chattyPrefix && raw.length >= 25 && raw.length <= 420,
  };
}

export function scoreBenchmarkResult(r: Omit<ModelBenchmarkResult, "ocrScore" | "pdfScore" | "translateScore">): {
  ocrScore: number;
  pdfScore: number;
  translateScore: number;
} {
  const latencyBonus = (ms: number | null, maxMs = 12_000): number => {
    if (ms === null || ms < 0) return 0;
    return Math.max(0, Math.round((1 - Math.min(ms, maxMs) / maxMs) * 35));
  };

  const pdfScore = r.pdfSupported
    ? (r.pdfExact ? 65 : 20) + latencyBonus(r.pdfMs, 10_000)
    : 0;

  const ocrScore = r.visionSupported
    ? (r.pdfExact ? 45 : 30) + 20 + latencyBonus(r.visionMs, 10_000)
    : 0;

  const translateScore = r.translateSupported
    ? (r.translateNumericOk ? 28 : 0) +
      (r.translateCitationOk ? 18 : 0) +
      (r.translateKurdishOk ? 20 : 0) +
      (r.translateCleanOutput ? 12 : 0) +
      latencyBonus(r.translateMs, 10_000)
    : 0;

  return { ocrScore, pdfScore, translateScore };
}

export function buildRankingsFromResults(results: ModelBenchmarkResult[]): {
  rankings: Record<OptimizerTaskKey, string[]>;
  winners: Record<OptimizerTaskKey, string>;
} {
  const rankBy = (
    filterFn: (r: ModelBenchmarkResult) => boolean,
    scoreFn: (r: ModelBenchmarkResult) => number
  ): string[] =>
    results
      .filter(filterFn)
      .sort((a, b) => scoreFn(b) - scoreFn(a))
      .map((r) => r.model)
      .slice(0, 4);

  const ocr = rankBy((r) => r.visionSupported && r.ocrScore > 0, (r) => r.ocrScore);
  const ocr_pdf = rankBy((r) => r.pdfSupported && r.pdfExact && r.pdfScore > 0, (r) => r.pdfScore);
  const translate = rankBy(
    (r) => r.translateSupported && r.translateKurdishOk && r.translateScore >= 50,
    (r) => r.translateScore
  );

  const fallback = ["gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
  const safeOcr = ocr.length > 0 ? ocr : fallback;
  const safePdf = ocr_pdf.length > 0 ? ocr_pdf : safeOcr;
  const safeTx = translate.length > 0 ? translate : fallback;

  return {
    rankings: {
      ocr: safeOcr,
      ocr_pdf: safePdf,
      translate: safeTx,
    },
    winners: {
      ocr: safeOcr[0],
      ocr_pdf: safePdf[0],
      translate: safeTx[0],
    },
  };
}

function loadReportFromDisk(): OptimizerReport | null {
  if (loadedFromDisk) return cachedReport;
  loadedFromDisk = true;
  try {
    if (fs.existsSync(REPORT_FILE)) {
      const raw = JSON.parse(fs.readFileSync(REPORT_FILE, "utf8"));
      if (raw && raw.version === 1 && raw.rankings && raw.winners) {
        cachedReport = raw as OptimizerReport;
      }
    }
  } catch (err) {
    console.warn("[AutoModelOptimizer] Failed to read cached report:", (err as any)?.message);
  }
  return cachedReport;
}

function saveReportToDisk(report: OptimizerReport): void {
  try {
    fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
    fs.writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2), "utf8");
  } catch (err) {
    console.warn("[AutoModelOptimizer] Failed to persist report:", (err as any)?.message);
  }
}

export function getOptimizedModelChain(task: OptimizerTaskKey): string[] | null {
  const report = loadReportFromDisk();
  const list = report?.rankings?.[task];
  if (Array.isArray(list) && list.length > 0) {
    return [...list];
  }
  return null;
}

export function getOptimizerStatus() {
  const report = loadReportFromDisk();
  const now = Date.now();
  const isStale = !report || now - new Date(report.lastRunAt).getTime() >= WEEKLY_INTERVAL_MS;
  return {
    enabled: process.env.DISABLE_AUTO_MODEL_OPTIMIZER !== "true",
    running: Boolean(inFlightRun),
    intervalDays: 7,
    isStale,
    lastRunAt: report?.lastRunAt || null,
    nextRunAt: report?.nextRunAt || null,
    reason: report?.reason || null,
    durationMs: report?.durationMs || null,
    discoveredModelCount: report?.discoveredModelCount || 0,
    benchmarkedModelCount: report?.benchmarkedModelCount || 0,
    winners: report?.winners || {
      ocr: "gemini-3-flash-preview",
      ocr_pdf: "gemini-3-flash-preview",
      translate: "gemini-3-flash-preview",
    },
    rankings: report?.rankings || null,
    results: report?.results || [],
  };
}

async function discoverCandidateModels(): Promise<{ candidates: string[]; discoveredCount: number }> {
  const discovered: string[] = [];
  try {
    await withGeminiRotation(
      async (ai) => {
        const list = await ai.models.list();
        for await (const item of list as any) {
          const rawName = String(item?.name || "").replace(/^models\//, "").trim();
          if (!rawName || !/^gemini-/i.test(rawName)) continue;
          if (EXCLUDED_MODEL_PATTERN.test(rawName)) continue;
          if (/-latest$/i.test(rawName) || /preview-custom/i.test(rawName)) continue;
          discovered.push(rawName);
        }
      },
      { requestTimeoutMs: 12_000, retryOnTimeout: false }
    );
  } catch (err: any) {
    console.warn("[AutoModelOptimizer] Model discovery fallback:", extractReadableGeminiError(err).slice(0, 120));
  }

  // Prioritize baseline + newest stable-looking discovered Gemini models, bounded for Free Tier safety
  const merged: string[] = [];
  const add = (m: string) => {
    if (!merged.includes(m) && merged.length < MAX_CANDIDATES_PER_RUN) {
      merged.push(m);
    }
  };
  for (const m of BASELINE_CANDIDATES) add(m);
  for (const m of discovered.sort().reverse()) add(m);

  return {
    candidates: merged,
    discoveredCount: discovered.length || merged.length,
  };
}

async function benchmarkSingleModel(model: string, pdfB64: string): Promise<ModelBenchmarkResult> {
  const base: Omit<ModelBenchmarkResult, "ocrScore" | "pdfScore" | "translateScore"> = {
    model,
    available: false,
    pdfSupported: false,
    pdfMs: null,
    pdfExact: false,
    visionSupported: false,
    visionMs: null,
    translateSupported: false,
    translateMs: null,
    translateNumericOk: false,
    translateCitationOk: false,
    translateKurdishOk: false,
    translateCleanOutput: false,
  };

  // 1. Native PDF probe (also verifies model availability/quota quickly)
  const pdfStart = Date.now();
  try {
    const res = await withGeminiRotation(
      (ai) =>
        ai.interactions.create(
          {
            model,
            input: [
              { type: "document", mime_type: "application/pdf", data: pdfB64 },
              {
                type: "text",
                text: "Extract ALL visible text verbatim. Return ONLY the extracted text.",
              },
            ],
            store: false,
          },
          { timeout_ms: PER_PROBE_TIMEOUT_MS, retries: { strategy: "none" } }
        ),
      { requestTimeoutMs: PER_PROBE_TIMEOUT_MS + 1_000, retryOnTimeout: false }
    );
    const out = String((res as any)?.output_text || "").trim();
    base.available = true;
    base.pdfSupported = true;
    base.pdfMs = Date.now() - pdfStart;
    base.pdfExact = out.includes("2026") && out.includes("[1]") && out.includes("68.4%");
  } catch (err: any) {
    if (err instanceof AllKeysUnavailableError) {
      throw err;
    }
    base.lastError = extractReadableGeminiError(err).slice(0, 140);
    // Stop early on hard 404 / limit-0 / timeout so weekly run stays fast and light
    return { ...base, ...scoreBenchmarkResult(base) };
  }

  // 2. Vision OCR probe (tiny PNG)
  const visStart = Date.now();
  try {
    await withGeminiRotation(
      (ai) =>
        ai.interactions.create(
          {
            model,
            input: [
              { type: "image", mime_type: "image/png", data: TINY_PNG_BASE64 },
              {
                type: "text",
                text: "Extract visible text verbatim. Return only text or NONE if blank.",
              },
            ],
            store: false,
          },
          { timeout_ms: PER_PROBE_TIMEOUT_MS, retries: { strategy: "none" } }
        ),
      { requestTimeoutMs: PER_PROBE_TIMEOUT_MS + 1_000, retryOnTimeout: false }
    );
    base.visionSupported = true;
    base.visionMs = Date.now() - visStart;
  } catch (err: any) {
    if (err instanceof AllKeysUnavailableError) {
      throw err;
    }
    base.lastError = extractReadableGeminiError(err).slice(0, 140);
  }

  // 3. Kurdish Sorani academic translation probe
  const txStart = Date.now();
  try {
    const res = await withGeminiRotation(
      (ai) =>
        ai.interactions.create(
          {
            model,
            system_instruction:
              "You are a professional academic translator. Output ONLY the translation with no intro or commentary. Preserve all numbers and citations.",
            input:
              "Translate faithfully into Central Kurdish (Sorani):\n\nIn 2026, approximately 68.4% of archival documents required visual verification [1].",
            store: false,
          },
          { timeout_ms: PER_PROBE_TIMEOUT_MS, retries: { strategy: "none" } }
        ),
      { requestTimeoutMs: PER_PROBE_TIMEOUT_MS + 1_000, retryOnTimeout: false }
    );
    const out = String((res as any)?.output_text || "").trim();
    const evalRes = evaluateKurdishTranslationSample(out);
    base.translateSupported = out.length > 0;
    base.translateMs = Date.now() - txStart;
    base.translateNumericOk = evalRes.numericOk;
    base.translateCitationOk = evalRes.citationOk;
    base.translateKurdishOk = evalRes.kurdishOk;
    base.translateCleanOutput = evalRes.cleanOutput;
  } catch (err: any) {
    if (err instanceof AllKeysUnavailableError) {
      throw err;
    }
    base.lastError = extractReadableGeminiError(err).slice(0, 140);
  }

  return { ...base, ...scoreBenchmarkResult(base) };
}

export function runWeeklyModelOptimization(
  reason: "startup" | "weekly" | "manual" = "manual"
): Promise<OptimizerReport> {
  if (inFlightRun) return inFlightRun;

  inFlightRun = (async () => {
    const startedAt = Date.now();
    const { candidates, discoveredCount } = await discoverCandidateModels();
    const pdfB64 = buildBenchmarkPdfBase64("MAM WERGER 2026 [1] 68.4%");
    const results: ModelBenchmarkResult[] = [];

    for (const model of candidates) {
      try {
        const res = await benchmarkSingleModel(model, pdfB64);
        results.push(res);
      } catch (err: any) {
        if (err instanceof AllKeysUnavailableError) {
          console.warn(
            `[AutoModelOptimizer] Aborting remaining probes after key pool unavailable: ${err.message}`
          );
          break;
        }
        throw err;
      }
    }

    const prev = loadReportFromDisk();
    const computed = buildRankingsFromResults(results);

    // Rollback guard: if zero models succeeded across ALL tasks, keep previous valid report
    const hasAnyWinner = results.some((r) => r.pdfSupported || r.visionSupported || r.translateSupported);
    if (!hasAnyWinner && prev) {
      console.warn("[AutoModelOptimizer] No candidate succeeded; keeping previous verified routing report.");
      return prev;
    }

    const nowMs = Date.now();
    const report: OptimizerReport = {
      version: 1,
      lastRunAt: new Date(nowMs).toISOString(),
      nextRunAt: new Date(nowMs + WEEKLY_INTERVAL_MS).toISOString(),
      reason,
      durationMs: nowMs - startedAt,
      discoveredModelCount: discoveredCount,
      benchmarkedModelCount: results.length,
      rankings: computed.rankings,
      winners: computed.winners,
      results,
    };

    cachedReport = report;
    loadedFromDisk = true;
    saveReportToDisk(report);

    console.info(
      `[AutoModelOptimizer] Updated (${reason}) in ${report.durationMs}ms winners=${JSON.stringify(report.winners)}`
    );
    return report;
  })().finally(() => {
    inFlightRun = null;
  });

  return inFlightRun;
}

export function startWeeklyModelOptimizer(): void {
  if (
    process.env.DISABLE_AUTO_MODEL_OPTIMIZER === "true" ||
    process.env.NODE_ENV === "test" ||
    process.env.AUTO_MODEL_OPTIMIZER_ON_STARTUP !== "true"
  ) {
    return;
  }
  stopWeeklyModelOptimizer();

  const existing = loadReportFromDisk();
  const isStale =
    !existing || Date.now() - new Date(existing.lastRunAt).getTime() >= WEEKLY_INTERVAL_MS;

  if (isStale) {
    startupTimer = setTimeout(() => {
      runWeeklyModelOptimization("startup").catch((err) =>
        console.warn("[AutoModelOptimizer] Startup check failed:", (err as any)?.message)
      );
    }, STARTUP_DELAY_MS);
    if (typeof startupTimer.unref === "function") startupTimer.unref();
  }

  weeklyTimer = setInterval(() => {
    runWeeklyModelOptimization("weekly").catch((err) =>
      console.warn("[AutoModelOptimizer] Weekly refresh failed:", (err as any)?.message)
    );
  }, WEEKLY_INTERVAL_MS);
  if (typeof weeklyTimer.unref === "function") weeklyTimer.unref();
}

export function stopWeeklyModelOptimizer(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (weeklyTimer) {
    clearInterval(weeklyTimer);
    weeklyTimer = null;
  }
}
