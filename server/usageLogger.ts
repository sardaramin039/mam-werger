import { costTracker } from "../services/costTracker";

export interface UsageLogInput {
  userId: string;
  route: string;
  taskMode: string;
  model: string;
  inputChars: number;
  outputChars: number;
  sdkUsage?: any;
  latencyMs: number;
  status: "success" | "error";
}

export interface UsageLogRecord {
  userId: string;
  route: string;
  taskMode: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estimated: boolean;
  estimatedCostUSD: number;
  latencyMs: number;
  status: "success" | "error";
}

export interface UsageSummaryResponse {
  userId: string;
  totalTokens: number;
  estimatedCostUSD: number;
  requestCount: number;
  todayCostUSD: number;
}

const INPUT_COST_PER_MILLION_USD = 0.15;
const OUTPUT_COST_PER_MILLION_USD = 0.6;

function extractNumericTokenCount(source: any, keys: string[]): number | null {
  if (!source || typeof source !== "object") return null;
  for (const key of keys) {
    const val = source[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      return Math.round(val);
    }
  }
  return null;
}

export function extractSdkTokens(
  sdkUsage: any,
  inputChars: number,
  outputChars: number
): { inputTokens: number; outputTokens: number; estimated: boolean } {
  const realInput = extractNumericTokenCount(sdkUsage, [
    "total_input_tokens",
    "input_tokens",
    "prompt_token_count",
    "promptTokenCount",
  ]);
  const realOutput = extractNumericTokenCount(sdkUsage, [
    "total_output_tokens",
    "output_tokens",
    "candidates_token_count",
    "candidatesTokenCount",
  ]);

  if (realInput !== null || realOutput !== null) {
    return {
      inputTokens: realInput ?? Math.ceil(Math.max(0, inputChars) / 4),
      outputTokens: realOutput ?? Math.ceil(Math.max(0, outputChars) / 4),
      estimated: realInput === null || realOutput === null,
    };
  }

  return {
    inputTokens: Math.ceil(Math.max(0, inputChars) / 4),
    outputTokens: Math.ceil(Math.max(0, outputChars) / 4),
    estimated: true,
  };
}

function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  const raw =
    (inputTokens / 1_000_000) * INPUT_COST_PER_MILLION_USD +
    (outputTokens / 1_000_000) * OUTPUT_COST_PER_MILLION_USD;
  return Number(raw.toFixed(6));
}

export function logUsage(entry: UsageLogInput): UsageLogRecord {
  const safeInputChars = Math.max(0, Math.round(entry.inputChars || 0));
  const safeOutputChars = Math.max(0, Math.round(entry.outputChars || 0));
  const { inputTokens, outputTokens, estimated } = extractSdkTokens(
    entry.sdkUsage,
    safeInputChars,
    safeOutputChars
  );
  const estimatedCostUSD = estimateCostUsd(inputTokens, outputTokens);
  const enforceDailyLimit = process.env.ENFORCE_DAILY_COST_LIMIT === "true";

  try {
    costTracker.recordUsage({
      userId: entry.userId,
      provider: "gemini",
      model: entry.model,
      inputTokens,
      outputTokens,
      estimatedCostUSD,
    });
  } catch (err: any) {
    if (enforceDailyLimit) {
      throw err;
    }
    console.warn(
      JSON.stringify({
        event: "usage_limit_warning",
        timestamp: new Date().toISOString(),
        userId: entry.userId,
        route: entry.route,
        reason: err?.message || "Daily cost limit exceeded (enforcement disabled)",
      })
    );
  }

  console.info(
    JSON.stringify({
      event: "gemini_usage",
      timestamp: new Date().toISOString(),
      userId: entry.userId,
      route: entry.route,
      taskMode: entry.taskMode,
      model: entry.model,
      inputChars: safeInputChars,
      outputChars: safeOutputChars,
      inputTokens,
      outputTokens,
      estimated,
      estimatedCostUSD,
      latencyMs: Math.max(0, Math.round(entry.latencyMs || 0)),
      status: entry.status,
    })
  );

  return {
    userId: entry.userId,
    route: entry.route,
    taskMode: entry.taskMode,
    model: entry.model,
    inputTokens,
    outputTokens,
    estimated,
    estimatedCostUSD,
    latencyMs: Math.max(0, Math.round(entry.latencyMs || 0)),
    status: entry.status,
  };
}

export function getUsageSummary(userId: string): UsageSummaryResponse {
  const totals = costTracker.getUserTotalUsage(userId);
  const todayCostUSD = costTracker.getUserDailyCost(userId);
  return {
    userId,
    totalTokens: totals.totalTokens,
    estimatedCostUSD: Number(totals.totalCostUSD.toFixed(6)),
    requestCount: totals.requestCount,
    todayCostUSD: Number(todayCostUSD.toFixed(6)),
  };
}
