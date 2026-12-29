import { API_BASE, apiFetch, jsonPost, unwrap, downloadBlob, serverError } from '@/shared/api/client';

// ----------------- MONITOR / UPTIME / AUDIT ----------------- //

export type Thresholds = { cpu: number; mem: number; disk: number };
export interface NotifyEvents {
  cpu: boolean;
  mem: boolean;
  disk: boolean;
  down: boolean;
  ssl: boolean;
  http: boolean;
  updates?: boolean;
}
export interface MonitorSettings {
  enabled: boolean;
  intervalSec: number;
  uptimeIntervalMin: number;
  sslWarnDays: number;
  /** Failed checks in a row before a server or site counts as down. */
  alertAfterFailures: number;
  /** Minutes CPU, RAM or disk must stay above its limit. */
  alertAfterMin: number;
  thresholds: Thresholds;
  notifyEvents?: NotifyEvents;
  /** Limits of single servers, by id; what is missing there is the general limit. */
  serverThresholds: Record<string, Partial<Thresholds>>;
  aiInvestigate?: boolean;
}
export type ChannelType = 'discord' | 'telegram' | 'webhook' | 'email';
export type Severity = 'info' | 'warning' | 'critical';
export interface AlertChannel {
  id: string;
  type: ChannelType;
  name: string;
  enabled: boolean;
  minSeverity: Severity;
  /** null = all. '' stands for what belongs to no server, such as a monitor added by hand. */
  servers: string[] | null;
  hasSecret: boolean;
  urlHost?: string;
  chatId?: string;
  host?: string;
  port?: number;
  security?: 'tls' | 'starttls' | 'none';
  username?: string;
  from?: string;
  to?: string[];
  /** The last message, or null when none was sent yet. */
  delivery: { at: number; ok: boolean; error?: string; code?: string; vars?: Record<string, string | number> } | null;
  /** Messages that wait for the next try. */
  waiting: number;
}
export interface ActiveAlert {
  key: string;
  since: number;
  message: string;
  acknowledged?: boolean;
}
export interface AlertHistoryEntry {
  id: string;
  key: string;
  type: 'triggered' | 'recovered';
  message: string;
  ts: number;
}
export interface MonitorStatus {
  lastMetricsRun: number | null;
  lastUptimeRun: number | null;
  metricsRunning: boolean;
  uptimeRunning: boolean;
  activeAlerts: ActiveAlert[];
}
export interface UptimeMonitor {
  type: 'http' | 'tcp';
  /** The URL, or tcp://host:port. Also its id. */
  target: string;
  name?: string;
  expectedStatus?: string;
  keyword?: string;
  timeoutSec?: number;
  intervalMin?: number;
}
/** The checks of one stretch of time; `ms` is the average of those that were up. */
export interface UptimeSlot { t: number; ms: number | null; down: number; checks: number }
export interface UptimeResult {
  up: boolean;
  monitor?: UptimeMonitor;
  serverId: string;
  serverName: string;
  domain: string;
  url: string;
  status: number | null;
  ms: number | null;
  error?: string;
  sslExpires?: string | null;
  sslDaysLeft?: number | null;
  checkedAt: number;
  custom?: boolean;
  uptime24h?: number | null;
  uptime7d?: number | null;
  recent?: number[];
}
export interface AuditEntry {
  t: string;
  ip: string;
  method: string;
  path: string;
  detail: string;
  status?: number;
  user?: string;
  role?: string;
  sessionId?: string;
}

export const fetchMonitor = async () =>
  unwrap<{ settings: MonitorSettings; status: MonitorStatus; history?: AlertHistoryEntry[] }>(await apiFetch(`${API_BASE}/monitor`), 'Failed to load monitor');
export const runMonitorPoll = async () =>
  unwrap<{ settings: MonitorSettings; status: MonitorStatus; history?: AlertHistoryEntry[] }>(await apiFetch(`${API_BASE}/monitor/run`, { method: 'POST' }), 'Failed to run monitor poll');
export const saveMonitor = async (patch: Partial<MonitorSettings>) =>
  unwrap<MonitorSettings>(
    await apiFetch(`${API_BASE}/monitor`, { ...jsonPost(patch), method: 'PUT' }),
    'Failed to save monitor settings'
  );
const CHANNELS = `${API_BASE}/monitor/channels`;
export const fetchChannels = async () => unwrap<AlertChannel[]>(await apiFetch(CHANNELS), 'Failed to load the channels');
export const saveChannel = async (channel: object, id?: string) =>
  unwrap<AlertChannel[]>(await apiFetch(id ? `${CHANNELS}/${id}` : CHANNELS, { ...jsonPost(channel), method: id ? 'PUT' : 'POST' }), 'Failed to save the channel');
export const removeChannel = async (id: string) => unwrap<AlertChannel[]>(await apiFetch(`${CHANNELS}/${id}`, { method: 'DELETE' }), 'Failed to delete the channel');
export const testChannel = async (id: string) => unwrap<AlertChannel[]>(await apiFetch(`${CHANNELS}/${id}/test`, { method: 'POST' }), 'The test failed');
export const acknowledgeAlertApi = async (key: string) =>
  unwrap<MonitorStatus>(await apiFetch(`${API_BASE}/monitor/alerts/${encodeURIComponent(key)}/ack`, { method: 'POST' }), 'Failed to acknowledge alert');
export const clearAlertHistoryApi = async () =>
  unwrap<void>(await apiFetch(`${API_BASE}/monitor/history`, { method: 'DELETE' }), 'Failed to clear alert history');
export const fetchUptime = async () => unwrap<UptimeResult[]>(await apiFetch(`${API_BASE}/uptime`), 'Failed to load uptime');
export const runUptime = async () =>
  unwrap<UptimeResult[]>(await apiFetch(`${API_BASE}/uptime/run`, { method: 'POST' }), 'Uptime check failed');
export interface StatusPageConfig { enabled: boolean; token: string; title: string; domains: string[] }
export const fetchStatusPage = async () =>
  unwrap<StatusPageConfig>(await apiFetch(`${API_BASE}/status-page`), 'Failed to load status page');
export const saveStatusPage = async (patch: Partial<StatusPageConfig> & { rotateToken?: boolean }) =>
  unwrap<StatusPageConfig>(await apiFetch(`${API_BASE}/status-page`, { ...jsonPost(patch), method: 'PUT' }), 'Failed to save status page');
/** Checks it at once, so this can take as long as its timeout. Empty fields mean the default. */
export const saveUptimeMonitor = async (monitor: Record<keyof UptimeMonitor, string>, isNew: boolean) =>
  unwrap<UptimeResult[]>(await apiFetch(`${API_BASE}/uptime/monitors`, { ...jsonPost(monitor), method: isNew ? 'POST' : 'PUT' }), 'Failed to save the monitor');
export const removeUptimeMonitor = async (target: string) =>
  unwrap<UptimeResult[]>(await apiFetch(`${API_BASE}/uptime/monitors`, { ...jsonPost({ target }), method: 'DELETE' }), 'Failed to remove the monitor');
export const fetchUptimeHistory = async (target: string, hours: number) =>
  unwrap<UptimeSlot[]>(await apiFetch(`${API_BASE}/uptime/history?${new URLSearchParams({ target, hours: String(hours) })}`), 'Failed to load the history');
export const fetchAudit = async (limit = 300, user?: string, search?: string) => {
  const p = new URLSearchParams({ limit: String(limit) });
  if (user) p.set('user', user);
  if (search) p.set('search', search);
  return unwrap<AuditEntry[]>(await apiFetch(`${API_BASE}/audit?${p.toString()}`), 'Failed to load audit log');
};

export const exportAuditCsv = (user?: string, server?: string) => {
  const p = new URLSearchParams();
  if (user) p.set('user', user);
  if (server) p.set('server', server);
  return downloadBlob(`${API_BASE}/audit/export?${p.toString()}`, '7server-audit-log.csv');
};
