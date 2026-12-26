import { Router, Response } from "express";
import { requireAuth, AuthenticatedRequest } from "../../middleware/auth";
import {
  ArchiveValidationError,
  extractFullArchiveFile,
  getArchiveItemDetails,
  previewExtractArchiveFile,
  searchArchiveDictionaries,
} from "../archiveDictionary";

const archiveRoutes = Router();

archiveRoutes.get(
  "/archive/search",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const q = String(req.query.q || "فەرهەنگ").slice(0, 120);
      const page = Number(req.query.page || 1);
      const rows = Number(req.query.rows || 15);
      const result = await searchArchiveDictionaries(q, page, rows);
      res.json(result);
    } catch (err: any) {
      if (err instanceof ArchiveValidationError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.error("[ArchiveRoutes] Search failed:", err?.message || err);
      res.status(502).json({ error: "پەیوەندی بە ئارکایڤی ئینتەرنێت سەرکەوتوو نەبوو." });
    }
  }
);

archiveRoutes.get(
  "/archive/item/:identifier",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const details = await getArchiveItemDetails(String(req.params.identifier || ""));
      res.json(details);
    } catch (err: any) {
      if (err instanceof ArchiveValidationError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.error("[ArchiveRoutes] Item lookup failed:", err?.message || err);
      res.status(502).json({ error: "نەتوانرا زانیاری ئەم فەرهەنگە لە ئارکایڤ بهێنرێت." });
    }
  }
);

archiveRoutes.post(
  "/archive/preview-extract",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const identifier = String(req.body?.identifier || "");
      const fileName = String(req.body?.fileName || "");
      const offsetBytes = Number(req.body?.offsetBytes || 0);
      const result = await previewExtractArchiveFile(identifier, fileName, offsetBytes);
      res.json(result);
    } catch (err: any) {
      if (err instanceof ArchiveValidationError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.error("[ArchiveRoutes] Preview extract failed:", err?.message || err);
      res.status(502).json({ error: "نەتوانرا دەقی ئەم فایلە لە ئارکایڤ بخوێندرێتەوە." });
    }
  }
);

archiveRoutes.post(
  "/archive/extract-full",
  requireAuth,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const identifier = String(req.body?.identifier || "");
      const fileName = String(req.body?.fileName || "");
      const result = await extractFullArchiveFile(identifier, fileName);
      res.json(result);
    } catch (err: any) {
      if (err instanceof ArchiveValidationError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.error("[ArchiveRoutes] Full extract failed:", err?.message || err);
      res.status(502).json({ error: "نەتوانرا هەموو فایلەکە لە ئارکایڤ دابگیرێت." });
    }
  }
);

export { archiveRoutes };
