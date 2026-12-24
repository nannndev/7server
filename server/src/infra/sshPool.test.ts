// Shared SSH connections, against a small SSH server inside this test.
// Run: npx tsx src/infra/sshPool.test.ts
import assert from 'node:assert/strict';
import net, { type AddressInfo } from 'node:net';
import ssh2 from 'ssh2';

const { closeConnectionsOf, createSSHClient, executeCommand, executeCommandStream, withSftp } = await import('./ssh.js');
const { createSshPool } = await import('./sshPool.js');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean, what: string) => { for (let i = 0; !ok(); i++) { if (i > 200) throw new Error(`timed out: ${what}`); await wait(20); } };

let logins = 0;
let open = 0;
let maxSessions = 10;
let ran: string[] = [];
const sockets = new Set<net.Socket>();
/** Commands: "echo x", "sleep ms", "hang", "big", "whoami". */
const sshd = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private] }, (client) => {
  let user = '';
  let sessions = 0;
  client.on('error', () => {});
  client.on('close', () => { open--; });
  client.on('authentication', (ctx) => {
    if (ctx.method === 'none') return ctx.reject(['password']);
    if (ctx.method !== 'password' || ctx.password === 'wrong') return ctx.reject();
    user = `${ctx.username}:${ctx.password}`;
    ctx.accept();
  });
  client.on('ready', () => { logins++; open++; });
  client.on('request', (_accept, reject) => reject?.());
  client.on('session', (accept, reject) => {
    if (sessions >= maxSessions) return reject();
    sessions++;
    const session = accept();
    session.on('close', () => { sessions--; });
    session.on('sftp', (ok) => { const s = ok(); s.on('REALPATH', (id) => s.name(id, [{ filename: '/home', longname: '', attrs: {} as any }])); });
    session.on('exec', (ok, _no, info) => {
      ran.push(info.command);
      const stream = ok();
      stream.on('error', () => {});
      const [cmd, arg] = info.command.split(' ');
      const answer = (text: string) => { stream.write(text); stream.exit(0); stream.end(); };
      if (cmd === 'echo') answer(arg);
      else if (cmd === 'whoami') answer(user);
      else if (cmd === 'big') answer('x'.repeat(200_000));
      else if (cmd === 'sleep') setTimeout(() => { try { answer('slept'); } catch {} }, Number(arg));
    });
  });
});
/** A proxy, so a connection can go silent without being closed, as after a power cut. */
const proxy = net.createServer((a) => {
  const b = net.connect((sshd.address() as AddressInfo).port, '127.0.0.1');
  sockets.add(a);
  a.on('close', () => sockets.delete(a));
  for (const s of [a, b]) s.on('error', () => {});
  a.pipe(b).pipe(a);
});
await new Promise<void>((r) => sshd.listen(0, '127.0.0.1', () => r()));
await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', () => r()));
const server = (id: string, o = {}): any => ({ id, name: id, host: '127.0.0.1', port: (proxy.address() as AddressInfo).port, username: 'u', authType: 'password', password: 'p', ...o });
const reset = () => { logins = 0; ran = []; };

// ---- one login for commands after each other and at the same time
const a = server('a');
for (let i = 0; i < 5; i++) assert.equal((await executeCommand(a, `echo ${i}`)).stdout, String(i));
for (let n = 0; n < 3; n++) assert.deepEqual((await Promise.all(Array.from({ length: 5 }, (_, i) => executeCommand(a, `echo ${i}`)))).map((r) => r.stdout), [...'01234']);
assert.equal(await withSftp(a, (s) => new Promise((ok, no) => s.realpath('.', (e, p) => (e ? no(e) : ok(p))))), '/home');
assert.equal(logins, 1);
assert.equal((await executeCommand(a, 'big')).stdout.length, 200_000);
const cut = await executeCommand(a, 'big', 5000, { maxBytes: 1000 });
assert.deepEqual([cut.stdout.length, cut.truncated], [1000, true]);
assert.equal(logins, 1);

// ---- more at once than one connection takes: a second one, never a wait
await Promise.all(Array.from({ length: 9 }, () => executeCommand(a, 'sleep 100')));
assert.equal(logins, 2);

// ---- a command that times out leaves the others alone, and new ones get a new connection
reset();
const b = server('b');
const slow = executeCommand(b, 'sleep 600');
await until(() => ran.length === 1, 'slow command');
await assert.rejects(executeCommand(b, 'hang', 200), (e: any) => e.name === 'TimeoutError' && /timed out after 0.2s/.test(e.message));
assert.equal(logins, 1);
assert.equal((await executeCommand(b, 'echo new')).stdout, 'new');
assert.equal(logins, 2);
assert.equal((await slow).stdout, 'slept');

// ---- cancelling a long operation leaves the others alone too
reset();
const c = server('c');
const other = executeCommand(c, 'sleep 400');
const stop = new AbortController();
const long = executeCommandStream(c, 'hang', () => {}, 5000, { signal: stop.signal });
await until(() => ran.length === 2, 'long operation');
stop.abort();
await assert.rejects(long, (e: any) => e.name === 'AbortError');
assert.equal((await other).stdout, 'slept');

// ---- other credentials, or a changed server: never the old connection
reset();
const d = server('d');
assert.equal((await executeCommand(d, 'whoami')).stdout, 'u:p');
assert.equal((await executeCommand({ ...d, password: 'p2' }, 'whoami')).stdout, 'u:p2');
await assert.rejects(executeCommand({ ...d, password: 'wrong' }, 'whoami'), /authentication/i);
await assert.rejects(Promise.all([1, 2].map(() => executeCommand({ ...d, password: 'wrong' }, 'whoami'))), /authentication/i);
assert.equal((await executeCommand(server('d2'), 'whoami')).stdout, 'u:p');
assert.equal(logins, 3);
await wait(50);
const before = open;
const running = executeCommand(d, 'sleep 200');
await until(() => ran.at(-1) === 'sleep 200', 'running command');
closeConnectionsOf('d');
assert.equal((await running).stdout, 'slept', 'a running command finishes');
await until(() => open === before - 2, 'connections of the server close');

// ---- the server allows fewer commands per connection
reset();
maxSessions = 2;
const e = server('e');
assert.equal((await Promise.all(Array.from({ length: 6 }, () => executeCommand(e, 'sleep 50')))).length, 6);
assert.equal(ran.length, 6, 'none ran twice');
assert.ok(logins <= 4, `${logins} logins`);
maxSessions = 10;

// ---- the connection breaks between two commands
reset();
const f = server('f');
await executeCommand(f, 'echo 1');
for (const s of sockets) s.destroy();
await wait(100);
assert.equal((await executeCommand(f, 'echo 2')).stdout, '2');
assert.deepEqual([logins, ran], [2, ['echo 1', 'echo 2']]);

// ---- idle time, age, and a connection that went silent
const pool = (idle: number, age?: number, check?: number) => {
  const p = createSshPool(createSSHClient, idle, age, check);
  const run = (s: any, cmd: string) => new Promise<string>((ok, no) => {
    p.open<any>(s, (conn, cb) => conn.exec(cmd, cb), 3000, (ch, release) => { let out = ''; ch.on('data', (x: Buffer) => { out += x; }).on('close', () => { release(); ok(out); }); }).catch(no);
  });
  return { ...p, run };
};
const g = server('g');
for (const [name, p, expected] of [['kept', pool(60_000), 1], ['unused too long', pool(50), 2], ['too old', pool(60_000, 50), 2], ['switched off', pool(0), 2]] as const) {
  reset();
  await p.run(g, 'echo 1');
  await wait(150);
  if (name !== 'kept' && name !== 'too old') assert.equal(p.size(), 0, name);
  assert.equal(await p.run(g, 'echo 2'), '2');
  assert.equal(logins, expected, name);
  p.close('g');
  assert.equal(p.size(), 0);
}
{
  reset();
  const p = pool(60_000, undefined, 50);
  await p.run(g, 'echo 1');
  await wait(100);
  await p.run(g, 'echo 2');
  assert.equal(logins, 1, 'a connection that answers is used again');
  for (const s of sockets) { s.pause(); s.unpipe(); }
  await wait(100);
  assert.equal(await p.run(g, 'echo 3'), '3');
  assert.deepEqual([logins, ran], [2, ['echo 1', 'echo 2', 'echo 3']]);
}
console.log('ssh pool: all tests passed');
process.exit(0);
