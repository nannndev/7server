import type { Request, Response, NextFunction } from 'express';
import { writeAudit, auditSummary } from '../infra/audit.js';

/** Adds what a route did to its line in the audit log. Never pass secrets. */
export const auditDetail = (res: Response, detail: string) => {
  res.locals.audit = detail;
};

// Records every state-changing call after its response ends (status included). GET/HEAD are reads, not logged.
export function auditMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  // "close" and not "finish": a deploy goes on after its browser left, and must be logged too.
  res.on('close', () => {
    writeAudit({
      t: new Date().toISOString(),
      ip: req.ip || '',
      method: req.method,
      path: req.originalUrl.split('?')[0],
      detail: [auditSummary(req.body), req.query.path ? `path=${req.query.path}` : '', res.locals.audit].filter(Boolean).join(' '),
      status: res.statusCode,
      user: (req as any).user?.username || 'anonymous',
      role: (req as any).user?.role,
      sessionId: (req as any).user?.sessionId
    });
  });
  next();
}
