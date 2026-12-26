import type { ErrorRequestHandler, Request, Response } from 'express';
import { QueryError } from '../databases/sql.js';
import { messageText, STATUS, type MessageCode, type VarsFor } from './messages.js';

/** An error that knows its HTTP status. Throw it from a service or route; errorHandler formats it. */
export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: MessageCode, public vars?: Record<string, string | number>) {
    super(message);
  }
}

export const badRequest = (msg: string) => new HttpError(400, msg);
export const notFound = (msg: string) => new HttpError(404, msg);
export const conflict = (msg: string) => new HttpError(409, msg);

/** An error the dashboard shows in the user's language. Prefer this over badRequest() for anything a person reads. */
export const problem = <C extends MessageCode>(code: C, ...vars: VarsFor<C>) =>
  new HttpError(STATUS[code] ?? 400, messageText(code, ...vars), code, vars[0]);

export const statusOf = (err: unknown) =>
  err instanceof HttpError ? err.status : err instanceof QueryError ? 400 : 500;

// Express 5 forwards rejected promises from async handlers here, so routes can just `throw`.
// Response shape stays { success: false, error } because the client's unwrap() depends on it.
export const errorBody = (err: any) => ({
  success: false,
  error: err?.message || String(err),
  ...(err instanceof HttpError && err.code ? { code: err.code, vars: err.vars } : {})
});

/** For handlers that answer themselves. `otherwise`: the status for errors that don't bring one. */
export const sendError = (res: Response, err: unknown, otherwise = 500) =>
  res.status(err instanceof HttpError ? err.status : otherwise).json(errorBody(err));

export const refuse = <C extends MessageCode>(res: Response, code: C, ...vars: VarsFor<C>) => sendError(res, problem(code, ...vars));

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = statusOf(err);
  if (status >= 500) console.error(err);
  if (res.headersSent) return void res.end();
  res.status(status).json(errorBody(err));
};

/** Unknown /api route: same JSON shape as every other error instead of Express's HTML page. */
export const notFoundHandler = (_req: Request, res: Response) =>
  res.status(404).json({ success: false, error: 'Not found' });
