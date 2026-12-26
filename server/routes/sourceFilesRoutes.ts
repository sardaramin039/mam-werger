import fs from "fs";
import path from "path";
import { Router } from "express";
import { z } from "zod";
import { requireAuth, AuthenticatedRequest } from "../../middleware/auth";

const sourceFilesRoutes = Router();

const PROJECT_ROOT = path.resolve(process.cwd());

// Strictly allow-listed top-level directories for browsing/exporting source code
const ALLOWED_ROOT_DIRS = new Set([
  "components",
  "contexts",
  "data",
  "docs",
  "hooks",
  "lib",
  "middleware",
  "server",
  "services",
  "src",
  "test",
  "views",
  ".github",
]);

// Explicitly excluded nested directory segments
const EXCLUDED_DIR_SEGMENTS = new Set([
  "node_modules",
  "dist",
  ".git",
  "test-results",
  ".data",
  "pdfjs",
  "assets",
  "coverage",
  "tmp",
]);

// Allow-listed text source extensions
const ALLOWED_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
  ".html",
  ".json",
  ".md",
  ".rules",
  ".yml",
  ".yaml",
]);

// Safe standalone root files (never .env*, lockfiles, or local credential blobs)
const ALLOWED_ROOT_FILES = new Set([
  "App.tsx",
  "index.tsx",
  "index.html",
  "index.css",
  "types.ts",
  "server.ts",
  "vite.config.ts",
  "tsconfig.json",
  "eslint.config.mjs",
  "package.json",
  "Dockerfile",
  ".env.example",
  ".gitignore",
  ".dockerignore",
  "firestore.rules",
  "firebase-blueprint.json",
  "metadata.json",
  "README.md",
  "AGENTS.md",
]);

const MAX_SINGLE_FILE_BYTES = 250 * 1024; // 250 KB per file
const MAX_BUNDLE_TOTAL_BYTES = 2.5 * 1024 * 1024; // 2.5 MB combined bundle cap
const MAX_BUNDLE_FILES = 300;
const MAX_TREE_DEPTH = 6;

const FORBIDDEN_FILENAME_PATTERNS = [
  /^\.env(?!\.example$)/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.keystore$/i,
  /service[-_]?account/i,
  /credentials/i,
  /secret/i,
  /lock\.(json|yaml|yml)$/i,
  /bun\.lock/i,
];

export interface SourceFileEntry {
  path: string;
  folder: string;
  name: string;
  ext: string;
  sizeBytes: number;
}

export interface SourceFileContent extends SourceFileEntry {
  content: string;
  truncated: boolean;
  lineCount: number;
}

function toPosixRelative(absPath: string): string {
  return path.relative(PROJECT_ROOT, absPath).split(path.sep).join("/");
}

function isForbiddenName(fileName: string): boolean {
  return FORBIDDEN_FILENAME_PATTERNS.some((re) => re.test(fileName));
}

function isPathInsideRoot(candidateAbs: string): boolean {
  return candidateAbs.startsWith(PROJECT_ROOT + path.sep);
}

function isSafeRelativePath(rel: string): boolean {
  if (!rel || typeof rel !== "string") return false;
  if (rel.includes("\0") || rel.includes("\\") || path.isAbsolute(rel)) return false;
  const normalized = path.posix.normalize(rel);
  if (normalized !== rel || normalized.startsWith("../") || normalized === "..") {
    return false;
  }
  const parts = normalized.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) return false;
  if (parts.some((p, idx) => idx < parts.length - 1 && EXCLUDED_DIR_SEGMENTS.has(p))) {
    return false;
  }
  const fileName = parts[parts.length - 1];
  if (isForbiddenName(fileName)) return false;

  if (parts.length === 1) {
    return ALLOWED_ROOT_FILES.has(fileName);
  }
  const topDir = parts[0];
  if (!ALLOWED_ROOT_DIRS.has(topDir)) return false;
  const ext = path.extname(fileName).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext) || fileName === "Dockerfile";
}

function resolveSafeSourceFile(rel: string): string | null {
  if (!isSafeRelativePath(rel)) return null;
  const absCandidate = path.resolve(PROJECT_ROOT, ...rel.split("/"));
  if (!isPathInsideRoot(absCandidate)) return null;

  try {
    const lstat = fs.lstatSync(absCandidate);
    if (lstat.isSymbolicLink() || !lstat.isFile()) return null;
    const real = fs.realpathSync(absCandidate);
    if (!isPathInsideRoot(real)) return null;
    return real;
  } catch {
    return null;
  }
}

function collectAllowedFiles(): SourceFileEntry[] {
  const entries: SourceFileEntry[] = [];

  // 1. Safe allow-listed root files
  for (const name of ALLOWED_ROOT_FILES) {
    const abs = resolveSafeSourceFile(name);
    if (!abs) continue;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile()) continue;
      entries.push({
        path: name,
        folder: "root",
        name,
        ext: path.extname(name).toLowerCase() || (name === "Dockerfile" ? "dockerfile" : "text"),
        sizeBytes: stat.size,
      });
    } catch {
      // Skip unreadable file
    }
  }

  // 2. Recursively walk allow-listed source directories
  const walk = (dirAbs: string, depth: number) => {
    if (depth > MAX_TREE_DEPTH) return;
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }

    for (const d of dirents) {
      if (d.isSymbolicLink()) continue;
      if (d.isDirectory()) {
        if (EXCLUDED_DIR_SEGMENTS.has(d.name)) continue;
        walk(path.join(dirAbs, d.name), depth + 1);
        continue;
      }
      if (!d.isFile()) continue;
      if (isForbiddenName(d.name)) continue;

      const absFile = path.join(dirAbs, d.name);
      const rel = toPosixRelative(absFile);
      if (!isSafeRelativePath(rel)) continue;

      try {
        const stat = fs.statSync(absFile);
        const topFolder = rel.split("/")[0] || "root";
        entries.push({
          path: rel,
          folder: topFolder,
          name: d.name,
          ext: path.extname(d.name).toLowerCase() || "text",
          sizeBytes: stat.size,
        });
      } catch {
        // Skip unreadable file
      }
    }
  };

  for (const dir of ALLOWED_ROOT_DIRS) {
    const absDir = path.resolve(PROJECT_ROOT, dir);
    if (!isPathInsideRoot(absDir)) continue;
    try {
      const lstat = fs.lstatSync(absDir);
      if (lstat.isSymbolicLink() || !lstat.isDirectory()) continue;
      walk(absDir, 1);
    } catch {
      // Directory doesn't exist in this checkout
    }
  }

  entries.sort((a, b) => {
    if (a.folder === "root" && b.folder !== "root") return -1;
    if (a.folder !== "root" && b.folder === "root") return 1;
    return a.path.localeCompare(b.path);
  });

  return entries;
}

function readSafeFileEntry(entry: SourceFileEntry, byteLimit = MAX_SINGLE_FILE_BYTES): SourceFileContent | null {
  const abs = resolveSafeSourceFile(entry.path);
  if (!abs) return null;

  try {
    const fd = fs.openSync(abs, "r");
    try {
      const stat = fs.fstatSync(fd);
      const bytesToRead = Math.min(stat.size, byteLimit);
      const buf = Buffer.alloc(bytesToRead);
      fs.readSync(fd, buf, 0, bytesToRead, 0);
      // Skip binary blobs containing NUL bytes
      if (buf.includes(0)) return null;
      const content = buf.toString("utf8");
      const truncated = stat.size > byteLimit;
      const lineCount = content.length === 0 ? 0 : content.split("\n").length;
      return {
        ...entry,
        content,
        truncated,
        lineCount,
      };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

const readQuerySchema = z.object({
  path: z.string().min(1).max(300),
});

const bundleBodySchema = z.object({
  folder: z.string().min(1).max(60).optional(),
  paths: z.array(z.string().min(1).max(300)).max(MAX_BUNDLE_FILES).optional(),
});

// List all safe workspace source files
sourceFilesRoutes.get("/source-files/list", requireAuth, (_req: AuthenticatedRequest, res) => {
  const files = collectAllowedFiles();
  const folderCounts = new Map<string, { folder: string; count: number; totalBytes: number }>();
  let totalBytes = 0;

  for (const f of files) {
    totalBytes += f.sizeBytes;
    const current = folderCounts.get(f.folder) || { folder: f.folder, count: 0, totalBytes: 0 };
    current.count += 1;
    current.totalBytes += f.sizeBytes;
    folderCounts.set(f.folder, current);
  }

  res.json({
    totalFiles: files.length,
    totalBytes,
    folders: Array.from(folderCounts.values()).sort((a, b) => {
      if (a.folder === "root") return -1;
      if (b.folder === "root") return 1;
      return a.folder.localeCompare(b.folder);
    }),
    files,
  });
});

// Read one strictly allow-listed source file
sourceFilesRoutes.get("/source-files/read", requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = readQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid file path query parameter." });
  }

  const rel = parsed.data.path.trim();
  const abs = resolveSafeSourceFile(rel);
  if (!abs) {
    return res.status(404).json({ error: "Source file not found or not allowed." });
  }

  const stat = fs.statSync(abs);
  const parts = rel.split("/");
  const entry: SourceFileEntry = {
    path: rel,
    folder: parts.length === 1 ? "root" : parts[0],
    name: parts[parts.length - 1],
    ext: path.extname(rel).toLowerCase() || (rel === "Dockerfile" ? "dockerfile" : "text"),
    sizeBytes: stat.size,
  };

  const fileData = readSafeFileEntry(entry);
  if (!fileData) {
    return res.status(415).json({ error: "File could not be read as safe UTF-8 text." });
  }

  return res.json(fileData);
});

// Bundle safe source files for PDF generation (bounded total size)
sourceFilesRoutes.post("/source-files/bundle", requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = bundleBodySchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid bundle request payload." });
  }

  const allFiles = collectAllowedFiles();
  let targets = allFiles;

  if (parsed.data.paths && parsed.data.paths.length > 0) {
    const allowedSet = new Set(parsed.data.paths.map((p) => p.trim()));
    targets = allFiles.filter((f) => allowedSet.has(f.path));
  } else if (parsed.data.folder && parsed.data.folder !== "all") {
    targets = allFiles.filter((f) => f.folder === parsed.data.folder);
  }

  const bundled: SourceFileContent[] = [];
  let skippedCount = 0;
  let totalBytes = 0;

  for (const entry of targets) {
    if (bundled.length >= MAX_BUNDLE_FILES) {
      skippedCount += 1;
      continue;
    }
    const remaining = MAX_BUNDLE_TOTAL_BYTES - totalBytes;
    if (remaining < 1024) {
      skippedCount += 1;
      continue;
    }
    const perFileLimit = Math.min(MAX_SINGLE_FILE_BYTES, remaining);
    const data = readSafeFileEntry(entry, perFileLimit);
    if (!data) {
      skippedCount += 1;
      continue;
    }
    bundled.push(data);
    totalBytes += Buffer.byteLength(data.content, "utf8");
  }

  return res.json({
    totalFiles: bundled.length,
    skippedCount,
    totalBytes,
    files: bundled,
    generatedAt: new Date().toISOString(),
  });
});

export { sourceFilesRoutes, isSafeRelativePath, collectAllowedFiles };
