import { Router, Response } from "express";
import { requireAuth, AuthenticatedRequest } from "../../middleware/auth";
import { getDictionaryStats, searchDictionary } from "../kurdishDictionary";

const dictionaryRoutes = Router();

dictionaryRoutes.get(
  "/dictionary/stats",
  requireAuth,
  (_req: AuthenticatedRequest, res: Response) => {
    res.json(getDictionaryStats());
  }
);

dictionaryRoutes.get(
  "/dictionary/search",
  requireAuth,
  (req: AuthenticatedRequest, res: Response) => {
    const q = String(req.query.q || "").slice(0, 120);
    const domain = String(req.query.domain || "").slice(0, 40);
    const rawLimit = Number(req.query.limit || 30);
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 30;
    const entries = searchDictionary(q, { domain, limit });
    res.json({
      query: q,
      count: entries.length,
      entries,
    });
  }
);

export { dictionaryRoutes };
