// Run: npx tsx src/modules/backups/service.test.ts
// Runs the generated backup scripts in a temp folder with fake dump tools on PATH.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { backupPlan, buildBackupScript, classifyArchive } from './service.js';
import type { CreateBackupRequest } from './types.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-backup-'));
const dir = path.join(tmp, 'out');
const bin = path.join(tmp, 'bin');
fs.mkdirSync(dir); fs.mkdirSync(bin);
const tool = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
const run = (req: CreateBackupRequest, ts = '20261223000000') => {
  const { script, file } = buildBackupScript(req, ts, dir);
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  return { code: r.status, stderr: r.stderr, file };
};
const list = () => fs.readdirSync(dir).sort();
/** An older archive; `day` sets both the name and the mtime. */
const old = (prefix: string, day: number, ext: string) => {
  const f = path.join(dir, `${prefix}202612${String(day).padStart(2, '0')}000000.${ext}`);
  fs.writeFileSync(f, 'x');
  const t = new Date(Date.UTC(2026, 11, day));
  fs.utimesSync(f, t, t);
  return path.basename(f);
};
const reset = () => { for (const f of list()) fs.rmSync(path.join(dir, f)); };

const engines: { req: CreateBackupRequest; cmd: string; ok: string }[] = [
  { req: { type: 'database', engine: 'mysql', database: 'shop' }, cmd: 'mysqldump', ok: 'echo "-- dump"' },
  { req: { type: 'database', engine: 'postgres', database: 'shop' }, cmd: 'pg_dump', ok: 'echo "-- dump"' },
  { req: { type: 'database', engine: 'mongodb', database: 'shop' }, cmd: 'mongodump', ok: 'for a in "$@"; do case "$a" in --archive=*) echo data | gzip > "${a#--archive=}";; esac; done' }
];
for (const { req, cmd, ok } of engines) {
  const { prefix, ext } = backupPlan(req);
  const other = backupPlan({ ...req, database: 'shop_eu' }).prefix;
  const seed = () => { reset(); return { mine: [1, 2, 3].map((d) => old(prefix, d, ext)), theirs: [1, 2, 3].map((d) => old(other, d, ext)) }; };

  // A failing dump is reported with its message, leaves no file and deletes nothing.
  let s = seed();
  tool(cmd, `echo "${cmd}: access denied" >&2; exit 2`);
  let r = run({ ...req, retentionCount: 1 });
  assert.notEqual(r.code, 0, cmd);
  assert.match(r.stderr, /access denied/);
  assert.deepEqual(list(), [...s.mine, ...s.theirs].sort(), `${cmd}: old backups untouched`);

  // A good one keeps the newest 2 of this database only.
  s = seed();
  tool(cmd, ok);
  r = run({ ...req, retentionCount: 2 });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(list(), [path.basename(r.file), s.mine[2], ...s.theirs].sort(), cmd);
  assert.ok(gunzipSync(fs.readFileSync(r.file)).length > 0);
  assert.equal(fs.statSync(r.file).mode & 0o777, 0o600, 'dumps are private');
  assert.equal(classifyArchive(path.basename(r.file)).engine, req.engine);
}

// Missing tool: also a failure, not a 20-byte gzip.
reset();
fs.rmSync(path.join(bin, 'mysqldump'));
if (spawnSync('which', ['mysqldump']).status !== 0) {
  assert.notEqual(run({ type: 'database', engine: 'mysql' }).code, 0);
  assert.deepEqual(list(), []);
}

// Folders: same last name, different path, separate retention.
const mk = (p: string) => { const d = path.join(tmp, p); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'a.txt'), p); return d; };
const [a, b] = [mk('one/public'), mk('two/public')];
assert.notEqual(backupPlan({ type: 'files', sourcePath: a }).prefix, backupPlan({ type: 'files', sourcePath: b }).prefix);
assert.equal(backupPlan({ type: 'files', sourcePath: a }).prefix, backupPlan({ type: 'files', sourcePath: `${a}/` }).prefix);
assert.equal(run({ type: 'files', sourcePath: b }).code, 0);
assert.equal(run({ type: 'files', sourcePath: a, retentionCount: 1 }, '20261223000001').code, 0);
assert.equal(list().length, 2);
assert.notEqual(run({ type: 'files', sourcePath: path.join(tmp, 'missing') }).code, 0);
assert.equal(list().length, 2);

// Redis reports errors with exit 0.
tool('redis-cli', 'echo "NOAUTH Authentication required."');
const redis = run({ type: 'database', engine: 'redis' });
assert.equal(redis.code, 1);
assert.match(redis.stderr, /NOAUTH/);

// A missing SQLite file must not turn into an empty backup.
assert.notEqual(run({ type: 'database', engine: 'sqlite', sourcePath: path.join(tmp, 'none.sqlite') }).code, 0);

// Engine detection goes by prefix first.
assert.equal(classifyArchive('mysql_pg_stats_20261223000000.sql.gz').engine, 'mysql');
assert.equal(classifyArchive('files_mongo_ab12cd_20261223000000.tar.gz').type, 'files');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('backup script tests ok');
