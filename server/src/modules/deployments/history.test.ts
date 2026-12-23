// Run: npx tsx src/modules/deployments/history.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-history-'));
process.env.VPSHUB_DATA_DIR = dir;
process.env.DEPLOY_HISTORY_KEEP = '5';

// ---- a database of v0.8.0 or older: one JSON value, newest first
const old = new DatabaseSync(path.join(dir, '7server.db'));
old.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, data TEXT NOT NULL)');
const legacy = ['new', 'mid', 'old'].map((id) => ({
  id, serverId: 's', appName: 'shop', branch: 'main', trigger: 'manual', status: id === 'new' ? 'running' : 'success', startedAt: '2026-01-01T00:00:00.000Z',
  ...(id === 'old' ? {} : { logSnippet: `log of ${id}` }), ...(id === 'mid' ? { spec: { env: [{ key: 'A', value: 'cipher' }] } } : {})
}));
old.prepare('INSERT INTO kv (key, data) VALUES (?, ?)').run('deploy_history', JSON.stringify(legacy));
old.close();

const db = await import('../../infra/db.js');
const store = await import('./store.js');
const { readableLog, stageClock } = await import('./stages.js');
const ids = (app = 'shop') => store.listDeployHistory('s', app).map((r) => r.id);

assert.deepEqual(ids(), ['new', 'mid', 'old']);
assert.deepEqual(store.listDeployHistory('s', 'shop').map((r) => [r.hasLog, r.hasConfig]), [[true, false], [true, true], [false, false]]);
assert.equal(store.getDeployLog('s', 'shop', 'mid'), 'log of mid');
assert.equal(store.getDeployLog('s', 'shop', 'old'), null);
assert.ok(!('logSnippet' in store.getDeployRecord('s', 'shop', 'mid')!));
assert.equal(db.getKv('deploy_history', null), null, 'moved, not copied');
db.__closeDb();
assert.deepEqual(ids(), ['new', 'mid', 'old'], 'and only once');

// ---- a restart
const [stuck, ...none] = store.failInterruptedDeploys();
assert.deepEqual([stuck.id, stuck.status, none.length], ['new', 'failed', 0]);
assert.match(store.getDeployLog('s', 'shop', 'new')!, /restarted while/);
assert.deepEqual(store.failInterruptedDeploys(), []);

// ---- the limit counts per app, and the last successful deploy stays
const add = (appName: string, status: 'success' | 'failed', log?: string) => {
  const { id } = store.createDeployRecord({ serverId: 's', appName, branch: 'main', trigger: 'manual' });
  store.startDeployRecord(id);
  store.finishDeployRecord(id, { status, log });
  return id;
};
const blog = add('blog', 'success');
const failed = Array.from({ length: 8 }, () => add('shop', 'failed'));
assert.deepEqual(ids(), [...failed.reverse().slice(0, 5), 'mid']);
assert.deepEqual(ids('blog'), [blog], 'another app is not affected');
const good = add('shop', 'success');
add('shop', 'failed');
assert.ok(ids().includes(good) && !ids().includes('mid') && ids().length === 5, 'only the latest successful one is an exception');

// ---- the log and what is read from it
const long = `${'first error ✓\n'.repeat(1)}${'x'.repeat(99)}\n`.padEnd(700_000, 'line\n');
assert.equal(store.getDeployLog('s', 'shop', add('shop', 'failed', long)), long.trim(), 'kept as a whole');
assert.equal(store.getDeployLog('s', 'blog', good), null, 'only through its own app');
assert.equal(store.getDeployLog('other', 'shop', good), null);
assert.equal(readableLog('@@STAGE build\r\n\x1b[31mred\x1b[0m\n__7SERVER_EXIT_CODE:0\nend'), '=== build ===\nred\nend');
const sha = 'a'.repeat(40);
assert.equal(store.extractCommitMessage(`x\nCommit: ${sha}\nMessage: fix: "quotes" $(x)\r\nMessage: no`), 'fix: "quotes" $(x)');
assert.equal(store.extractCommitMessage(`Message: no\nCommit: ${sha}\nother`), undefined);

let now = 0;
const clock = stageClock(() => now);
clock.read('@@STA');
now = 1000;
clock.read('GE clone\nCommit: x\n@@STAGE in');
now = 3000;
clock.read('stall\nprints @@STAGE fake\n');
now = 10_000;
assert.deepEqual(clock.end(), [{ id: 'clone', ms: 2000 }, { id: 'install', ms: 7000 }]);
assert.deepEqual(stageClock().end(), []);

// ---- deleting
const spec = { env: [] } as any;
const { id } = store.createDeployRecord({ serverId: 's', appName: 'shop', branch: 'main', trigger: 'manual' });
store.finishDeployRecord(id, { status: 'success', spec, log: 'kept' });
store.deleteDeployConfig('s', 'shop');
assert.ok(store.listDeployHistory('s', 'shop').every((r) => !r.hasConfig), 'the settings of a deleted app are gone');
assert.equal(store.getDeployLog('s', 'shop', id), 'kept');
db.deleteDeploysOf('s');
assert.deepEqual([...ids(), ...ids('blog')], []);

db.__closeDb();
fs.rmSync(dir, { recursive: true, force: true });
console.log('deploy history ok');
