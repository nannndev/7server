export type BackupType = 'database' | 'files' | 'system' | 'other';
export type DbEngine = 'mysql' | 'postgres' | 'mongodb' | 'redis' | 'sqlite' | 'unknown';

export interface BackupItem {
  id: string;
  filename: string;
  filepath: string;
  sizeBytes: number;
  sizeFormatted: string;
  createdAt: string;
  type: BackupType;
  engine?: DbEngine;
  source?: string;
}

export interface BackupProfile {
  id: string;
  serverId: string;
  name: string;
  type: 'database' | 'files';
  target: string; // Database name or directory path
  engine?: DbEngine;
  schedule: string; // e.g. "0 2 * * *" or "manual"
  retentionCount: number; // e.g. 7
  destination: 'local' | 's3';
  /** S3 destination id when destination is 's3' (credentials live encrypted in backup_destinations). */
  destinationId?: string;
  /** Stop after this many minutes (default 240), so a stuck dump can't run forever. */
  timeoutMinutes?: number;
  /** IANA name the schedule is in; missing: the time zone of 7Server itself. */
  timezone?: string;
  /** When 7Server was not running at the planned time: back up as soon as it is back (default), or only say so. */
  onMissed?: 'run' | 'notify';
  createdAt: string;
  /** Up to when the scheduler handled this profile. */
  lastScheduledAt?: string;
  lastMissedAt?: string;
  runningSince?: string | null;
  invalidReported?: boolean;
  lastRunAt?: string | null;
  lastStatus?: 'success' | 'failed' | null;
  lastDurationMs?: number;
}

/** What the dashboard gets: with the time zone that is used, and when it runs next (null: by hand, or the schedule is not valid). */
export interface BackupProfileView extends BackupProfile {
  timezone: string;
  nextRunAt: string | null;
  scheduleValid: boolean;
}

export interface CreateBackupRequest {
  name?: string;
  type: 'database' | 'files';
  engine?: DbEngine;
  database?: string;
  sourcePath?: string;
  excludePatterns?: string[];
  retentionCount?: number;
  /** S3 destination id: upload the archive there after it is written on the server. */
  destinationId?: string;
  /** Stop after this many minutes (default 240), so a stuck dump can't run forever. */
  timeoutMinutes?: number;
}

export interface RestoreBackupRequest {
  filepath: string;
  type: 'database' | 'files';
  targetDatabase?: string;
  targetDir?: string;
  /** Stop after this many minutes (default 240), so a stuck dump can't run forever. */
  timeoutMinutes?: number;
}

/** How a backup or restore is followed and stopped. */
export interface BackupRunOptions {
  onLog?: (text: string) => void;
  signal?: AbortSignal;
}

export interface BackupRunResult {
  success: boolean;
  item?: BackupItem;
  stdout: string;
  stderr: string;
  durationMs: number;
  code: number;
  /** Set when the archive was also uploaded off-site. */
  s3?: { key: string; size: number; pruned: number } | { error: string };
}

export interface BackupRestoreResult {
  success: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
  code: number;
}

