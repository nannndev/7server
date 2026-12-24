// SQLite storage for everything that used to be a JSON file in server/data/.
// One file (7server.db), built into Node (node:sqlite), no native module, so it bundles for the
// desktop sidecar too. Secrets keep their AES-256-GCM encryption before they reach the database;
// secret.key stays a separate file on purpose (a stolen .db alone can't decrypt anything).
//
// Shapes:
// - docs(collection, id, data): small record sets the stores read and write as JSON documents.
// - kv(key, data): single values (gateway config, monitor settings, uptime).
// - audit, ai_usage: append-only logs with indexes and capped size.
// - deploy_history: one row per deploy, with its compressed log; capped per app.
// - uptime_checks: one row per uptime check, kept for 7 days.
// - metrics: CPU, RAM and disk per server, as measured and summed up per 5 minutes and per hour.
import fs from 'fs';
import path from 'path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR, config, dataFile } from '../config.js';

const DB_FILE = dataFile('7server.db');
let db: DatabaseSync | null = null;

function open(): DatabaseSync {
  if (db) return db;
  const fresh = !fs.existsSync(DB_FILE);
  db = new DatabaseSync(DB_FILE);
  if (fresh) fs.chmodSync(DB_FILE, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;      -- readers don't block the writer; crash-safe
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;     -- deleted rows are zeroed, so a replaced secret doesn't linger in free pages
    CREATE TABLE IF NOT EXISTS docs (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      ord INTEGER NOT NULL,          -- insertion order, so lists keep the order the JSON files had
      PRIMARY KEY (collection, id)
    );
    CREATE INDEX IF NOT EXISTS docs_order ON docs (collection, ord);
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      t TEXT NOT NULL, user TEXT, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_t ON audit (t);
    CREATE INDEX IF NOT EXISTS audit_user ON audit (user);
    CREATE TABLE IF NOT EXISTS ai_usage (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      t TEXT NOT NULL, key_id TEXT, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ai_usage_t ON ai_usage (t);
    CREATE TABLE IF NOT EXISTS deploy_history (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE, server_id TEXT NOT NULL, app TEXT NOT NULL,
      data TEXT NOT NULL,
      log BLOB                       -- gzip
    );
    CREATE INDEX IF NOT EXISTS deploy_history_app ON deploy_history (server_id, app, seq);
    CREATE TABLE IF NOT EXISTS uptime_checks (
      target TEXT NOT NULL, t INTEGER NOT NULL,
      up INTEGER NOT NULL, ms INTEGER,
      PRIMARY KEY (target, t)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS metrics (
      server_id TEXT NOT NULL, step INTEGER NOT NULL, t INTEGER NOT NULL, -- step in ms, 0: as measured
      n INTEGER NOT NULL,            -- samples in this row
      cpu REAL NOT NULL, mem REAL NOT NULL, disk REAL NOT NULL, -- averages
      cpu_max REAL NOT NULL, mem_max REAL NOT NULL, disk_max REAL NOT NULL,
      PRIMARY KEY (server_id, step, t)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  migrateFromJson(db);
  moveDeployHistory(db);
  moveUptimeHistory(db);
  moveMetricHistory(db);
  return db;
}

// ---------------------------------------------------------------- documents
/** All documents of a collection, in insertion order. */
export function listDocs<T>(collection: string): T[] {
  return open().prepare('SELECT data FROM docs WHERE collection = ? ORDER BY ord').all(collection).map((r: any) => JSON.parse(r.data));
}

export function getDoc<T>(collection: string, id: string): T | null {
  const row: any = open().prepare('SELECT data FROM docs WHERE collection = ? AND id = ?').get(collection, id);
  return row ? JSON.parse(row.data) : null;
}

/** Insert or replace one document; a new id goes to the end of the order. */
export function putDoc(collection: string, id: string, value: unknown) {
  const d = open();
  const existing: any = d.prepare('SELECT ord FROM docs WHERE collection = ? AND id = ?').get(collection, id);
  const ord = existing ? existing.ord : ((d.prepare('SELECT COALESCE(MAX(ord), 0) + 1 AS n FROM docs WHERE collection = ?').get(collection) as any).n);
  d.prepare('INSERT OR REPLACE INTO docs (collection, id, data, ord) VALUES (?, ?, ?, ?)').run(collection, id, JSON.stringify(value), ord);
}

export function deleteDoc(collection: string, id: string): boolean {
  return Number(open().prepare('DELETE FROM docs WHERE collection = ? AND id = ?').run(collection, id).changes) > 0;
}

/**
 * Replace a whole collection in one transaction: the drop-in for "write the JSON file". `idOf` picks
 * the key of each item; order follows the array.
 */
export function replaceDocs<T>(collection: string, items: T[], idOf: (item: T, index: number) => string) {
  const d = open();
  tx(() => {
    d.prepare('DELETE FROM docs WHERE collection = ?').run(collection);
    const ins = d.prepare('INSERT INTO docs (collection, id, data, ord) VALUES (?, ?, ?, ?)');
    items.forEach((item, i) => ins.run(collection, idOf(item, i), JSON.stringify(item), i + 1));
  });
}

// ---------------------------------------------------------------- single values
export function getKv<T>(key: string, fallback: T): T {
  const row: any = open().prepare('SELECT data FROM kv WHERE key = ?').get(key);
  return row ? JSON.parse(row.data) : fallback;
}
export function setKv(key: string, value: unknown) {
  open().prepare('INSERT OR REPLACE INTO kv (key, data) VALUES (?, ?)').run(key, JSON.stringify(value));
}

// ---------------------------------------------------------------- logs
const AUDIT_KEEP = 50_000;
const USAGE_KEEP = 5_000;

export function appendAudit(entry: { t: string; user?: string } & Record<string, unknown>) {
  const d = open();
  d.prepare('INSERT INTO audit (t, user, data) VALUES (?, ?, ?)').run(entry.t, entry.user || null, JSON.stringify(entry));
  trim('audit', AUDIT_KEEP);
}
/** Newest first. Filters run in SQL where they can; free-text search runs on the decoded rows. */
export function readAuditRows(limit: number, user?: string): any[] {
  const d = open();
  const rows = user
    ? d.prepare('SELECT data FROM audit WHERE user = ? ORDER BY seq DESC LIMIT ?').all(user, limit)
    : d.prepare('SELECT data FROM audit ORDER BY seq DESC LIMIT ?').all(limit);
  return rows.map((r: any) => JSON.parse(r.data));
}

export function appendUsage(entry: { timestamp: string; keyId?: string } & Record<string, unknown>) {
  open().prepare('INSERT INTO ai_usage (t, key_id, data) VALUES (?, ?, ?)').run(entry.timestamp, entry.keyId || null, JSON.stringify(entry));
  trim('ai_usage', USAGE_KEEP);
}
/** Newest first. */
export function readUsageRows(limit: number): any[] {
  return open().prepare('SELECT data FROM ai_usage ORDER BY seq DESC LIMIT ?').all(limit).map((r: any) => JSON.parse(r.data));
}
export function allUsageRows(): any[] {
  return open().prepare('SELECT data FROM ai_usage ORDER BY seq DESC').all().map((r: any) => JSON.parse(r.data));
}
export function clearUsage() { open().exec('DELETE FROM ai_usage'); }

// Cap logs by row count: cheap, and keeps the db from growing without bound.
let trimCounter = 0;
function trim(table: 'audit' | 'ai_usage', keep: number) {
  if (++trimCounter % 200) return; // check every 200 inserts
  open().prepare(`DELETE FROM ${table} WHERE seq <= (SELECT MAX(seq) FROM ${table}) - ?`).run(keep);
}

// ---------------------------------------------------------------- deploy history
export interface DeployRow { id: string; serverId: string; appName: string }
type StoredDeploy<T> = T & { hasLog: boolean };

const deployOf = <T>(r: any): StoredDeploy<T> => ({ ...JSON.parse(r.data), hasLog: !!r.has_log });
const DEPLOY_COLUMNS = 'data, log IS NOT NULL AS has_log';

/** Adds a deploy and drops the oldest ones of the same app. The latest successful one always stays: it is what a rollback needs. */
export function insertDeploy(rec: DeployRow, keep: number) {
  const d = open();
  d.prepare('INSERT INTO deploy_history (id, server_id, app, data) VALUES (?, ?, ?, ?)').run(rec.id, rec.serverId, rec.appName, JSON.stringify(rec));
  const app = [rec.serverId, rec.appName];
  d.prepare(`DELETE FROM deploy_history WHERE server_id = ? AND app = ?
    AND seq NOT IN (SELECT seq FROM deploy_history WHERE server_id = ? AND app = ? ORDER BY seq DESC LIMIT ?)
    AND seq IS NOT (SELECT MAX(seq) FROM deploy_history WHERE server_id = ? AND app = ? AND json_extract(data, '$.status') = 'success')`)
    .run(...app, ...app, keep, ...app);
}
/** Without `log`, the saved log stays. */
export function updateDeploy(rec: DeployRow, log?: string) {
  if (log === undefined) open().prepare('UPDATE deploy_history SET data = ? WHERE id = ?').run(JSON.stringify(rec), rec.id);
  else open().prepare('UPDATE deploy_history SET data = ?, log = ? WHERE id = ?').run(JSON.stringify(rec), zlib.gzipSync(log), rec.id);
}
export function getDeploy<T>(id: string): StoredDeploy<T> | null {
  const row = open().prepare(`SELECT ${DEPLOY_COLUMNS} FROM deploy_history WHERE id = ?`).get(id);
  return row ? deployOf<T>(row) : null;
}
/** Newest first. */
export function listDeploys<T>(serverId: string, appName: string, limit: number): Array<StoredDeploy<T>> {
  return open().prepare(`SELECT ${DEPLOY_COLUMNS} FROM deploy_history WHERE server_id = ? AND app = ? ORDER BY seq DESC LIMIT ?`).all(serverId, appName, limit).map((r) => deployOf<T>(r));
}
export function listUnfinishedDeploys<T>(): Array<StoredDeploy<T>> {
  return open().prepare(`SELECT ${DEPLOY_COLUMNS} FROM deploy_history WHERE json_extract(data, '$.status') IN ('queued', 'running') ORDER BY seq DESC`).all().map((r) => deployOf<T>(r));
}
export function readDeployLog(id: string): string | null {
  const row: any = open().prepare('SELECT log FROM deploy_history WHERE id = ?').get(id);
  return row?.log ? zlib.gunzipSync(row.log).toString('utf8') : null;
}
export function deleteDeploysOf(serverId: string) {
  open().prepare('DELETE FROM deploy_history WHERE server_id = ?').run(serverId);
}

/** Up to v0.8.0 the history of all apps was one JSON value. */
function moveDeployHistory(d: DatabaseSync) {
  const row: any = d.prepare("SELECT data FROM kv WHERE key = 'deploy_history'").get();
  if (!row) return;
  d.exec('BEGIN IMMEDIATE');
  try {
    const ins = d.prepare('INSERT OR IGNORE INTO deploy_history (id, server_id, app, data, log) VALUES (?, ?, ?, ?, ?)');
    // Newest first in the old list; seq has to grow with time.
    for (const { logSnippet, ...rec } of (JSON.parse(row.data) as any[]).reverse()) {
      ins.run(rec.id, rec.serverId, rec.appName, JSON.stringify(rec), logSnippet ? zlib.gzipSync(logSnippet) : null);
    }
    d.exec("DELETE FROM kv WHERE key = 'deploy_history'");
    d.exec('COMMIT');
  } catch (e: any) {
    d.exec('ROLLBACK');
    console.warn(`[db] the deploy history could not be moved to its own table, it is left in place: ${e.message}`);
  }
}

// ---------------------------------------------------------------- uptime checks
export interface UptimeCheck { target: string; t: number; up: boolean; ms: number | null }
const HOUR = 3600_000;
const UPTIME_KEEP = 7 * 24 * HOUR;

export function addUptimeChecks(checks: UptimeCheck[]) {
  tx(() => {
    const ins = open().prepare('INSERT OR REPLACE INTO uptime_checks (target, t, up, ms) VALUES (?, ?, ?, ?)');
    const old = open().prepare('DELETE FROM uptime_checks WHERE target = ? AND t < ?');
    for (const c of checks) {
      ins.run(c.target, c.t, c.up ? 1 : 0, c.ms);
      old.run(c.target, c.t - UPTIME_KEEP);
    }
  });
}
export function deleteUptimeChecks(target: string) {
  open().prepare('DELETE FROM uptime_checks WHERE target = ?').run(target);
}
const percent = (up: number | null, all: number) => (all ? Math.round((Number(up) / all) * 10000) / 100 : null);
/** Share of checks that were up, 0-100 (null without checks), and the last 30 checks, oldest first. */
export function uptimeSummary(target: string, now = Date.now()) {
  const day = now - 24 * HOUR;
  const r: any = open().prepare(`SELECT SUM(up) AS up, COUNT(*) AS n, SUM(CASE WHEN t >= ? THEN up END) AS up1, COUNT(CASE WHEN t >= ? THEN 1 END) AS n1
    FROM uptime_checks WHERE target = ? AND t >= ?`).get(day, day, target, now - UPTIME_KEEP);
  const recent = open().prepare('SELECT up FROM uptime_checks WHERE target = ? ORDER BY t DESC LIMIT 30').all(target).map((x: any) => x.up as number).reverse();
  return { uptime24h: percent(r.up1, r.n1), uptime7d: percent(r.up, r.n), recent };
}
/** Average response time and failed checks per time slot, oldest first. */
export function uptimeHistory(target: string, hours: number, now = Date.now()): Array<{ t: number; ms: number | null; down: number; checks: number }> {
  // Not t / slot: node:sqlite passes numbers as REAL, so that would not round down.
  const slot = Math.round((hours * HOUR) / 96);
  return open().prepare(`SELECT t - t % ? AS t, CAST(ROUND(AVG(CASE WHEN up THEN ms END)) AS INTEGER) AS ms, SUM(up = 0) AS down, COUNT(*) AS checks
    FROM uptime_checks WHERE target = ? AND t >= ? GROUP BY 1 ORDER BY 1`).all(slot, target, now - hours * HOUR).map((r: any) => ({ ...r }));
}

/** Up to v0.8.0 all checks were one JSON value, written again on every round. */
function moveUptimeHistory(d: DatabaseSync) {
  const row: any = d.prepare("SELECT data FROM kv WHERE key = 'uptime_history'").get();
  if (!row) return;
  d.exec('BEGIN IMMEDIATE');
  try {
    const ins = d.prepare('INSERT OR IGNORE INTO uptime_checks (target, t, up, ms) VALUES (?, ?, ?, NULL)');
    for (const [target, checks] of Object.entries(JSON.parse(row.data) as Record<string, [number, number][]>)) for (const [t, up] of checks) ins.run(target, t, up ? 1 : 0);
    d.exec("DELETE FROM kv WHERE key = 'uptime_history'");
    d.exec('COMMIT');
  } catch (e: any) {
    d.exec('ROLLBACK');
    console.warn(`[db] the uptime history could not be moved to its own table, it is left in place: ${e.message}`);
  }
}

// ---------------------------------------------------------------- metric history
export interface MetricSample { t: number; cpu: number; mem: number; disk: number }
/** Averages of a time slot. The highest value is only given when it is above the average. */
export interface MetricPoint extends MetricSample { cpuMax?: number; memMax?: number; diskMax?: number }

const DAY = 24 * HOUR;
/** Finer rows are kept for less time: at most about 20,000 rows per server and year. */
const METRIC_STEPS = [
  { step: 0, keep: 2 * DAY },
  { step: 5 * 60_000, keep: 30 * DAY },
  { step: HOUR, keep: Infinity }
];
const keepMetrics = (keep: number) => Math.min(keep, config.metricsKeepDays * DAY);

function writeMetric(d: DatabaseSync, serverId: string, s: MetricSample) {
  const add = d.prepare(`INSERT INTO metrics (server_id, step, t, n, cpu, mem, disk, cpu_max, mem_max, disk_max) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET
      cpu = (cpu * n + excluded.cpu) / (n + 1), mem = (mem * n + excluded.mem) / (n + 1), disk = (disk * n + excluded.disk) / (n + 1),
      cpu_max = MAX(cpu_max, excluded.cpu), mem_max = MAX(mem_max, excluded.mem), disk_max = MAX(disk_max, excluded.disk), n = n + 1`);
  for (const { step } of METRIC_STEPS) add.run(serverId, step, step ? s.t - (s.t % step) : s.t, s.cpu, s.mem, s.disk, s.cpu, s.mem, s.disk);
}

export function addMetrics(serverId: string, s: MetricSample) {
  tx(() => {
    writeMetric(open(), serverId, s);
    const old = open().prepare('DELETE FROM metrics WHERE server_id = ? AND step = ? AND t < ?');
    for (const { step, keep } of METRIC_STEPS) old.run(serverId, step, s.t - keepMetrics(keep));
  });
}
export function deleteMetricsOf(serverId: string) {
  open().prepare('DELETE FROM metrics WHERE server_id = ?').run(serverId);
}

const MAX_POINTS = 1500;
/** The last `hours`, oldest first, in slots of at least `stepMin` minutes: as fine as fits in MAX_POINTS. */
export function metricHistory(serverId: string, hours: number, stepMin = 0, now = Date.now()): MetricPoint[] {
  const span = hours * HOUR;
  const { step } = METRIC_STEPS.find((s) => span <= s.keep)!;
  const unit = step || 60_000;
  const slot = Math.ceil(Math.max(span / MAX_POINTS, stepMin * 60_000, unit) / unit) * unit;
  const rows = open().prepare(`SELECT MAX(t) AS t, SUM(cpu * n) / SUM(n) AS cpu, SUM(mem * n) / SUM(n) AS mem, SUM(disk * n) / SUM(n) AS disk,
      MAX(cpu_max) AS cpuMax, MAX(mem_max) AS memMax, MAX(disk_max) AS diskMax
    FROM metrics WHERE server_id = ? AND step = ? AND t >= ? GROUP BY t - t % ? ORDER BY 1`).all(serverId, step, now - span, slot) as any[];
  const round = (v: number) => Math.round(v * 10) / 10;
  return rows.map((r) => {
    const p: MetricPoint = { t: r.t, cpu: round(r.cpu), mem: round(r.mem), disk: round(r.disk) };
    for (const k of ['cpu', 'mem', 'disk'] as const) if (round(r[`${k}Max`]) > p[k]) p[`${k}Max`] = round(r[`${k}Max`]);
    return p;
  });
}

/** Up to v0.9.0 the last 24 hours of all servers were one JSON value, written again on every poll. */
function moveMetricHistory(d: DatabaseSync) {
  const row: any = d.prepare("SELECT data FROM kv WHERE key = 'metric_history'").get();
  if (!row) return;
  d.exec('BEGIN IMMEDIATE');
  try {
    const known = d.prepare("SELECT 1 FROM docs WHERE collection = 'servers' AND id = ?"); // the old value also kept deleted ones
    for (const [id, points] of Object.entries(JSON.parse(row.data) as Record<string, MetricSample[]>)) {
      if (known.get(id)) for (const p of points) writeMetric(d, id, p);
    }
    d.exec("DELETE FROM kv WHERE key = 'metric_history'");
    d.exec('COMMIT');
  } catch (e: any) {
    d.exec('ROLLBACK');
    console.warn(`[db] the metric history could not be moved to its own table, it is left in place: ${e.message}`);
  }
}

/** Rewrite the file so nothing deleted survives in free pages or the WAL (after a secret is rotated). */
export function compact() {
  const d = open();
  d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  d.exec('VACUUM');
  d.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}

export function tx(fn: () => void) {
  const d = open();
  d.exec('BEGIN IMMEDIATE');
  try { fn(); d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; }
}

// ---------------------------------------------------------------- one-time import of the old JSON files
// Each file is imported once, then renamed to <name>.migrated (kept, never deleted) so nothing is lost
// and a rollback is a rename away.
type Importer = { file: string; run: (d: DatabaseSync, json: any, raw: string) => void };

const docIds = (collection: string, idField = 'id') => (d: DatabaseSync, json: any) => {
  const list: any[] = Array.isArray(json) ? json : [];
  const ins = d.prepare('INSERT OR REPLACE INTO docs (collection, id, data, ord) VALUES (?, ?, ?, ?)');
  list.forEach((item, i) => ins.run(collection, String(item?.[idField] ?? i), JSON.stringify(item), i + 1));
};

const IMPORTERS: Importer[] = [
  { file: 'servers.json', run: docIds('servers') },
  { file: 'databases.json', run: docIds('db_connections') },
  { file: 'users.json', run: docIds('users') },
  { file: 'sessions.json', run: docIds('sessions') },
  { file: 'ai-gateway-keys.json', run: docIds('ai_keys') },
  { file: 'backup-profiles.json', run: docIds('backup_profiles') },
  {
    file: 'ai-gateway-accounts.json',
    run: (d, json) => {
      const ins = d.prepare('INSERT OR REPLACE INTO docs (collection, id, data, ord) VALUES (?, ?, ?, ?)');
      Object.entries(json || {}).forEach(([provider, acc], i) => ins.run('ai_accounts', provider, JSON.stringify(acc), i + 1));
    }
  },
  { file: 'ai-gateway-config.json', run: (d, json) => { d.prepare('INSERT OR REPLACE INTO kv (key, data) VALUES (?, ?)').run('ai_gateway_config', JSON.stringify(json)); } },
  { file: 'monitor.json', run: (d, json) => { d.prepare('INSERT OR REPLACE INTO kv (key, data) VALUES (?, ?)').run('monitor_settings', JSON.stringify(json)); } },
  { file: 'history.json', run: (d, json) => { d.prepare('INSERT OR REPLACE INTO kv (key, data) VALUES (?, ?)').run('metric_history', JSON.stringify(json)); } },
  { file: 'uptime.json', run: (d, json) => { d.prepare('INSERT OR REPLACE INTO kv (key, data) VALUES (?, ?)').run('uptime', JSON.stringify(json)); } },
  {
    file: 'ai-gateway-usage.json',
    run: (d, json) => {
      const list: any[] = Array.isArray(json) ? json : [];
      const ins = d.prepare('INSERT INTO ai_usage (t, key_id, data) VALUES (?, ?, ?)');
      // the file is newest-first; insert oldest-first so seq order = time order
      [...list].reverse().forEach((e) => ins.run(String(e?.timestamp || ''), e?.keyId || null, JSON.stringify(e)));
    }
  },
  {
    file: 'audit.log',
    run: (d, _json, raw) => {
      const ins = d.prepare('INSERT INTO audit (t, user, data) VALUES (?, ?, ?)');
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        try { const e = JSON.parse(line); ins.run(String(e.t || ''), e.user || null, JSON.stringify(e)); } catch { /* skip a torn line */ }
      }
    }
  }
];

function migrateFromJson(d: DatabaseSync) {
  for (const imp of IMPORTERS) {
    const file = path.join(DATA_DIR, imp.file);
    if (!fs.existsSync(file)) continue;
    const done = d.prepare('SELECT value FROM meta WHERE key = ?').get(`imported:${imp.file}`);
    if (done) continue;
    const raw = fs.readFileSync(file, 'utf8');
    let json: any = null;
    if (!imp.file.endsWith('.log')) {
      try { json = JSON.parse(raw); } catch { console.warn(`[db] ${imp.file} is not valid JSON; left in place, not imported`); continue; }
    }
    d.exec('BEGIN IMMEDIATE');
    try {
      imp.run(d, json, raw);
      d.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`imported:${imp.file}`, new Date().toISOString());
      d.exec('COMMIT');
    } catch (e: any) {
      d.exec('ROLLBACK');
      console.warn(`[db] import of ${imp.file} failed, file left in place: ${e.message}`);
      continue;
    }
    fs.renameSync(file, `${file}.migrated`);
    console.log(`[db] imported ${imp.file} into 7server.db (original kept as ${imp.file}.migrated)`);
  }
}

/** Test hook: close so a test can point DATA_DIR elsewhere. */
export function __closeDb() { db?.close(); db = null; }
