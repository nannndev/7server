// The app settings through the real API, with a small SSH server inside this test that runs the real commands (Linux only).
// Run: npx tsx src/modules/deployments/settingsRoutes.test.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';

if (process.platform !== 'linux') {
  console.log('settings routes skipped (needs Linux)');
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-settings-routes-'));
process.env.VPSHUB_DATA_DIR = path.join(tmp, 'data');
const at = (...p: string[]) => path.join(tmp, ...p);
for (const d of ['bin', 'www/shop/api']) fs.mkdirSync(at(d), { recursive: true });
const tool = (name: string, body: string) => fs.writeFileSync(at('bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
tool('sudo', `while :; do case "$1" in -n|-S|-E|-k) shift;; -p) shift 2;; *) break;; esac; done\nexec "$@"`);
tool('pm2', `echo "$*" >> ${at('pm2.log')}; exit 0`);
tool('ss', 'echo "LISTEN 0 1 0.0.0.0:3000 0.0.0.0:*"');
tool('curl', `[ -e ${at('down')} ] && { printf 000; exit 7; }; printf 200`);
for (const c of ['hostname', 'ufw', 'nginx', 'systemctl', 'sleep']) tool(c, 'exit 0');

/** Set while a deploy runs: its script is replaced by this. */
let deploying: ((stream: any) => void) | null = null;
// The server side of ssh2 refuses packets over 35 KB, which a deploy script is (OpenSSH allows 256 KB).
const realExec = ssh2.Client.prototype.exec as any;
ssh2.Client.prototype.exec = function (this: any, command: string, ...rest: any[]) { return realExec.call(this, command.length > 30_000 ? 'deploy' : command, ...rest); } as any;
const sshd = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private] }, (client) => {
  client.on('error', () => {});
  client.on('authentication', (ctx) => ctx.accept());
  client.on('ready', () => client.on('session', (accept) => accept().on('exec', (ok, _no, info) => {
    const stream = ok();
    if (info.command === 'deploy') return deploying!(stream);
    const p = spawn('bash', ['-c', info.command.replaceAll('/var/www', at('www'))], { env: { ...process.env, SUDO_USER: '', PATH: `${at('bin')}:${process.env.PATH}` } });
    stream.on('error', () => {});
    p.stdin.on('error', () => {});
    stream.pipe(p.stdin);
    p.stdout.on('data', (d) => stream.writable && stream.write(d));
    p.stderr.on('data', (d) => stream.writable && stream.stderr.write(d));
    p.on('close', (code) => { try { stream.exit(code ?? 1); stream.end(); } catch {} });
  })));
});
await new Promise<void>((r) => sshd.listen(0, '127.0.0.1', () => r()));

const { createApp } = await import('../../app.js');
const { createUser, createSession } = await import('../users/store.js');
const { createServer: addServer } = await import('../servers/store.js');
const { readAudit } = await import('../../infra/audit.js');
const { getDeployConfig, saveDeployConfig } = await import('./store.js');
const { gitAuth, parseDeploySpec } = await import('./deploy.js');
const { getDeployJob, listDeployJobs } = await import('./jobs.js');
const { handleDeployWebhook } = await import('./runner.js');
const { saveIntegration } = await import('../git/store.js');
const { addChannel } = await import('../monitoring/channels.js');
const { updateSettings } = await import('../monitoring/monitor.js');
const srv = addServer({ name: 'one', host: '127.0.0.1', port: (sshd.address() as AddressInfo).port, username: 'x', password: 'x' } as any);

const http = createServer(createApp());
await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
const login = async (role: 'operator' | 'viewer') => {
  const u = await createUser({ username: role, password: 'test-password-1', role, servers: '*' });
  return createSession({ userId: u.id, username: u.username, role, ip: '127.0.0.1', userAgent: 'test' }).token;
};
const [operator, viewer] = [await login('operator'), await login('viewer')];
const call = async (method: string, url: string, body?: unknown, token = operator) => {
  const res = await fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}/api/servers/${srv.id}/webapps${url}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, ...(await res.json()) } as any;
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const config = async (token = operator) => (await call('GET', '/configs', undefined, token)).data.find((c: any) => c.appName === 'shop');
const envFile = () => fs.readFileSync(at('www/shop/api/.env'), 'utf8');
/** The newest line of the audit log for a path. It is written once the response has ended. */
const audit = async (end: string) => { await wait(50); return readAudit({ limit: 50 }).find((e) => e.path.endsWith(end))!.detail; };

const spec = parseDeploySpec({ appName: 'shop', repo: 'a/b', branch: 'main', rootDir: '/api', port: 3000, engine: 'native_node', installCmd: 'npm ci', buildCmd: 'npm run build', startCmd: 'npm start', env: [{ key: 'DB', value: 'one' }] });
saveDeployConfig(srv.id, spec, { lastStatus: 'success', lastDeployAt: new Date().toISOString(), deployedSpec: spec });
fs.writeFileSync(at('www/shop/api/.env'), 'DB=one\nPORT=3000\nHOST=0.0.0.0\nEXAMPLE=x\n');
fs.writeFileSync(at('www/shop/api/.env.example'), 'EXAMPLE=x\nDB=example\n');

// --- Settings ---
let r = await call('PATCH', '/shop/config', { specPatch: { branch: 'dev', buildCmd: 'npm run build:prod' } });
assert.equal(r.status, 200);
assert.deepEqual(r.data.pending.sort(), ['branch', 'buildCmd']);
assert.ok(!('deployedSpec' in r.data) && !r.data.webhookSecret);
assert.equal(await audit('/shop/config'), 'branch: "main" -> "dev"; buildCmd: "npm run build" -> "npm run build:prod"');
assert.deepEqual((await config(viewer)).pending.sort(), ['branch', 'buildCmd']);
assert.equal((await config(viewer)).spec.env[0].value, '', 'viewers see no values');
assert.equal((await call('PATCH', '/shop/config', { specPatch: { branch: 'x' } }, viewer)).status, 403);
assert.equal((await call('PATCH', '/shop/config', { specPatch: { outputDir: '../..' } })).status, 400);
await call('PATCH', '/shop/config', { autoDeploy: true });
assert.equal(await audit('/shop/config'), 'autoDeploy: on');
await call('PATCH', '/shop/config', { specPatch: { branch: 'main', buildCmd: 'npm run build' } });
assert.deepEqual((await config()).pending, []);

// --- .env ---
// What a deploy adds by itself does not become a setting, or PORT would keep its value when the port changes.
r = await call('PUT', '/shop/env', { content: envFile() });
assert.deepEqual([r.status, r.data.needs], [200, null]);
assert.deepEqual(getDeployConfig(srv.id, 'shop')!.spec.env, [{ key: 'DB', value: 'one' }]);
r = await call('PUT', '/shop/env', { content: envFile().replace('DB=one', 'DB=s3cret') + 'NEW=1\n' });
assert.equal(r.data.needs, 'restart');
assert.ok(envFile().includes('DB=s3cret') && envFile().includes('HOST=0.0.0.0'));
assert.equal(await audit('/shop/env'), 'env: +NEW ~DB');
assert.ok(!JSON.stringify(readAudit({ limit: 100 })).includes('s3cret'));
assert.deepEqual([(await config()).pending, (await config()).envNeeds], [['env'], 'restart']);

// A new root folder is not on the server yet: the editor keeps showing the .env of the running app.
await call('PATCH', '/shop/config', { specPatch: { rootDir: '/other' } });
assert.ok((await call('GET', '/shop/env')).data.content.includes('DB=s3cret'));
assert.equal((await call('PUT', '/shop/env', { content: `${envFile()}MORE=1\n` })).status, 200);
assert.ok(!fs.existsSync(at('www/shop/other')) && envFile().includes('MORE=1'));

// --- Restart ---
assert.equal((await call('POST', '/shop/restart', {}, viewer)).status, 403);
assert.equal((await call('POST', '/nope/restart', {})).status, 404);
fs.writeFileSync(at('down'), '');
r = await call('POST', '/shop/restart', {});
assert.ok(!r.data.ok && r.data.output.includes('Nothing is answering on port 3000'), JSON.stringify(r));
assert.ok((await config()).pending.includes('env'), 'a failed restart makes nothing live');
fs.rmSync(at('down'));
r = await call('POST', '/shop/restart', {});
assert.ok(r.data.ok && r.data.output.includes('runs with the new .env'), JSON.stringify(r));
assert.ok(fs.readFileSync(at('pm2.log'), 'utf8').includes('restart shop'));
assert.deepEqual((await config()).pending, ['rootDir'], 'the other changes still wait for a deploy');

// --- Writing fails ---
fs.renameSync(at('www/shop/api'), at('www/shop/gone'));
r = await call('PUT', '/shop/env', { content: 'DB=lost\n' });
assert.ok(r.status === 500 && r.error.includes('.env could not be written'), JSON.stringify(r));
assert.ok(getDeployConfig(srv.id, 'shop')!.spec.env.some((e) => e.value === 's3cret'), 'the saved variables stay');
fs.renameSync(at('www/shop/gone'), at('www/shop/api'));

// --- Redeploy ---
const streams: any[] = [];
deploying = (stream) => { streams.push(stream); };
const finish = (code: number, log = '') => { const s = streams.shift(); s.write(`${log}__7SERVER_EXIT_CODE:${code}\n`); s.exit(0); s.end(); };
const until = async (n: number) => { for (let i = 0; i < 200 && streams.length < n; i++) await wait(25); assert.equal(streams.length, n); };
const first = call('POST', '/shop/redeploy', {});
await until(1);
r = await call('POST', '/shop/restart', {});
assert.equal(r.status, 409, 'not while a deploy runs');
const second = call('POST', '/shop/redeploy', {});
await wait(100);
// Saved while one deploy runs and another waits.
await call('PATCH', '/shop/config', { specPatch: { branch: 'late', port: 4000 } });
finish(0);
assert.ok((await first).data.ok);
assert.deepEqual((await config()).pending.sort(), ['branch', 'port'], 'the first deploy ran without them');
await until(1);
finish(0);
assert.ok((await second).data.ok);
assert.equal((await config()).spec.branch, 'late', 'the waiting deploy did not bring the old settings back');
assert.deepEqual((await config()).pending, []);
await call('PATCH', '/shop/config', { specPatch: { startCmd: 'node broken.js' } });
const third = call('POST', '/shop/redeploy', {});
await until(1);
finish(1);
assert.equal((await third).data.ok, false);
assert.deepEqual((await config()).pending, ['startCmd']);

// --- Alerts and commit status ---
const alerts: string[] = [];
const statuses: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input);
  if (url.startsWith('https://discord.com/')) { alerts.push(JSON.parse(init.body).embeds[0].description); return new Response(null, { status: 204 }); }
  if (!url.startsWith('https://api.github.com/')) return realFetch(input, init);
  const { state, description } = JSON.parse(init.body);
  if (state === 'pending') await wait(150); // slower than the deploy
  statuses.push(`${url.split('/').at(-1)!.slice(0, 3)} ${state}: ${description}`);
  return new Response('{}', { status: 201 });
}) as typeof fetch;
addChannel({ type: 'discord', url: 'https://discord.com/api/webhooks/1/abc' });
updateSettings({ enabled: false });
saveIntegration({ provider: 'github', account_id: '1', username: 'me', display_name: 'me', avatar_url: '', scopes: [], access_token: 'gh-token' });
assert.equal((await call('PATCH', '/shop/config', { notify: 'sometimes' })).status, 400);
assert.equal((await call('PATCH', '/shop/config', { notify: 'off' }, viewer)).status, 403);
r = await call('PATCH', '/shop/config', { commitStatus: true, notify: 'failures' });
assert.deepEqual([r.data.commitStatus, r.data.notify], [true, 'failures']);
assert.equal(await audit('/shop/config'), 'notify: failures; commitStatus: on');
r = await call('GET', '/shop/webhook');
assert.deepEqual([r.data.commitStatus, r.data.notify, r.data.hasAlertChannel], [true, 'failures', true]);

const failing = call('POST', '/shop/redeploy', {});
await until(1);
finish(1, `@@STAGE clone\nCommit: ${'c'.repeat(40)}\n@@STAGE build\nlogin with s3cret and ${gitAuth('gh-token')} failed\n`);
assert.equal((await failing).data.ok, false);
{
  const [latest] = (await call('GET', '/shop/history', undefined, viewer)).data;
  assert.deepEqual([latest.commit, latest.hasLog, latest.stages.map((s: any) => s.id)], ['c'.repeat(40), true, ['clone', 'build']]);
  assert.ok(!('log' in latest) && !('spec' in latest));
  const log = (app: string) => fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}/api/servers/${srv.id}/webapps/${app}/history/${latest.id}/log`, { headers: { Authorization: `Bearer ${viewer}` } });
  const res = await log('shop');
  assert.match(res.headers.get('content-type')!, /^text\/plain/);
  assert.match(await res.text(), /^=== clone ===\nCommit: c+\n=== build ===\nlogin with .* failed$/);
  assert.equal((await log('blog')).status, 404, 'only through its own app');
}
assert.equal(alerts.length, 1);
assert.ok(/Stage: Build/.test(alerts[0]) && /login with .* failed/.test(alerts[0]) && /by operator/.test(alerts[0]), alerts[0]);
assert.ok(!alerts[0].includes('s3cret') && !alerts[0].includes(gitAuth('gh-token')), alerts[0]);
assert.deepEqual(statuses.splice(0), ['ccc failure: Failed: Build']);

const cancelled = call('POST', '/shop/redeploy', {});
await until(1);
listDeployJobs(() => true).filter((j) => !j.finished).forEach((j) => getDeployJob(srv.id, j.id)!.cancel('operator'));
await cancelled;
streams.length = 0;
assert.equal(alerts.length, 1, 'whoever cancels knows it already');

await call('PATCH', '/shop/config', { autoDeploy: true });
const cfg = getDeployConfig(srv.id, 'shop')!;
const push = { ref: `refs/heads/${cfg.spec.branch}`, after: 'd'.repeat(40), commits: [] };
assert.equal(handleDeployWebhook(srv.id, 'shop', Buffer.from(JSON.stringify(push)), push, undefined, cfg.webhookSecret).status, 202);
await until(1);
finish(0, `Commit: ${'d'.repeat(40)}\n`);
for (let i = 0; i < 100 && statuses.length < 2; i++) await wait(25);
assert.deepEqual(statuses, ['ddd pending: Deploying', 'ddd success: Deployed'], 'the result comes last');
assert.equal(alerts.length, 2);
assert.match(alerts[1], /works again/);

// Without a process there is nothing to restart, and PHP reads its .env on every request.
const php = parseDeploySpec({ ...spec, appName: 'blog', engine: 'native_php', rootDir: '/', startCmd: '', buildCmd: '' });
fs.mkdirSync(at('www/blog'));
saveDeployConfig(srv.id, php, { lastStatus: 'success', deployedSpec: php });
assert.equal((await call('PUT', '/blog/env', { content: 'DB=two\n' })).data.needs, null);
assert.deepEqual((await call('GET', '/configs')).data.find((c: any) => c.appName === 'blog').pending, []);
assert.equal((await call('POST', '/blog/restart', {})).status, 400);

console.log('settings routes ok');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
