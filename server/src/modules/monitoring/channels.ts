// Where alerts go: a list of channels, each with the servers and the severity it is for.
// Every channel sends its messages one after the other. While one waits for a retry, the later ones wait
// behind it, so "is back online" can never arrive before the "is unreachable" it belongs to.
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { getKv, setKv } from '../../infra/db.js';
import { decrypt, encrypt } from '../../infra/crypto.js';
import { errorBody, HttpError, problem } from '../../http/errors.js';
import { getAllServers } from '../servers/store.js';

export type AlertLevel = 'alert' | 'ok' | 'info';
const SEVERITIES = ['info', 'warning', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];
const TYPES = ['discord', 'telegram', 'webhook', 'email'] as const;
export type ChannelType = (typeof TYPES)[number];
const SECURITY = ['tls', 'starttls', 'none'] as const;

/** In `servers`: what belongs to no server, such as a monitor for a URL that was added by hand. */
export const NO_SERVER = '';

interface Channel {
  id: string;
  type: ChannelType;
  name: string;
  enabled: boolean;
  /** Messages below this are not sent here. */
  minSeverity: Severity;
  /** Ids of the servers it is for, NO_SERVER included; null = all, also those added later. */
  servers: string[] | null;
  /** Encrypted: the webhook URL, bot token or SMTP password. */
  secret: string;
  chatId?: string;
  host?: string;
  port?: number;
  security?: (typeof SECURITY)[number];
  username?: string;
  from?: string;
  to?: string[];
}

export interface Delivery { at: number; ok: boolean; error?: string; code?: string; vars?: Record<string, string | number> }

const CHANNELS_KEY = 'notify_channels';
const DELIVERY_KEY = 'notify_deliveries';
const SETTINGS_KEY = 'monitor_settings';
const MAX_CHANNELS = 20;

// ----------------- STORAGE ----------------- //

/** Up to v0.12.0 there was one channel per type, kept in the monitor settings. */
function fromOldSettings(): Channel[] {
  const old = getKv<Record<string, string>>(SETTINGS_KEY, {});
  const base = { enabled: true, minSeverity: 'info' as const, servers: null };
  return [
    ...(old.discordWebhook ? [{ ...base, id: randomUUID(), type: 'discord' as const, name: 'Discord', secret: old.discordWebhook }] : []),
    ...(old.telegramBotToken && old.telegramChatId ? [{ ...base, id: randomUUID(), type: 'telegram' as const, name: 'Telegram', secret: old.telegramBotToken, chatId: old.telegramChatId }] : []),
    ...(old.customWebhookUrl ? [{ ...base, id: randomUUID(), type: 'webhook' as const, name: 'Webhook', secret: old.customWebhookUrl }] : [])
  ];
}

let channels: Channel[] = [];
let deliveries: Record<string, Delivery> = {};

export function loadChannels() {
  const stored = getKv<Channel[] | null>(CHANNELS_KEY, null);
  channels = stored ?? fromOldSettings();
  if (!stored && channels.length) setKv(CHANNELS_KEY, channels); // or their ids would change with every start
  deliveries = getKv(DELIVERY_KEY, {});
}
loadChannels();

/**
 * The first channel of each type, as v0.12.0 stored it, so going back to that version keeps working.
 * Written with every change: a deleted webhook must not stay behind here.
 */
export function oldChannelFields() {
  const first = (type: ChannelType) => channels.find((c) => c.type === type && c.enabled);
  const telegram = first('telegram');
  return {
    discordWebhook: first('discord')?.secret ?? '',
    telegramBotToken: telegram?.secret ?? '',
    telegramChatId: telegram?.chatId ?? '',
    customWebhookUrl: first('webhook')?.secret ?? ''
  };
}

function save(next: Channel[]) {
  channels = next;
  setKv(CHANNELS_KEY, channels);
  setKv(SETTINGS_KEY, { ...getKv(SETTINGS_KEY, {}), ...oldChannelFields() });
}

// ----------------- READING INPUT ----------------- //

// Only real Discord webhook URLs: the server POSTs here, so an arbitrary URL would let callers make it hit any host.
export function validateWebhook(raw: unknown): string {
  const url = String(raw || '').trim();
  if (!/^https:\/\/(?:ptb\.|canary\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(url)) {
    throw problem('DISCORD_URL_INVALID');
  }
  return url;
}

export function validateCustomWebhook(raw: unknown): string {
  const url = String(raw || '').trim();
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw problem('WEBHOOK_URL_INVALID'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw problem('WEBHOOK_URL_INVALID');
  return parsed.toString();
}

const text = (v: unknown) => String(v ?? '').trim();
const oneOf = <T extends string>(list: readonly T[], v: unknown, otherwise: T): T => (list.includes(v as T) ? (v as T) : otherwise);

function address(raw: unknown): string {
  const a = text(raw);
  if (a.length > 254 || !/^[^\s@<>()[\]\\,;:"']+@[a-z0-9.-]+$/i.test(a)) throw problem('EMAIL_ADDRESS', { address: a.slice(0, 100) || '–' });
  return a;
}

function existing(ids: string[]) {
  const known = new Set([NO_SERVER, ...getAllServers().map((s) => s.id)]);
  return ids.filter((id) => known.has(id));
}

/** The type stays what it was. An empty secret keeps the stored one. */
function parse(body: any, old?: Channel): Channel {
  const type = old?.type ?? oneOf(TYPES, body?.type, 'discord');
  const input = { ...old, ...body };
  const given = text(type === 'telegram' ? body?.token : type === 'email' ? body?.password : body?.url);
  const kept = old?.secret ?? '';

  let servers: string[] | null = null;
  if (Array.isArray(input.servers)) {
    servers = existing([...new Set((input.servers as unknown[]).map(String))]);
    // Turning a channel off, for example, must also work after its last server was deleted.
    if (!servers.length && body?.servers !== undefined) throw problem('CHANNEL_SERVERS');
  }
  const base = {
    id: old?.id ?? randomUUID(),
    type,
    name: text(input.name).slice(0, 60) || { discord: 'Discord', telegram: 'Telegram', webhook: 'Webhook', email: 'Email' }[type],
    enabled: input.enabled !== false,
    minSeverity: oneOf(SEVERITIES, input.minSeverity, 'info'),
    servers
  };

  if (type === 'discord') return { ...base, secret: given || !kept ? encrypt(validateWebhook(given)) : kept };
  if (type === 'webhook') return { ...base, secret: given || !kept ? encrypt(validateCustomWebhook(given)) : kept };
  if (type === 'telegram') {
    const chatId = text(input.chatId);
    if (!chatId || !(given || kept)) throw problem('TELEGRAM_FIELDS');
    return { ...base, chatId, secret: given ? encrypt(given) : kept };
  }

  const host = text(input.host).toLowerCase();
  if (!/^[a-z0-9.:_-]{1,253}$/.test(host)) throw problem('EMAIL_HOST');
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw problem('EMAIL_PORT');
  const username = text(input.username);
  // Otherwise the stored password could be sent to a server its owner never meant it for.
  if (username && kept && !given && host !== old!.host) throw problem('EMAIL_PASSWORD_AGAIN');
  if (username && !given && !kept) throw problem('EMAIL_PASSWORD');
  const recipients: unknown[] = Array.isArray(input.to) ? input.to : text(input.to).split(/[,;\n]/);
  const to = [...new Set(recipients.map(text).filter(Boolean).map(address))];
  if (!to.length || to.length > 20) throw problem('EMAIL_TO', { max: 20 });
  return {
    ...base, host, port, username, to,
    security: oneOf(SECURITY, input.security, 'starttls'),
    from: address(input.from),
    secret: !username ? '' : given ? encrypt(given) : kept
  };
}

// ----------------- LIST ----------------- //

const urlHost = (url: string) => { try { return new URL(url).host; } catch { return ''; } };

/** Without secrets. Of a custom webhook only the host: its path is often the secret. */
export const listChannels = () => channels.map(({ secret, ...c }) => ({
  ...c,
  servers: c.servers && existing(c.servers),
  hasSecret: !!secret,
  ...(c.type === 'webhook' ? { urlHost: urlHost(decrypt(secret)) } : {}),
  delivery: deliveries[c.id] ?? null,
  waiting: queues.get(c.id)?.items.length ?? 0
}));

const find = (id: string) => {
  const c = channels.find((x) => x.id === id);
  if (!c) throw problem('CHANNEL_NOT_FOUND');
  return c;
};

export function addChannel(body: unknown) {
  if (channels.length >= MAX_CHANNELS) throw problem('CHANNEL_LIMIT', { max: MAX_CHANNELS });
  save([...channels, parse(body)]);
  return listChannels();
}

export function updateChannel(id: string, body: unknown) {
  const next = parse(body, find(id));
  save(channels.map((c) => (c.id === id ? next : c)));
  if (!next.enabled) forgetQueue(id);
  else void drain(id); // the change may be what it was waiting for
  return listChannels();
}

export function removeChannel(id: string) {
  find(id);
  forgetQueue(id);
  delete deliveries[id];
  setKv(DELIVERY_KEY, deliveries);
  save(channels.filter((c) => c.id !== id));
  return listChannels();
}

// ----------------- SENDING ----------------- //

interface Message { text: string; level: AlertLevel; severity: Severity; at: number }

const COLORS: Record<AlertLevel, number> = { alert: 0xef4444, ok: 0x22c55e, info: 0x3b82f6 };

// Escape Discord markdown so names like "my_app" or "*prod*" render literally.
export const esc = (s: string) => s.replace(/[\\*_~`|>]/g, (c) => `\\${c}`);
export const plainText = (s: string) => s.replace(/\*\*/g, '').replace(/\\(.)/g, '$1');

/** A failure that may be over later. `afterMs`: how long the other side asked to wait. */
const temporary = (err: HttpError, afterMs = 0) => Object.assign(err, { afterMs });
const isTemporary = (err: any): err is HttpError & { afterMs: number } => typeof err?.afterMs === 'number';

async function post(channel: string, url: string, init: RequestInit, reason: (body: any, status: number) => unknown): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(10000), ...init });
  } catch (err: any) {
    // fetch only says "fetch failed"; the reason (no such host, refused, timeout) is one level deeper.
    throw temporary(problem('NOTIFY_UNREACHABLE', { channel, detail: err?.cause?.code || err?.cause?.message || err?.message || String(err) }));
  }
  if (res.ok) return;
  const err = problem('NOTIFY_REFUSED', { channel, detail: String(reason(await res.json().catch(() => ({})), res.status) || `HTTP ${res.status}`) });
  throw res.status === 429 || res.status >= 500 ? temporary(err, (Number(res.headers.get('retry-after')) || 0) * 1000) : err;
}

const json = (body: unknown) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// shortcut: ntfy is recognised by hostname (ntfy.sh or ntfy.*), a self-hosted ntfy on another name gets JSON; add an explicit channel type if users ask.
export const isNtfyUrl = (url: string) => {
  try { const h = new URL(url).hostname; return h === 'ntfy.sh' || h.startsWith('ntfy.'); } catch { return false; }
};

async function sendMail(c: Channel, m: Message) {
  const plain = plainText(m.text);
  const [subject] = plain.split('\n');
  const transport = nodemailer.createTransport({
    host: c.host, port: c.port,
    secure: c.security === 'tls', requireTLS: c.security === 'starttls', ignoreTLS: c.security === 'none',
    auth: c.username ? { user: c.username, pass: decrypt(c.secret) } : undefined,
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true
  });
  try {
    const { rejected } = await transport.sendMail({
      from: { name: '7Server', address: c.from! },
      to: c.to,
      subject: subject.length > 150 ? `${subject.slice(0, 149)}…` : subject,
      text: `${plain}\n\n-- \n7Server, ${new Date(m.at).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      date: new Date(m.at)
    });
    // The others got it, so sending it again would only repeat it for them.
    if (rejected.length) throw problem('EMAIL_REFUSED', { detail: rejected.join(', ') });
  } catch (err: any) {
    if (err instanceof HttpError) throw err;
    const detail = String(err?.response || err?.message || err).slice(0, 300);
    if (err?.responseCode) {
      const refused = problem(err.code === 'EAUTH' ? 'EMAIL_LOGIN' : 'EMAIL_REFUSED', { detail });
      throw err.responseCode < 500 ? temporary(refused) : refused;
    }
    if (err?.code === 'EAUTH') throw problem('EMAIL_LOGIN', { detail });
    throw temporary(problem('EMAIL_UNREACHABLE', { detail }));
  } finally {
    transport.close();
  }
}

async function send(c: Channel, m: Message): Promise<void> {
  if (c.type === 'email') return sendMail(c, m);
  const secret = decrypt(c.secret);
  const plain = plainText(m.text);
  const timestamp = new Date(m.at).toISOString();
  if (c.type === 'discord') {
    return post('Discord', secret, json({
      username: '7Server',
      allowed_mentions: { parse: [] }, // a server/domain name must never ping @everyone
      embeds: [{ description: m.text.slice(0, 4000), color: COLORS[m.level], timestamp }]
    }), (body) => body.message);
  }
  if (c.type === 'telegram') {
    return post('Telegram', `https://api.telegram.org/bot${encodeURIComponent(secret)}/sendMessage`,
      json({ chat_id: c.chatId, text: plain.slice(0, 4000), disable_web_page_preview: true }), (body) => body.description);
  }
  // ntfy shows a JSON body verbatim, so it gets plain text plus its title/priority headers.
  // Slack ({text}) and Gotify ({message}) already read the JSON payload below.
  if (isNtfyUrl(secret)) {
    return post('ntfy', secret, {
      headers: { Title: '7Server', Priority: m.level === 'alert' ? 'high' : 'default', Tags: m.level === 'alert' ? 'rotating_light' : m.level === 'ok' ? 'white_check_mark' : 'information_source' },
      body: plain
    }, () => '');
  }
  return post('Webhook', secret, json({ service: '7Server', level: m.level, severity: m.severity, text: plain, message: plain, timestamp }), () => '');
}

// ----------------- QUEUE AND RETRIES ----------------- //

const RETRY_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
/** A message that could not be delivered for this long is given up. */
const GIVE_UP_MS = 60 * 60_000;
const MAX_WAITING = 50;

// Memory only: messages that wait for a retry are lost when 7Server stops.
interface Queue { items: Message[]; tries: number; busy: boolean; timer?: NodeJS.Timeout }
const queues = new Map<string, Queue>();

function forgetQueue(id: string) {
  clearTimeout(queues.get(id)?.timer);
  queues.delete(id);
}

function remember(id: string, err?: unknown) {
  if (!channels.some((c) => c.id === id)) return; // removed while it was sending
  const { error, code, vars } = err ? errorBody(err) as { error: string } & Partial<Delivery> : {} as Partial<Delivery>;
  deliveries[id] = err ? { at: Date.now(), ok: false, error, code, vars } : { at: Date.now(), ok: true };
  setKv(DELIVERY_KEY, deliveries);
}

function late(m: Message): Message {
  const minutes = Math.round((Date.now() - m.at) / 60000);
  return minutes ? { ...m, text: `${m.text}\n(sent ${minutes} min late)` } : m;
}

async function drain(id: string): Promise<void> {
  const q = queues.get(id);
  if (!q || q.busy) return;
  clearTimeout(q.timer);
  q.busy = true;
  try {
    while (q.items.length) {
      const c = channels.find((x) => x.id === id);
      if (!c || queues.get(id) !== q) return; // turned off or removed meanwhile
      const m = q.items[0];
      try {
        await send(c, late(m));
        q.tries = 0;
        remember(id);
      } catch (err: any) {
        remember(id, err);
        const wait = isTemporary(err) ? Math.max(RETRY_MS[Math.min(q.tries, RETRY_MS.length - 1)], err.afterMs) : null;
        if (wait !== null && Date.now() + wait - m.at <= GIVE_UP_MS) {
          q.tries++;
          q.timer = setTimeout(() => void drain(id), wait);
          q.timer.unref();
          return;
        }
        console.warn('[monitor] %s: a message was not delivered: %s', c.name, err?.message);
      }
      q.items.shift();
    }
  } finally {
    q.busy = false;
  }
}

/** What a message is about; decides which channels get it. */
export interface Route {
  /** More than one when a domain is served by several servers. None: it belongs to no server. */
  serverIds?: string[];
  /** Without one: critical for an alert, otherwise info. A recovery has the severity of what ended. */
  severity?: Severity;
}

const covers = (c: Channel, severity: Severity, serverIds: string[]) =>
  c.enabled && SEVERITIES.indexOf(severity) >= SEVERITIES.indexOf(c.minSeverity) && (c.servers === null || serverIds.some((id) => c.servers!.includes(id)));

const idsOf = (serverIds?: string[]) => (serverIds?.length ? serverIds : [NO_SERVER]);

export function notify(message: string, level: AlertLevel, { serverIds, severity = level === 'alert' ? 'critical' : 'info' }: Route = {}) {
  for (const c of channels.filter((x) => covers(x, severity, idsOf(serverIds)))) {
    let q = queues.get(c.id);
    if (!q) queues.set(c.id, q = { items: [], tries: 0, busy: false });
    if (q.items.length >= MAX_WAITING) q.items.splice(1, 1); // not the first: it may be on its way
    q.items.push({ text: message, level, severity, at: Date.now() });
    if (q.items.length === 1) void drain(c.id);
  }
}
export type Notify = typeof notify;

/** Is there a channel that hears about a serious problem on this server? */
export const hasAlertChannel = (serverId: string) => channels.some((c) => covers(c, 'critical', [serverId]));

/** Sends a test at once and reports the result, also for a channel that is turned off. */
export async function testChannel(id: string) {
  const c = find(id);
  try {
    await send(c, { text: `✅ **7Server**: ${esc(c.name)} works.`, level: 'ok', severity: 'info', at: Date.now() });
  } catch (err) {
    remember(id, err);
    throw err;
  }
  remember(id);
  void drain(id); // it works again: send what was waiting
  return listChannels();
}
