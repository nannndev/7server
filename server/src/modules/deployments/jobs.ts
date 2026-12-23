// Deploys that are running now or ended recently, with their live log. A job belongs to 7Server, not to the request that
// started it: browsers only follow it, so any of them can leave, come back, or cancel it. The history outlives a restart,
// this list doesn't.
import type { Response } from 'express';
import { DeploySkipped } from './queue.js';
import type { DeployHistoryRecord } from './store.js';

/** How much of the log is kept to replay; the end matters most. */
const MAX_LOG_CHARS = 1_000_000;
const KEEP_FINISHED_MS = 30 * 60_000;
/** Proxies close a silent stream, and a waiting deploy or a slow build step can be silent for long. */
const PING_MS = 20_000;

export type DeployJobEnd =
  | { type: 'done'; ok: boolean; exitCode?: number; durationMs?: number; sudoRequired?: boolean }
  | { type: 'error'; error: string; reason?: 'cancelled' | 'skipped' };

type JobEvent = { type: 'chunk'; chunk: string; offset: number } | DeployJobEnd;

export class DeployJob {
  readonly id: string;
  readonly startedAt = Date.now();
  finishedAt?: number;
  end?: DeployJobEnd;
  private log = '';
  /** Characters dropped from the start of the log. Offsets count from the very first character. */
  private dropped = 0;
  private listeners = new Set<(e: JobEvent) => void>();
  private abort = new AbortController();

  constructor(readonly record: DeployHistoryRecord, readonly serverName?: string) {
    this.id = record.id;
  }

  get signal() { return this.abort.signal; }

  append(chunk: string) {
    if (!chunk || this.end) return;
    this.log += chunk;
    if (this.log.length > MAX_LOG_CHARS * 1.2) {
      // Cut at a line break, so the replay starts with a whole line.
      const cut = this.log.indexOf('\n', this.log.length - MAX_LOG_CHARS) + 1 || this.log.length - MAX_LOG_CHARS;
      this.log = this.log.slice(cut);
      this.dropped += cut;
    }
    this.emit({ type: 'chunk', chunk, offset: this.dropped + this.log.length });
  }

  /** False when it already ended. */
  cancel(by?: string): boolean {
    if (this.end || this.signal.aborted) return !this.end;
    this.append(`\nCancelled${by ? ` by ${by}` : ''}\n`);
    this.abort.abort();
    return true;
  }

  finish(end: DeployJobEnd) {
    if (this.end) return;
    this.end = end;
    this.finishedAt = Date.now();
    this.emit(end);
    this.listeners.clear();
  }

  /** Sends the log from `offset` on, then everything that follows. Returns a function that stops it. */
  follow(offset: number, listener: (e: JobEvent) => void): () => void {
    const missed = this.log.slice(Math.max(0, offset - this.dropped));
    if (missed) listener({ type: 'chunk', chunk: missed, offset: this.dropped + this.log.length });
    if (this.end) {
      listener(this.end);
      return () => {};
    }
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  summary() {
    const { serverId, appName, branch, trigger, triggeredBy } = this.record;
    return {
      id: this.id, serverId, serverName: this.serverName, appName, branch, trigger, triggeredBy,
      finished: !!this.end,
      /** Not a date: the clock of the browser may differ. */
      elapsedMs: (this.finishedAt ?? Date.now()) - this.startedAt
    };
  }

  private emit(e: JobEvent) {
    for (const l of [...this.listeners]) {
      try { l(e); } catch {}
    }
  }
}

const jobs = new Map<string, DeployJob>();

function prune() {
  for (const [id, job] of jobs) if (job.finishedAt && Date.now() - job.finishedAt > KEEP_FINISHED_MS) jobs.delete(id);
}

/** Registers the job and runs it. The job ends when `run` settles, whoever is watching. */
export function startDeployJob<T extends { ok: boolean; exitCode?: number; durationMs?: number; sudoRequired?: boolean }>(
  record: DeployHistoryRecord,
  serverName: string | undefined,
  run: (job: DeployJob) => Promise<T>
): { job: DeployJob; result: Promise<T> } {
  prune();
  const job = new DeployJob(record, serverName);
  jobs.set(job.id, job);
  const result = run(job).then(
    (r) => {
      job.finish({ type: 'done', ok: r.ok, exitCode: r.exitCode, durationMs: r.durationMs, sudoRequired: r.sudoRequired });
      return r;
    },
    (err) => {
      const reason = err instanceof DeploySkipped ? 'skipped' as const : job.signal.aborted ? 'cancelled' as const : undefined;
      job.finish({ type: 'error', error: err?.message || 'Deploy failed', ...(reason ? { reason } : {}) });
      throw err;
    }
  );
  // The followers get the error from the job; a caller that ignores `result` must not crash the process.
  result.catch(() => {});
  return { job, result };
}

export function listDeployJobs(allowed: (serverId: string) => boolean) {
  prune();
  return [...jobs.values()].filter((j) => allowed(j.record.serverId)).map((j) => j.summary()).reverse();
}

export function getDeployJob(serverId: string, id: string): DeployJob | null {
  const job = jobs.get(id);
  return job?.record.serverId === serverId ? job : null;
}

/** Streams a job as server-sent events. Closing the connection only stops the streaming. */
export function streamDeployJob(job: DeployJob, res: Response, offset = 0) {
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  const write = (text: string) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(text);
    if (typeof (res as any).flush === 'function') (res as any).flush();
  };
  const ping = setInterval(() => write(': ping\n\n'), PING_MS);
  let stop = () => {};
  res.on('close', () => {
    clearInterval(ping);
    stop();
  });
  write(`data: ${JSON.stringify({ type: 'job', id: job.id })}\n\n`);
  stop = job.follow(offset, (e) => {
    write(`data: ${JSON.stringify(e)}\n\n`);
    if (e.type !== 'chunk') {
      clearInterval(ping);
      res.end();
    }
  });
}
