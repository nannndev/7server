// Run: npx tsx src/modules/monitoring/metricHistory.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-metrics-'));
process.env.VPSHUB_DATA_DIR = dir;
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = Math.floor(Date.now() / DAY) * DAY + 12 * HOUR; // a round time, so slots are the same in every run
const file = path.join(dir, '7server.db');
const at = (t: number, cpu: number) => ({ t, cpu, mem: 50, disk: 20 });

// ---- A database of v0.9.0 or older: one JSON value for all servers, also deleted ones
const old = new DatabaseSync(file);
old.exec('CREATE TABLE kv (key TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, ord INTEGER NOT NULL, PRIMARY KEY (collection, id))');
old.prepare("INSERT INTO docs VALUES ('servers', 'a', '{}', 1)").run();
old.prepare('INSERT INTO kv VALUES (?, ?)').run('metric_history', JSON.stringify({ a: Array.from({ length: 120 }, (_, i) => at(NOW - (120 - i) * MIN, i % 60 ? 10 : 100)), gone: [at(NOW, 1)] }));
old.close();

const db = await import('../../infra/db.js');
const { recordHistory } = await import('./monitor.js');
const rows = (where = '1') => { const d = new DatabaseSync(file, { readOnly: true }); const n = (d.prepare(`SELECT COUNT(*) AS n FROM metrics WHERE ${where}`).get() as any).n; d.close(); return n; };

const day = db.metricHistory('a', 24, 0, NOW);
assert.equal(day.length, 120);
assert.deepEqual(day.at(-1), at(NOW - MIN, 10), 'measured values stay as they are');
assert.equal(db.getKv('metric_history', null), null, 'moved, not copied');
assert.equal(rows("server_id = 'gone'"), 0);
db.__closeDb();
assert.equal(db.metricHistory('a', 24, 0, NOW).length, 120, 'and only once');

// ---- Averages with the highest value
const year = db.metricHistory('a', 24 * 365, 0, NOW);
assert.equal(year.length, 1);
assert.deepEqual(year[0], { t: NOW - HOUR, cpu: 11.5, mem: 50, disk: 20, cpuMax: 100 }, 'one minute at 100% is still there after a year');
const hourly = db.metricHistory('a', 24, 60, NOW);
assert.deepEqual(hourly.map((p) => [p.cpu, p.cpuMax]), [[11.5, 100], [11.5, 100]]);

// ---- A year of samples every 10 minutes: what is kept, and how many points come back
db.tx(() => {}); // the database is open
{
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL; BEGIN');
  const ins = d.prepare('INSERT INTO metrics VALUES (?, ?, ?, 1, 30, 40, 50, 90, 40, 50)');
  for (let t = NOW - 400 * DAY; t < NOW; t += HOUR) ins.run('b', HOUR, t);
  for (let t = NOW - 40 * DAY; t < NOW; t += 5 * MIN) ins.run('b', 5 * MIN, t);
  for (let t = NOW - 3 * DAY; t < NOW; t += 30_000) ins.run('b', 0, t);
  d.exec('COMMIT');
  d.close();
}
db.addMetrics('b', at(NOW, 30));
assert.deepEqual([rows("server_id = 'b' AND step = 0"), rows(`server_id = 'b' AND step = ${5 * MIN}`), rows(`server_id = 'b' AND step = ${HOUR}`)], [2 * 2880 + 1, 30 * 288 + 1, 365 * 24 + 1]);
assert.equal(rows("server_id = 'a'"), 120 + 24 + 2, 'other servers are left alone');
for (const [hours, points] of [[1, 60], [24, 1440], [48, 1440], [168, 1008], [720, 1440], [8760, 1460]]) {
  const h = db.metricHistory('b', hours, 0, NOW);
  assert.ok(h.length >= points && h.length <= points + 1, `${hours} hours: ${h.length} points`);
  assert.ok(h[0].t >= NOW - hours * HOUR && h.at(-1)!.t === NOW && h.every((p, i) => !i || p.t > h[i - 1].t), `${hours} hours: in order`);
  assert.equal(h[5].cpu, 30);
  assert.equal(h[5].cpuMax, 90);
}

// ---- A poll adds rows and leaves the others alone; a lost connection is no measurement
const before = rows("server_id = 'c'");
recordHistory('c', { cpuUsagePercent: 12.34, memory: { totalMB: 100, usedPercent: 50 }, disk: { totalMB: 100, usedPercent: 20 } });
recordHistory('c', { cpuUsagePercent: 0, memory: { totalMB: 0, usedPercent: 0 }, disk: { totalMB: 0, usedPercent: 0 } });
assert.equal(rows("server_id = 'c'") - before, 3);
assert.equal(db.metricHistory('c', 1)[0].cpu, 12.3);
db.deleteMetricsOf('c');
assert.deepEqual([db.metricHistory('c', 1), db.metricHistory('b', 1, 0, NOW).length > 0], [[], true]);

db.__closeDb();
fs.rmSync(dir, { recursive: true, force: true });
console.log('metric history: all tests passed');
process.exit(0);
