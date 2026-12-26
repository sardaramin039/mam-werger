import express from "express";
import path from "path";
import cors from "cors";
import { rateLimiter, stopRateLimiterCleanup } from "./middleware/rateLimiter";
import { getGeminiPoolHealth } from "./server/geminiKeyPool";
import { globalJsonParser } from "./server/httpHelpers";
import { healthRoutes } from "./server/routes/healthRoutes";
import { dictionaryRoutes } from "./server/routes/dictionaryRoutes";
import { archiveRoutes } from "./server/routes/archiveRoutes";
import { translateRoutes } from "./server/routes/translateRoutes";
import { mediaRoutes } from "./server/routes/mediaRoutes";
import { jobsRoutes } from "./server/routes/jobsRoutes";
import { sourceFilesRoutes } from "./server/routes/sourceFilesRoutes";
import { jobWorker } from "./server/jobWorker";
import { startWeeklyModelOptimizer, stopWeeklyModelOptimizer } from "./server/autoModelOptimizer";
import { getFirebaseAdminConfigSummary } from "./server/firebaseAdmin";

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === "production";
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  // Preview-safe security headers (keeps iframes, Google Fonts, Auth popups, and blob: previews working)
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)");
    if (
      isProduction &&
      (req.secure || req.headers["x-forwarded-proto"] === "https")
    ) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });

  // Safe CORS validation using exact URL hostname checks (never substring .includes or wildcard)
  const allowedOriginsList = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const isAllowedHostname = (hostname: string): boolean => {
    const h = hostname.toLowerCase();
    return (
      h === "localhost" ||
      h === "127.0.0.1" ||
      h.endsWith(".run.app") ||
      h.endsWith(".ai.studio") ||
      h.endsWith(".google.com")
    );
  };

  const corsOriginHandler = (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ) => {
    if (!origin) return callback(null, true);
    if (allowedOriginsList.includes(origin)) return callback(null, true);
    try {
      const parsed = new URL(origin);
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        isAllowedHostname(parsed.hostname)
      ) {
        return callback(null, true);
      }
    } catch {
      // Invalid Origin URL
    }
    return callback(new Error(`CORS Error: Origin '${origin}' is not allowed.`));
  };

  app.use(cors({ origin: corsOriginHandler, credentials: true }));

  // Delay body parsing on /api/translate and /api/media/translate until AFTER requireAuth runs
  app.use((req, res, next) => {
    if (req.path === "/api/media/translate" || req.path === "/api/translate") {
      return next();
    }
    return globalJsonParser(req, res, next);
  });
  app.use(express.urlencoded({ limit: "1mb", extended: true }));

  // Apply rate limiting to all /api/ endpoints
  app.use("/api/", rateLimiter(60000, 100));

  // Initialize and log non-sensitive startup diagnostics
  getGeminiPoolHealth();
  const fbSummary = getFirebaseAdminConfigSummary();
  console.log(
    `[Startup] Firebase Admin projectId=${fbSummary.projectIdConfigured ? "configured" : "missing"} databaseId=${fbSummary.databaseIdConfigured ? "named" : "default"} credentials=${fbSummary.credentialSource}`
  );

  // Mount modular API routers
  app.use("/api", healthRoutes);
  app.use("/api", dictionaryRoutes);
  app.use("/api", archiveRoutes);
  app.use("/api", translateRoutes);
  app.use("/api", mediaRoutes);
  app.use("/api", jobsRoutes);
  app.use("/api", sourceFilesRoutes);

  // JSON 404 handler for unknown /api/* routes (before static/SPA fallback)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  // Vite middleware strictly in non-production via dynamic import (so production containers omit devDependencies)
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
      plugins: [
        {
          name: "disable-hmr-ws-client",
          apply: "serve",
          enforce: "post",
          transform(code, id) {
            const normalizedId = id.replace(/\\/g, "/");
            if (
              normalizedId.includes("/@vite/client") ||
              normalizedId.endsWith("/vite/dist/client/client.mjs")
            ) {
              return {
                code: code.replace(
                  "transport.connect(createHMRHandler(handleMessage));",
                  "/* HMR WebSocket disabled in preview runtime */"
                ),
                map: null,
              };
            }
          },
        },
      ],
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "365d",
        immutable: true,
      })
    );
    app.use(express.static(distPath));
    app.get("/{*splat}", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    const addr = server.address();
    const boundPort = typeof addr === "object" && addr ? addr.port : PORT;
    console.log(`Server running on http://localhost:${boundPort}`);
    jobWorker.start();
    startWeeklyModelOptimizer();
  });

  server.keepAliveTimeout = 300 * 1000;
  server.headersTimeout = 300 * 1000;
  server.timeout = 300 * 1000;

  let isShuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`[Server] Received ${signal}. Starting graceful shutdown...`);
    jobWorker.stop();
    stopWeeklyModelOptimizer();
    stopRateLimiterCleanup();

    const forceExitTimer = setTimeout(() => {
      console.error("[Server] Graceful shutdown timed out after 8s; forcing exit.");
      process.exit(1);
    }, 8_000);
    if (typeof forceExitTimer.unref === "function") {
      forceExitTimer.unref();
    }

    server.close((err) => {
      clearTimeout(forceExitTimer);
      if (err) {
        console.error("[Server] Error while closing HTTP server:", err);
        process.exit(1);
      }
      console.log("[Server] HTTP server closed cleanly.");
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

startServer();
