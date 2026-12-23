import path from 'path';
import crypto from 'crypto';
import { executeCommand } from '../../infra/ssh.js';
import { executeAsRoot } from '../../infra/sudo.js';
import { listDocs, replaceDocs } from '../../infra/db.js';
import { BACKUP_DIR, OWN_BY_SSH_USER, uploadArchive, pruneArchives } from './s3.js';
import { badRequest } from '../../http/errors.js';
import type { ServerCredentials } from '../servers/types.js';
import type {
  BackupItem,
  BackupProfile,
  BackupRunResult,
  BackupRestoreResult,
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

// One long request for now; move to executeCommandStream for progress and cancel (issue 38)
const BACKUP_TIMEOUT_MS = 30 * 60 * 1000;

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
trap 'rm -f "$TMP"' EXIT
${dump}
[ -s "$TMP" ] || { echo "The backup is empty" >&2; exit 1; }
${ext.endsWith('gz') ? 'gzip -t "$TMP"\n' : ''}mv "$TMP" "$OUT"
${OWN_BY_SSH_USER} "${dir}" "$OUT"
${keep > 0 ? `{ ls -1t ${mine} 2>/dev/null | tail -n +${keep + 1} | xargs -r rm -f; } || true\n` : ''}`;
  return { script, file, prefix };
}

export async function executeBackup(
  target: ServerCredentials,
  req: CreateBackupRequest
): Promise<BackupRunResult> {
  const start = Date.now();
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14); // YYYYMMDDHHMMSS
  const { script, file: expectedFile, prefix } = buildBackupScript(req, ts);

  const res = await executeAsRoot(target, script, BACKUP_TIMEOUT_MS);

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
    try {
      const up = await uploadArchive(req.destinationId, target, item.filepath);
      const pruned = req.retentionCount ? await pruneArchives(req.destinationId, target.name, prefix, req.retentionCount) : 0;
      s3 = { ...up, pruned };
    } catch (e: any) {
      s3 = { error: e.message || String(e) };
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

export async function restoreBackup(
  target: ServerCredentials,
  req: RestoreBackupRequest
): Promise<BackupRestoreResult> {
  const start = Date.now();
  const file = sanitizeArg(req.filepath);
  const isPg = classifyArchive(path.basename(file)).engine === 'postgres';

  let script = `set -o pipefail
test -f "${file}" || { echo "File not found: ${file}" >&2; exit 1; }\n`;

  if (req.type === 'database') {
    const db = req.targetDatabase ? sanitizeArg(req.targetDatabase) : '';
    if (file.endsWith('.sql.gz')) {
      if (isPg) {
        const pgDb = db || 'postgres';
        script += `gunzip < "${file}" | psql -U postgres "${pgDb}"`;
      } else {
        const mysqlTarget = db ? `"${db}"` : '';
        script += `gunzip < "${file}" | mysql ${mysqlTarget}`;
      }
    } else if (file.endsWith('.sql')) {
      if (isPg) {
        const pgDb = db || 'postgres';
        script += `psql -U postgres "${pgDb}" < "${file}"`;
      } else {
        const mysqlTarget = db ? `"${db}"` : '';
        script += `mysql ${mysqlTarget} < "${file}"`;
      }
    } else if (file.endsWith('.archive.gz')) {
      const mDb = db ? `--nsInclude="${db}.*"` : '';
      script += `mongorestore --archive="${file}" --gzip ${mDb}`;
    } else if (file.endsWith('.rdb')) {
      script += `systemctl stop redis && cp "${file}" /var/lib/redis/dump.rdb && chown redis:redis /var/lib/redis/dump.rdb && systemctl start redis`;
    } else if (file.endsWith('.sqlite')) {
      const targetPath = req.targetDir ? sanitizeArg(req.targetDir) : '/var/www/database.sqlite';
      script += `cp "${file}" "${targetPath}"`;
    }
  } else {
    // Files restore
    const dest = req.targetDir ? sanitizeArg(req.targetDir) : '/';
    script += `mkdir -p "${dest}" && tar -xzf "${file}" -C "${dest}"`;
  }

  const res = await executeAsRoot(target, script, BACKUP_TIMEOUT_MS);
  const durationMs = Date.now() - start;

  return {
    success: res.code === 0,
    stdout: res.stdout,
    stderr: res.stderr,
    durationMs,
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

export function getProfiles(serverId: string): BackupProfile[] {
  const all = readProfilesData();
  return all.filter((p) => p.serverId === serverId);
}

export function saveProfile(
  serverId: string,
  data: Omit<BackupProfile, 'id' | 'createdAt'> & { id?: string }
): BackupProfile {
  const all = readProfilesData();
  const now = new Date().toISOString();

  if (data.id) {
    const idx = all.findIndex((p) => p.id === data.id && p.serverId === serverId);
    if (idx >= 0) {
      all[idx] = {
        ...all[idx],
        ...data,
        serverId
      };
      writeProfilesData(all);
      return all[idx];
    }
  }

  const newProfile: BackupProfile = {
    ...data,
    id: `bp-${Date.now().toString(36)}`,
    serverId,
    createdAt: now
  };
  all.push(newProfile);
  writeProfilesData(all);
  return newProfile;
}

export function deleteProfile(serverId: string, profileId: string): void {
  const all = readProfilesData();
  const filtered = all.filter((p) => !(p.id === profileId && p.serverId === serverId));
  writeProfilesData(filtered);
}

