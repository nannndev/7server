// The latest webhook calls per app, so "why did my push not deploy?" has an answer.
import { getKv, setKv } from '../../infra/db.js';
import { headMessage } from './pushFilter.js';

const KEY = 'deploy_deliveries';
const KEEP = 20;
const REJECTED_EVERY_MS = 60_000;

export interface WebhookDelivery {
  at: string;
  result: 'deploy' | 'ignored' | 'rejected';
  reason?: string;
  event?: string;
  branch?: string;
  commit?: string;
  message?: string;
  sender?: string;
}

type Store = Record<string, WebhookDelivery[]>;
const read = () => getKv<Store>(KEY, {});
const idOf = (serverId: string, appName: string) => `${serverId}:${appName}`;
const text = (v: unknown, max: number) => (typeof v === 'string' && v ? v.slice(0, max) : undefined);

export const listDeliveries = (serverId: string, appName: string): WebhookDelivery[] => read()[idOf(serverId, appName)] ?? [];

/** Only for calls with a valid secret: the payload is stored. */
export function recordDelivery(serverId: string, appName: string, result: 'deploy' | 'ignored', reason: string | undefined, body: any, event?: string) {
  const store = read();
  const id = idOf(serverId, appName);
  const entry: WebhookDelivery = {
    at: new Date().toISOString(),
    result,
    reason: text(reason, 500),
    event: text(event, 60),
    branch: text(body?.ref, 250)?.replace(/^refs\/heads\//, ''),
    commit: text(body?.after, 40),
    message: text(headMessage(body).split('\n')[0], 120),
    sender: text(body?.pusher?.name ?? body?.sender?.login ?? body?.user_username, 80)
  };
  store[id] = [entry, ...(store[id] ?? [])].slice(0, KEEP);
  setKv(KEY, store);
}

/** Anyone can send these: only the last one is kept and nothing of its payload, so they can't push the real ones out. */
export function recordRejected(serverId: string, appName: string, reason: string) {
  const store = read();
  const id = idOf(serverId, appName);
  const list = store[id] ?? [];
  const last = list.find((d) => d.result === 'rejected');
  if (last && Date.now() - Date.parse(last.at) < REJECTED_EVERY_MS) return;
  store[id] = [{ at: new Date().toISOString(), result: 'rejected' as const, reason }, ...list.filter((d) => d !== last)].slice(0, KEEP);
  setKv(KEY, store);
}

export function deleteDeliveries(serverId: string, appName: string) {
  const { [idOf(serverId, appName)]: gone, ...rest } = read();
  if (gone) setKv(KEY, rest);
}
