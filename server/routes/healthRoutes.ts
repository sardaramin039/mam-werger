import { Router } from "express";
import { requireAuth, AuthenticatedRequest } from "../../middleware/auth";
import { getGeminiPoolHealth } from "../geminiKeyPool";
import { getUsageSummary } from "../usageLogger";
import { getOptimizerStatus, runWeeklyModelOptimization } from "../autoModelOptimizer";
import { getExternalProvidersStatus } from "../externalProviders";

const healthRoutes = Router();

// Health check endpoint (Public & minimal)
healthRoutes.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Safe aggregate-only Gemini key pool + optional external fallback status (never exposes secrets or suffixes)
healthRoutes.get("/gemini-health", (_req, res) => {
  res.json({
    ...getGeminiPoolHealth(),
    externalProviders: getExternalProvidersStatus(),
  });
});

// Authenticated User Usage Summary
healthRoutes.get("/usage/summary", requireAuth, (req: AuthenticatedRequest, res) => {
  const summary = getUsageSummary(req.user!.id);
  res.json(summary);
});

// Authenticated weekly auto-model optimizer status (no secrets exposed)
healthRoutes.get("/system/model-optimizer/status", requireAuth, (_req, res) => {
  res.json(getOptimizerStatus());
});

// Authenticated manual trigger to re-run live model discovery & benchmarking
healthRoutes.post("/system/model-optimizer/run", requireAuth, async (_req, res) => {
  try {
    const report = await runWeeklyModelOptimization("manual");
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "نەتوانرا تاقیکردنەوەی مۆدێلەکان ئەنجام بدرێت." });
  }
});

export { healthRoutes };
