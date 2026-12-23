// Long work that belongs to 7Server, not to the request that started it: browsers only follow a job, so any of them can
// leave, come back, or cancel it. Jobs live in memory and don't outlive a restart.
import type { Response } from 'express';

/** How much of the log is kept to replay; the end matters most. */
const MAX_LOG_CHARS = 1_000_000;
const KEEP_FINISHED_MS = 30 * 60_000;
/** Proxies close a silent stream, and a waiting job or a slow step can be silent for long. */
const PING_MS = 20_000;

export type JobEnd =
  | { type: 'done'; ok: boolean; exitCode?: number; durationMs?: number; sudoRequired?: boolean; error?: string; result?: unknown }
  | { type: 'error'; error: string; reason?: 'cancelled' | 'skipped' };

type JobEvent = { type: 'chunk'; chunk: string; offset: number } | JobEnd;

export interface JobRecord { id: string; serverId: string }

export class Job<R extends JobRecord = JobRecord> {
  readonly id: string;
  readonly startedAt = Date.now();
  finishedAt?: number;
  end?: JobEnd;
  private log = '';
  /** Characters dropped from the start of the log. Offsets count from the very first character. */
  private dropped = 0;
  private listeners = new Set<(e: JobEvent) => void>();
  private abort = new AbortController();

  constructor(readonly record: R, readonly serverName?: string) {
    this.id = record.id;
  }

  get signal() { return this.abort.signal; }

  /** The log so far, without what was dropped from its start. */
  get text() { return this.log; }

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

  finish(end: JobEnd) {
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

  /** What every list of jobs shows. */
  state() {
    return {
      id: this.id, serverId: this.record.serverId, serverName: this.serverName,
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

/** The jobs of one kind (deploys, backups) that are running now or ended recently. */
export class JobList<R extends JobRecord> {
  private jobs = new Map<string, Job<R>>();

  constructor(private failed: string, private isSkipped: (err: unknown) => boolean = () => false) {}

  /** Registers the job and runs it. The job ends when `run` settles, whoever is watching. */
  start<T>(record: R, serverName: string | undefined, run: (job: Job<R>) => Promise<T>, done: (result: T) => Omit<Extract<JobEnd, { type: 'done' }>, 'type'>) {
    this.prune();
    const job = new Job(record, serverName);
    this.jobs.set(job.id, job);
    const result = run(job).then(
      (r) => {
        job.finish({ type: 'done', ...done(r) });
        return r;
      },
      (err) => {
        const reason = this.isSkipped(err) ? 'skipped' as const : job.signal.aborted ? 'cancelled' as const : undefined;
        job.finish({ type: 'error', error: err?.message || this.failed, ...(reason ? { reason } : {}) });
        throw err;
      }
    );
    // The followers get the error from the job; a caller that ignores `result` must not crash the process.
    result.catch(() => {});
    return { job, result };
  }

  /** Newest first. */
  list(allowed: (serverId: string) => boolean): Job<R>[] {
    this.prune();
    return [...this.jobs.values()].filter((j) => allowed(j.record.serverId)).reverse();
  }

  get(serverId: string, id: string): Job<R> | null {
    const job = this.jobs.get(id);
    return job?.record.serverId === serverId ? job : null;
  }

  private prune() {
    for (const [id, job] of this.jobs) if (job.finishedAt && Date.now() - job.finishedAt > KEEP_FINISHED_MS) this.jobs.delete(id);
  }
}

/** Streams a job as server-sent events. Closing the connection only stops the streaming. */
export function streamJob(job: Job<any>, res: Response, offset = 0) {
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
