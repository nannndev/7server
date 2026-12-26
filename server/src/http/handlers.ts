// Route helpers that resolve the target from the URL once, so route bodies only contain domain logic.
import type { NextFunction, Request, Response } from 'express';
import { getServerById } from '../modules/servers/store.js';
import { getConnection } from '../databases/store.js';
import { getAdapter } from '../databases/registry.js';
import { errorBody, refuse, statusOf } from './errors.js';
import type { ServerCredentials } from '../modules/servers/types.js';
import type { DbConnection } from '../databases/types.js';

export function isServerAllowed(userServers: string[] | '*' | undefined, serverId: string): boolean {
  if (!userServers || userServers === '*') return true;
  return Array.isArray(userServers) && userServers.includes(serverId);
}

/** Rejects /servers/:id/* for a server outside the user's scope. Unknown ids pass, so /servers/test and 404s still work. */
export function serverScope(req: Request, res: Response, next: NextFunction) {
  const serverId = req.params.id as string;
  if (!isServerAllowed(req.user?.servers, serverId) && getServerById(serverId, false)) {
    return refuse(res, 'SERVER_NOT_ALLOWED');
  }
  next();
}

/** Resolves :id to a server (with credentials) and checks user server scope. */
export const withServer = (fn: (target: ServerCredentials, req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const serverId = req.params.id as string;
    if (req.user && !isServerAllowed(req.user.servers, serverId)) {
      return refuse(res, 'SERVER_NOT_ALLOWED');
    }

    const target = getServerById(serverId, true);
    if (!target) return refuse(res, 'SERVER_NOT_FOUND');
    const result = await fn(target, req, res);
    if (!res.headersSent) {
      res.json({ success: true, data: result });
    }
  } catch (err: any) {
    if (!res.headersSent) {
      res.status(statusOf(err)).json(errorBody(err));
    }
  }
};

export interface DbContext { server: ServerCredentials; conn: DbConnection; adapter: ReturnType<typeof getAdapter> }

/** Resolves :cid to connection + server + adapter for every DB route. */
export const withDb = (fn: (ctx: DbContext, req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const conn = getConnection(req.params.cid as string);
    if (!conn) return refuse(res, 'CONNECTION_NOT_FOUND');

    if (req.user && !isServerAllowed(req.user.servers, conn.serverId)) {
      return refuse(res, 'SERVER_NOT_ALLOWED');
    }

    const server = getServerById(conn.serverId, true);
    if (!server) return refuse(res, 'SERVER_NOT_FOUND');
    res.json({ success: true, data: await fn({ server, conn, adapter: getAdapter(conn.engine) }, req) });
  } catch (err: any) {
    res.status(statusOf(err)).json(errorBody(err));
  }
};

/** For SFTP routes that stream or set their own headers: resolves :id or sends 404/403. */
export function sftpTarget(req: Request, res: Response): ServerCredentials | undefined {
  const serverId = req.params.id as string;
  if (req.user && !isServerAllowed(req.user.servers, serverId)) {
    refuse(res, 'SERVER_NOT_ALLOWED');
    return undefined;
  }

  const target = getServerById(serverId, true);
  if (!target) refuse(res, 'SERVER_NOT_FOUND');
  return target || undefined;
}
