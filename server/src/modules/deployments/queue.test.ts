import assert from 'node:assert/strict';
import { DeploySkipped, MAX_DEPLOYS_PER_SERVER, waitForDeployTurn, type DeployTurn } from './queue.js';

const tick = () => new Promise((ok) => setImmediate(ok));
const log: string[] = [];
const enter = (name: string, turn: Partial<DeployTurn> = {}) => {
  const job = { release: () => {}, error: undefined as unknown, waited: '' };
  waitForDeployTurn({ serverId: 's1', appName: 'shop', onWait: (r) => (job.waited = r), ...turn }).then(
    (release) => { log.push(name); job.release = release; },
    (e) => { job.error = e; }
  );
  return job;
};

// One at a time per app; of the waiting pushes only the newest runs, manual deploys are never dropped.
const push1 = enter('push1', { replaceable: true });
const push2 = enter('push2', { replaceable: true });
const manual = enter('manual');
const push3 = enter('push3', { replaceable: true });
await tick();
assert.deepEqual(log, ['push1']);
assert.equal(push1.waited, '');
assert.match(push2.waited, /Another deploy of shop is running/);
assert.ok(push2.error instanceof DeploySkipped);
push1.release();
push1.release(); // releasing twice must not free someone else's turn
await tick();
assert.deepEqual(log, ['push1', 'manual']);
manual.release();
await tick();
assert.deepEqual(log, ['push1', 'manual', 'push3']);

// Another app on the same server may run next to it, up to the limit; another server is independent.
assert.equal(MAX_DEPLOYS_PER_SERVER, 2);
const blog = enter('blog', { appName: 'blog' });
const docs = enter('docs', { appName: 'docs' });
const other = enter('other', { serverId: 's2' });
await tick();
assert.deepEqual(log.slice(3), ['blog', 'other']);
assert.match(docs.waited, /already running on this server/);

// Cancelling a waiting deploy frees its place without starting it.
const ac = new AbortController();
const cancelled = enter('cancelled', { signal: ac.signal });
ac.abort();
await tick();
assert.match(String(cancelled.error), /Cancelled while waiting/);
for (const j of [push3, blog, other]) j.release();
await tick();
assert.deepEqual(log.slice(5), ['docs']);
docs.release();

// An app name on one server never blocks the same name elsewhere, and nothing is left behind.
const last = enter('last');
await tick();
assert.equal(log.at(-1), 'last');
last.release();
console.log('deploy queue ok');
