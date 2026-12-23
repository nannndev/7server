// Deploy jobs end to end: the real API, and a real SSH connection to a small SSH server inside this test (Linux only).
// Run: npx tsx src/modules/deployments/jobs.test.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-jobs-'));
process.env.VPSHUB_DATA_DIR = path.join(tmp, 'data');
const until = async (check: () => unknown, what: string) => {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`timed out: ${what}`);
};

const { DeployJob } = await import('./jobs.js');
{
  const job = new DeployJob({ id: 'x', serverId: 's', appName: 'a' } as any);
  const seen: any[] = [];
  job.append('one ');
  const stop = job.follow(0, (e) => seen.push(e));
  job.append('two ');
  stop();
  job.append('three');
  job.follow(8, (e) => seen.push(e));
  job.finish({ type: 'done', ok: true });
  job.append('late');
  assert.deepEqual(seen.map((e) => e.chunk ?? e.type), ['one ', 'two ', 'three', 'done']);
  assert.equal(seen[2].offset, 13);

  // A huge log keeps its end, and offsets still count from the start.
  const big = new DeployJob({ id: 'y', serverId: 's', appName: 'a' } as any);
  const line = `${'x'.repeat(999)}\n`;
  for (let i = 0; i < 1500; i++) big.append(line);
  const got: any[] = [];
  big.follow(0, (e) => got.push(e));
  big.follow(1_499_000, (e) => got.push(e));
  assert.ok(got[0].chunk.length <= 1_200_000 && got[0].chunk.length % 1000 === 0 && got[0].offset === 1_500_000);
  assert.equal(got[1].chunk, line);
}

if (process.platform !== 'linux') {
  console.log('deploy jobs ok (SSH part skipped, needs Linux)');
  process.exit(0);
}

// "sudo" without a password prompt, so the result doesn't depend on this machine.
fs.mkdirSync(path.join(tmp, 'bin'));
fs.writeFileSync(path.join(tmp, 'bin/sudo'), `#!/bin/bash\nwhile :; do case "$1" in -n|-S|-E|-k) shift;; -p) shift 2;; *) break;; esac; done\nexec "$@"\n`, { mode: 0o755 });

/** Replaces the script of a deploy; null runs what 7Server sends. */
let fake: ((stream: any) => void) | null = null;
// The server side of ssh2 refuses packets over 35 KB, which a deploy script is (OpenSSH allows 256 KB).
const realExec = ssh2.Client.prototype.exec as any;
ssh2.Client.prototype.exec = function (this: any, command: string, ...rest: any[]) { return realExec.call(this, fake ? 'deploy' : command, ...rest); } as any;
const clients = new Set<any>();
const sshd = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private] }, (client) => {
  clients.add(client);
  client.on('error', () => {});
  client.on('close', () => clients.delete(client));
  client.on('authentication', (ctx) => ctx.accept());
  client.on('ready', () => client.on('session', (accept) => accept().on('exec', (ok, _no, info) => {
    const stream = ok();
    if (fake) return fake(stream);
    const p = spawn('bash', ['-c', info.command], { env: { ...process.env, PATH: `${tmp}/bin:${process.env.PATH}` } });
    stream.on('error', () => {});
    p.stdin.on('error', () => {});
    stream.pipe(p.stdin);
    p.stdout.on('data', (d) => stream.writable && stream.write(d));
    p.on('exit', (code) => { try { stream.exit(code ?? 1); stream.end(); } catch {} });
  })));
});
await new Promise<void>((r) => sshd.listen(0, '127.0.0.1', () => r()));

const { executeSoftwareScript } = await import('../software/service.js');
const { createApp } = await import('../../app.js');
const { createUser, createSession } = await import('../users/store.js');
const { createServer: addServer } = await import('../servers/store.js');
const { listDeployHistory } = await import('./store.js');

const mk = (name: string) => addServer({ name, host: '127.0.0.1', port: (sshd.address() as AddressInfo).port, username: 'x', password: 'x' } as any);
const srv = mk('one');
const other = mk('two');
const target = { ...srv, password: 'x', authType: 'key', privateKey: undefined } as any;

// A script that runs too long is stopped on the server and may clean up; so is a cancelled one.
const slow = (name: string) => `trap 'echo stopped > ${tmp}/${name}; exit 1' TERM\necho started > ${tmp}/${name}\nsleep 60 &\nwait`;
const text = (name: string) => { try { return fs.readFileSync(path.join(tmp, name), 'utf8').trim(); } catch { return ''; } };
{
  assert.equal((await executeSoftwareScript(target, 'echo hi; exit 3', undefined, () => {})).exitCode, 3);
  await assert.rejects(executeSoftwareScript(target, slow('timeout'), undefined, () => {}, 1500), /timed out/);
  await until(() => text('timeout') === 'stopped', 'the script is stopped after a timeout');
  const ac = new AbortController();
  const cancelled = assert.rejects(executeSoftwareScript(target, slow('cancel'), undefined, () => {}, 60_000, ac.signal), /cancelled/);
  await until(() => text('cancel') === 'started', 'the script runs');
  ac.abort();
  await cancelled;
  await until(() => text('cancel') === 'stopped', 'the script is stopped after a cancel');
  // The connection breaks: SSH reports no exit code, which must not count as 0.
  const lost = assert.rejects(executeSoftwareScript(target, `echo $$ > ${tmp}/pid; sleep 5`, undefined, () => {}), /connection was lost/);
  await until(() => text('pid'), 'the script runs');
  for (const c of clients) c._sock?.destroy();
  await lost;
}

const http = createServer(createApp());
await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const login = async (role: 'operator' | 'viewer', servers: string[] | '*' = '*') => {
  const u = await createUser({ username: `${role}-${Math.random().toString(16).slice(2)}`, password: 'test-password-1', role, servers });
  return createSession({ userId: u.id, username: u.username, role, ip: '127.0.0.1', userAgent: 'test' }).token;
};
const [operator, viewer, scoped] = [await login('operator'), await login('viewer'), await login('operator', [other.id])];
const call = (token: string, url: string, method = 'GET', body?: unknown, signal?: AbortSignal) =>
  fetch(base + url, { method, signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
/** Reads events until `last` says so, or until the end. */
const read = async (res: Response, last: (e: any) => boolean = () => false) => {
  const events: any[] = [];
  let buf = '';
  for await (const part of res.body!.pipeThrough(new TextDecoderStream()) as any) {
    buf += part;
    const parts = buf.split('\n\n');
    buf = parts.pop()!;
    for (const p of parts.filter((p) => p.startsWith('data:'))) {
      events.push(JSON.parse(p.slice(5)));
      if (last(events.at(-1))) return events;
    }
  }
  return events;
};
const log = (events: any[]) => events.filter((e) => e.type === 'chunk').map((e) => e.chunk).join('');
const app = { repo: 'acme/web', branch: 'main', port: 3000, engine: 'native_node', startCmd: 'node server.js' };
const deployUrl = `/servers/${srv.id}/webapps/deploy?stream=1`;
const status = (name: string) => listDeployHistory(srv.id, name)[0]?.status;
const jobs = async (token: string) => (await (await call(token, '/deploys')).json()).data as any[];

let out: any;
fake = (stream) => { out = stream; stream.write('building\n'); };
const finish = (code: number) => { out.write(`__7SERVER_EXIT_CODE:${code}\n`); out.exit(0); out.end(); };

// The browser that started it goes away; the deploy goes on and others can follow it from any point.
{
  const page = new AbortController();
  const res = await call(operator, deployUrl, 'POST', { ...app, appName: 'shop' }, page.signal);
  const events = await read(res, (e) => e.type === 'chunk' && e.chunk.includes('building'));
  const id = events[0].id;
  assert.equal(events[0].type, 'job');
  page.abort();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(status('shop'), 'running');
  assert.deepEqual((await jobs(viewer)).map((j) => [j.id, j.appName, j.serverName, j.finished]), [[id, 'shop', 'one', false]]);
  assert.deepEqual(await jobs(scoped), [], 'other servers stay hidden');
  assert.equal((await call(scoped, `/servers/${srv.id}/deploys/${id}/log`)).status, 403);
  assert.equal((await call(scoped, `/servers/${other.id}/deploys/${id}/log`)).status, 404, 'a job only belongs to its own server');
  assert.equal((await call(viewer, `/servers/${srv.id}/deploys/${id}/cancel`, 'POST')).status, 403);

  const all = read(await call(viewer, `/servers/${srv.id}/deploys/${id}/log`));
  const rest = read(await call(viewer, `/servers/${srv.id}/deploys/${id}/log?after=${events.at(-1).offset}`));
  await new Promise((r) => setTimeout(r, 100));
  out.write('still going\n');
  await new Promise((r) => setTimeout(r, 100));
  finish(0);
  assert.match(log(await all), /building\nstill going\n/);
  assert.ok(!log(await rest).includes('building') && log(await rest).includes('still going'));
  assert.deepEqual([(await all).at(-1).type, (await all).at(-1).ok], ['done', true]);
  assert.equal(status('shop'), 'success');
  // Reopened after it ended.
  const again = await read(await call(viewer, `/servers/${srv.id}/deploys/${id}/log`));
  assert.ok(log(again).includes('still going') && again.at(-1).ok);
}

// Cancelled by id, also while waiting for its turn. Every follower hears about it.
{
  const first = await call(operator, deployUrl, 'POST', { ...app, appName: 'blog' });
  const second = await call(operator, deployUrl, 'POST', { ...app, appName: 'blog' });
  await until(() => status('blog') === 'queued' && listDeployHistory(srv.id, 'blog')[1].status === 'running', 'one runs, one waits');
  const [waiting, running] = (await jobs(operator)).filter((j) => j.appName === 'blog');
  for (const [j, res] of [[waiting, second], [running, first]] as const) {
    assert.equal((await call(operator, `/servers/${srv.id}/deploys/${j.id}/cancel`, 'POST')).status, 200);
    const end = (await read(res)).at(-1);
    assert.deepEqual([end.type, end.reason], ['error', 'cancelled']);
  }
  assert.deepEqual(listDeployHistory(srv.id, 'blog').map((r) => r.status), ['failed', 'failed']);
  const late = await (await call(operator, `/servers/${srv.id}/deploys/${running.id}/cancel`, 'POST')).json();
  assert.equal(late.data.cancelled, false);
}

// A bad request is still a plain error, and starts nothing.
assert.equal((await call(operator, deployUrl, 'POST', { ...app, appName: '../x' })).status, 400);
console.log('deploy jobs ok');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
