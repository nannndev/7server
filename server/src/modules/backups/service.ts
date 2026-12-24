import path from 'path';
import crypto from 'crypto';
import { executeCommand } from '../../infra/ssh.js';
import { executeAsRoot, streamAsRoot } from '../../infra/sudo.js';
import { listDocs, replaceDocs } from '../../infra/db.js';
import { BACKUP_DIR, OWN_BY_SSH_USER, uploadArchive, pruneArchives } from './s3.js';
import { isTimeZone, nextRun, parseCron, systemTimeZone } from '../../infra/cron.js';
import { badRequest, notFound } from '../../http/errors.js';
import type { CommandResult, ServerCredentials } from '../servers/types.js';
import type {
  BackupItem,
  BackupProfile,
  BackupProfileView,
  BackupRunResult,
  BackupRestoreResult,
  BackupRunOptions,
  CreateBackupRequest,
  RestoreBackupRequest,
  DbEngine,
  BackupType
} from './types.js';

// Backup profiles live in 7server.db (collection backup_profiles).
const readProfilesData = (): BackupProfile[] => listDocs<BackupProfile>('backup_profiles');
const writeProfilesData = (profiles: BackupProfile[]): void => replaceDocs('backup_profiles', profiles, (p) => p.id);

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function sanitizeArg(val: string): string {
  // Allow only alphanumeric, dash, underscore, dot, forward slash
  return val.replace(/[^a-zA-Z0-9_\-./]/g, '');
}

/** Type and engine from a file name. 7Server's own prefixes win; other dumps are guessed. */
export function classifyArchive(filename: string): { type: BackupType; engine?: DbEngine } {
  const f = filename.toLowerCase();
  if (f.endsWith('.archive.gz')) return { type: 'database', engine: 'mongodb' };
  if (f.endsWith('.rdb')) return { type: 'database', engine: 'redis' };
  if (f.endsWith('.sqlite') || f.endsWith('.db')) return { type: 'database', engine: 'sqlite' };
  if (/\.(sql|sql\.gz|dump)$/.test(f)) {
    if (f.startsWith('mysql_')) return { type: 'database', engine: 'mysql' };
    if (f.includes('pg') || f.includes('postgre')) return { type: 'database', engine: 'postgres' };
    return { type: 'database', engine: f.includes('mongo') ? 'mongodb' : 'mysql' };
  }
  return { type: /\.(tar\.gz|tgz|zip)$/.test(f) ? 'files' : 'other' };
}

export async function scanBackups(target: ServerCredentials): Promise<BackupItem[]> {
  const scanScript = `
dirs="/var/backups/7server /var/backups/vps-yubi /var/backups /backup /root/backups"
for d in $dirs; do
  if [ -d "$d" ]; then
    find "$d" -maxdepth 2 -type f \\( -name "*.sql" -o -name "*.sql.gz" -o -name "*.tar.gz" -o -name "*.archive.gz" -o -name "*.tgz" -o -name "*.zip" -o -name "*.dump" -o -name "*.rdb" -o -name "*.sqlite" \\) -exec stat -c "%n|%s|%Y" {} + 2>/dev/null
  fi
done
`;

  const { stdout } = await executeCommand(target, scanScript);
  const items: BackupItem[] = [];
  const seenPaths = new Set<string>();

  const lines = stdout.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('|')) continue;

    const parts = trimmed.split('|');
    if (parts.length < 3) continue;

    const filepath = parts[0].trim();
    if (seenPaths.has(filepath)) continue;
    seenPaths.add(filepath);

    const sizeBytes = parseInt(parts[1].trim(), 10) || 0;
    const epochSec = parseInt(parts[2].trim(), 10) || 0;
    const createdAt = epochSec ? new Date(epochSec * 1000).toISOString() : new Date().toISOString();
    const filename = path.basename(filepath);

    const { type, engine } = classifyArchive(filename);

    items.push({
      id: Buffer.from(filepath).toString('base64url'),
      filename,
      filepath,
      sizeBytes,
      sizeFormatted: formatBytes(sizeBytes),
      createdAt,
      type,
      engine,
      source: (filepath.startsWith('/var/backups/7server') || filepath.startsWith('/var/backups/vps-yubi')) ? '7Server' : 'System'
    });
  }

  // Sort newest first
  return items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

const DEFAULT_TIMEOUT_MINUTES = 240;

export function timeoutMinutes(value: unknown): number {
  if (value === undefined || value === null || value === '') return DEFAULT_TIMEOUT_MINUTES;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1440) throw badRequest('The time limit must be between 1 and 1440 minutes');
  return n;
}

/**
 * Prints how far the work is every few seconds, and runs `cleanup` however the script ends. After a signal the cleanup
 * can't be interrupted by a second one: a cancel reaches the script directly and again through sudo.
 */
const withProgress = (status: string, cleanup: string) => `cleanup() {
  trap '' HUP INT TERM
  [ -z "$PROGRESS" ] || kill $PROGRESS 2>/dev/null || true
  ${cleanup}
}
trap cleanup EXIT
trap "trap '' HUP INT TERM; exit 143" INT TERM
# 7Server went away: finish without it, "echo" just fails.
trap '' HUP
trap : PIPE
say() { echo "$@" || true; }
{ N=0; while sleep $((N < 12 ? 5 : 15)) >/dev/null 2>&1; do N=$((N + 1)); ${status}; done; } &
PROGRESS=$!
disown`;

/** Runs a backup or restore script with the time limit in its error message. */
async function runScript(target: ServerCredentials, script: string, minutes: number, { onLog, signal }: BackupRunOptions): Promise<CommandResult> {
  try {
    return await streamAsRoot(target, script, { onChunk: onLog, timeoutMs: minutes * 60_000, signal });
  } catch (err: any) {
    if (err?.name === 'TimeoutError') err.message = err.message.replace(/^Command timed out after \d+s/, `Stopped at the time limit of ${minutes} minutes`);
    throw err;
  }
}

/** Folders and SQLite files are named by their last path part, so a short hash keeps /a/public and /b/public apart. */
const pathTag = (p: string) => `${path.basename(p) || 'files'}_${crypto.createHash('sha1').update(p).digest('hex').slice(0, 6)}`;

/** What to back up and how its archives are named. Local and S3 retention use the same prefix, so they never drift apart. */
export function backupPlan(req: CreateBackupRequest): { prefix: string; ext: string; dump: string } {
  if (req.type !== 'database') {
    const src = sanitizeArg(req.sourcePath || '').replace(/(.)\/+$/, '$1') || '/var/www';
    const excludes = (req.excludePatterns || ['node_modules', '.git', '*.cache']).map((e) => `--exclude='${sanitizeArg(e)}'`).join(' ');
    return {
      prefix: `files_${pathTag(src)}_`,
      ext: 'tar.gz',
      // tar exits 1 when a file changes while it is read (normal on a live app); 2 and up are real errors.
      dump: `tar ${excludes} -czf "$TMP" -C "${path.dirname(src)}" "${path.basename(src) || '.'}" || [ $? -eq 1 ]`
    };
  }
  const db = req.database ? sanitizeArg(req.database).replace(/\//g, '_') : '';
  const engine = req.engine || 'mysql';
  if (engine === 'mysql') {
    return { prefix: `mysql_${db || 'all'}_`, ext: 'sql.gz', dump: `mysqldump --single-transaction --quick ${db ? `--databases ${db}` : '--all-databases'} | gzip > "$TMP"` };
  }
  if (engine === 'postgres') {
    return { prefix: `pg_${db || 'postgres'}_`, ext: 'sql.gz', dump: `pg_dump -U postgres "${db || 'postgres'}" | gzip > "$TMP"` };
  }
  if (engine === 'mongodb') {
    return { prefix: `mongo_${db || 'admin'}_`, ext: 'archive.gz', dump: `mongodump --db "${db || 'admin'}" --archive="$TMP" --gzip` };
  }
  if (engine === 'redis') {
    return {
      prefix: 'redis_',
      ext: 'rdb',
      // redis-cli exits 0 on errors such as NOAUTH, so its answers are checked instead.
      dump: `R=$(redis-cli bgsave 2>&1)
case "$R" in *started*|*scheduled*|*"already in progress"*) ;; *) echo "redis-cli bgsave: $R" >&2; exit 1 ;; esac
while redis-cli info persistence | grep -q '^rdb_bgsave_in_progress:1'; do sleep 1; done
redis-cli info persistence | grep -q '^rdb_last_bgsave_status:ok' || { echo "Redis could not save its snapshot" >&2; exit 1; }
cp /var/lib/redis/dump.rdb "$TMP"`
    };
  }
  if (engine === 'sqlite') {
    const src = req.sourcePath ? sanitizeArg(req.sourcePath) : '/var/www/database.sqlite';
    return {
      prefix: `sqlite_${pathTag(src)}_`,
      ext: 'sqlite',
      // sqlite3 would create a missing source as an empty database.
      dump: `[ -f "${src}" ] || { echo "Not found: ${src}" >&2; exit 1; }
if command -v sqlite3 >/dev/null 2>&1; then sqlite3 "${src}" ".backup '$TMP'"; else cp "${src}" "$TMP"; fi`
    };
  }
  throw badRequest(`Backups are not supported for engine '${engine}'`);
}

/**
 * Dumps to a temporary file, checks it, then renames it. Any failure stops before retention, so a broken dump
 * never replaces or pushes out a good backup.
 */
export function buildBackupScript(req: CreateBackupRequest, ts: string, dir = BACKUP_DIR): { script: string; file: string; prefix: string } {
  const { prefix, ext, dump } = backupPlan(req);
  const file = `${dir}/${prefix}${ts}.${ext}`;
  const keep = Math.floor(Number(req.retentionCount) || 0);
  // 14 digits exactly: "mysql_shop_*" would also match "mysql_shop_eu_...".
  const mine = `"${dir}/${prefix}"${'[0-9]'.repeat(14)}.${ext}`;
  const script = `set -eo pipefail
mkdir -p "${dir}"
umask 077 # dumps hold credentials and user data
OUT="${file}"
TMP="$OUT.partial"
# Left by a backup that lost its server (power cut, kill -9). A running one keeps its file fresh.
find "${dir}" -maxdepth 1 -name '*.partial' -mmin +1440 -delete 2>/dev/null || true
${withProgress('S=$(du -h "$TMP" 2>/dev/null | cut -f1) || true; echo "Written so far: ${S:-nothing yet} (${SECONDS}s)"', 'rm -f "$TMP"')}
say "Writing $OUT"
${dump}
[ -s "$TMP" ] || { echo "The backup is empty" >&2; exit 1; }
${ext.endsWith('gz') ? 'say "Checking the archive"\ngzip -t "$TMP"\n' : ''}mv "$TMP" "$OUT"
${OWN_BY_SSH_USER} "${dir}" "$OUT"
${keep > 0 ? `{ ls -1t ${mine} 2>/dev/null | tail -n +${keep + 1} | xargs -r rm -f; } || true\n` : ''}`;
  return { script, file, prefix };
}

/** Rejects a bad request before anything starts, and says what the backup is about. */
export function checkBackup(req: CreateBackupRequest): { prefix: string; name: string } {
  timeoutMinutes(req.timeoutMinutes);
  const { prefix } = backupPlan(req);
  const what = req.type === 'database' ? [req.engine || 'mysql', req.database].filter(Boolean).join(' ') : req.sourcePath || '/var/www';
  return { prefix, name: String(req.name || what).slice(0, 120) };
}

export async function executeBackup(
  target: ServerCredentials,
  req: CreateBackupRequest,
  run: BackupRunOptions = {}
): Promise<BackupRunResult> {
  const start = Date.now();
  const minutes = timeoutMinutes(req.timeoutMinutes);
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14); // YYYYMMDDHHMMSS
  const { script, file: expectedFile, prefix } = buildBackupScript(req, ts);

  const res = await runScript(target, script, minutes, run);

  // Verify file was created and get size
  let item: BackupItem | undefined = undefined;
  if (res.code === 0 && expectedFile) {
    const statRes = await executeCommand(target, `stat -c "%s|%Y" "${expectedFile}" 2>/dev/null || echo "0|0"`);
    const [sizeStr, mtimeStr] = statRes.stdout.trim().split('|');
    const sizeBytes = parseInt(sizeStr, 10) || 0;
    const epoch = parseInt(mtimeStr, 10) || Math.floor(Date.now() / 1000);

    item = {
      id: Buffer.from(expectedFile).toString('base64url'),
      filename: path.basename(expectedFile),
      filepath: expectedFile,
      sizeBytes,
      sizeFormatted: formatBytes(sizeBytes),
      createdAt: new Date(epoch * 1000).toISOString(),
      type: req.type,
      engine: req.engine,
      source: '7Server'
    };
  }

  // Off-site copy. A failed upload doesn't fail the backup: the local archive is still good.
  let s3: BackupRunResult['s3'];
  if (req.destinationId && res.code === 0 && item && item.sizeBytes > 0) {
    const log = run.onLog ?? (() => {});
    log(`${item.sizeFormatted} saved on the server\n`);
    // The time limit covers both steps, so a stuck upload ends too.
    const limit = AbortSignal.timeout(Math.max(60_000, start + minutes * 60_000 - Date.now()));
    try {
      const up = await uploadArchive(req.destinationId, target, item.filepath, {
        signal: run.signal ? AbortSignal.any([run.signal, limit]) : limit,
        onProgress: (sent, size) => log(`Copied to S3: ${formatBytes(sent)} of ${formatBytes(size)}\n`)
      });
      const pruned = req.retentionCount ? await pruneArchives(req.destinationId, target.name, prefix, req.retentionCount) : 0;
      s3 = { ...up, pruned };
    } catch (e: any) {
      if (run.signal?.aborted) {
        log(`The copy to S3 was cancelled. The backup itself is complete: ${item.filepath}\n`);
        throw e;
      }
      s3 = { error: limit.aborted ? `Stopped at the time limit of ${minutes} minutes` : e.message || String(e) };
      log(`The copy to S3 failed: ${s3.error}\n`);
    }
  }

  return {
    success: res.code === 0,
    item,
    stdout: res.stdout,
    stderr: res.stderr,
    durationMs: Date.now() - start,
    code: res.code,
    ...(s3 ? { s3 } : {})
  };
}

/** Rejects a bad request before anything starts, and says what would be overwritten. */
export function checkRestore(req: RestoreBackupRequest): { name: string; destination: string } {
  timeoutMinutes(req.timeoutMinutes);
  const name = path.basename(sanitizeArg(String(req.filepath || '')));
  const { engine } = classifyArchive(name);
  buildRestoreScript(req);
  return { name, destination: req.type === 'database' ? `${engine}:${req.targetDatabase || req.targetDir || ''}` : `files:${req.targetDir || '/'}` };
}

const HALF_RESTORED = 'The restore stopped before the end, so only part of the data may be restored. Run it again to complete it.';
/** Everything else is restored bit by bit, which can't be undone when it stops halfway. */
const replacesWhole = (file: string) => /\.(rdb|sqlite)$/.test(file);

/**
 * The archive is read through fd 9: every process started here shares its position, which shows how far the restore is.
 * Files that are replaced whole (Redis, SQLite) are copied next to the old one first, so stopping never leaves half of one.
 */
export function buildRestoreScript(req: RestoreBackupRequest): string {
  const file = sanitizeArg(String(req.filepath || ''));
  const isPg = classifyArchive(path.basename(file)).engine === 'postgres';
  const db = req.targetDatabase ? sanitizeArg(req.targetDatabase) : '';
  const client = isPg ? `psql -U postgres "${db || 'postgres'}"` : `mysql ${db ? `"${db}"` : ''}`;
  let cleanup = ':';
  let run: string;

  if (req.type !== 'database') {
    const dest = req.targetDir ? sanitizeArg(req.targetDir) : '/';
    run = `mkdir -p "${dest}" && tar -xzf - -C "${dest}" <&9`;
  } else if (file.endsWith('.sql.gz')) {
    run = `gunzip <&9 | ${client}`;
  } else if (file.endsWith('.sql')) {
    run = `${client} <&9`;
  } else if (file.endsWith('.archive.gz')) {
    run = `mongorestore --archive --gzip ${db ? `--nsInclude="${db}.*"` : ''} <&9`;
  } else if (file.endsWith('.rdb')) {
    cleanup = 'rm -f "$NEW"; [ -z "$STOPPED" ] || systemctl start redis';
    run = `NEW=/var/lib/redis/dump.rdb.partial
cat <&9 > "$NEW" && chown redis:redis "$NEW" && STOPPED=1 && systemctl stop redis && mv "$NEW" /var/lib/redis/dump.rdb && systemctl start redis && STOPPED=`;
  } else if (file.endsWith('.sqlite')) {
    cleanup = 'rm -f "$NEW"';
    run = `DEST=$(readlink -f "${req.targetDir ? sanitizeArg(req.targetDir) : '/var/www/database.sqlite'}")
NEW="$DEST.partial"
cat <&9 > "$NEW" && { [ ! -e "$DEST" ] || { chown --reference="$DEST" "$NEW" && chmod --reference="$DEST" "$NEW"; }; } &&
  rm -f "$DEST-wal" "$DEST-shm" && mv "$NEW" "$DEST" # an old journal would be replayed into the new file`;
  } else {
    throw badRequest(`Restoring ${path.basename(file) || 'this file'} is not supported`);
  }

  return `set -o pipefail
test -f "${file}" || { echo "File not found: ${file}" >&2; exit 1; }
exec 9< "${file}"
SIZE=$(stat -c %s "${file}")
NEW= STOPPED= DONE=
${withProgress(
    `P=$(awk '/^pos/{print $2}' /proc/self/fdinfo/9 2>/dev/null); [ -z "$P" ] || echo "Read so far: $((P * 100 / (SIZE + 1)))% (\${SECONDS}s)"`,
    `${replacesWhole(file) ? '' : `[ -n "$DONE" ] || say "${HALF_RESTORED}"\n  `}${cleanup}`
  )}
say "Restoring ${path.basename(file)}"
${run}
CODE=$?
[ $CODE -ne 0 ] || DONE=1
exit $CODE`;
}

export async function restoreBackup(
  target: ServerCredentials,
  req: RestoreBackupRequest,
  run: BackupRunOptions = {}
): Promise<BackupRestoreResult> {
  const start = Date.now();
  const res = await runScript(target, buildRestoreScript(req), timeoutMinutes(req.timeoutMinutes), run).catch((err) => {
    // The script says this too, but nobody listens to it after a cancel, a timeout or a lost connection.
    if (!replacesWhole(req.filepath)) run.onLog?.(`${HALF_RESTORED}\n`);
    throw err;
  });
  return {
    success: res.code === 0,
    stdout: res.stdout,
    stderr: res.stderr,
    durationMs: Date.now() - start,
    code: res.code
  };
}

export async function deleteBackupFile(target: ServerCredentials, filepath: string): Promise<void> {
  const clean = sanitizeArg(filepath);

  // Safety checks: do not delete root or critical system directories
  if (!clean || clean === '/' || clean === '/var' || clean === '/etc') {
    throw new Error('Invalid backup file path');
  }

  const lower = clean.toLowerCase();
  const validExts = ['.sql', '.sql.gz', '.tar.gz', '.archive.gz', '.tgz', '.zip', '.dump', '.rdb', '.sqlite'];
  const hasValidExt = validExts.some((ext) => lower.endsWith(ext));

  if (!hasValidExt) {
    throw new Error('Cannot delete non-archive file');
  }

  const res = await executeAsRoot(target, `rm -f "${clean}"`);
  if (res.code !== 0) {
    throw new Error(res.stderr || 'Failed to delete backup file');
  }
}

export const isManual = (p: Pick<BackupProfile, 'schedule'>) => !p.schedule || p.schedule === 'manual';

export function getProfiles(serverId: string): BackupProfileView[] {
  return readProfilesData().filter((p) => p.serverId === serverId).map((p) => {
    const timezone = p.timezone || systemTimeZone();
    const next = isManual(p) ? null : nextRun(p.schedule, new Date(), timezone);
    return { ...p, timezone, nextRunAt: next?.toISOString() ?? null, scheduleValid: isManual(p) || !!parseCron(p.schedule) };
  });
}

/** What a user may set. The rest belongs to the scheduler. */
const PROFILE_FIELDS = ['name', 'type', 'target', 'engine', 'schedule', 'timezone', 'onMissed', 'retentionCount', 'destination', 'destinationId', 'timeoutMinutes'] as const;

export function saveProfile(serverId: string, data: Partial<BackupProfile>): BackupProfile {
  timeoutMinutes(data.timeoutMinutes);
  const all = readProfilesData();
  const old = data.id ? all.find((p) => p.id === data.id && p.serverId === serverId) : undefined;
  if (data.id && !old) throw notFound('This backup profile no longer exists');
  const now = new Date().toISOString();
  const profile = { ...old, ...Object.fromEntries(PROFILE_FIELDS.filter((k) => data[k] !== undefined).map((k) => [k, data[k]])) } as BackupProfile;

  profile.schedule = String(profile.schedule || 'manual').trim().replace(/\s+/g, ' ');
  if (profile.timezone && !isTimeZone(String(profile.timezone))) throw badRequest(`Unknown time zone "${profile.timezone}"`);
  if (profile.schedule !== 'manual') {
    if (!parseCron(profile.schedule)) throw badRequest(`"${profile.schedule.slice(0, 80)}" is not a valid schedule. Use five fields such as "0 2 * * *", or @daily`);
    if (!nextRun(profile.schedule, new Date(), 'UTC')) throw badRequest(`"${profile.schedule}" never comes up`);
  }
  profile.onMissed = profile.onMissed === 'notify' ? 'notify' : 'run';
  if (profile.type === 'files') delete profile.engine;
  if (profile.destination !== 's3') delete profile.destinationId;

  // A new schedule counts from now: what the old one planned was not missed.
  if (!old || old.schedule !== profile.schedule || old.timezone !== profile.timezone) {
    profile.lastScheduledAt = now;
    delete profile.invalidReported;
  }
  if (old) all[all.indexOf(old)] = profile;
  else all.push(Object.assign(profile, { id: `bp-${Date.now().toString(36)}`, serverId, createdAt: now }));
  writeProfilesData(all);
  return profile;
}

export function deleteProfile(serverId: string, profileId: string): void {
  const all = readProfilesData();
  const filtered = all.filter((p) => !(p.id === profileId && p.serverId === serverId));
  writeProfilesData(filtered);
}

