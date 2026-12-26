import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../server/firebaseAdmin';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email?: string;
    emailVerified?: boolean;
    role?: string;
  };
}

/**
 * Authentication Middleware
 * Verifies real Firebase ID tokens using Firebase Admin SDK.
 * Dev-only test tokens are accepted ONLY when NODE_ENV !== 'production' && ALLOW_DEV_TEST_TOKENS === 'true'.
 */
export const requireAuth = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'Unauthorized: Missing or malformed authentication header. Please sign in with Google.',
    });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({
      error: 'Unauthorized: Authentication token missing.',
    });
  }

  const allowDevTestTokens =
    process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_TEST_TOKENS === 'true';

  if (allowDevTestTokens) {
    if (token === 'valid-test-token-user-a') {
      req.user = {
        id: 'user-a-123',
        email: 'usera@example.com',
        emailVerified: true,
        role: 'authenticated',
      };
      return next();
    }
    if (token === 'valid-test-token-user-b') {
      req.user = {
        id: 'user-b-456',
        email: 'userb@example.com',
        emailVerified: true,
        role: 'authenticated',
      };
      return next();
    }
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded || !decoded.uid) {
      return res.status(401).json({
        error: 'Unauthorized: Invalid Firebase ID token.',
      });
    }

    req.user = {
      id: decoded.uid,
      email: typeof decoded.email === 'string' ? decoded.email : undefined,
      emailVerified: Boolean(decoded.email_verified),
      role: typeof (decoded as any).role === 'string' ? (decoded as any).role : 'authenticated',
    };

    return next();
  } catch (err: any) {
    const code = String(err?.code || '');
    const isExpired = code === 'auth/id-token-expired';
    return res.status(401).json({
      error: isExpired
        ? 'Unauthorized: Your session token has expired. Please sign in again.'
        : 'Unauthorized: Invalid authentication token. Please sign in with Google.',
    });
  }
};
