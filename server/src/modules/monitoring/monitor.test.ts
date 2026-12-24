// Run: npx tsx src/monitor.test.ts
import assert from 'node:assert/strict';
import {
  acknowledgeAlert,
  clearAlertHistory,
  evaluateMetrics,
  getActiveAlerts,
  getAlertHistory,
  applyUptimeAlerts,
  getSettings,
  runMetricsPollNow,
  updateSettings,
  pickDomains,
  normalizeUptimeUrl,
  isNtfyUrl,
  uptimePercent,
  isUp,
  validateCustomWebhook,
  validateWebhook,
  esc
} from './monitor.js';
import { loadAlerts } from './alerts.js';
import { createServer, deleteServer } from '../servers/store.js';
import { auditSummary } from '../../infra/audit.js';

// Every alert channel goes through fetch: collect what would be sent.
const sent: string[] = [];
globalThis.fetch = (async (_url: any, init: any) => { sent.push(JSON.parse(init.body).text); return new Response('{}'); }) as typeof fetch;
const takeSent = () => sent.splice(0);
updateSettings({ enabled: false, customWebhookUrl: 'https://hooks.example.com/x' });
const MIN = 60000;
const isActive = (key: string) => getActiveAlerts().some((a) => a.key === key);

assert.deepEqual(
  pickDomains(['_', '203.0.113.10', 'erp.example.com', 'www.erp.example.com', 'www.only.com', 'localhost', '*.x.com', 'ERP.example.com']),
  ['erp.example.com', 'www.only.com']
);

const s = auditSummary({ command: 'ls', password: 'x', privateKey: 'k', content: 'secret file body', path: '/etc/a', discordWebhook: 'https://discord.com/api/webhooks/1/t' });
assert.equal(s.split(' ').some((p) => p.endsWith('=x')), false); // password value not leaked
assert.equal(/secret|password|privateKey|discordWebhook|webhooks/.test(s), false);
assert.match(s, /command=ls/);
assert.match(s, /path=\/etc\/a/);

// Webhook allowlist: only Discord webhook URLs, no SSRF to arbitrary hosts.
assert.equal(validateWebhook(' https://discord.com/api/webhooks/123/abc-DEF_9 '), 'https://discord.com/api/webhooks/123/abc-DEF_9');
assert.ok(validateWebhook('https://discordapp.com/api/webhooks/1/x'));
for (const bad of ['http://discord.com/api/webhooks/1/x', 'https://evil.com/api/webhooks/1/x', 'https://discord.com.evil.com/api/webhooks/1/x',
  'https://discord.com/api/webhooks/1/x?wait=1', 'https://169.254.169.254/', '', 'https://discord.com/api/webhooks/abc/x']) {
  assert.throws(() => validateWebhook(bad), bad);
}

// Discord markdown escaping keeps names literal.
assert.equal(esc('my_app *prod* `x`'), 'my\\_app \\*prod\\* \\`x\\`');

// Custom webhook validation
assert.equal(validateCustomWebhook('https://ntfy.sh/7server-alerts'), 'https://ntfy.sh/7server-alerts');
assert.throws(() => validateCustomWebhook('ftp://bad.example.com'));

// ---- Metric alerts: after 5 minutes above the limit, over once 5 points below it.
const LIMITS = { cpu: 90, mem: 90, disk: 90 };
const T0 = 1_700_000_000_000;
const cpu = (v: number, atMin: number) =>
  evaluateMetrics('srv-test', 'test-1', { cpuUsagePercent: v, memory: { usedPercent: 40 }, disk: { usedPercent: 50 } }, LIMITS, T0 + atMin * MIN);
const CPU = 'srv:test-1:cpu';
clearAlertHistory();
assert.equal(getSettings().alertAfterMin, 5);
cpu(95, 0); // a single spike
cpu(20, 1);
cpu(95, 2); // starts counting again
cpu(96, 6);
assert.equal(isActive(CPU), false);
assert.deepEqual(takeSent(), []);
cpu(97, 7);
assert.equal(getActiveAlerts().find((a) => a.key === CPU)?.since, T0 + 2 * MIN); // since the problem began, not since it was reported
assert.equal(takeSent().length, 1);

// Values near the limit do not flap.
for (const v of [89, 91, 86, 90, 85]) cpu(v, 8);
assert.equal(isActive(CPU), true);
assert.deepEqual(takeSent(), []);

// A restart keeps the alert and its acknowledgement, and does not send it again.
assert.equal(acknowledgeAlert(CPU), true);
loadAlerts();
assert.equal(getActiveAlerts().find((a) => a.key === CPU)?.acknowledged, true);
cpu(95, 9);
cpu(95, 20);
assert.deepEqual(takeSent(), []);

// A probe without output (connection lost halfway) says nothing about the server.
evaluateMetrics('srv-test', 'test-1', { cpuUsagePercent: 0, memory: { usedPercent: 0, totalMB: 0 }, disk: { usedPercent: 0, totalMB: 0 } }, LIMITS, T0 + 21 * MIN);
assert.equal(isActive(CPU), true);

// A problem that is over after the restart does send its recovery.
cpu(84, 22);
assert.equal(isActive(CPU), false);
assert.match(takeSent().join(), /CPU back to normal \(84%\)/);
assert.deepEqual(getAlertHistory().map((h) => h.type), ['recovered', 'triggered']);
loadAlerts();
assert.equal(isActive(CPU), false);

// Staying close to the limit counts as one episode, but the alert waits for a value over it.
cpu(92, 30); cpu(88, 33); cpu(88, 36);
assert.equal(isActive(CPU), false);
cpu(91, 37);
assert.equal(isActive(CPU), true);
cpu(10, 38);
// A very low limit can still recover.
evaluateMetrics('low', 'test-1', { cpuUsagePercent: 3 }, { cpu: 2, mem: 90, disk: 90 }, T0 + 40 * MIN);
evaluateMetrics('low', 'test-1', { cpuUsagePercent: 3 }, { cpu: 2, mem: 90, disk: 90 }, T0 + 50 * MIN);
assert.equal(isActive(CPU), true);
evaluateMetrics('low', 'test-1', { cpuUsagePercent: 0 }, { cpu: 2, mem: 90, disk: 90 }, T0 + 51 * MIN);
assert.equal(isActive(CPU), false);
takeSent();

// ---- Unreachable server: after 2 failed polls in a row (nothing listens on port 1).
{
  const srv = createServer({ name: 'gone', host: '127.0.0.1', port: 1 as any, password: 'x' });
  const DOWN = `srv:${srv.id}:down`;
  await runMetricsPollNow();
  assert.equal(isActive(DOWN), false);
  assert.deepEqual(takeSent(), []);
  await runMetricsPollNow();
  assert.equal(isActive(DOWN), true);
  assert.match(takeSent().join(), /gone.*unreachable/);
  loadAlerts();
  await runMetricsPollNow();
  assert.deepEqual(takeSent(), []);
  // Deleted while in alert: gone without a "back online".
  deleteServer(srv.id);
  await runMetricsPollNow();
  assert.equal(isActive(DOWN), false);
  assert.deepEqual(takeSent(), []);
}

// ---- Domains and URLs
{
  const row = (over: object) => ({ serverId: 's1', serverName: 'web', domain: 'a.example.com', url: 'https://a.example.com', status: 200, ms: 1, sslDaysLeft: 60, checkedAt: 0, ...over }) as any;
  const DOWN = 'url:a.example.com:down', SSL = 'url:a.example.com:ssl';
  // The same domain on two servers is one check, not two failures.
  applyUptimeAlerts([row({ status: 502 }), row({ status: 502, serverId: 's2' })]);
  assert.equal(isActive(DOWN), false);
  applyUptimeAlerts([row({ status: 200 })]);
  applyUptimeAlerts([row({ status: null, error: 'ECONNREFUSED' })]);
  assert.equal(isActive(DOWN), false);
  applyUptimeAlerts([row({ status: 502 })]);
  assert.equal(isActive(DOWN), true);
  assert.equal(takeSent().length, 1);
  // DNS record removed: a leftover config, not "back up (null)".
  applyUptimeAlerts([row({ status: null, error: 'ENOTFOUND', sslDaysLeft: null })]);
  assert.equal(isActive(DOWN), false);
  assert.deepEqual(takeSent(), []);

  // An expiry date is certain, so it alerts at once; a certificate that could not be read changes nothing.
  applyUptimeAlerts([row({ sslDaysLeft: 5 })]);
  assert.equal(isActive(SSL), true);
  applyUptimeAlerts([row({ status: null, error: 'ETIMEDOUT', url: 'http://a.example.com', sslDaysLeft: null })]);
  assert.equal(isActive(SSL), true);
  assert.equal(takeSent().length, 1);
  applyUptimeAlerts([row({ sslDaysLeft: 89 })]);
  assert.match(takeSent().join(), /renewed \(89 days left\)/);
  // Site moved to plain http: nothing left to renew.
  applyUptimeAlerts([row({ sslDaysLeft: 5 })]);
  takeSent();
  applyUptimeAlerts([row({ url: 'http://a.example.com', sslDaysLeft: null })]);
  assert.equal(isActive(SSL), false);
  assert.deepEqual(takeSent(), []);
}

// ---- Settings: limits, and nothing stays "active" when monitoring is turned off.
{
  assert.equal(updateSettings({ alertAfterFailures: 0, alertAfterMin: -1 }).alertAfterFailures, 1);
  assert.equal(getSettings().alertAfterMin, 0);
  assert.equal(updateSettings({ alertAfterFailures: 99, alertAfterMin: 999 }).alertAfterFailures, 10);
  assert.equal(getSettings().alertAfterMin, 60);
  updateSettings({ alertAfterFailures: 1, alertAfterMin: 0 });
  cpu(95, 100); // 0 minutes = at once, as before
  assert.equal(isActive(CPU), true);
  updateSettings({ enabled: false });
  assert.deepEqual(getActiveAlerts(), []);
}
clearAlertHistory();

console.log('monitor tests ok');

// Custom uptime URLs: http(s) only, no embedded credentials, fragment dropped.
assert.equal(normalizeUptimeUrl(' https://Example.com/health#x '), 'https://example.com/health');
assert.equal(normalizeUptimeUrl('http://192.168.1.10:8080/'), 'http://192.168.1.10:8080/'); // homelab addresses allowed
for (const bad of ['', 'example.com', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@example.com', 'https://' + 'a'.repeat(2050) + '.com']) {
  assert.throws(() => normalizeUptimeUrl(bad), bad.slice(0, 40));
}

// ntfy gets plain text; other webhooks keep the JSON payload.
assert.equal(isNtfyUrl('https://ntfy.sh/7server-alerts'), true);
assert.equal(isNtfyUrl('https://ntfy.example.com/alerts'), true);
assert.equal(isNtfyUrl('https://hooks.slack.com/services/x'), false);
assert.equal(isNtfyUrl('https://evil.com/ntfy.sh'), false);
assert.equal(isNtfyUrl('not a url'), false);

// Uptime percentage over a window; checks outside the window are ignored.
{
  const now = 1_000_000_000;
  const log: [number, number][] = [[now - 2 * 86400000, 0], [now - 3000, 1], [now - 2000, 1], [now - 1000, 0], [now, 1]];
  assert.equal(uptimePercent(log, 86400000, now), 75);
  assert.equal(uptimePercent(log, 7 * 86400000, now), 60);
  assert.equal(uptimePercent([], 86400000, now), null);
  assert.equal(isUp({ status: 404 }), true); // the site answered; 4xx is a warning, not downtime
  assert.equal(isUp({ status: 503 }), false);
  assert.equal(isUp({ status: null }), false);
}
