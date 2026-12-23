// Runs saved backup profiles on their cron schedule from inside 7Server (no crontab on the VPS).
import { listDocs, replaceDocs } from '../../infra/db.js';
import { getServerById } from '../servers/store.js';
import { startBackup } from './jobs.js';
import type { BackupProfile } from './types.js';

/** True when a standard 5-field cron expression ("m h dom mon dow") matches `d` (server local time). */
export function cronMatches(expr: string, d: Date): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const values = [d.getMinutes(), d.getHours(), d.getDate(), d.getMonth() + 1, d.getDay()];
  const ranges: [number, number][] = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
  const fieldOk = (field: string, v: number, [lo, hi]: [number, number], dow: boolean) =>
    field.split(',').some((part) => {
      const [range, stepStr] = part.split('/');
      const step = stepStr ? Number(stepStr) : 1;
      if (!Number.isInteger(step) || step < 1) return false;
      let a = lo, b = hi;
      if (range !== '*') {
        const [x, y] = range.split('-').map(Number);
        if (!Number.isInteger(x)) return false;
        a = x; b = y === undefined ? (stepStr ? hi : x) : y;
      }
      const hit = (n: number) => n >= a && n <= b && (n - a) % step === 0;
      return hit(v) || (dow && v === 0 && hit(7)); // Sunday is 0 or 7
    });
  const ok = parts.map((p, i) => fieldOk(p, values[i], ranges[i], i === 4));
  // Classic cron: when both day-of-month and day-of-week are restricted, either may match.
  const domRestricted = parts[2] !== '*', dowRestricted = parts[4] !== '*';
  const dayOk = domRestricted && dowRestricted ? ok[2] || ok[4] : ok[2] && ok[4];
  return ok[0] && ok[1] && ok[3] && dayOk;
}

type Notify = (text: string, level: 'alert' | 'ok' | 'info') => void;
const running = new Set<string>();

async function runProfile(p: BackupProfile, notify: Notify) {
  const target = getServerById(p.serverId, true);
  if (!target) return;
  running.add(p.id);
  const started = Date.now();
  let status: 'success' | 'failed' = 'failed';
  let detail = '';
  let cancelled = false;
  try {
    const { job, result } = startBackup(target, {
      name: p.name, type: p.type, engine: p.engine,
      database: p.type === 'database' && p.target !== 'all' ? p.target : undefined,
      sourcePath: p.type === 'files' ? p.target : undefined,
      retentionCount: p.retentionCount,
      destinationId: p.destination === 's3' ? p.destinationId : undefined,
      timeoutMinutes: p.timeoutMinutes
    }, 'schedule');
    const r = await result.finally(() => { cancelled = job.signal.aborted; });
    status = r.success && !(r.s3 && 'error' in r.s3) ? 'success' : 'failed';
    detail = !r.success ? (r.stderr || `exit ${r.code}`).slice(0, 300) : r.s3 && 'error' in r.s3 ? `S3 upload failed: ${r.s3.error.slice(0, 300)}` : '';
  } catch (e: any) {
    detail = String(e.message || e).slice(0, 300);
  } finally {
    running.delete(p.id);
  }
  const all = listDocs<BackupProfile>('backup_profiles');
  const cur = all.find((x) => x.id === p.id);
  if (cur) {
    Object.assign(cur, { lastRunAt: new Date().toISOString(), lastStatus: status, lastDurationMs: Date.now() - started });
    replaceDocs('backup_profiles', all, (x) => x.id);
  }
  // Whoever cancelled it knows.
  if (status === 'failed' && !cancelled) notify(`🔴 Backup **${p.name}** on **${target.name}** failed${detail ? `: ${detail}` : ''}`, 'alert');
}

export function startBackupScheduler(notify: Notify) {
  let lastMinute = -1;
  setInterval(() => {
    const now = new Date();
    const minute = Math.floor(now.getTime() / 60000);
    if (minute === lastMinute) return; // ticks every 20s so a slow event loop never skips a minute
    lastMinute = minute;
    for (const p of listDocs<BackupProfile>('backup_profiles')) {
      if (!p.schedule || p.schedule === 'manual' || running.has(p.id)) continue;
      if (cronMatches(p.schedule, now)) runProfile(p, notify).catch(() => {});
    }
  }, 20000).unref();
}
