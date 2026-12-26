import express from "express";
import { createConcurrencyGuard } from "./requestValidation";

/**
 * Returns true once the client disconnects OR after the response has finished sending
 * (`res.writableEnded`), preventing duplicate/post-close writes without conflating
 * normal completion with client aborts.
 */
export const trackDisconnect = (_req: express.Request, res: express.Response): (() => boolean) => {
  let clientClosed = false;
  res.on("close", () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });
  return () => clientClosed || res.writableEnded;
};

export const globalJsonParser = express.json({ limit: "15mb" });
export const mediaJsonParser = express.json({ limit: "145mb" });

export const mediaConcurrencyGuard = createConcurrencyGuard(
  Number(process.env.MAX_CONCURRENT_MEDIA_REQUESTS) || 3
);

export const acquireMediaSlot: express.RequestHandler = (_req, res, next) => {
  const release = mediaConcurrencyGuard.tryAcquire();
  if (!release) {
    res.setHeader("Retry-After", "5");
    res.status(429).json({
      error:
        "سێرڤەر لە ئێستادا سەرقاڵی پرۆسێسکردنی چەند فایلی میدیای ترە. تکایە دوای چەند چرکەیەک دووبارە هەوڵ بدەرەوە.",
      retryAfterSeconds: 5,
    });
    return;
  }
  res.once("finish", release);
  res.once("close", release);
  next();
};
