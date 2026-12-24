// Uptime monitors that were added by hand: what they check, and the check itself.
import net from 'node:net';
import tls from 'node:tls';
import { badRequest } from '../../http/errors.js';
import { parseStatusRanges } from '../deployments/health.js';

export interface UptimeMonitor {
  type: 'http' | 'tcp';
  /** The URL, or tcp://host:port. Also its id: history, alerts and the status page refer to it. */
  target: string;
  name?: string;
  /** e.g. "200,301-302"; missing: everything below 500 */
  expectedStatus?: string;
  /** Text the page must contain. */
  keyword?: string;
  timeoutSec?: number;
  /** Missing: the interval from the settings. */
  intervalMin?: number;
}

export interface CheckResult {
  up: boolean;
  status: number | null;
  ms: number | null;
  /** Why it is down, for alerts and the dashboard. */
  error?: string;
}

const DEFAULT_TIMEOUT_SEC = 10;
/** Enough for a page; a download is not read to the end. */
const MAX_BODY = 1024 * 1024;

// Admin-only input: internal addresses are allowed on purpose (homelab services), so no SSRF blocklist.
export function normalizeTarget(type: UptimeMonitor['type'], raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (s.length > 2048) throw badRequest('The address is too long');
  if (type === 'tcp') {
    const m = /^(?:tcp:\/\/)?([a-z0-9]([\w.-]*[a-z0-9])?|\[[0-9a-f:.]+\]):(\d{1,5})$/i.exec(s);
    if (!m || Number(m[3]) < 1 || Number(m[3]) > 65535) throw badRequest('Enter a host and a port, such as db.example.com:5432');
    return `tcp://${m[1].toLowerCase()}:${Number(m[3])}`;
  }
  let u: URL;
  try { u = new URL(s); } catch { throw badRequest('Invalid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw badRequest('URL must use http:// or https://');
  if (u.username || u.password) throw badRequest('URL must not contain a username or password');
  u.hash = '';
  return u.toString();
}

function wholeNumber(value: unknown, min: number, max: number, what: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${what} must be between ${min} and ${max}`);
  return n;
}

export function parseMonitor(body: any): UptimeMonitor {
  const type = body?.type === 'tcp' ? 'tcp' : 'http';
  const name = String(body?.name ?? '').trim().slice(0, 80);
  const timeoutSec = wholeNumber(body?.timeoutSec, 1, 60, 'The timeout in seconds');
  const intervalMin = wholeNumber(body?.intervalMin, 1, 1440, 'The interval in minutes');
  const monitor: UptimeMonitor = {
    type, target: normalizeTarget(type, body?.target),
    ...(name ? { name } : {}), ...(timeoutSec ? { timeoutSec } : {}), ...(intervalMin ? { intervalMin } : {})
  };
  if (type === 'tcp') return monitor;
  const expectedStatus = String(body?.expectedStatus ?? '').toLowerCase().replace(/\s+/g, '');
  if (expectedStatus && !parseStatusRanges(expectedStatus)) throw badRequest('Invalid expected status (use e.g. 200, 2xx or 200-399, separated by commas)');
  const keyword = String(body?.keyword ?? '').trim();
  if (keyword.length > 200) throw badRequest('The keyword can have at most 200 characters');
  return { ...monitor, ...(expectedStatus ? { expectedStatus } : {}), ...(keyword ? { keyword } : {}) };
}

async function bodyContains(res: Response, keyword: string): Promise<boolean> {
  const text = new TextDecoder();
  let seen = '', size = 0;
  for await (const part of res.body ?? []) {
    seen += text.decode(part, { stream: true });
    if (seen.includes(keyword)) return true;
    if ((size += part.length) >= MAX_BODY) break;
    seen = seen.slice(-keyword.length); // the text may be cut in two
  }
  return false;
}

export async function checkHttp(url: string, m: Pick<UptimeMonitor, 'expectedStatus' | 'keyword' | 'timeoutSec'> = {}): Promise<CheckResult> {
  const start = Date.now();
  const expected = m.expectedStatus ? parseStatusRanges(m.expectedStatus) : null;
  try {
    const res = await fetch(url, {
      // A redirect that is expected must be seen, not followed; a keyword needs the page behind it.
      redirect: !m.keyword && expected?.some(([from, to]) => from < 400 && to >= 300) ? 'manual' : 'follow',
      signal: AbortSignal.timeout((m.timeoutSec ?? DEFAULT_TIMEOUT_SEC) * 1000),
      headers: { 'User-Agent': '7Server-Uptime/1.0' }
    });
    const answer = { status: res.status, ms: Date.now() - start };
    const statusOk = expected ? expected.some(([from, to]) => res.status >= from && res.status <= to) : res.status < 500;
    if (!statusOk || !m.keyword) {
      await res.body?.cancel();
      return { ...answer, up: statusOk, ...(!statusOk && m.expectedStatus ? { error: `expected ${m.expectedStatus}` } : {}) };
    }
    return await bodyContains(res, m.keyword) ? { ...answer, up: true } : { ...answer, up: false, error: `"${m.keyword}" is not on the page` };
  } catch (e: any) {
    return { up: false, status: null, ms: null, error: e.cause?.code || e.name || e.message };
  }
}

export function checkTcp(target: string, timeoutSec = DEFAULT_TIMEOUT_SEC): Promise<CheckResult> {
  const { hostname, port } = new URL(target);
  const start = Date.now();
  return new Promise((resolve) => {
    const sock = net.connect({ host: hostname.replace(/^\[|\]$/g, ''), port: Number(port) });
    const end = (up: boolean, error?: string) => {
      clearTimeout(timer);
      sock.destroy();
      resolve({ up, status: null, ms: up ? Date.now() - start : null, ...(error ? { error } : {}) });
    };
    // Covers the DNS lookup too, unlike the timeout of the socket.
    const timer = setTimeout(() => end(false, 'TimeoutError'), timeoutSec * 1000);
    sock.on('connect', () => end(true));
    sock.on('error', (e: NodeJS.ErrnoException) => end(false, e.code || e.message));
  });
}

export function sslExpiry(host: string, port = 443): Promise<Date | null> {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: 8000 }, () => {
      const cert = sock.getPeerCertificate();
      sock.end();
      resolve(cert?.valid_to ? new Date(cert.valid_to) : null);
    });
    sock.on('error', () => resolve(null));
    sock.on('timeout', () => { sock.destroy(); resolve(null); });
  });
}
