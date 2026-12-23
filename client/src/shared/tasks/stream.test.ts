// Run: npx tsx src/shared/tasks/stream.test.ts
import assert from 'node:assert/strict';
import { readTaskStream, type StreamSource } from './stream.js';

const sse = (events: unknown[], breaks = false) =>
  new Response(new ReadableStream({
    start(c) {
      for (const e of events) c.enqueue(new TextEncoder().encode(typeof e === 'string' ? e : `data: ${JSON.stringify(e)}\n\n`));
      if (breaks) setTimeout(() => c.error(new Error('network')), 5); else c.close();
    }
  }));
const run = async (src: Partial<StreamSource>) => {
  let log = '';
  const jobs: string[] = [];
  const waits: number[] = [];
  const end = await readTaskStream({
    resume: async () => { throw new Error('no resume expected'); },
    onChunk: (c) => { log += c; }, onJob: (id) => jobs.push(id), wait: async (ms) => { waits.push(ms); }, ...src
  });
  return { end, log, jobs, waits };
};

// Plain tasks: done, failed, sudo needed, and a connection that ends without a result is not a success.
assert.equal((await run({ open: async () => sse([{ type: 'chunk', chunk: 'a' }, ': ping\n\n', { type: 'done', ok: true }]) })).end.ok, true);
assert.equal((await run({ open: async () => sse([{ type: 'done', ok: false, exitCode: 2 }]) })).end.error, 'Exit code 2');
assert.equal((await run({ open: async () => sse([{ type: 'done', ok: false, exitCode: 2, error: 'Access denied' }]) })).end.error, 'Access denied');
assert.deepEqual((await run({ open: async () => sse([{ type: 'done', ok: true, result: { item: 1 } }]) })).end.result, { item: 1 });
assert.equal((await run({ open: async () => sse([{ type: 'done', ok: false, exitCode: 126 }]) })).end.sudoRequired, true);
await assert.rejects(run({ open: async () => sse([{ type: 'chunk', chunk: 'a' }]) }), /connection was lost/);
await assert.rejects(run({ open: async () => new Response('{"error":"Bad port"}', { status: 400 }) }), /Bad port/);

// A job: the stream breaks twice, 7Server is unreachable and then answers 502, and no output is lost or repeated.
{
  const asked: number[] = [];
  const answers = [
    () => { throw new TypeError('Failed to fetch'); },
    () => new Response('bad gateway', { status: 502 }),
    () => sse([{ type: 'job', id: 'j1' }, { type: 'chunk', chunk: 'two ', offset: 8 }]),
    () => sse([{ type: 'job', id: 'j1' }, { type: 'chunk', chunk: 'three', offset: 13 }, { type: 'done', ok: true }])
  ];
  const r = await run({
    open: async () => sse([{ type: 'job', id: 'j1' }, { type: 'chunk', chunk: 'one ', offset: 4 }], true),
    resume: async (_id, after) => { asked.push(after); return answers.shift()!(); }
  });
  assert.deepEqual([r.log, r.end.ok, r.jobs], ['one two three', true, ['j1']]);
  assert.deepEqual(asked, [4, 4, 4, 8]);
}

// Following an existing job, one that 7Server no longer knows, and one that was cancelled elsewhere.
assert.equal((await run({ jobId: 'j2', resume: async (id, after) => sse([{ type: 'job', id }, { type: 'chunk', chunk: `from ${after}` }, { type: 'done', ok: true }]) })).log, 'from 0');
await assert.rejects(run({ jobId: 'j3', resume: async () => new Response('{"error":"gone"}', { status: 404 }) }), /gone/);
assert.equal((await run({ jobId: 'j4', resume: async () => sse([{ type: 'error', error: 'x', reason: 'cancelled' }]) })).end.reason, 'cancelled');
console.log('task stream ok');
