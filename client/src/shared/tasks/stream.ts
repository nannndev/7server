// Reads a task's server-sent events to the end. Deploys and backups are jobs on the server ("job" event): when their connection
// breaks, reading continues where it stopped instead of failing the task.
import { serverError } from '@/shared/api/client';

export interface StreamEnd {
  ok: boolean;
  error?: string;
  /** Not a failure of the task itself. */
  reason?: 'cancelled' | 'skipped';
  exitCode?: number;
  sudoRequired?: boolean;
  output: string;
  /** What a job answers besides its log. */
  result?: any;
}

export interface StreamSource {
  /** Starts the task. Not used when `jobId` is given: then an existing job is followed. */
  open?: () => Promise<Response>;
  jobId?: string;
  /** Reopens a job's log after this many characters. */
  resume: (jobId: string, after: number) => Promise<Response>;
  onChunk: (chunk: string) => void;
  onJob?: (jobId: string) => void;
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
}

const needsSudo = (output: string) =>
  /sudo:.*(password|terminal|askpass)/i.test(output) || /a (terminal|password) is required/i.test(output);

async function* events(res: Response): AsyncGenerator<any> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Streaming response body is unavailable');
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        try { yield JSON.parse(line.slice(5).trim()); } catch { yield { type: 'chunk', chunk: line }; }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

export async function readTaskStream(src: StreamSource): Promise<StreamEnd> {
  const wait = src.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let jobId = src.jobId;
  let offset = 0;
  let output = '';

  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    try {
      res = await (jobId ? src.resume(jobId, offset) : src.open!());
    } catch (err) {
      // The network or 7Server is down. A job keeps running, so keep trying.
      if (!jobId || src.signal?.aborted) throw err;
    }
    if (res && !res.ok) {
      const retry = jobId && (res.status >= 500 || res.status === 429);
      if (!retry) throw new Error(serverError(await res.json().catch(() => ({})), `HTTP ${res.status}: Failed to execute task`));
      res = undefined;
    }
    if (res) {
      try {
        for await (const e of events(res)) {
          if (e.type === 'job') {
            if (!jobId) src.onJob?.(e.id);
            jobId = e.id;
            attempt = 0;
          } else if (e.type === 'chunk' && e.chunk) {
            if (typeof e.offset === 'number') offset = e.offset;
            output += e.chunk;
            src.onChunk(e.chunk);
          } else if (e.type === 'error') {
            return { ok: false, error: e.error || 'Task failed', reason: e.reason, output };
          } else if (e.type === 'done') {
            if (e.output) output = e.output;
            const exitCode: number | undefined = e.exitCode ?? e.code;
            if (e.ok !== false) return { ok: true, exitCode: 0, output, result: e.result };
            const sudoRequired = !!e.sudoRequired || exitCode === 126 || needsSudo(output);
            return { ok: false, exitCode, sudoRequired, output, error: sudoRequired ? 'Sudo authentication required' : e.error || `Exit code ${exitCode ?? 1}` };
          }
        }
      } catch (err) {
        if (!jobId || src.signal?.aborted) throw err;
      }
      if (!jobId) throw new Error('The connection was lost before the task finished');
    }
    await wait(Math.min(1000 * 2 ** attempt, 10_000));
  }
}
