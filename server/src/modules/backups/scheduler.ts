// Runs saved backup profiles on their cron schedule from inside 7Server (no crontab on the VPS).
import { nextRun, parseCron, systemTimeZone } from '../../infra/cron.js';
import { listDocs, replaceDocs } from '../../infra/db.js';
import type { Notify } from '../monitoring/channels.js';
import { getServerById } from '../servers/store.js';
import { startBackup } from './jobs.js';
import { isManual } from './service.js';
import type { BackupProfile } from './types.js';

const running = new Set<string>();

const listProfiles = () => listDocs<BackupProfile>('backup_profiles');
const saveProfiles = (all: BackupProfile[]) => replaceDocs('backup_profiles', all, (x) => x.id);
function patchProfile(id: string, patch: Partial<BackupProfile>) {
  const all = listProfiles();
  const cur = all.find((x) => x.id === id);
  if (!cur) return;
  Object.assign(cur, patch);
  saveProfiles(all);
}

async function runProfile(p: BackupProfile, notify: Notify) {
  const target = getServerById(p.serverId, true);
  if (!target) return;
  running.add(p.id);
  const started = Date.now();
  patchProfile(p.id, { runningSince: new Date(started).toISOString() });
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
  patchProfile(p.id, { lastRunAt: new Date().toISOString(), lastStatus: status, lastDurationMs: Date.now() - started, runningSince: null });
  // Whoever cancelled it knows.
  if (status === 'failed' && !cancelled) notify(`🔴 Backup **${p.name}** on **${target.name}** failed${detail ? `: ${detail}` : ''}`, 'alert', { serverIds: [p.serverId] });
}

/** Later than this, 7Server was not there at the planned time. Less is a restart or a busy moment. */
const LATE_MS = 10 * 60_000;

/** Starts every backup that is due. Each profile remembers up to when it was handled, so nothing planned since is overlooked. */
export function runDue(notify: Notify, now = new Date(), run = runProfile) {
  const all = listProfiles();
  const due: BackupProfile[] = [];
  let changed = false;
  for (const p of all) {
    const target = isManual(p) ? null : getServerById(p.serverId);
    if (!target) continue;
    const name = `Backup **${p.name}** on **${target.name}**`;
    if (!parseCron(p.schedule)) {
      if (p.invalidReported) continue;
      p.invalidReported = changed = true;
      notify(`🔴 ${name} never runs: its schedule "${p.schedule}" is not valid. Edit the profile to fix it.`, 'alert', { serverIds: [p.serverId] });
      continue;
    }
    const zone = p.timezone || systemTimeZone();
    const handled = Date.parse(p.lastScheduledAt || p.lastRunAt || p.createdAt) || now.getTime();
    const planned = nextRun(p.schedule, new Date(Math.min(handled, now.getTime())), zone); // a clock that was ahead must not block it
    if (!planned || planned > now) continue;
    p.lastScheduledAt = now.toISOString();
    changed = true;
    if (running.has(p.id)) continue; // still busy with the one before
    if (now.getTime() - planned.getTime() > LATE_MS) {
      p.lastMissedAt = planned.toISOString();
      const when = `${planned.toLocaleString('en-GB', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' })} (${zone})`;
      const skip = p.onMissed === 'notify';
      notify(`${skip ? '🔴' : '🟡'} ${name} was missed: 7Server was not running at ${when}. ${skip ? 'The next one runs as planned.' : 'It runs now.'}`, skip ? 'alert' : 'info', { serverIds: [p.serverId], severity: skip ? 'critical' : 'warning' });
      if (skip) continue;
    }
    due.push(p);
  }
  if (changed) saveProfiles(all);
  for (const p of due) run(p, notify).catch(() => {});
}

/** Backups that were running when 7Server stopped. The dump may be complete, but nobody checked it or copied it to S3. */
export function reportInterruptedBackups(notify: Notify) {
  for (const p of listProfiles()) {
    if (!p.runningSince) continue;
    patchProfile(p.id, { lastRunAt: p.runningSince, lastStatus: 'failed', runningSince: null });
    const target = getServerById(p.serverId);
    if (target) notify(`🔴 Backup **${p.name}** on **${target.name}** was interrupted: 7Server stopped while it was running. Check the archive, or run it again.`, 'alert', { serverIds: [p.serverId] });
  }
}

export function startBackupScheduler(notify: Notify) {
  reportInterruptedBackups(notify);
  setInterval(() => {
    try { runDue(notify); } catch (e: any) { console.warn('[backups] scheduler:', e.message); }
  }, 20_000).unref();
}
