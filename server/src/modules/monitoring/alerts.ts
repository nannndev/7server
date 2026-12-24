// Which problems are going on right now. A problem first has to last (failed checks in a row, or minutes)
// before it becomes an alert. Alerts are kept in 7server.db, so a restart neither sends them again nor
// loses an acknowledgement, and a problem that ended meanwhile still sends its recovery.
import { getKv, setKv } from '../../infra/db.js';

const ACTIVE_KEY = 'active_alerts';

/** `since` is when the problem began, which is before the alert was sent. */
interface AlertState { since: number; message: string; acknowledged?: boolean; serverId?: string }
export interface ActiveAlert extends AlertState { key: string }

let active = new Map<string, AlertState>();
// Problems that have not lasted long enough. Memory only: after a restart the count starts over.
const pending = new Map<string, { since: number; failures: number; serverId?: string }>();

export function loadAlerts() {
  pending.clear();
  try { active = new Map(Object.entries(getKv<Record<string, AlertState>>(ACTIVE_KEY, {}))); } catch { active = new Map(); }
}
loadAlerts();

const save = () => setKv(ACTIVE_KEY, Object.fromEntries(active));

/** true = problem, false = fine, 'hold' = neither: keeps things as they are (value near the limit, or not measured). */
export type Reading = boolean | 'hold';
export interface Rule { failures?: number; minutes?: number }

/** Takes one reading; returns what changed, so the caller can notify. */
export function track(key: string, reading: Reading, message: string, serverId?: string, rule: Rule = {}, now = Date.now()): 'triggered' | 'recovered' | null {
  const current = active.get(key);
  if (reading === false) {
    pending.delete(key);
    if (!current) return null;
    active.delete(key);
    save();
    return 'recovered';
  }
  if (current) {
    if (message) current.message = message; // saved with the next change; the next check refreshes it anyway
    return null;
  }
  if (reading === 'hold') return null;
  const p = pending.get(key) ?? { since: now, failures: 0, serverId };
  p.failures++;
  // 1 s slack: timers are not exact, and missing the mark by a few ms would cost a whole interval.
  if (p.failures < (rule.failures ?? 1) || now - p.since < (rule.minutes ?? 0) * 60000 - 1000) {
    pending.set(key, p);
    return null;
  }
  pending.delete(key);
  active.set(key, { since: p.since, message, acknowledged: false, serverId });
  save();
  return 'triggered';
}

export const isActive = (key: string) => active.has(key);
export const isPending = (key: string) => pending.has(key);

/** Forget problems without a recovery message: what they were about is gone, or no longer watched. */
export function dropAlerts(match: (key: string, serverId?: string) => boolean) {
  let changed = false;
  for (const [key, a] of active) if (match(key, a.serverId)) changed = active.delete(key) || changed;
  dropPending(match);
  if (changed) save();
}
export function dropPending(match: (key: string, serverId?: string) => boolean) {
  for (const [key, p] of pending) if (match(key, p.serverId)) pending.delete(key);
}

export function acknowledgeAlert(key: string): boolean {
  const item = active.get(key);
  if (!item) return false;
  item.acknowledged = true;
  save();
  return true;
}

export const getActiveAlerts = (): ActiveAlert[] => [...active.entries()].map(([key, v]) => ({ key, ...v }));
