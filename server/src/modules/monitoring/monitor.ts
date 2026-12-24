// Background monitor: polls every server on the backend (no browser needed), keeps history on disk,
// checks nginx domains for HTTP/SSL health, and sends Discord alerts on state changes.
import { addUptimeChecks, deleteUptimeChecks, getKv, setKv, uptimeSummary } from '../../infra/db.js';
import { getAllServers, updateServer } from '../servers/store.js';
import { fetchServerMetrics } from '../metrics/service.js';
import { fetchNginxSites } from '../deployments/service.js';
import { checkPendingUpdates } from '../software/service.js';
import { investigate, shouldInvestigate } from './investigate.js';
import { dropAlerts, dropPending, getActiveAlerts, isActive, isPending, track, type Reading, type Rule } from './alerts.js';
import { checkHttp, checkTcp, parseMonitor, sslExpiry, type UptimeMonitor } from './uptimeCheck.js';
import { encrypt, decrypt } from '../../infra/crypto.js';
import { badRequest, conflict, notFound } from '../../http/errors.js';

export { acknowledgeAlert, getActiveAlerts } from './alerts.js';

// Settings, metric history, alert history and uptime results are single values in 7server.db (kv table).
const SETTINGS_FILE = 'monitor_settings';
const HISTORY_FILE = 'metric_history';
const ALERT_HISTORY_FILE = 'alert_history';
const UPTIME_FILE = 'uptime';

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
  /** Minutes CPU, RAM or disk must stay above its limit; 0 = alert at once. */
  alertAfterMin: number;
  thresholds: Thresholds;
  notifyEvents: NotifyEvents;
  discordWebhook: string; // stored encrypted
  telegramBotToken: string; // stored encrypted
  telegramChatId: string;
  customWebhookUrl: string; // stored encrypted
  /** Off by default: each investigation spends AI tokens and runs read-only commands over SSH. */
  aiInvestigate: boolean;
}

const DEFAULT_EVENTS: NotifyEvents = { cpu: true, mem: true, disk: true, down: true, ssl: true, http: true, updates: true };

const DEFAULTS: MonitorSettings = {
  enabled: true,
  intervalSec: 60,
  uptimeIntervalMin: 5,
  sslWarnDays: 14,
  alertAfterFailures: 2,
  alertAfterMin: 5,
  thresholds: { cpu: 90, mem: 90, disk: 90 },
  notifyEvents: { ...DEFAULT_EVENTS },
  discordWebhook: '',
  telegramBotToken: '',
  telegramChatId: '',
  customWebhookUrl: '',
  aiInvestigate: false
};

const readJSON = <T>(key: string, fallback: T): T => {
  try { return getKv<T>(key, fallback); } catch { return fallback; }
};
const writeJSON = (key: string, data: unknown) => setKv(key, data);

let settings: MonitorSettings = { ...DEFAULTS, ...readJSON(SETTINGS_FILE, {}) };
settings.thresholds = { ...DEFAULTS.thresholds, ...settings.thresholds };
settings.notifyEvents = { ...DEFAULT_EVENTS, ...(settings.notifyEvents || {}) };

// Public view never includes secrets (webhook URLs / bot token).
export function getSettings() {
  const { discordWebhook, telegramBotToken, customWebhookUrl, ...rest } = settings;
  return {
    ...rest,
    hasDiscordWebhook: !!discordWebhook,
    hasTelegramBotToken: !!telegramBotToken,
    hasCustomWebhook: !!customWebhookUrl
  };
}

const clamp = (v: unknown, min: number, max: number, def: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};

export function validateCustomWebhook(raw: unknown): string {
  const url = String(raw || '').trim();
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw badRequest('Invalid webhook URL'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw badRequest('Webhook URL must use http:// or https://');
  }
  return parsed.toString();
}

export function updateSettings(input: any) {
  const t = input?.thresholds || {};
  const ev = input?.notifyEvents || {};
  settings = {
    ...settings,
    enabled: input?.enabled !== undefined ? !!input.enabled : settings.enabled,
    aiInvestigate: input?.aiInvestigate !== undefined ? !!input.aiInvestigate : settings.aiInvestigate,
    intervalSec: clamp(input?.intervalSec, 30, 3600, settings.intervalSec),
    uptimeIntervalMin: clamp(input?.uptimeIntervalMin, 1, 1440, settings.uptimeIntervalMin),
    sslWarnDays: clamp(input?.sslWarnDays, 1, 90, settings.sslWarnDays),
    alertAfterFailures: clamp(input?.alertAfterFailures, 1, 10, settings.alertAfterFailures),
    alertAfterMin: clamp(input?.alertAfterMin, 0, 60, settings.alertAfterMin),
    thresholds: {
      cpu: clamp(t.cpu, 1, 100, settings.thresholds.cpu),
      mem: clamp(t.mem, 1, 100, settings.thresholds.mem),
      disk: clamp(t.disk, 1, 100, settings.thresholds.disk)
    },
    notifyEvents: {
      cpu: ev.cpu !== undefined ? !!ev.cpu : settings.notifyEvents.cpu,
      mem: ev.mem !== undefined ? !!ev.mem : settings.notifyEvents.mem,
      disk: ev.disk !== undefined ? !!ev.disk : settings.notifyEvents.disk,
      down: ev.down !== undefined ? !!ev.down : settings.notifyEvents.down,
      ssl: ev.ssl !== undefined ? !!ev.ssl : settings.notifyEvents.ssl,
      http: ev.http !== undefined ? !!ev.http : settings.notifyEvents.http,
      updates: ev.updates !== undefined ? !!ev.updates : settings.notifyEvents.updates
    },
    // Empty/undefined = keep; explicit null = clear.
    discordWebhook:
      input?.discordWebhook === null ? '' : input?.discordWebhook ? encrypt(validateWebhook(input.discordWebhook)) : settings.discordWebhook,
    telegramBotToken:
      input?.telegramBotToken === null ? '' : input?.telegramBotToken ? encrypt(String(input.telegramBotToken).trim()) : settings.telegramBotToken,
    telegramChatId:
      input?.telegramChatId === null ? '' : input?.telegramChatId !== undefined ? String(input.telegramChatId).trim() : settings.telegramChatId,
    customWebhookUrl:
      input?.customWebhookUrl === null ? '' : input?.customWebhookUrl ? encrypt(validateCustomWebhook(input.customWebhookUrl)) : settings.customWebhookUrl
  };
  writeJSON(SETTINGS_FILE, settings);
  if (!settings.enabled) dropAlerts(() => true); // nothing checks them any more, so they could never end
  restart();
  return getSettings();
}

// ----------------- DISCORD ----------------- //

// Only real Discord webhook URLs: the server POSTs here, so an arbitrary URL would let callers make it hit any host.
export function validateWebhook(raw: unknown): string {
  const url = String(raw || '').trim();
  if (!/^https:\/\/(?:ptb\.|canary\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url)) {
    throw badRequest('Invalid Discord webhook URL (must start with https://discord.com/api/webhooks/...)');
  }
  return url;
}

export type AlertLevel = 'alert' | 'ok' | 'info';
const COLORS: Record<AlertLevel, number> = { alert: 0xef4444, ok: 0x22c55e, info: 0x3b82f6 };

export async function sendDiscord(text: string, level: AlertLevel = 'info'): Promise<void> {
  if (!settings.discordWebhook) throw badRequest('Webhook Discord belum dikonfigurasi');
  const res = await fetch(decrypt(settings.discordWebhook), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: '7Server',
      allowed_mentions: { parse: [] }, // a server/domain name must never ping @everyone
      embeds: [{ description: text.slice(0, 4000), color: COLORS[level], timestamp: new Date().toISOString() }]
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Discord: ${(await res.json().catch(() => ({}))).message || res.status}`);
}

export async function sendTelegram(text: string): Promise<void> {
  if (!settings.telegramBotToken || !settings.telegramChatId) throw badRequest('Telegram Bot Token atau Chat ID belum dikonfigurasi');
  const token = decrypt(settings.telegramBotToken);
  const plain = text.replace(/\*\*/g, '').replace(/\\(.)/g, '$1');
  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: settings.telegramChatId,
      text: plain.slice(0, 4000),
      disable_web_page_preview: true
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Telegram: ${(await res.json().catch(() => ({}))).description || res.status}`);
}

// shortcut: ntfy is recognised by hostname (ntfy.sh or ntfy.*), a self-hosted ntfy on another name gets JSON; add an explicit channel type if users ask.
export const isNtfyUrl = (url: string) => {
  try { const h = new URL(url).hostname; return h === 'ntfy.sh' || h.startsWith('ntfy.'); } catch { return false; }
};

export async function sendCustomWebhook(text: string, level: AlertLevel = 'info'): Promise<void> {
  if (!settings.customWebhookUrl) throw badRequest('Custom Webhook URL belum dikonfigurasi');
  const plain = text.replace(/\*\*/g, '').replace(/\\(.)/g, '$1');
  const url = decrypt(settings.customWebhookUrl);
  // ntfy shows a JSON body verbatim, so it gets plain text plus its title/priority headers.
  // Slack ({text}) and Gotify ({message}) already read the JSON payload below.
  if (isNtfyUrl(url)) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Title: '7Server', Priority: level === 'alert' ? 'high' : 'default', Tags: level === 'alert' ? 'rotating_light' : level === 'ok' ? 'white_check_mark' : 'information_source' },
      body: plain,
      signal: AbortSignal.timeout(10000)
    });
    if (!res.ok) throw new Error(`ntfy HTTP ${res.status}`);
    return;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      service: '7Server',
      level,
      text: plain,
      message: plain,
      timestamp: new Date().toISOString()
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Webhook HTTP ${res.status}`);
}

export const notify = (text: string, level: AlertLevel) => {
  if (settings.discordWebhook) {
    sendDiscord(text, level).catch((e) => console.warn('[monitor] discord failed:', e.message));
  }
  if (settings.telegramBotToken && settings.telegramChatId) {
    sendTelegram(text).catch((e) => console.warn('[monitor] telegram failed:', e.message));
  }
  if (settings.customWebhookUrl) {
    sendCustomWebhook(text, level).catch((e) => console.warn('[monitor] custom webhook failed:', e.message));
  }
};

export const hasAlertChannel = () => !!(settings.discordWebhook || (settings.telegramBotToken && settings.telegramChatId) || settings.customWebhookUrl);

// Escape Discord markdown so names like "my_app" or "*prod*" render literally.
export const esc = (s: string) => s.replace(/[\\*_~`|>]/g, (c) => `\\${c}`);

// ----------------- HISTORY ----------------- //

export type HistoryPoint = { t: number; cpu: number; mem: number; disk: number };
const HISTORY_MAX = 1440; // 24h at the default 60s interval
const history: Record<string, HistoryPoint[]> = readJSON(HISTORY_FILE, {});
let historyDirty = false;

export function recordHistory(id: string, m: any) {
  const list = (history[id] ||= []);
  list.push({ t: Date.now(), cpu: m.cpuUsagePercent || 0, mem: m.memory?.usedPercent || 0, disk: m.disk?.usedPercent || 0 });
  if (list.length > HISTORY_MAX) list.splice(0, list.length - HISTORY_MAX);
  historyDirty = true;
}

export const getHistory = (id: string) => history[id] || [];

// ----------------- ALERT STATE & HISTORY ----------------- //

export interface AlertHistoryEntry {
  id: string;
  key: string;
  type: 'triggered' | 'recovered';
  message: string;
  ts: number;
}

const ALERT_HISTORY_MAX = 200;
let alertHistory: AlertHistoryEntry[] = readJSON(ALERT_HISTORY_FILE, []);
export const getAlertHistory = (limit = 60) => alertHistory.slice(0, limit);
export function clearAlertHistory() {
  alertHistory = [];
  writeJSON(ALERT_HISTORY_FILE, alertHistory);
}

function pushAlertHistory(key: string, type: 'triggered' | 'recovered', message: string) {
  alertHistory.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    key,
    type,
    message: message.replace(/\*\*/g, '').replace(/\\(.)/g, '$1'),
    ts: Date.now()
  });
  if (alertHistory.length > ALERT_HISTORY_MAX) alertHistory.length = ALERT_HISTORY_MAX;
  writeJSON(ALERT_HISTORY_FILE, alertHistory);
}

function shouldNotifyKey(key: string): boolean {
  const ev = settings.notifyEvents || DEFAULT_EVENTS;
  if (key.endsWith(':cpu')) return ev.cpu;
  if (key.endsWith(':mem')) return ev.mem;
  if (key.endsWith(':disk')) return ev.disk;
  if (key.startsWith('srv:') && key.endsWith(':down')) return ev.down;
  if (key.endsWith(':updates')) return ev.updates ?? true;
  if (key.startsWith('url:') && key.endsWith(':down')) return ev.http;
  if (key.endsWith(':ssl')) return ev.ssl;
  return true;
}

// Keys: "srv:<id>:cpu", "srv:<id>:down", "url:<domain>:down", ... Only transitions notify.
function setAlert(key: string, serverId: string, reading: Reading, message: string, recoverMessage: string, rule?: Rule, now?: number) {
  const change = track(key, reading, message, serverId || undefined, rule, now);
  if (change === 'triggered') {
    pushAlertHistory(key, 'triggered', message);
    if (shouldNotifyKey(key)) notify(`🔴 ${message}`, 'alert');
    maybeInvestigate(key, serverId, message);
  } else if (change === 'recovered') {
    pushAlertHistory(key, 'recovered', recoverMessage);
    if (shouldNotifyKey(key)) notify(`✅ ${recoverMessage}`, 'ok');
  }
}

/** Drops the alerts of servers that were deleted, silently: "back online" would be wrong. */
export function dropAlertsOfDeletedServers() {
  const ids = new Set(getAllServers().map((s) => s.id));
  dropAlerts((_key, serverId) => !!serverId && !ids.has(serverId));
}

function maybeInvestigate(key: string, serverId: string, message: string) {
  if (!serverId || !settings.aiInvestigate || !shouldNotifyKey(key) || !shouldInvestigate(key)) return;
  const plain = message.replace(/\*\*/g, '').replace(/\\(.)/g, '$1');
  investigate(key, serverId, plain)
    .then((summary) => { if (summary) notify(`🤖 **AI check** · ${message}\n${esc(summary)}`, 'info'); })
    .catch((e) => console.warn('[monitor] AI investigation failed:', e.message));
}

// Points below the limit before a metric counts as normal again, so a value around the limit is one alert, not ten.
const RECOVERY_MARGIN = 5;

export function evaluateMetrics(name: string, id: string, m: any, t: Thresholds, now = Date.now()) {
  // The connection was lost halfway, or the probe could not run: all zeros, which is not "back to normal".
  if (m.memory?.totalMB === 0 && m.disk?.totalMB === 0) return;
  const checks: [string, string, number, number][] = [
    ['cpu', 'CPU', m.cpuUsagePercent || 0, t.cpu],
    ['mem', 'RAM', m.memory?.usedPercent || 0, t.mem],
    ['disk', 'Disk', m.disk?.usedPercent || 0, t.disk]
  ];
  for (const [k, label, v, limit] of checks) {
    const normalBelow = Math.max(limit - RECOVERY_MARGIN, 1);
    const reading: Reading = v >= limit ? true : v >= normalBelow ? 'hold' : false;
    const note = reading === true ? `limit ${limit}%` : `limit ${limit}%, normal below ${normalBelow}%`;
    setAlert(`srv:${id}:${k}`, id, reading, `**${esc(name)}**: ${label} at ${v}% (${note})`, `**${esc(name)}**: ${label} back to normal (${v}%)`,
      { minutes: settings.alertAfterMin }, now);
  }
}

// ----------------- SERVER POLLING ----------------- //

let metricsRunning = false;
export let lastMetricsRun: number | null = null;

async function pollServers() {
  if (metricsRunning) return; // never overlap: a slow SSH host must not stack ticks
  metricsRunning = true;
  const now = Date.now();
  try {
    dropAlertsOfDeletedServers();
    const servers = getAllServers(true);
    await Promise.all(servers.map(async (s) => {
      try {
        const m = await fetchServerMetrics(s);
        if (!updateServer(s.id, { status: 'online', lastChecked: new Date().toISOString(), metrics: m })) return; // deleted meanwhile
        recordHistory(s.id, m);
        setAlert(`srv:${s.id}:down`, s.id, false, '', `**${esc(s.name)}** (${s.host}) is back online`);
        evaluateMetrics(s.name, s.id, m, settings.thresholds, now);
      } catch (e: any) {
        if (!updateServer(s.id, { status: 'offline', lastChecked: new Date().toISOString() })) return;
        const down = `srv:${s.id}:down`;
        setAlert(down, s.id, true, `**${esc(s.name)}** (${s.host}) is unreachable: ${esc(e.message)}`, '', { failures: settings.alertAfterFailures }, now);
        // Time offline is not time above a limit. One missed poll is ignored: a busy server is slow to answer.
        if (isActive(down)) dropPending((key) => key.startsWith(`srv:${s.id}:`));
      }
    }));
    lastMetricsRun = Date.now();
    if (historyDirty) { writeJSON(HISTORY_FILE, history); historyDirty = false; }
  } finally {
    metricsRunning = false;
  }
}

// ----------------- UPTIME / SSL ----------------- //

export interface UptimeResult {
  /** Missing in results from before v0.9.0. */
  up?: boolean;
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
  /** Added by hand on the Uptime page, not found in an nginx config. */
  custom?: boolean;
  /** Its settings, when it was added by hand. */
  monitor?: UptimeMonitor;
  /** Share of checks that were up, 0-100; null when there are no checks in that window. */
  uptime24h?: number | null;
  uptime7d?: number | null;
  /** Last checks, oldest first: 1 = up, 0 = down. */
  recent?: number[];
}

let uptime: UptimeResult[] = readJSON(UPTIME_FILE, []);

export const isUp = (r: Pick<UptimeResult, 'status' | 'up'>) => r.up ?? (r.status !== null && r.status < 500);

function recordUptime(results: UptimeResult[]) {
  // A stale nginx domain without DNS is not an outage; don't let it drag the percentage down.
  addUptimeChecks(results.filter((r) => r.custom || r.error !== 'ENOTFOUND').map((r) => ({ target: r.domain, t: r.checkedAt, up: isUp(r), ms: r.ms })));
}

export const getUptime = (): UptimeResult[] => uptime.map((r) => ({ ...r, up: isUp(r), monitor: monitorOf(r), ...uptimeSummary(r.domain) }));

// ----------------- MONITORS ADDED BY HAND ----------------- //

const MONITORS_FILE = 'uptime_monitors';
const MAX_MONITORS = 50;
// Up to v0.8.0 only URLs were stored. That list stays, for a return to the older version.
let monitors: UptimeMonitor[] = readJSON<UptimeMonitor[] | null>(MONITORS_FILE, null)
  ?? readJSON<string[]>('uptime_custom_urls', []).map((target) => ({ type: 'http', target }));

const monitorOf = (r: UptimeResult) => (r.custom ? monitors.find((m) => m.target === r.domain) : undefined);

/** Checks that are running, by target. */
const busy = new Map<string, Promise<void>>();
/** When the last regular check of a monitor began. */
const lastRound = new Map<string, number>(uptime.filter((r) => r.custom).map((r) => [r.domain, r.checkedAt]));
const intervalOf = (m?: UptimeMonitor) => (m?.intervalMin ?? settings.uptimeIntervalMin) * 60000;

async function checkMonitor(m: UptimeMonitor): Promise<UptimeResult> {
  const u = new URL(m.target);
  const [r, expires] = await Promise.all([
    m.type === 'tcp' ? checkTcp(m.target, m.timeoutSec) : checkHttp(m.target, m),
    u.protocol === 'https:' ? sslExpiry(u.hostname, Number(u.port) || 443) : null
  ]);
  return {
    ...r, serverId: '', serverName: '', domain: m.target, url: m.target, custom: true, monitor: m,
    sslExpires: expires?.toISOString() || null,
    sslDaysLeft: expires ? Math.floor((expires.getTime() - Date.now()) / 86400000) : null,
    checkedAt: Date.now()
  };
}

/** Domains first, then the monitors in the order they were added. */
function storeMonitorResults(fresh: UptimeResult[]) {
  const all = new Map(uptime.filter((r) => r.custom).map((r) => [r.domain, r]));
  for (const r of fresh) all.set(r.domain, r);
  uptime = [...uptime.filter((r) => !r.custom), ...monitors.flatMap((m) => all.get(m.target) ?? [])];
  writeJSON(UPTIME_FILE, uptime);
}

/** A regular check: it counts for the uptime percentage. */
async function checkRound(m: UptimeMonitor) {
  lastRound.set(m.target, Date.now());
  const r = await checkMonitor(m);
  // Edited or removed while it was checked: the result says nothing about the new settings.
  if (!monitors.includes(m)) return;
  applyUptimeAlerts([r]);
  recordUptime([r]);
  storeMonitorResults([r]);
  lastUptimeRun = Date.now();
  scheduleRecheck();
}

/** Each on its own, so a slow one does not hold up the others. One that is already running is waited for. */
async function checkMonitors(list: UptimeMonitor[]) {
  for (const { target } of list) {
    if (busy.has(target)) continue;
    const run: Promise<void> = checkRound(monitors.find((m) => m.target === target)!).finally(() => {
      if (busy.get(target) === run) busy.delete(target);
    });
    busy.set(target, run);
  }
  await Promise.all(list.map((m) => busy.get(m.target)));
}

const DUE_TICK_MS = 15000;
// Half a tick early rather than a whole one late: otherwise "every minute" slowly drifts.
export const dueMonitors = (now = Date.now()) => monitors.filter((m) => now - (lastRound.get(m.target) ?? 0) >= intervalOf(m) - DUE_TICK_MS / 2);

export async function saveMonitor(body: unknown, isNew: boolean): Promise<UptimeResult[]> {
  const m = parseMonitor(body);
  const old = monitors.find((x) => x.target === m.target);
  if (isNew && old) throw conflict('This address is already monitored');
  if (!isNew && !old) throw notFound('This monitor no longer exists');
  if (isNew && monitors.length >= MAX_MONITORS) throw badRequest(`At most ${MAX_MONITORS} monitors`);
  monitors = old ? monitors.map((x) => (x === old ? m : x)) : [...monitors, m];
  writeJSON(MONITORS_FILE, monitors);
  busy.delete(m.target); // a check with the old settings may still run; its result is dropped
  await checkMonitors([m]);
  return getUptime();
}

export function removeMonitor(target: string): UptimeResult[] {
  monitors = monitors.filter((m) => m.target !== target);
  writeJSON(MONITORS_FILE, monitors);
  lastRound.delete(target);
  storeMonitorResults([]);
  deleteUptimeChecks(target);
  // Drop silently: a "back up" notification for something the user just removed would be noise.
  dropAlerts((key) => urlOfKey(key) === target);
  return getUptime();
}

const IP_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

// Real public hostnames only; drop "_", IPs, localhost and the www. twin of a listed domain.
export function pickDomains(all: string[]): string[] {
  const set = new Set(all.map((d) => d.trim().toLowerCase()).filter((d) => d && d !== '_' && d !== 'localhost' && !IP_RE.test(d) && d.includes('.') && !d.includes('*')));
  return [...set].filter((d) => !(d.startsWith('www.') && set.has(d.slice(4)))).sort();
}

/** "url:<domain or URL>:<kind>" -> the domain or URL; null for other keys. */
const urlOfKey = (key: string) => (key.startsWith('url:') ? key.slice(4, key.lastIndexOf(':')) : null);

/** One round of checks. A domain that is in the nginx config of two servers counts once. */
export function applyUptimeAlerts(results: UptimeResult[]) {
  const byDomain = new Map<string, UptimeResult>();
  for (const r of results) if (!byDomain.has(r.domain)) byDomain.set(r.domain, r);
  for (const r of byDomain.values()) {
    // ENOTFOUND on an nginx domain = a stale config, not an outage: shown, never alerted.
    // A URL the user typed in has no such excuse, so it alerts.
    if (!r.custom && r.error === 'ENOTFOUND') {
      dropAlerts((key) => urlOfKey(key) === r.domain);
      continue;
    }
    const where = r.serverName ? ` on ${esc(r.serverName)}` : '';
    const label = esc(r.monitor?.name ? `${r.monitor.name} (${r.domain})` : r.domain);
    const why = [r.status, r.error && esc(r.error)].filter(Boolean).join(', ') || 'no response';
    setAlert(`url:${r.domain}:down`, r.serverId, !isUp(r), `${label} DOWN (${why})${where}`, `${label} is back up (${r.status ?? `${r.ms} ms`})`,
      { failures: settings.alertAfterFailures });
    if (r.sslDaysLeft === null || r.sslDaysLeft === undefined) {
      // Not read this time, so nothing is known about it, unless the site now works without HTTPS.
      if (isUp(r) && r.url.startsWith('http:')) dropAlerts((key) => key === `url:${r.domain}:ssl`);
      continue;
    }
    setAlert(`url:${r.domain}:ssl`, r.serverId, r.sslDaysLeft < settings.sslWarnDays, `SSL ${esc(r.domain)} expires in ${r.sslDaysLeft} days`, `SSL ${esc(r.domain)} renewed (${r.sslDaysLeft} days left)`);
  }
}

async function checkDomain(serverId: string, serverName: string, domain: string): Promise<UptimeResult> {
  const [expires, https] = await Promise.all([sslExpiry(domain), checkHttp(`https://${domain}`)]);
  // Sites without TLS: fall back to plain http.
  const r = https.status === null ? { ...(await checkHttp(`http://${domain}`)), url: `http://${domain}` } : { ...https, url: `https://${domain}` };
  const daysLeft = expires ? Math.floor((expires.getTime() - Date.now()) / 86400000) : null;
  return {
    ...r, serverId, serverName, domain,
    sslExpires: expires?.toISOString() || null, sslDaysLeft: daysLeft, checkedAt: Date.now()
  };
}

// A site that just failed is checked again after a minute, so a real outage is not reported a whole
// interval (up to a day) later. Not part of the uptime percentage: that has one entry per interval.
const RECHECK_MS = 60000;
let recheckTimer: NodeJS.Timeout | null = null;
const awaitsRecheck = (r: UptimeResult) => intervalOf(monitorOf(r)) > RECHECK_MS && isPending(`url:${r.domain}:down`);

function scheduleRecheck() {
  if (!settings.enabled || !uptime.some(awaitsRecheck)) {
    if (recheckTimer) clearTimeout(recheckTimer);
    recheckTimer = null;
    return;
  }
  // Not started again: monitors finish all the time, which would put it off forever.
  if (recheckTimer) return;
  recheckTimer = setTimeout(() => {
    recheckTimer = null;
    recheckFailed().catch((e) => console.warn('[monitor] recheck failed:', e.message));
  }, RECHECK_MS);
}

async function recheckFailed() {
  // Not what failed only seconds ago (the next recheck takes it), or what a regular round is checking now.
  const waiting = uptime.filter((r) => awaitsRecheck(r) && Date.now() - r.checkedAt >= RECHECK_MS / 2 && !(r.custom ? busy.has(r.domain) : uptimeInFlight));
  const fresh = await Promise.all(waiting.map((r) => {
    const m = monitorOf(r);
    return m ? checkMonitor(m) : checkDomain(r.serverId, r.serverName, r.domain);
  }));
  // Removed, edited, or settled by a regular round, while this one was running.
  const wanted = fresh.filter((r) => awaitsRecheck(r) && (!r.monitor || monitors.includes(r.monitor)));
  applyUptimeAlerts(wanted);
  uptime = uptime.map((r) => wanted.find((w) => w.domain === r.domain && w.serverId === r.serverId) ?? r);
  writeJSON(UPTIME_FILE, uptime);
  scheduleRecheck();
}

let uptimeRunning = false;
let uptimeInFlight: Promise<void> | null = null;
export let lastUptimeRun: number | null = null;

// Concurrent callers (timer + "Check now") share one run instead of getting stale results.
function checkDomains(): Promise<void> {
  return (uptimeInFlight ||= doUptimeChecks().finally(() => { uptimeInFlight = null; }));
}

/** Everything, whether it is due or not. */
export async function runUptimeChecks(): Promise<void> {
  await Promise.all([checkDomains(), checkMonitors(monitors)]);
}

async function doUptimeChecks() {
  uptimeRunning = true;
  try {
    let results: UptimeResult[] = [];
    const unread = new Set<string>(); // servers whose nginx config could not be read: their domains may still exist
    for (const s of getAllServers(true)) {
      let domains: string[] = [];
      try {
        const { sites, configTest } = await fetchNginxSites(s);
        if (!configTest) throw new Error('no output'); // the connection was lost halfway: not an empty list
        domains = pickDomains(sites.filter((x) => x.enabled !== false).flatMap((x) => x.domains || []));
      } catch {
        unread.add(s.id);
        continue; // server down is already reported by the metrics poller
      }
      results.push(...await Promise.all(domains.map((domain) => checkDomain(s.id, s.name, domain))));
    }
    // A round can take a while: leave out what was removed in the meantime.
    const serverIds = new Set(getAllServers().map((s) => s.id));
    results = results.filter((r) => serverIds.has(r.serverId));
    applyUptimeAlerts(results);
    dropAlertsOfDeletedServers();
    const known = new Set([...results.map((r) => r.domain), ...monitors.map((m) => m.target)]);
    dropAlerts((key, serverId) => {
      const url = urlOfKey(key);
      return url !== null && !known.has(url) && !(serverId && unread.has(serverId));
    });
    // shortcut: history of a domain removed from nginx is kept (capped per domain), not pruned; pruning here would also wipe domains of a server that is briefly unreachable.
    recordUptime(results);
    uptime = [...results, ...uptime.filter((r) => r.custom)];
    lastUptimeRun = Date.now();
    writeJSON(UPTIME_FILE, uptime);
    scheduleRecheck();
  } finally {
    uptimeRunning = false;
  }
}

// ----------------- OS UPDATES ----------------- //

const UPDATES_INTERVAL_MS = 6 * 3600000;
let updatesInFlight: Promise<void> | null = null;

export function runUpdateChecks(): Promise<void> {
  return (updatesInFlight ||= (async () => {
    await Promise.all(getAllServers(true).map(async (s) => {
      try {
        const u = await checkPendingUpdates(s);
        if (!updateServer(s.id, { updates: u })) return;
        const sec = u?.security ?? 0;
        setAlert(`srv:${s.id}:updates`, s.id, sec > 0, `**${esc(s.name)}** has ${sec} pending security update${sec === 1 ? '' : 's'}`, `**${esc(s.name)}** security updates installed`);
      } catch {
        // unreachable server: the metrics poller already alerts on that
      }
    }));
  })().finally(() => { updatesInFlight = null; }));
}

// ----------------- SCHEDULER ----------------- //

let timers: NodeJS.Timeout[] = [];

function restart() {
  timers.forEach(clearInterval);
  timers = [];
  if (!settings.enabled) return;
  timers.push(setInterval(pollServers, settings.intervalSec * 1000));
  timers.push(setInterval(checkDomains, settings.uptimeIntervalMin * 60000));
  timers.push(setInterval(() => { checkMonitors(dueMonitors()).catch((e) => console.warn('[monitor] uptime check failed:', e.message)); }, DUE_TICK_MS));
  timers.push(setInterval(runUpdateChecks, UPDATES_INTERVAL_MS));
}

export async function runMetricsPollNow(): Promise<void> {
  await pollServers();
}

export function startMonitor() {
  restart();
  if (settings.enabled) {
    setTimeout(pollServers, 3000);
    setTimeout(checkDomains, 15000);
    setTimeout(runUpdateChecks, 60000);
  }
}

export const getStatus = () => ({ lastMetricsRun, lastUptimeRun, metricsRunning, uptimeRunning: uptimeRunning || busy.size > 0, activeAlerts: getActiveAlerts() });
