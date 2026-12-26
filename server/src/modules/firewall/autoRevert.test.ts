// Run: npx tsx src/modules/firewall/autoRevert.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { onTrial, oneAtATime, trialScript } from './autoRevert.js';

// ---- What 7Server does with the answer of the login
const DIR = '/run/7server-ufw.abc123';
async function attempt(logins: boolean[], { kept = true, undoneAt = 40, loginMs = 1000 } = {}) {
  let time = 0;
  const ran: string[] = [];
  const result = await onTrial('ufw deny 5432', {
    run: async (script) => {
      const what = script.includes('mktemp') ? 'change' : script.includes('kept') ? 'keep' : 'check';
      ran.push(`${what}@${time / 1000}`);
      if (what === 'change') return `Rule added\n7SERVER_TRIAL ${DIR}\n`;
      return what === 'keep' ? (kept ? '7SERVER_KEPT\n' : '') : time / 1000 >= undoneAt ? '7SERVER_UNDONE\n' : '';
    },
    login: async () => { time += loginMs; return logins.shift() ?? false; },
    sleep: async (ms) => { time += ms; },
    now: () => time
  }).then(() => 'kept', (e) => e.code);
  return { result, ran };
}
assert.deepEqual(await attempt([true]), { result: 'kept', ran: ['change@0', 'keep@1'] });
assert.equal((await attempt([false, true])).result, 'kept', 'one lost connection does not undo a good change');
// It only reports "undone" once the server had the time for it.
assert.deepEqual(await attempt([false, false]), { result: 'FIREWALL_REVERTED', ran: ['change@0', 'check@41'] });
assert.deepEqual(await attempt([false, false], { undoneAt: 44 }), { result: 'FIREWALL_REVERTED', ran: ['change@0', 'check@41', 'check@43', 'check@45'] });
assert.equal((await attempt([true], { kept: false })).result, 'FIREWALL_REVERTED', 'the countdown was faster');
assert.equal((await attempt([false, false], { undoneAt: Infinity })).result, 'FIREWALL_NOT_REVERTED');
// Slow failures: two of them must fit in before the server undoes the change, and in the 60 seconds of a proxy.
assert.deepEqual((await attempt([false, false], { loginMs: 15_000 })).ran, ['change@0', 'check@41']);
await assert.rejects(onTrial('x', { run: async () => 'odd', login: async () => true }), { code: 'FIREWALL_EXIT' });

// ---- One change at a time per server, also after a failed one
const log: string[] = [];
const job = (id: string, name: string, fail = false) => oneAtATime(id, async () => {
  log.push(`${name}+`);
  await new Promise((r) => setTimeout(r, 20));
  log.push(`${name}-`);
  if (fail) throw new Error(name);
});
await Promise.allSettled([job('s1', 'a', true), job('s1', 'b'), job('s2', 'c')]);
assert.ok(log.indexOf('b+') > log.indexOf('a-') && log.indexOf('c+') < log.indexOf('a-'));

// ---- The script on the server, with a ufw that only writes its files
if (process.platform !== 'win32') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-ufw-'));
  const at = (p: string) => path.join(root, p);
  for (const d of ['bin', 'run', 'etc/ufw']) fs.mkdirSync(at(d), { recursive: true });
  fs.writeFileSync(at('bin/ufw'), `#!/bin/sh
cd ${root}
echo "$*" >> calls
case "$1" in
  status) echo "Status: $(cat state)" ;;
  deny) echo "deny $2" >> etc/ufw/user.rules ;;
  fail) exit 3 ;;
  --force) [ "$2" = enable ] && echo active > state || echo inactive > state ;;
esac
`, { mode: 0o755 });
  const start = (state: string) => {
    fs.writeFileSync(at('state'), `${state}\n`);
    fs.writeFileSync(at('calls'), '');
    fs.writeFileSync(at('etc/ufw/user.rules'), 'allow 22\n');
  };
  const run = (script: string) => spawnSync('sh', ['-c', script.replaceAll('/run/', `${root}/run/`).replaceAll('/etc/ufw', `${root}/etc/ufw`).replaceAll('/lib/ufw', `${root}/lib/ufw`)],
    { encoding: 'utf8', env: { ...process.env, PATH: `${root}/bin:${process.env.PATH}` } });
  const rules = () => fs.readFileSync(at('etc/ufw/user.rules'), 'utf8');
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  try {
    // Nobody confirms: the old rules come back, and nothing stays behind.
    start('active');
    const t0 = Date.now();
    assert.match(run(trialScript('ufw deny 5432', 1)).stdout, /^7SERVER_TRIAL \S+\/run\/7server-ufw\.\w+$/m);
    assert.ok(Date.now() - t0 < 900, 'the countdown does not hold up the command');
    assert.equal(rules(), 'allow 22\ndeny 5432\n');
    await wait(1800);
    assert.equal(rules(), 'allow 22\n');
    assert.match(fs.readFileSync(at('calls'), 'utf8'), /^reload$/m);
    assert.deepEqual(fs.readdirSync(at('run')), []);

    // Turned on by the change: turned off again.
    start('inactive');
    run(trialScript('ufw deny 22 && ufw --force enable', 1));
    assert.equal(fs.readFileSync(at('state'), 'utf8'), 'active\n');
    await wait(1800);
    assert.equal(fs.readFileSync(at('state'), 'utf8'), 'inactive\n');
    assert.equal(rules(), 'allow 22\n');

    // Confirmed in time, with the commands 7Server sends.
    start('active');
    await onTrial('ufw deny 5432', { run: async (s) => { const o = run(s).stdout; return o.replaceAll(`${root}/run/`, '/run/'); }, login: async () => true, seconds: 1 });
    await wait(1800);
    assert.equal(rules(), 'allow 22\ndeny 5432\n');
    assert.deepEqual(fs.readdirSync(at('run')), []);

    // ufw refuses the change: its exit code, and no countdown left.
    start('active');
    assert.equal(run(trialScript('ufw fail', 1)).status, 3);
    assert.deepEqual(fs.readdirSync(at('run')), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
console.log('firewall auto-revert ok');
