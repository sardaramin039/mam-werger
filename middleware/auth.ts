import { Request, Response, NextFunction } from 'express';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email?: string;
    emailVerified?: boolean;
    role?: string;
  };
}

const SAFE_GUEST_ID_REGEX = /^[a-zA-Z0-9_-]{3,80}$/;

function resolveGuestId(req: Request): string {
  const rawHeader = req.headers['x-guest-id'];
  const candidate = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (SAFE_GUEST_ID_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return 'guest-local';
}

/**
 * Pass-through guest context middleware.
 * Firebase Authentication has been removed so all endpoints work directly
 * without login. Accepts a validated X-Guest-Id header for local scoping.
 */
export const requireAuth = (
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
) => {
  req.user = {
    id: resolveGuestId(req),
    email: undefined,
    emailVerified: false,
    role: 'guest',
  };
  return next();
};
