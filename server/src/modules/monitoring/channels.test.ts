// Run: npx tsx src/modules/monitoring/channels.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';

process.env.VPSHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-channels-'));
const { getKv, setKv } = await import('../../infra/db.js');
const { decrypt, encrypt } = await import('../../infra/crypto.js');
const { createServer, deleteServer } = await import('../servers/store.js');

// ---- The channels of v0.12.0 move over, and stay readable for that version.
const DISCORD = 'https://discord.com/api/webhooks/1/abc';
setKv('monitor_settings', { enabled: false, intervalSec: 90, discordWebhook: encrypt(DISCORD), telegramBotToken: encrypt('1:tok'), telegramChatId: '-100', customWebhookUrl: '' });
const { addChannel, hasAlertChannel, listChannels, loadChannels, notify, removeChannel, testChannel, updateChannel } = await import('./channels.js');
const { applyUptimeAlerts, evaluateMetrics, getSettings, thresholdsOf, updateSettings } = await import('./monitor.js');
{
  const [d, t] = listChannels();
  assert.deepEqual([d.type, d.servers, d.minSeverity, d.hasSecret, t.type, t.chatId], ['discord', null, 'info', true, 'telegram', '-100']);
  loadChannels();
  assert.equal(listChannels()[0].id, d.id, 'the same channel after a restart');
  assert.ok(!/abc|tok/.test(JSON.stringify([listChannels(), getSettings()])), 'no secret in what the dashboard gets');
  removeChannel(t.id);
  updateSettings({ intervalSec: 120 });
  const stored = getKv<any>('monitor_settings', {});
  assert.deepEqual([decrypt(stored.discordWebhook), stored.telegramBotToken, stored.telegramChatId, stored.intervalSec], [DISCORD, '', '', 120]);
  assert.ok(!JSON.stringify(getSettings()).includes('discordWebhook'));
  removeChannel(d.id);
  assert.equal(getKv<any>('monitor_settings', {}).discordWebhook, '', 'a deleted webhook does not stay behind');
  loadChannels();
  assert.deepEqual(listChannels(), [], 'and does not come back');
}

// ---- Input
const web = createServer({ name: 'web', host: '10.0.0.1', password: 'x' }).id;
const dbs = createServer({ name: 'db', host: '10.0.0.2', password: 'x' }).id;
const MAIL = { type: 'email', host: 'smtp.example.com', port: 587, username: 'me', password: 'pw', from: 'a@example.com', to: 'b@example.com, c@example.com' };
const refuses = (body: object, code: string) => assert.throws(() => addChannel(body), (e: any) => e.code === code, code);
refuses({ type: 'discord', url: 'https://evil.example/x' }, 'DISCORD_URL_INVALID');
refuses({ type: 'webhook', url: 'ftp://x' }, 'WEBHOOK_URL_INVALID');
refuses({ type: 'telegram', token: 'x' }, 'TELEGRAM_FIELDS');
refuses({ ...MAIL, host: 'a b' }, 'EMAIL_HOST');
refuses({ ...MAIL, port: 70000 }, 'EMAIL_PORT');
refuses({ ...MAIL, from: 'a@x.com\r\nBcc: z@x.com' }, 'EMAIL_ADDRESS');
refuses({ ...MAIL, to: 'b@example.com, nope' }, 'EMAIL_ADDRESS');
refuses({ ...MAIL, to: ' ' }, 'EMAIL_TO');
refuses({ ...MAIL, password: '' }, 'EMAIL_PASSWORD');
refuses({ type: 'discord', url: DISCORD, servers: [] }, 'CHANNEL_SERVERS');
refuses({ type: 'discord', url: DISCORD, servers: ['gone'] }, 'CHANNEL_SERVERS');
{
  const [m] = addChannel(MAIL);
  assert.deepEqual([m.name, m.to, m.security, m.hasSecret], ['Email', ['b@example.com', 'c@example.com'], 'starttls', true]);
  assert.throws(() => updateChannel(m.id, { host: 'evil.example' }), (e: any) => e.code === 'EMAIL_PASSWORD_AGAIN');
  assert.equal(updateChannel(m.id, { port: 465, security: 'tls', type: 'discord' })[0].type, 'email', 'the type stays');
  assert.equal(updateChannel(m.id, { username: '' })[0].hasSecret, false, 'no login, no stored password');
  removeChannel(m.id);
  assert.throws(() => updateChannel(m.id, {}), (e: any) => e.status === 404);
}

// ---- Who gets what
const got: Record<string, any[]> = {};
let answer = (_url: string): Response | Error => new Response('{}');
globalThis.fetch = (async (url: any, init: any) => {
  const res = answer(String(url));
  if (res instanceof Error) throw res;
  if (res.ok) (got[new URL(url).pathname.slice(1)] ??= []).push(JSON.parse(init.body));
  return res;
}) as typeof fetch;
const hook = (name: string, over: object = {}) => addChannel({ type: 'webhook', name, url: `https://hooks.example.com/${name}`, ...over }).at(-1)!.id;
const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));
const taken = async () => {
  await settle();
  const names = Object.keys(got).sort();
  for (const n of names) delete got[n];
  return names.join(' ');
};
hook('all');
const onlyWeb = hook('web', { servers: [web] });
hook('critical', { minSeverity: 'critical' });
hook('manual', { servers: [''] });
hook('off', { enabled: false });

notify('x', 'alert', { serverIds: [web] });
assert.equal(await taken(), 'all critical web');
notify('x', 'alert', { serverIds: [dbs], severity: 'warning' });
assert.equal(await taken(), 'all');
notify('x', 'ok', { serverIds: [dbs, web], severity: 'critical' });
assert.equal(await taken(), 'all critical web', 'a domain on two servers, and the recovery of something critical');
notify('x', 'info');
assert.equal(await taken(), 'all manual', 'without a server');

const site = (over: object) => ({ serverId: dbs, serverName: 'db', domain: 'a.example.com', url: 'https://a.example.com', status: 502, ms: 1, sslDaysLeft: 60, checkedAt: 0, ...over }) as any;
updateSettings({ alertAfterFailures: 1, alertAfterMin: 0 });
applyUptimeAlerts([site({}), site({ serverId: web })]);
assert.equal(await taken(), 'all critical web');
applyUptimeAlerts([site({ status: 200, sslDaysLeft: 3 })]);
assert.equal(await taken(), 'all critical');
applyUptimeAlerts([site({ status: 502, domain: 'https://x.example', custom: true, serverId: '', serverName: '' })]);
assert.equal(await taken(), 'all critical manual');

assert.equal(hasAlertChannel(dbs), true);
// A server that is deleted leaves its channel with nothing, not with everything.
const old = createServer({ name: 'old', host: '10.0.0.3', password: 'x' }).id;
updateChannel(onlyWeb, { servers: [old] });
deleteServer(old);
assert.deepEqual(listChannels().find((c) => c.id === onlyWeb)!.servers, []);
assert.deepEqual(updateChannel(onlyWeb, { name: 'web2' }).find((c) => c.id === onlyWeb)!.servers, []);
notify('x', 'alert', { serverIds: [web] });
assert.equal(await taken(), 'all critical');
for (const c of listChannels()) removeChannel(c.id);
assert.equal(hasAlertChannel(web), false);

// ---- Limits of a single server
updateSettings({ thresholds: { cpu: 90, mem: 90, disk: 90 }, serverThresholds: { [dbs]: { cpu: 99, disk: '' }, gone: { cpu: 1 }, [web]: {} } });
assert.deepEqual(getSettings().serverThresholds, { [dbs]: { cpu: 99 } });
assert.deepEqual([thresholdsOf(dbs), thresholdsOf(web)], [{ cpu: 99, mem: 90, disk: 90 }, { cpu: 90, mem: 90, disk: 90 }]);
hook('cpu');
for (const id of [web, dbs]) evaluateMetrics('n', id, { cpuUsagePercent: 95 }, thresholdsOf(id));
await settle();
assert.deepEqual([got.cpu.length, got.cpu[0].severity], [1, 'warning'], '95% is fine for the server with a limit of 99%');
updateSettings({ intervalSec: 60 });
assert.deepEqual(getSettings().serverThresholds, { [dbs]: { cpu: 99 } }, 'saving something else keeps them');
await taken();
for (const c of listChannels()) removeChannel(c.id);

// ---- Retries: in order, with pauses, and not for what can never work
{
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const pass = async (sec: number) => { mock.timers.tick(sec * 1000); await settle(); };
  const tries: string[] = [];
  const down = (url: string) => { tries.push(url); return Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  const id = hook('r');
  const me = () => listChannels()[0];
  answer = down;
  notify('down', 'alert');
  await settle();
  notify('up again', 'ok');
  await settle();
  assert.deepEqual([tries.length, me().waiting, me().delivery?.ok, me().delivery?.code, me().delivery?.vars?.detail], [1, 2, false, 'NOTIFY_UNREACHABLE', 'ENOTFOUND']);
  await pass(14);
  assert.equal(tries.length, 1);
  await pass(1);
  await pass(30);
  assert.equal(tries.length, 3);
  answer = () => new Response('{}');
  await pass(60);
  assert.deepEqual(got.r.map((m) => m.message), ['down\n(sent 2 min late)', 'up again\n(sent 2 min late)']);
  assert.deepEqual([me().waiting, me().delivery?.ok], [0, true]);

  // Too many requests: as long as the other side asks.
  tries.length = 0;
  answer = (url) => { tries.push(url); return new Response('{}', { status: 429, headers: { 'retry-after': '100' } }); };
  notify('a', 'info');
  await settle();
  await pass(99);
  assert.equal(tries.length, 1);
  await pass(1);
  assert.equal(tries.length, 2);
  // A working test sends what was waiting.
  answer = () => new Response('{}');
  await testChannel(id);
  await settle();
  assert.equal(me().waiting, 0);

  // Refused for good: once.
  tries.length = 0;
  answer = (url) => { tries.push(url); return new Response('{}', { status: 404 }); };
  notify('b', 'info');
  await settle();
  await pass(600);
  assert.deepEqual([tries.length, me().waiting, me().delivery?.code], [1, 0, 'NOTIFY_REFUSED']);
  await assert.rejects(testChannel(id), (e: any) => e.code === 'NOTIFY_REFUSED');

  // Given up after an hour; the queue has a limit; turning the channel off empties it.
  answer = down;
  notify('lost', 'info');
  await settle();
  for (let i = 0; i < 65; i++) await pass(60);
  assert.equal(me().waiting, 0);
  for (let i = 0; i < 60; i++) notify(String(i), 'info');
  await settle();
  assert.equal(me().waiting, 50);
  tries.length = 0;
  updateChannel(id, { enabled: false });
  await pass(600);
  assert.deepEqual([me().waiting, tries.length], [0, 0]);
  // The last result is still known after a restart.
  loadChannels();
  assert.equal(me().delivery?.ok, false);
  removeChannel(id);
  mock.timers.reset();
}

// ---- Email, with a mail server that speaks just enough SMTP
{
  const mails: string[] = [];
  let logins: string[] = [], refuse = '', refused = 0;
  const smtp = net.createServer((sock) => {
    let data: string | null = null, rest = '';
    sock.write('220 test\r\n');
    sock.on('error', () => {});
    sock.on('data', (chunk) => {
      const lines = (rest + chunk).split('\r\n');
      rest = lines.pop()!;
      for (const line of lines) {
        if (data !== null) {
          if (line === '.') { mails.push(data); data = null; sock.write('250 ok\r\n'); } else data += `${line}\n`;
          continue;
        }
        const verb = line.split(' ')[0].toUpperCase();
        if (verb === 'AUTH') logins.push(Buffer.from(line.split(' ')[2], 'base64').toString().replace(/\0/g, '|'));
        if (refuse.startsWith(verb + ' ')) { refused++; sock.write(`${refuse.slice(verb.length + 1)}\r\n`); }
        else if (verb === 'STARTTLS') sock.write('502 no\r\n');
        else if (verb === 'EHLO') sock.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (verb === 'AUTH') sock.write('235 ok\r\n');
        else if (verb === 'DATA') { data = ''; sock.write('354 go\r\n'); }
        else if (verb === 'QUIT') sock.end('221 bye\r\n');
        else sock.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  const { port } = smtp.address() as net.AddressInfo;
  const { id } = addChannel({ ...MAIL, host: '127.0.0.1', port, security: 'none' }).at(-1)!;
  await testChannel(id);
  assert.deepEqual(logins, ['|me|pw']);
  notify('🔴 **web\\_1** is unreachable\nmore', 'alert', { serverIds: [web] });
  while (mails.length < 2) await new Promise((r) => setTimeout(r, 10));
  assert.match(mails[1], /^From: 7Server <a@example\.com>$/m);
  assert.match(mails[1], /^To: b@example\.com, c@example\.com$/m);
  const subject = /^Subject: ((?:.*\n[ \t])*.*)/m.exec(mails[1])![1].replace(/\n[ \t]/g, '');
  assert.equal(subject.replace(/\?==\?UTF-8\?Q\?/g, '').replace(/^=\?UTF-8\?Q\?|\?=$/g, '').replace(/_/g, ' ').replace(/(?:=[0-9A-F]{2})+/g, (s) => Buffer.from(s.replace(/=/g, ''), 'hex').toString()), '🔴 web_1 is unreachable');

  const fails = async (reply: string, code: string, waits: number) => {
    [refuse, refused] = [reply, 0];
    await assert.rejects(testChannel(id), (e: any) => e.code === code && !e.message.includes('pw'), code);
    notify('again', 'info');
    while (refused < 2) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(listChannels()[0].waiting, waits, code);
    refuse = '';
    updateChannel(id, { enabled: false });
    updateChannel(id, { enabled: true });
  };
  await fails('AUTH 535 wrong', 'EMAIL_LOGIN', 0);
  await fails('MAIL 550 no', 'EMAIL_REFUSED', 0);
  await fails('MAIL 451 later', 'EMAIL_REFUSED', 1);
  // STARTTLS is asked for, and the server has none: no login without encryption.
  logins = [];
  updateChannel(id, { security: 'starttls' });
  await assert.rejects(testChannel(id), (e: any) => /^EMAIL_/.test(e.code));
  assert.deepEqual(logins, []);
  smtp.close();
  await new Promise((r) => smtp.once('close', r));
  updateChannel(id, { security: 'none' });
  await assert.rejects(testChannel(id), (e: any) => e.code === 'EMAIL_UNREACHABLE');
  assert.equal(listChannels()[0].delivery?.code, 'EMAIL_UNREACHABLE');
}

console.log('channel tests ok');
process.exit(0);
