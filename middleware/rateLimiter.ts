import { Request, Response, NextFunction } from 'express';

interface RateLimitRecord {
  count: number;
  resetTime: number;
}

const MAX_MAP_SIZE = 50_000;
const CLEANUP_INTERVAL_MS = 60_000;

const ipRequestCounts = new Map<string, RateLimitRecord>();

const pruneExpiredRecords = (now = Date.now()): void => {
  for (const [key, record] of ipRequestCounts.entries()) {
    if (now > record.resetTime) {
      ipRequestCounts.delete(key);
    }
  }
};

let cleanupTimer: ReturnType<typeof setInterval> | null = setInterval(() => {
  pruneExpiredRecords();
}, CLEANUP_INTERVAL_MS);

if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

export const stopRateLimiterCleanup = (): void => {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
};

export const rateLimiter = (windowMs = 60000, maxRequests = 100) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown-ip';
    const now = Date.now();

    const record = ipRequestCounts.get(ip);

    if (!record || now > record.resetTime) {
      if (ipRequestCounts.size >= MAX_MAP_SIZE) {
        pruneExpiredRecords(now);
        while (ipRequestCounts.size >= MAX_MAP_SIZE) {
          const oldestKey = ipRequestCounts.keys().next().value;
          if (!oldestKey) break;
          ipRequestCounts.delete(oldestKey);
        }
      }

      ipRequestCounts.set(ip, {
        count: 1,
        resetTime: now + windowMs,
      });
      return next();
    }

    if (record.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((record.resetTime - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        error:
          'داواکاری زۆر لەماوەیەکی کەمدا نێردراوە. تکایە دوای خولەکێک دووبارە تاقی بکەرەوە (Rate Limit Exceeded).',
        retryAfterSeconds,
      });
    }

    record.count++;
    next();
  };
};
