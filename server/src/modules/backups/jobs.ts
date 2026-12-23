// Backups and restores that are running now or ended recently. They go on when the browser leaves, and scheduled ones
// are in the same list, so every one of them can be watched and cancelled.
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { JobList, streamJob, type JobRecord } from '../../infra/jobs.js';
import { HttpError } from '../../http/errors.js';
import type { ServerCredentials } from '../servers/types.js';
import { checkBackup, checkRestore, executeBackup, restoreBackup } from './service.js';
import type { BackupRestoreResult, BackupRunResult, CreateBackupRequest, RestoreBackupRequest } from './types.js';

export interface BackupJobRecord extends JobRecord {
  kind: 'backup' | 'restore';
  /** Profile, database, folder or archive name. */
  name: string;
  /** Two jobs with the same key would write the same thing. */
  key: string;
  triggeredBy?: string;
}

const backups = new JobList<BackupJobRecord>('Backup failed');

type Result = BackupRunResult | BackupRestoreResult;

function start<T extends Result>(target: ServerCredentials, record: Omit<BackupJobRecord, 'id' | 'serverId'>, run: (log: (text: string) => void, signal: AbortSignal) => Promise<T>) {
  if (backups.list((id) => id === target.id).some((j) => !j.end && j.record.key === record.key)) {
    throw new HttpError(409, `This ${record.kind} is already running: ${record.name}`);
  }
  return backups.start(
    { ...record, id: crypto.randomUUID(), serverId: target.id },
    target.name,
    (job) => run((text) => job.append(text), job.signal),
    // The output is already in the log.
    ({ success, code, durationMs, stdout: _out, stderr, ...result }: T) => ({
      ok: success, exitCode: code, durationMs, result: { ...result, durationMs },
      ...(success ? {} : { error: stderr.trim().split('\n').pop()?.slice(0, 300) || `Exit code ${code}` })
    })
  );
}

export function startBackup(target: ServerCredentials, req: CreateBackupRequest, triggeredBy?: string) {
  const { prefix, name } = checkBackup(req);
  return start(target, { kind: 'backup', name, key: `backup:${prefix}`, triggeredBy }, (onLog, signal) => executeBackup(target, req, { onLog, signal }));
}

export function startRestore(target: ServerCredentials, req: RestoreBackupRequest, triggeredBy?: string) {
  const { name, destination } = checkRestore(req);
  return start(target, { kind: 'restore', name, key: `restore:${destination}`, triggeredBy }, (onLog, signal) => restoreBackup(target, req, { onLog, signal }));
}

/** With ?stream=1 the response follows the job; leaving doesn't stop it. Otherwise it waits for the result. */
export async function answerWithJob(req: Request, res: Response, { job, result }: ReturnType<typeof startBackup> | ReturnType<typeof startRestore>) {
  if (req.query.stream !== '1' && !req.headers.accept?.includes('text/event-stream')) return result;
  streamJob(job, res);
}

export const listBackupJobs = (allowed: (serverId: string) => boolean) =>
  backups.list(allowed).map((j) => {
    const { kind, name, triggeredBy } = j.record;
    return { ...j.state(), kind, name, triggeredBy };
  });

export const getBackupJob = (serverId: string, id: string) => backups.get(serverId, id);
