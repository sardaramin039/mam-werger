import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './auth';

/**
 * Authorization Middleware
 * Verifies that the authenticated user owns the requested resource.
 * Rejects cross-user access with HTTP 403 Forbidden.
 */
export const requireResourceOwner = (ownerIdExtractor: (req: AuthenticatedRequest) => string | undefined) => {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !req.user.id) {
      return res.status(401).json({ error: "Unauthorized: User context missing." });
    }

    const resourceOwnerId = ownerIdExtractor(req);

    if (!resourceOwnerId) {
      // If resource has no specified owner or is new, allow creation
      return next();
    }

    if (req.user.id !== resourceOwnerId) {
      return res.status(403).json({
        error: "Forbidden: Access denied. You do not own this resource."
      });
    }

    next();
  };
};
