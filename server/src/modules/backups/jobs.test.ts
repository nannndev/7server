// Backup and restore jobs end to end: the real API, a real SSH connection to a small SSH server inside this test, the
// real scripts with fake dump tools (Linux only).
// Run: npx tsx src/modules/backups/jobs.test.ts
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';

if (process.platform !== 'linux') {
  console.log('backup jobs skipped (needs Linux)');
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-backup-jobs-'));
process.env.VPSHUB_DATA_DIR = path.join(tmp, 'data');
const out = path.join(tmp, 'backups');
const bin = path.join(tmp, 'bin');
for (const d of [out, bin]) fs.mkdirSync(d);
const tool = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
tool('sudo', `while :; do case "$1" in -n|-S|-E|-k) shift;; -p) shift 2;; *) break;; esac; done\nexec "$@"`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => unknown, what: string) => {
  for (let i = 0; i < 400; i++) {
    if (await check()) return;
    await wait(25);
  }
  assert.fail(`timed out: ${what}`);
};

const clients = new Set<any>();
const here = (command: string) => command.replaceAll('/var/backups/7server', out);
const sshd = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private] }, (client) => {
  clients.add(client);
  client.on('error', () => {});
  client.on('close', () => clients.delete(client));
  client.on('authentication', (ctx) => ctx.accept());
  const pipe = (stream: any, p: ReturnType<typeof spawn>) => {
    stream.on('error', () => {});
    p.stdin!.on('error', () => {});
    stream.pipe(p.stdin!);
    p.stdout!.on('data', (d) => stream.writable && stream.write(d));
    p.stderr!.on('data', (d) => stream.writable && stream.stderr.write(d));
    p.on('close', (code) => { try { stream.exit(code ?? 1); stream.end(); } catch {} });
  };
  client.on('ready', () => client.on('session', (accept) => {
    const session = accept();
    session.on('exec', (ok, _no, info) => pipe(ok(), spawn('bash', ['-c', here(info.command)], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } })));
  }));
});
await new Promise<void>((r) => sshd.listen(0, '127.0.0.1', () => r()));

const { stopTagged, streamAsRoot } = await import('../../infra/sudo.js');
const { buildBackupScript, buildRestoreScript, executeBackup } = await import('./service.js');
const { runDue } = await import('./scheduler.js');
const { createApp } = await import('../../app.js');
const { createUser, createSession } = await import('../users/store.js');
const { createServer: addServer } = await import('../servers/store.js');
const mk = (name: string) => addServer({ name, host: '127.0.0.1', port: (sshd.address() as AddressInfo).port, username: 'x', password: 'x' } as any);
const [srv, other] = [mk('one'), mk('two')];
const target = { ...srv, password: 'x', authType: 'password' } as any;
const files = () => fs.readdirSync(out).sort();
const alive = (text: string) => { try { execFileSync('pgrep', ['-f', text]); return true; } catch { return false; } };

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
const runUrl = `/servers/${srv.id}/backups/run?stream=1`;
const jobUrl = (id: string, server = srv.id) => `/servers/${server}/backups/jobs/${id}`;
const jobs = async (token: string) => (await (await call(token, '/backups/jobs')).json()).data as any[];
const shop = { type: 'database', engine: 'mysql', database: 'shop' };

// The page that started it leaves. The backup goes on, shows its progress, and others can follow it.
{
  tool('mysqldump', `echo "-- half"; sleep 6; echo "-- done"`);
  const page = new AbortController();
  const events = await read(await call(operator, runUrl, 'POST', shop, page.signal), (e) => e.type === 'chunk');
  const id = events[0].id;
  page.abort();
  await until(() => files().some((f) => f.endsWith('.partial')), 'the dump is being written');
  assert.deepEqual((await jobs(viewer)).map((j) => [j.id, j.kind, j.name, j.serverName, j.finished]), [[id, 'backup', 'mysql shop', 'one', false]]);
  assert.deepEqual(await jobs(scoped), [], 'other servers stay hidden');
  assert.equal((await call(scoped, `${jobUrl(id)}/log`)).status, 403);
  assert.equal((await call(scoped, `${jobUrl(id, other.id)}/log`)).status, 404, 'a job only belongs to its own server');
  assert.equal((await call(viewer, `${jobUrl(id)}/cancel`, 'POST')).status, 403);
  assert.equal((await call(operator, runUrl, 'POST', shop)).status, 409, 'the same backup does not run twice at once');

  const all = await read(await call(viewer, `${jobUrl(id)}/log`));
  assert.match(log(all), /Written so far: \S+ \(\ds\)/);
  assert.match(log(all), /Checking the archive/);
  assert.equal(all.at(-1).ok, true);
  assert.deepEqual([all.at(-1).result.item.filename], files());
  assert.ok(all.at(-1).result.item.sizeBytes > 0);
}

// A schedule that 7Server missed: one backup when it is back, for the server it belongs to.
{
  tool('mysqldump', 'echo "-- done"');
  const profiles = `/servers/${srv.id}/backups/profiles`;
  const profile = { name: 'nightly', type: 'database', engine: 'mysql', target: 'planned', schedule: '@daily', timezone: 'Asia/Jakarta', retentionCount: 7, destination: 'local' };
  assert.equal((await call(viewer, profiles, 'POST', profile)).status, 403);
  assert.equal((await call(operator, profiles, 'POST', { ...profile, schedule: 'daily' })).status, 400);
  assert.equal((await call(operator, profiles, 'POST', profile)).status, 200);
  const said: string[] = [];
  runDue((text) => said.push(text), new Date(Date.now() + 3 * 86_400_000));
  const state = async () => (await (await call(viewer, profiles)).json()).data[0];
  await until(async () => (await state()).lastStatus, 'the scheduled backup ends');
  assert.equal((await state()).lastStatus, 'success');
  assert.equal(files().filter((f) => /^mysql_planned_\d{14}\.sql\.gz$/.test(f)).length, 1);
  assert.ok(said.length === 1 && said[0].includes('was missed'), said.join());
}

// Cancelled: it only counts as ended once the server is clean.
{
  const before = files();
  tool('mysqldump', `echo "-- half"; sleep 61.5; echo "-- done"`);
  const res = await call(operator, runUrl, 'POST', shop);
  await until(() => files().some((f) => f.endsWith('.partial')) && alive('sleep 61[.]5'), 'the dump runs');
  const id = (await jobs(operator)).find((j) => !j.finished).id;
  await call(operator, `${jobUrl(id)}/cancel`, 'POST');
  const end = (await read(res)).at(-1);
  assert.deepEqual([end.type, end.reason], ['error', 'cancelled']);
  assert.deepEqual(files(), before, 'no partial file');
  assert.ok(!alive('sleep 61[.]5'), 'the dump has stopped');
}

// The time limit does the same. Even a dump that ignores the signal goes.
{
  const before = files();
  tool('mysqldump', `trap '' TERM; echo "-- half"; while :; do sleep 0.2; done`);
  const { script } = buildBackupScript(shop as any, '20261223000000');
  const started = Date.now();
  await assert.rejects(streamAsRoot(target, script, { timeoutMs: 1500 }), (e: any) => e.name === 'TimeoutError' && !/may still be running/.test(e.message));
  assert.ok(Date.now() - started > 9000, 'it gets time to clean up first');
  assert.ok(!alive('bin/mysqldum[p]'));
  assert.deepEqual(files(), before, 'no partial file');
}

// A broken connection is not a success, and the finished part of the server's work is not thrown away.
{
  tool('mysqldump', `echo "-- half"; sleep 1.5; echo "-- done"`);
  const lost = assert.rejects(executeBackup(target, { ...shop, database: 'lost' } as any), /connection was lost/);
  await until(() => files().some((f) => f.includes('lost')), 'the dump runs');
  for (const c of clients) c._sock?.destroy();
  await lost;
  await until(() => files().some((f) => /lost_\d+\.sql\.gz$/.test(f)), 'the backup finishes without 7Server');
}

// Restores: progress of the archive, a clear message when stopped halfway, and whole files are never left half written.
{
  const sql = path.join(out, 'mysql_big_20261223000000.sql');
  fs.writeFileSync(sql, 'x'.repeat(3_000_000));
  tool('mysql', `head -c 1000000 >/dev/null; sleep 62.5`);
  const res = await call(operator, `/servers/${srv.id}/backups/restore?stream=1`, 'POST', { filepath: sql, type: 'database' });
  let id = '';
  const events = await read(res, (e) => { id ||= e.id ?? ''; return e.type === 'chunk' && /Read so far/.test(e.chunk); });
  assert.match(log(events), /Read so far: 3\d%/);
  await call(operator, `${jobUrl(id)}/cancel`, 'POST');
  const all = await read(await call(operator, `${jobUrl(id)}/log`));
  assert.equal(all.at(-1).reason, 'cancelled');
  assert.match(log(all), /only part of the data may be restored/);
  assert.ok(!alive('sleep 62[.]5'));

  tool('mysql', 'cat >/dev/null');
  const done = await (await call(operator, `/servers/${srv.id}/backups/restore`, 'POST', { filepath: sql, type: 'database' })).json();
  assert.equal(done.data.success, true, 'without ?stream=1 it answers with the result');
  fs.rmSync(sql);
  assert.equal((await call(operator, `/servers/${srv.id}/backups/restore?stream=1`, 'POST', { filepath: `${out}/a.dump`, type: 'database' })).status, 400);
  assert.equal((await call(operator, runUrl, 'POST', { ...shop, timeoutMinutes: 0 })).status, 400);
  const failed = await read(await call(operator, `/servers/${srv.id}/backups/restore?stream=1`, 'POST', { filepath: `${out}/none.sql`, type: 'database' }));
  assert.match(failed.at(-1).error, /File not found/);

  // SQLite: stopped while copying, then for real.
  const [db, copy] = [path.join(tmp, 'app.sqlite'), path.join(out, 'sqlite_a_20261223000000.sqlite')];
  fs.writeFileSync(db, 'old', { mode: 0o640 });
  fs.writeFileSync(`${db}-wal`, 'journal');
  fs.writeFileSync(copy, 'new');
  const script = buildRestoreScript({ filepath: copy, type: 'database', targetDir: db });
  tool('cat', `/bin/cat; sleep 5`);
  await assert.rejects(streamAsRoot(target, script, { timeoutMs: 1000 }), /timed out/);
  assert.equal(fs.readFileSync(db, 'utf8'), 'old');
  assert.ok(!fs.existsSync(`${db}.partial`));
  fs.rmSync(path.join(bin, 'cat'));
  assert.equal((await streamAsRoot(target, script)).code, 0);
  assert.equal(fs.readFileSync(db, 'utf8'), 'new');
  assert.equal(fs.statSync(db).mode & 0o777, 0o640);
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('app.sqlite')), ['app.sqlite'], 'the old journal is gone');
  fs.rmSync(copy);
}

assert.equal((await streamAsRoot(target, stopTagged('nothing'))).code, 0);
console.log('backup jobs ok');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
