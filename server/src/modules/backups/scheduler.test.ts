import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-schedule-'));
process.env.VPSHUB_DATA_DIR = tmp;
const { replaceDocs } = await import('../../infra/db.js');
const { createServer } = await import('../servers/store.js');
const { getProfiles, saveProfile } = await import('./service.js');
const { reportInterruptedBackups, runDue } = await import('./scheduler.js');

const server = createServer({ name: 'vps', host: '127.0.0.1', port: 1, username: 'x', password: 'x' } as any);
const base = { name: 'db', type: 'database', engine: 'mysql', target: 'shop', schedule: '0 2 * * *', timezone: 'Asia/Jakarta', retentionCount: 7, destination: 'local' } as const;
const save = (over: object = {}) => saveProfile(server.id, { ...base, ...over } as any);
/** Changes what the scheduler wrote down. */
const set = (over: object) => replaceDocs('backup_profiles', getProfiles(server.id).map(({ nextRunAt: _n, scheduleValid: _v, ...p }) => ({ ...p, ...over })), (p) => p.id);
const one = () => getProfiles(server.id)[0];
const clear = () => replaceDocs('backup_profiles', [] as any[], (p) => p.id);
let ran: string[] = [], said: string[] = [];
const tick = (at: string, run: any = async (p: any) => { ran.push(p.name); }) => {
  [ran, said] = [[], []];
  runDue((text, level) => said.push(`${level}: ${text}`), new Date(at), run);
  return [ran.length, said.length];
};

// --- Saving ---
for (const bad of [{ schedule: '0 2 * *' }, { schedule: '61 * * * *' }, { schedule: '0 0 30 2 *' }, { schedule: '@reboot' }, { timezone: 'Mars/Base' }, { id: 'gone' }]) assert.throws(() => save(bad), JSON.stringify(bad));
assert.equal(getProfiles(server.id).length, 0);
const p = save({ schedule: ' @daily ', lastRunAt: 'x', lastScheduledAt: 'y', onMissed: 'z' });
assert.ok(p.schedule === '@daily' && !p.lastRunAt && p.lastScheduledAt !== 'y' && p.onMissed === 'run', 'the scheduler owns its fields');
assert.ok(one().nextRunAt!.endsWith('T17:00:00.000Z'), 'midnight in Jakarta');
assert.deepEqual([one().scheduleValid, getProfiles('other').length], [true, 0]);
const edited = saveProfile(server.id, { id: p.id, type: 'files', target: '/srv', schedule: '0 2 * * *' });
assert.ok(edited.name === 'db' && !edited.engine && edited.createdAt === p.createdAt && getProfiles(server.id).length === 1);
clear();

// --- On time, in the time zone of the profile ---
save();
set({ lastScheduledAt: '2026-12-01T00:00:00Z' });
assert.deepEqual(tick('2026-12-01T18:59:50Z'), [0, 0]);
assert.deepEqual(tick('2026-12-01T19:00:10Z'), [1, 0], '02:00 in Jakarta');
assert.deepEqual(tick('2026-12-01T19:00:30Z'), [0, 0], 'once');
assert.deepEqual(tick('2026-12-02T19:08:00Z'), [1, 0], 'a short restart is not worth a message');

// --- 7Server was off for days: one backup, not one per day ---
assert.deepEqual(tick('2026-12-06T04:00:00Z'), [1, 1]);
assert.match(said[0], /^info: .*\*\*db\*\* on \*\*vps\*\* was missed.*4 Dec 2026, 02:00 \(Asia\/Jakarta\).*runs now/);
assert.equal(one().lastMissedAt, '2026-12-03T19:00:00.000Z');
assert.deepEqual(tick('2026-12-06T04:00:20Z'), [0, 0]);
set({ onMissed: 'notify' });
assert.deepEqual(tick('2026-12-08T04:00:00Z'), [0, 1]);
assert.match(said[0], /^alert: /);
assert.deepEqual(tick('2026-12-08T19:00:00Z'), [1, 0], 'the next one runs as planned');

// Another schedule starts from now. Another name does not.
set({ lastScheduledAt: '2026-01-01T00:00:00Z' });
saveProfile(server.id, { id: one().id, name: 'renamed' });
assert.equal(one().lastScheduledAt, '2026-01-01T00:00:00Z');
saveProfile(server.id, { id: one().id, schedule: '0 5 * * *' });
assert.deepEqual(tick(new Date().toISOString()), [0, 0]);

// A clock that was ahead does not block the profile.
set({ schedule: '0 2 * * *', lastScheduledAt: '2036-01-01T00:00:00Z' });
tick('2026-12-10T00:00:00Z');
set({ lastScheduledAt: '2026-12-10T00:00:00Z' });
assert.deepEqual(tick('2026-12-10T19:00:00Z'), [1, 0]);

// --- Profiles saved by an older version ---
const old = (over: object) => replaceDocs('backup_profiles', [{ id: 'old', serverId: server.id, ...base, timezone: undefined, createdAt: '2026-12-01T00:00:00Z', ...over }], (x: any) => x.id);
old({ schedule: '0 2 * *' });
assert.deepEqual([one().scheduleValid, one().nextRunAt], [false, null]);
assert.deepEqual(tick('2026-12-02T00:00:00Z'), [0, 1]);
assert.match(said[0], /^alert: .*"0 2 \* \*" is not valid/);
assert.deepEqual(tick('2026-12-03T00:00:00Z'), [0, 0], 'said once');
old({ schedule: '0 * * * *', lastRunAt: '2026-12-02T10:00:30Z' });
assert.deepEqual(tick('2026-12-02T10:59:00Z'), [0, 0], 'counts from its last run');
assert.deepEqual(tick('2026-12-02T11:00:00Z'), [1, 0]);
for (const none of [{ schedule: 'manual' }, { schedule: '' }, { schedule: '* * * * *', serverId: 'gone' }]) { old(none); assert.deepEqual(tick('2026-12-05T00:00:00Z'), [0, 0]); }

// --- 7Server stops during a backup ---
old({ runningSince: '2026-12-02T02:00:00Z' });
said.length = 0;
reportInterruptedBackups((text) => said.push(text));
reportInterruptedBackups((text) => said.push(text));
assert.match(said.join('|'), /^[^|]*interrupted[^|]*$/);
assert.deepEqual([one().lastStatus, one().lastRunAt, one().runningSince], ['failed', '2026-12-02T02:00:00Z', null]);

// --- The real run: the server can't be reached, which is a failure and not a missed backup ---
old({ schedule: '* * * * *', lastScheduledAt: '2026-12-02T00:00:00Z' });
said.length = 0;
runDue((text) => said.push(text), new Date('2026-12-02T00:01:00Z'));
assert.ok(one().runningSince, 'noted before it starts');
runDue((text) => said.push(text), new Date('2026-12-02T00:20:00Z'));
assert.deepEqual(said, [], 'busy with the one before: neither missed nor started twice');
for (let i = 0; i < 200 && one().runningSince; i++) await new Promise((r) => setTimeout(r, 50));
assert.ok(one().lastStatus === 'failed' && one().runningSince === null && /^[^|]*failed[^|]*$/.test(said.join('|')), said.join());

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows keeps the open database */ }
console.log('backup schedule ok');
process.exit(0);
