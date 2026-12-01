// Public, read-only status page: /status/<token>. Only domains an admin picked are shown,
// because the uptime list can hold internal URLs (homelab IPs) that must not leak.
import crypto from 'crypto';
import { getKv, setKv } from '../../infra/db.js';
import { badRequest } from '../../http/errors.js';
import type { UptimeResult } from './monitor.js';

export interface StatusPageConfig {
  enabled: boolean;
  token: string;
  title: string;
  domains: string[];
}

const KEY = 'status_page';
const newToken = () => crypto.randomBytes(18).toString('base64url');

let cfg: StatusPageConfig = { enabled: false, token: newToken(), title: 'Service status', domains: [], ...getKv<Partial<StatusPageConfig>>(KEY, {}) };

export const getStatusPageConfig = () => cfg;

export function updateStatusPage(input: any): StatusPageConfig {
  const title = input?.title !== undefined ? String(input.title).trim().slice(0, 80) : cfg.title;
  if (!title) throw badRequest('Title is required');
  cfg = {
    enabled: input?.enabled !== undefined ? !!input.enabled : cfg.enabled,
    // Rotating the token is how an admin revokes a link that was shared too widely.
    token: input?.rotateToken ? newToken() : cfg.token,
    title,
    domains: Array.isArray(input?.domains) ? [...new Set(input.domains.map(String))].slice(0, 100) as string[] : cfg.domains
  };
  setKv(KEY, cfg);
  return cfg;
}

export function tokenMatches(token: string): boolean {
  const a = Buffer.from(String(token));
  const b = Buffer.from(cfg.token);
  return cfg.enabled && a.length === b.length && crypto.timingSafeEqual(a, b);
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// Show the host only: paths and query strings of a custom URL can carry tokens.
const label = (domain: string) => { try { return new URL(domain).host; } catch { return domain; } };

export function renderStatusPage(title: string, rows: UptimeResult[], now = Date.now()): string {
  const up = (r: UptimeResult) => r.status !== null && r.status < 500;
  const allUp = rows.every(up);
  const items = rows.map((r) => {
    const bars = (r.recent || []).map((u) => `<i class="${u ? 'u' : 'd'}"></i>`).join('');
    const pct = r.uptime7d == null ? '–' : `${r.uptime7d}%`;
    return `<li><span class="dot ${up(r) ? 'u' : 'd'}"></span><b>${escHtml(label(r.domain))}</b><span class="bars">${bars}</span><span class="pct">${pct}</span></li>`;
  }).join('');
  const banner = rows.length === 0 ? 'No services listed yet' : allUp ? 'All systems operational' : 'Some systems are having issues';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<meta http-equiv="refresh" content="60"><title>${escHtml(title)}</title><style>
:root{--bg:#fafafa;--fg:#18181b;--mut:#71717a;--card:#fff;--bd:#e4e4e7}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b0c;--fg:#f4f4f5;--mut:#a1a1aa;--card:#151517;--bd:#27272a}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}main{max-width:720px;margin:0 auto;padding:40px 16px}
h1{font-size:22px;margin:0 0 16px}.banner{padding:14px 16px;border-radius:10px;font-weight:600;color:#fff;background:${allUp ? '#16a34a' : '#dc2626'}}
ul{list-style:none;padding:0;margin:20px 0;border:1px solid var(--bd);border-radius:10px;background:var(--card)}
li{display:flex;align-items:center;gap:10px;padding:12px 16px;border-top:1px solid var(--bd)}li:first-child{border-top:0}
b{font-weight:500;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dot{width:9px;height:9px;border-radius:50%;flex:none}
.u{background:#16a34a}.d{background:#dc2626}.bars{display:flex;gap:2px;height:18px}.bars i{width:3px;border-radius:1px;opacity:.8}
.pct{font:13px ui-monospace,monospace;color:var(--mut);width:64px;text-align:right}footer{color:var(--mut);font-size:12px}
@media (max-width:520px){.bars{display:none}}</style></head><body><main>
<h1>${escHtml(title)}</h1><div class="banner">${banner}</div><ul>${items}</ul>
<footer>Uptime over the last 7 days · updated ${new Date(now).toISOString().replace('T', ' ').slice(0, 16)} UTC · powered by 7Server</footer>
</main></body></html>`;
}
