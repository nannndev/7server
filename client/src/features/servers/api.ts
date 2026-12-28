import { API_BASE, apiFetch, jsonPost, unwrap, downloadBlob, serverError } from '@/shared/api/client';
import type { ServerItem, ServerMetrics } from '@/features/servers/types';

/** Averages of a time slot. The highest value is only there when it is above the average. */
export type HistoryPoint = { t: number; cpu: number; mem: number; disk: number; cpuMax?: number; memMax?: number; diskMax?: number };
export const fetchHistory = async (id: string, hours = 24, minutesPerPoint = 0) =>
  unwrap<HistoryPoint[]>(await apiFetch(`${API_BASE}/servers/${id}/history?hours=${hours}&step=${minutesPerPoint}`), 'Failed to fetch history');

export interface SoftwareItem {
  id: string;
  name: string;
  category: 'runtime' | 'web' | 'database' | 'container' | 'tooling' | 'security';
  installed: boolean;
  version: string | null;
  /** systemd state (active, inactive, failed, …) for tools that run as a service */
  service?: string | null;
}
export const fetchSoftware = async (id: string) =>
  unwrap<SoftwareItem[]>(await apiFetch(`${API_BASE}/servers/${id}/software`), 'Failed to scan software');

export interface SoftwareUpgradeItem {
  package: string;
  currentVersion: string;
  newVersion: string;
}

export const fetchSoftwareUpgrades = async (id: string) =>
  unwrap<Record<string, SoftwareUpgradeItem>>(
    await apiFetch(`${API_BASE}/servers/${id}/software/upgrades`),
    'Failed to fetch software upgrades'
  );

export const controlSoftwareService = async (
  id: string,
  toolId: string,
  action: 'start' | 'stop' | 'restart' | 'reload'
) =>
  unwrap<{ ok: boolean; unit: string; state: string; output: string }>(
    await apiFetch(`${API_BASE}/servers/${id}/software/service`, jsonPost({ toolId, action })),
    `Failed to ${action} service`
  );

export const executeSoftwareScript = async (
  id: string,
  script: string,
  sudoPassword?: string
) =>
  unwrap<{ ok: boolean; exitCode: number; output: string; durationMs: number; sudoRequired?: boolean }>(
    await apiFetch(`${API_BASE}/servers/${id}/software/execute`, jsonPost({ script, sudoPassword })),
    'Failed to execute setup script'
  );

export const exportServers = () => downloadBlob(`${API_BASE}/export`, '7server-servers.json');
export async function importServers(items: unknown): Promise<number> {
  const res = await apiFetch(`${API_BASE}/import`, jsonPost(items));
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Import failed'));
  return data.imported;
}

export async function fetchServers(): Promise<ServerItem[]> {
  const res = await apiFetch(`${API_BASE}/servers`);
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Failed to fetch servers'));
  return data.data;
}

export async function createServer(payload: Partial<ServerItem> & { password?: string; privateKey?: string; passphrase?: string }): Promise<ServerItem> {
  const res = await apiFetch(`${API_BASE}/servers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Failed to create server'));
  return data.data;
}

export async function updateServer(id: string, payload: Partial<ServerItem> & { password?: string; privateKey?: string; passphrase?: string; sudoPassword?: string }): Promise<ServerItem> {
  const res = await apiFetch(`${API_BASE}/servers/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Failed to update server'));
  return data.data;
}

export async function reorderServers(serverIds: string[]): Promise<ServerItem[]> {
  const res = await apiFetch(`${API_BASE}/servers/reorder`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ serverIds })
  });
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Failed to reorder servers'));
  return data.data;
}

export async function deleteServer(id: string): Promise<{ success: boolean }> {
  const res = await apiFetch(`${API_BASE}/servers/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Failed to delete server'));
  return data;
}

export async function testConnection(payload: any): Promise<{ success: boolean; message: string }> {
  const res = await apiFetch(`${API_BASE}/servers/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return await res.json();
}

export async function pingServer(id: string): Promise<{ success: boolean; latencyMs?: number; message?: string }> {
  const res = await apiFetch(`${API_BASE}/servers/${id}/ping`);
  return await res.json();
}

export async function fetchServerMetrics(id: string): Promise<ServerMetrics> {
  const res = await apiFetch(`${API_BASE}/servers/${id}/metrics`);
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Failed to fetch metrics'));
  return data.data;
}

export async function recordTemplateRun(
  serverId: string,
  payload: { templateName: string; templateId: string; installed: string; skipped: string }
): Promise<void> {
  await apiFetch(`${API_BASE}/servers/${serverId}/templates/run`, jsonPost(payload));
}

// ---------------------------------------------------------------------------
// Cronjobs API
// ---------------------------------------------------------------------------
export interface CronJobItem {
  id: string;
  schedule: string;
  command: string;
  comment?: string;
  enabled: boolean;
  raw: string;
}

export interface CronRunResult {
  stdout: string;
  stderr: string;
  code: number;
  durationMs: number;
}

export const fetchCronJobs = async (id: string) =>
  unwrap<CronJobItem[]>(await apiFetch(`${API_BASE}/servers/${id}/cron`), 'Failed to fetch cron jobs');

export const addCronJob = async (id: string, payload: { schedule: string; command: string; comment?: string; enabled?: boolean }) =>
  unwrap<CronJobItem[]>(await apiFetch(`${API_BASE}/servers/${id}/cron`, jsonPost(payload)), 'Failed to add cron job');

export const saveCronJobs = async (id: string, jobs: CronJobItem[]) =>
  unwrap<CronJobItem[]>(
    await apiFetch(`${API_BASE}/servers/${id}/cron`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jobs })
    }),
    'Failed to save cron jobs'
  );

export const deleteCronJob = async (id: string, jobId: string) =>
  unwrap<CronJobItem[]>(
    await apiFetch(`${API_BASE}/servers/${id}/cron/${encodeURIComponent(jobId)}`, { method: 'DELETE' }),
    'Failed to delete cron job'
  );

export const testRunCronJob = async (id: string, command: string) =>
  unwrap<CronRunResult>(
    await apiFetch(`${API_BASE}/servers/${id}/cron/run`, jsonPost({ command })),
    'Failed to test run cron job'
  );

// ---------------------------------------------------------------------------
// SSL / Certificates API
// ---------------------------------------------------------------------------
export interface CertificateItem {
  name: string;
  domains: string[];
  expiryDate: string;
  daysRemaining: number;
  isValid: boolean;
  isExpiringSoon: boolean;
  certPath: string;
  keyPath: string;
}

export interface CertRenewalResult {
  stdout: string;
  success: boolean;
  dryRun?: boolean;
}

export interface CertIssueResult {
  stdout: string;
  success: boolean;
  domain: string;
}

export const fetchCertificates = async (id: string) =>
  unwrap<CertificateItem[]>(await apiFetch(`${API_BASE}/servers/${id}/certificates`), 'Failed to fetch certificates');

export const renewCertificates = async (id: string, dryRun = false) =>
  unwrap<CertRenewalResult>(
    await apiFetch(`${API_BASE}/servers/${id}/certificates/renew`, jsonPost({ dryRun })),
    'Failed to renew certificates'
  );

export const issueCertificate = async (id: string, payload: { domain: string; email: string; webserver?: string }) =>
  unwrap<CertIssueResult>(
    await apiFetch(`${API_BASE}/servers/${id}/certificates/issue`, jsonPost(payload)),
    'Failed to issue certificate'
  );

// ---------------------------------------------------------------------------
// Security & Hardening API
// ---------------------------------------------------------------------------
export interface SshKeyItem {
  id: string;
  type: string;
  key: string;
  comment: string;
  raw: string;
}

export interface SecurityHardeningStatus {
  passwordAuth: boolean;
  rootLogin: string;
  sshPort: number;
  fail2banInstalled: boolean;
  fail2banActive: boolean;
  bannedIps: string[];
}

export const fetchSshKeys = async (id: string) =>
  unwrap<SshKeyItem[]>(await apiFetch(`${API_BASE}/servers/${id}/security/keys`), 'Failed to fetch SSH keys');

export const addSshKey = async (id: string, key: string) =>
  unwrap<SshKeyItem[]>(await apiFetch(`${API_BASE}/servers/${id}/security/keys`, jsonPost({ key })), 'Failed to add SSH key');

export const deleteSshKey = async (id: string, keyId: string) =>
  unwrap<SshKeyItem[]>(
    await apiFetch(`${API_BASE}/servers/${id}/security/keys/${encodeURIComponent(keyId)}`, { method: 'DELETE' }),
    'Failed to delete SSH key'
  );

export const fetchSecurityHardening = async (id: string) =>
  unwrap<SecurityHardeningStatus>(await apiFetch(`${API_BASE}/servers/${id}/security/hardening`), 'Failed to fetch security hardening status');

export const unbanIp = async (id: string, ip: string) =>
  unwrap<{ success: boolean; ip: string }>(
    await apiFetch(`${API_BASE}/servers/${id}/security/fail2ban/unban`, jsonPost({ ip })),
    'Failed to unban IP'
  );

export interface DeployUserStatus {
  exists: boolean;
  hasSshKey: boolean;
  ownsWebRoot: boolean;
  webRootOwner: string;
}

export const fetchDeployUserStatus = async (id: string) =>
  unwrap<DeployUserStatus>(await apiFetch(`${API_BASE}/servers/${id}/security/deploy-user`), 'Failed to fetch deploy user status');

export const setupDeployUser = async (id: string) =>
  unwrap<DeployUserStatus>(await apiFetch(`${API_BASE}/servers/${id}/security/deploy-user`, jsonPost({})), 'Failed to set up deploy user');

// ---------------------------------------------------------------------------
// Server Audit Log API
// ---------------------------------------------------------------------------
export interface ServerAuditEntry {
  t: string;
  ip: string;
  method: string;
  path: string;
  detail: string;
  status?: number;
  user?: string;
  role?: string;
  sessionId?: string;
}

export const fetchServerAudit = async (id: string) =>
  unwrap<ServerAuditEntry[]>(await apiFetch(`${API_BASE}/servers/${id}/audit`), 'Failed to fetch server audit log');

// --- Backups & Disaster Recovery ---
export type BackupType = 'database' | 'files' | 'system' | 'other';
export type BackupDbEngine = 'mysql' | 'postgres' | 'mongodb' | 'redis' | 'sqlite' | 'unknown';

export interface BackupItem {
  id: string;
  filename: string;
  filepath: string;
  sizeBytes: number;
  sizeFormatted: string;
  createdAt: string;
  type: BackupType;
  engine?: BackupDbEngine;
  source?: string;
}

export interface BackupProfile {
  id: string;
  serverId: string;
  name: string;
  type: 'database' | 'files';
  target: string;
  engine?: BackupDbEngine;
  schedule: string;
  retentionCount: number;
  destination: 'local' | 's3';
  destinationId?: string;
  timeoutMinutes?: number;
  /** IANA name the schedule is in. */
  timezone: string;
  onMissed?: 'run' | 'notify';
  /** null: by hand, or the schedule is not valid. */
  nextRunAt: string | null;
  scheduleValid: boolean;
  lastMissedAt?: string;
  createdAt: string;
  lastRunAt?: string | null;
  lastStatus?: 'success' | 'failed' | null;
  lastDurationMs?: number;
}

export interface CreateBackupRequest {
  name?: string;
  type: 'database' | 'files';
  engine?: BackupDbEngine;
  database?: string;
  sourcePath?: string;
  excludePatterns?: string[];
  retentionCount?: number;
  destinationId?: string;
  timeoutMinutes?: number;
}

export interface RestoreBackupRequest {
  filepath: string;
  type: 'database' | 'files';
  targetDatabase?: string;
  targetDir?: string;
  timeoutMinutes?: number;
}

/** What a finished backup job answers. */
export interface BackupJobResult {
  item?: BackupItem;
  durationMs: number;
  s3?: { key: string; size: number; pruned: number } | { error: string };
}

/** A running or recently ended backup or restore, also one that a schedule or somebody else started. */
export interface BackupJobInfo {
  id: string;
  serverId: string;
  serverName?: string;
  kind: 'backup' | 'restore';
  name: string;
  triggeredBy?: string;
  finished: boolean;
  elapsedMs: number;
}

export const fetchBackups = async (serverId: string): Promise<BackupItem[]> =>
  unwrap<BackupItem[]>(await apiFetch(`${API_BASE}/servers/${serverId}/backups`), 'Failed to fetch backups');

// Both start a job: run them with runStreamTask.
export const backupRunUrl = (serverId: string) => `${API_BASE}/servers/${serverId}/backups/run?stream=1`;
export const backupRestoreUrl = (serverId: string) => `${API_BASE}/servers/${serverId}/backups/restore?stream=1`;

export const fetchBackupJobs = async (): Promise<BackupJobInfo[]> =>
  unwrap<BackupJobInfo[]>(await apiFetch(`${API_BASE}/backups/jobs`), 'Failed to fetch running backups');

export const deleteBackupFile = async (serverId: string, filepath: string): Promise<void> =>
  unwrap<void>(await apiFetch(`${API_BASE}/servers/${serverId}/backups/file`, { ...jsonPost({ filepath }), method: 'DELETE' }), 'Failed to delete backup file');

export const downloadBackupFile = (serverId: string, filepath: string, filename: string) =>
  downloadBlob(`${API_BASE}/servers/${serverId}/backups/download?path=${encodeURIComponent(filepath)}`, filename);

export const fetchBackupProfiles = async (serverId: string): Promise<BackupProfile[]> =>
  unwrap<BackupProfile[]>(await apiFetch(`${API_BASE}/servers/${serverId}/backups/profiles`), 'Failed to fetch backup profiles');

export const saveBackupProfile = async (serverId: string, profile: Partial<BackupProfile>): Promise<Omit<BackupProfile, 'nextRunAt' | 'scheduleValid'>> =>
  unwrap(await apiFetch(`${API_BASE}/servers/${serverId}/backups/profiles`, jsonPost(profile)), 'Failed to save backup profile');

export const deleteBackupProfile = async (serverId: string, profileId: string): Promise<void> =>
  unwrap<void>(await apiFetch(`${API_BASE}/servers/${serverId}/backups/profiles/${profileId}`, { method: 'DELETE' }), 'Failed to delete backup profile');

export interface BackupDestination {
  id: string; name: string; endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; hasSecret: boolean;
}
export interface S3Archive { key: string; size: number; lastModified: string | null }

export const fetchBackupDestinations = async (): Promise<BackupDestination[]> =>
  unwrap<BackupDestination[]>(await apiFetch(`${API_BASE}/backups/destinations`), 'Failed to load backup destinations');
export const saveBackupDestination = async (d: Partial<BackupDestination> & { secretKey?: string }): Promise<BackupDestination> =>
  unwrap<BackupDestination>(await apiFetch(`${API_BASE}/backups/destinations`, jsonPost(d)), 'Failed to save backup destination');
export const deleteBackupDestination = async (id: string): Promise<void> =>
  unwrap<void>(await apiFetch(`${API_BASE}/backups/destinations/${id}`, { method: 'DELETE' }), 'Failed to delete backup destination');
export const testBackupDestination = async (id: string): Promise<void> =>
  unwrap<void>(await apiFetch(`${API_BASE}/backups/destinations/${id}/test`, { method: 'POST' }), 'Connection test failed');
export const fetchS3Archives = async (serverId: string, destId: string): Promise<S3Archive[]> =>
  unwrap<S3Archive[]>(await apiFetch(`${API_BASE}/servers/${serverId}/backups/s3/${destId}`), 'Failed to list cloud backups');
export const uploadToS3 = async (serverId: string, destId: string, filepath: string) =>
  unwrap<{ key: string; size: number }>(await apiFetch(`${API_BASE}/servers/${serverId}/backups/s3/${destId}/upload`, jsonPost({ filepath })), 'Upload failed');
export const pullFromS3 = async (serverId: string, destId: string, key: string) =>
  unwrap<{ filepath: string }>(await apiFetch(`${API_BASE}/servers/${serverId}/backups/s3/${destId}/pull`, jsonPost({ key })), 'Failed to copy backup to the server');
export const deleteS3Archive = async (serverId: string, destId: string, key: string): Promise<void> =>
  unwrap<void>(await apiFetch(`${API_BASE}/servers/${serverId}/backups/s3/${destId}`, { ...jsonPost({ key }), method: 'DELETE' }), 'Failed to delete cloud backup');
export const downloadS3Archive = (serverId: string, destId: string, key: string) =>
  downloadBlob(`${API_BASE}/servers/${serverId}/backups/s3/${destId}/download?key=${encodeURIComponent(key)}`, key.split('/').pop() || 'backup');

// ---------------- Centralized Firewall (UFW) ----------------
export interface UfwRule {
  number: number;
  to: string;
  action: string;
  from: string;
  comment?: string;
  isV6: boolean;
  isSsh: boolean;
}

export interface FirewallStatus {
  installed: boolean;
  enabled: boolean;
  defaultIncoming: string;
  defaultOutgoing: string;
  sshPort: number;
  sshSafe: boolean;
  rules: UfwRule[];
}

export const fetchFirewall = async (serverId: string): Promise<FirewallStatus> =>
  unwrap<FirewallStatus>(await apiFetch(`${API_BASE}/servers/${serverId}/firewall`), 'Failed to fetch firewall status');

export const addFirewallRule = async (
  serverId: string,
  rule: { port: number | string; protocol?: 'tcp' | 'udp' | 'any'; action?: 'allow' | 'deny'; fromIp?: string; comment?: string }
): Promise<FirewallStatus> =>
  unwrap<FirewallStatus>(await apiFetch(`${API_BASE}/servers/${serverId}/firewall/rules`, jsonPost(rule)), 'Failed to add firewall rule');

export interface RuleInput {
  action: 'allow' | 'deny';
  port: string;
  protocol: 'tcp' | 'udp' | 'any';
  fromIp?: string;
}

/** What a set of rules changes on one server. `rule`: the rule that is replaced, or the older one that decides first. */
export interface RuleSetPlan {
  enabled: boolean;
  changes: { command: string; state: 'new' | 'same' | 'replaces' | 'useless'; rule?: string }[];
}

export const planRuleSet = async (serverId: string, rules: RuleInput[]) =>
  unwrap<RuleSetPlan>(await apiFetch(`${API_BASE}/servers/${serverId}/firewall/rule-set/preview`, jsonPost({ rules })));

export const applyRuleSet = async (serverId: string, rules: RuleInput[]) =>
  unwrap<RuleSetPlan>(await apiFetch(`${API_BASE}/servers/${serverId}/firewall/rule-set`, jsonPost({ rules })));

export const deleteFirewallRule = async (serverId: string, ruleNumber: number): Promise<FirewallStatus> =>
  unwrap<FirewallStatus>(await apiFetch(`${API_BASE}/servers/${serverId}/firewall/rules/${ruleNumber}`, { method: 'DELETE' }), 'Failed to delete firewall rule');

export const toggleFirewall = async (serverId: string, enable: boolean): Promise<FirewallStatus> =>
  unwrap<FirewallStatus>(await apiFetch(`${API_BASE}/servers/${serverId}/firewall/toggle`, jsonPost({ enable })), 'Failed to toggle firewall');

// ---------------- System Tuning & Swap ----------------
export interface SwapStatus {
  totalMB: number;
  usedMB: number;
  freeMB: number;
  swappiness: number;
  vfsCachePressure: number;
  swapFileExists: boolean;
  swapFilePath: string;
  diskFreeMB: number;
  activeSwaps: { filename: string; type: string; sizeKB: number; usedKB: number; priority: number }[];
}

export interface SystemTuningStatus {
  swap: SwapStatus;
  hostname: string;
  timezone: string;
  bbrEnabled: boolean;
  fileMax: number;
  somaxconn: number;
}

export interface ConfigureSwapPayload {
  sizeMB: number;
  swappiness?: number;
  vfsCachePressure?: number;
}

export interface ConfigureSystemPayload {
  hostname?: string;
  timezone?: string;
  bbr?: boolean;
  optimizeLimits?: boolean;
}

export const fetchSystemTuning = async (serverId: string): Promise<SystemTuningStatus> =>
  unwrap<SystemTuningStatus>(await apiFetch(`${API_BASE}/servers/${serverId}/system/tuning`), 'Failed to fetch system tuning');

export const configureSwap = async (serverId: string, payload: ConfigureSwapPayload): Promise<{ message: string; output: string }> =>
  unwrap<{ message: string; output: string }>(await apiFetch(`${API_BASE}/servers/${serverId}/system/swap`, jsonPost(payload)), 'Failed to configure swap');

export const configureSystem = async (serverId: string, payload: ConfigureSystemPayload): Promise<{ message: string; output: string }> =>
  unwrap<{ message: string; output: string }>(await apiFetch(`${API_BASE}/servers/${serverId}/system/tuning`, jsonPost(payload)), 'Failed to configure system');

