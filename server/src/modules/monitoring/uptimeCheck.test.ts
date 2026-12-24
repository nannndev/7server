// Run: npx tsx src/modules/monitoring/uptimeCheck.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-uptime-'));
process.env.VPSHUB_DATA_DIR = dir;
const NOW = Date.now();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// ---- A small site to check
let mode: 'ok' | 'other' | 'slow' = 'ok';
const site = http.createServer((req, res) => {
  const url = req.url!;
  if (url === '/missing') { res.statusCode = 404; return res.end('not found'); }
  if (url === '/error') { res.statusCode = 503; return res.end('down'); }
  if (url === '/moved') { res.writeHead(301, { location: '/' }); return res.end(); }
  if (url === '/slow' || mode === 'slow') return void setTimeout(() => res.end('Welcome'), 1500);
  if (url === '/split') { res.write('x'.repeat(5000) + 'Wel'); return void setTimeout(() => res.end('come'), 50); }
  if (url === '/endless') { const t = setInterval(() => res.write('y'.repeat(100_000)), 1); return void res.on('close', () => clearInterval(t)); }
  res.end(mode === 'ok' ? '<h1>Welcome</h1>' : '<h1>Database error</h1>');
});
await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
const port = (site.address() as AddressInfo).port;
const at = (p: string) => `http://127.0.0.1:${port}${p}`;
const freed = await new Promise<number>((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)); }); });

// ---- A database of v0.8.0 or older: a list of URLs, and all checks in one JSON value
const old = new DatabaseSync(path.join(dir, '7server.db'));
old.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, data TEXT NOT NULL)');
const put = old.prepare('INSERT INTO kv (key, data) VALUES (?, ?)');
put.run('uptime_custom_urls', JSON.stringify([at('/')]));
put.run('uptime', JSON.stringify([{ serverId: '', serverName: '', domain: at('/'), url: at('/'), status: 200, ms: 5, checkedAt: NOW - MIN, custom: true }]));
put.run('uptime_history', JSON.stringify({ [at('/')]: [[NOW - 2 * DAY, 0], [NOW - 3000, 1], [NOW - 2000, 1], [NOW - 1000, 0], [NOW, 1]] }));
put.run('monitor_settings', JSON.stringify({ enabled: false, alertAfterFailures: 1, uptimeIntervalMin: 10 }));
old.close();

const { checkHttp, checkTcp, normalizeTarget, parseMonitor } = await import('./uptimeCheck.js');
const db = await import('../../infra/db.js');
const mon = await import('./monitor.js');
const { renderStatusPage } = await import('./statusPage.js');

{
  const [r] = mon.getUptime();
  assert.deepEqual([r.up, r.uptime24h, r.uptime7d, r.recent], [true, 75, 60, [0, 1, 1, 0, 1]]);
  assert.deepEqual(r.monitor, { type: 'http', target: at('/') }, 'the old URL became a monitor');
  assert.equal(db.getKv('uptime_history', null), null, 'moved, not copied');
  db.__closeDb();
  assert.equal(mon.getUptime()[0].uptime7d, 60, 'and only once');
}

// ---- Addresses
assert.equal(normalizeTarget('http', ' https://Example.com/health#x '), 'https://example.com/health');
assert.equal(normalizeTarget('http', 'http://192.168.1.10:8080/'), 'http://192.168.1.10:8080/'); // homelab addresses allowed
for (const bad of ['', 'example.com', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@example.com', 'https://' + 'a'.repeat(2050) + '.com', 'tcp://a:1']) {
  assert.throws(() => normalizeTarget('http', bad), bad.slice(0, 40));
}
assert.equal(normalizeTarget('tcp', ' DB.example.com:05432 '), 'tcp://db.example.com:5432');
assert.equal(normalizeTarget('tcp', 'tcp://10.0.0.5:22'), 'tcp://10.0.0.5:22');
assert.equal(normalizeTarget('tcp', '[::1]:6379'), 'tcp://[::1]:6379');
for (const bad of ['', 'db.example.com', 'db:0', 'db:65536', 'db:5432/x', 'user@db:5432', 'https://db:443', '-x:1', 'a b:1']) {
  assert.throws(() => normalizeTarget('tcp', bad), bad);
}

// ---- Settings of a monitor
assert.deepEqual(parseMonitor({ target: 'https://a.example.com', name: ' Shop ', expectedStatus: '200, 3XX', keyword: ' Hi ', timeoutSec: 5, intervalMin: '1' }),
  { type: 'http', target: 'https://a.example.com/', name: 'Shop', timeoutSec: 5, intervalMin: 1, expectedStatus: '200,3xx', keyword: 'Hi' });
assert.deepEqual(parseMonitor({ type: 'tcp', target: 'db:1', expectedStatus: '200', keyword: 'x', timeoutSec: null, intervalMin: '' }), { type: 'tcp', target: 'tcp://db:1' });
for (const bad of [{ expectedStatus: 'ok' }, { expectedStatus: '99' }, { keyword: 'x'.repeat(201) }, { timeoutSec: 0 }, { timeoutSec: 61 }, { intervalMin: 1.5 }, { intervalMin: 1441 }]) {
  assert.throws(() => parseMonitor({ target: 'https://a.example.com', ...bad }), JSON.stringify(bad));
}

// ---- HTTP: without settings only 5xx is down, as before
const http_ = async (p: string, m = {}) => { const r = await checkHttp(at(p), m); return [r.up, r.status, r.error]; };
assert.deepEqual(await http_('/'), [true, 200, undefined]);
assert.deepEqual(await http_('/missing'), [true, 404, undefined]);
assert.deepEqual(await http_('/error'), [false, 503, undefined]);
assert.deepEqual(await http_('/missing', { expectedStatus: '2xx' }), [false, 404, 'expected 2xx']);
assert.deepEqual(await http_('/missing', { expectedStatus: '404' }), [true, 404, undefined]);
assert.deepEqual(await http_('/moved', { expectedStatus: '200' }), [true, 200, undefined], 'followed');
assert.deepEqual(await http_('/moved', { expectedStatus: '301' }), [true, 301, undefined], 'not followed');
assert.deepEqual(await http_('/moved', { expectedStatus: '200-399', keyword: 'Welcome' }), [true, 200, undefined]);
assert.deepEqual(await http_('/', { keyword: 'Welcome' }), [true, 200, undefined]);
assert.deepEqual(await http_('/', { keyword: 'Checkout' }), [false, 200, '"Checkout" is not on the page']);
assert.deepEqual(await http_('/split', { keyword: 'Welcome' }), [true, 200, undefined], 'keyword cut in two');
assert.deepEqual(await http_('/endless', { keyword: 'Welcome' }), [false, 200, '"Welcome" is not on the page'], 'gives up after 1 MB');
assert.deepEqual(await http_('/slow', { timeoutSec: 1 }), [false, null, 'TimeoutError']);
assert.deepEqual((await checkHttp(`http://127.0.0.1:${freed}/`)).error, 'ECONNREFUSED');

// ---- TCP
{
  const open = await checkTcp(`tcp://127.0.0.1:${port}`);
  assert.equal(open.up, true);
  assert.equal(typeof open.ms, 'number');
  assert.deepEqual(await checkTcp(`tcp://127.0.0.1:${freed}`), { up: false, status: null, ms: null, error: 'ECONNREFUSED' });
}

// ---- Monitors: a 200 without the keyword and a closed port are alerts
const active = () => mon.getActiveAlerts().map((a) => a.message);
{
  const target = at('/');
  await assert.rejects(mon.saveMonitor({ target }, true), /already monitored/);
  await assert.rejects(mon.saveMonitor({ target: at('/new') }, false), /no longer exists/);
  mode = 'other';
  await mon.saveMonitor({ target, name: 'Shop', keyword: 'Welcome', intervalMin: 1 }, false);
  assert.match(active().join(), /Shop.*DOWN \(200, "Welcome" is not on the page\)/);
  mode = 'ok';
  await mon.runUptimeChecks();
  assert.deepEqual(active(), []);

  const rows = await mon.saveMonitor({ type: 'tcp', target: `127.0.0.1:${freed}`, name: 'Postgres' }, true);
  assert.deepEqual(rows.map((r) => [r.domain, r.up]), [[target, true], [`tcp://127.0.0.1:${freed}`, false]]);
  assert.match(active().join(), /Postgres.*DOWN \(ECONNREFUSED\)/);

  // The public page shows the name, and "up" of the monitor, not the status code.
  const page = renderStatusPage('x', rows, 0);
  assert.match(page, />Postgres</);
  assert.match(page, /Some systems are having issues/);
  assert.doesNotMatch(page, /Welcome|ECONNREFUSED/);

  // Each has its own interval; without one it is the 10 minutes from the settings.
  const due = (min: number) => mon.dueMonitors(Date.now() + min * MIN).map((m) => m.name);
  assert.deepEqual(due(0), []);
  assert.deepEqual(due(1), ['Shop']);
  assert.deepEqual(due(10), ['Shop', 'Postgres']);

  // Edited while the old settings are being checked: the old result does not count.
  mode = 'slow';
  const oldRun = mon.runUptimeChecks();
  mode = 'ok';
  await mon.saveMonitor({ target, name: 'Shop', keyword: 'Checkout' }, false);
  await oldRun;
  assert.equal(mon.getUptime()[0].error, '"Checkout" is not on the page');

  assert.deepEqual(mon.removeMonitor(`tcp://127.0.0.1:${freed}`).map((r) => r.domain), [target]);
  assert.deepEqual(active().filter((m) => m.includes('Postgres')), []);
  assert.deepEqual(db.uptimeHistory(`tcp://127.0.0.1:${freed}`, 24), []);
}

// ---- History: averages per slot; a failed check has no response time; 7 days are kept
{
  const slot = DAY / 96, t0 = Math.floor(NOW / slot) * slot - 2 * slot;
  const row = (t: number, up: boolean, ms: number | null) => ({ target: 'h', t, up, ms });
  db.addUptimeChecks([row(NOW - 8 * DAY, true, 1), row(t0 + 1, true, 100), row(t0 + 2, true, 201), row(t0 + 3, false, null), row(t0 + slot, false, 9)]);
  db.addUptimeChecks([row(t0 + slot + 1, false, null)]);
  assert.deepEqual(db.uptimeHistory('h', 24, NOW), [{ t: t0, ms: 151, down: 1, checks: 3 }, { t: t0 + slot, ms: null, down: 2, checks: 2 }]);
  assert.equal(db.uptimeHistory('h', 9999, NOW).reduce((n, r) => n + r.checks, 0), 5, 'the check of 8 days ago is gone');
  assert.deepEqual(db.uptimeSummary('nothing'), { uptime24h: null, uptime7d: null, recent: [] });
}

site.closeAllConnections();
site.close();
db.__closeDb();
fs.rmSync(dir, { recursive: true, force: true });
console.log('uptime check tests ok');
