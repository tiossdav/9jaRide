import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';

/**
 * Gives every request an id, returned in the X-Request-Id header and written to the audit trail, so one action's records (and a user's "it failed" report)
 * can be tied together. A caller's own id is used only if it looks harmless; otherwise a fresh one is made.
 */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  const given = req.headers['x-request-id'];
  const id = typeof given === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(given) ? given : randomUUID();
  (req as Request & { id?: string }).id = id;
  res.setHeader('X-Request-Id', id);
  next();
}
