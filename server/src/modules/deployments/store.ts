import crypto from 'node:crypto';
import { config } from '../../config.js';
import { getDeploy, getKv, insertDeploy, listDeploys, listUnfinishedDeploys, readDeployLog, setKv, updateDeploy } from '../../infra/db.js';
import { encrypt, decrypt } from '../../infra/crypto.js';
import { badRequest } from '../../http/errors.js';
import type { DeploySpec } from './types.js';
import type { GitHubHook } from '../git/githubHooks.js';
import { deleteDeliveries } from './deliveries.js';
import { readableLog, type StageTime } from './stages.js';
import { changedEnvKeys, envNeeds, pendingChanges } from './settings.js';

const CONFIGS_KEY = 'deploy_configs';

export const DEPLOY_NOTIFY = ['failures', 'all', 'off'] as const;
export type DeployNotify = (typeof DEPLOY_NOTIFY)[number];

export interface SavedDeployConfig {
  id: string; // `${serverId}:${appName}`
  serverId: string;
  appName: string;
  spec: DeploySpec;
  /** What the last successful deploy ran with. Missing when no deploy succeeded, or not since this is recorded. */
  deployedSpec?: DeploySpec;
  webhookSecret: string;
  autoDeploy: boolean;
  /** The webhook 7Server set up on GitHub. One added by hand is not known here. */
  githubHook?: GitHubHook;
  /** Which deploys are sent to the alert channels. Default: failures, and the first success after one. */
  notify?: DeployNotify;
  /** A failure was sent, so the next success is worth a message. */
  failureNotified?: boolean;
  /** Show the result on the commit on GitHub. Default: only with the webhook 7Server set up. */
  commitStatus?: boolean;
  lastDeployAt?: string;
  lastCommit?: string;
  lastStatus?: 'success' | 'failed';
  updatedAt: string;
}

/** What the API returns. */
export type PublicDeployConfig = Omit<SavedDeployConfig, 'webhookSecret' | 'deployedSpec' | 'githubHook' | 'failureNotified'> & {
  notify: DeployNotify;
  commitStatus: boolean;
  /** Settings that are saved but not live yet. */
  pending: string[];
  /** What makes the pending env variables live. */
  envNeeds: 'restart' | 'redeploy' | null;
};

export interface DeployHistoryRecord {
  id: string;
  serverId: string;
  appName: string;
  branch: string;
  commit?: string;
  trigger: 'manual' | 'redeploy' | 'rollback' | 'webhook';
  triggeredBy?: string;
  status: 'queued' | 'running' | 'success' | 'failed' | 'skipped';
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  /** First line of the commit message. */
  message?: string;
  stages?: StageTime[];
  /** The settings of a successful deploy, env values encrypted. Never leaves the server: see hasConfig. */
  spec?: DeploySpec;
}

/** What the API returns: viewers may read the history. */
export type DeployHistoryItem = Omit<DeployHistoryRecord, 'spec'> & { hasConfig: boolean; hasLog: boolean };

function readConfigs(): SavedDeployConfig[] {
  try {
    return getKv<SavedDeployConfig[]>(CONFIGS_KEY, []);
  } catch {
    return [];
  }
}

function writeConfigs(list: SavedDeployConfig[]) {
  setKv(CONFIGS_KEY, list);
}

function encryptSpecEnv(spec: DeploySpec): DeploySpec {
  return {
    ...spec,
    commitSha: undefined,
    autoDeploy: undefined, // lives next to the spec; a copy in here would switch it back on after a user turned it off
    env: (spec.env || []).map((e) => ({
      key: e.key,
      value: e.value ? encrypt(e.value) : ''
    }))
  };
}

function decryptSpecEnv(spec: DeploySpec): DeploySpec {
  return {
    ...spec,
    autoDeploy: undefined,
    env: (spec.env || []).map((e) => ({
      key: e.key,
      value: e.value ? decrypt(e.value) : ''
    }))
  };
}

const decryptConfig = (c: SavedDeployConfig): SavedDeployConfig => ({
  ...c,
  spec: decryptSpecEnv(c.spec),
  ...(c.deployedSpec ? { deployedSpec: decryptSpecEnv(c.deployedSpec) } : {})
});

export const commitStatusOn = (cfg: Pick<SavedDeployConfig, 'commitStatus' | 'githubHook'>) => cfg.commitStatus ?? !!cfg.githubHook;

export function publicDeployConfig(cfg: SavedDeployConfig): PublicDeployConfig {
  const { webhookSecret: _secret, githubHook: _hook, failureNotified: _notified, deployedSpec, ...rest } = cfg;
  const env = changedEnvKeys(deployedSpec?.env ?? cfg.spec.env, cfg.spec.env);
  return {
    ...rest,
    notify: cfg.notify ?? 'failures',
    commitStatus: commitStatusOn(cfg),
    pending: pendingChanges(cfg.spec, deployedSpec),
    envNeeds: envNeeds(deployedSpec ?? cfg.spec, [...env.added, ...env.changed, ...env.removed])
  };
}

type ConfigPatch = Partial<Pick<SavedDeployConfig, 'autoDeploy' | 'lastDeployAt' | 'lastCommit' | 'lastStatus' | 'deployedSpec' | 'notify' | 'failureNotified' | 'commitStatus'>> & { regenerateWebhook?: boolean; githubHook?: GitHubHook | null };

export function saveDeployConfig(serverId: string, spec: DeploySpec, patch: ConfigPatch = {}): SavedDeployConfig {
  const list = readConfigs();
  const id = `${serverId}:${spec.appName}`;
  const idx = list.findIndex((c) => c.id === id);
  const existing = idx >= 0 ? list[idx] : undefined;

  // Apps deployed before this was recorded: until now, the saved settings were the ones of the last deploy.
  const live = patch.deployedSpec ? encryptSpecEnv(patch.deployedSpec) : existing?.deployedSpec ?? (existing?.lastStatus === 'success' ? existing.spec : undefined);
  const githubHook = patch.githubHook === undefined ? existing?.githubHook : patch.githubHook;
  const next: SavedDeployConfig = {
    id,
    serverId,
    appName: spec.appName,
    spec: encryptSpecEnv(spec),
    ...(live ? { deployedSpec: live } : {}),
    webhookSecret:
      patch.regenerateWebhook || !existing?.webhookSecret
        ? crypto.randomBytes(24).toString('hex')
        : existing.webhookSecret,
    autoDeploy: patch.autoDeploy !== undefined ? patch.autoDeploy : spec.autoDeploy !== undefined ? spec.autoDeploy : existing?.autoDeploy ?? false,
    ...(githubHook ? { githubHook } : {}),
    notify: patch.notify ?? existing?.notify,
    failureNotified: patch.failureNotified ?? existing?.failureNotified,
    commitStatus: patch.commitStatus ?? existing?.commitStatus,
    lastDeployAt: patch.lastDeployAt ?? existing?.lastDeployAt,
    lastCommit: patch.lastCommit ?? existing?.lastCommit,
    lastStatus: patch.lastStatus ?? existing?.lastStatus,
    updatedAt: new Date().toISOString()
  };

  if (idx >= 0) list[idx] = next;
  else list.unshift(next);
  writeConfigs(list);
  return decryptConfig(next);
}

export function getDeployConfig(serverId: string, appName: string): SavedDeployConfig | null {
  const id = `${serverId}:${appName}`;
  const found = readConfigs().find((c) => c.id === id);
  if (!found) return null;
  return decryptConfig(found);
}

export function listDeployConfigs(serverId: string): PublicDeployConfig[] {
  return readConfigs()
    .filter((c) => c.serverId === serverId)
    .map((c) => publicDeployConfig(decryptConfig(c)));
}

export function deleteDeployConfig(serverId: string, appName: string) {
  const id = `${serverId}:${appName}`;
  writeConfigs(readConfigs().filter((c) => c.id !== id));
  deleteDeliveries(serverId, appName);
  // The history stays, but the env values of a removed app don't.
  for (const { hasLog: _log, ...rec } of listDeploys<DeployHistoryRecord>(serverId, appName, -1)) {
    if (!rec.spec) continue;
    delete rec.spec;
    updateDeploy(rec);
  }
}

export function updateDeployMeta(
  serverId: string,
  appName: string,
  patch: ConfigPatch
): SavedDeployConfig | null {
  const existing = getDeployConfig(serverId, appName);
  if (!existing) return null;
  return saveDeployConfig(serverId, existing.spec, patch);
}

// ----------------- DEPLOY HISTORY ----------------- //

export function createDeployRecord(input: {
  serverId: string;
  appName: string;
  branch: string;
  commit?: string;
  trigger: DeployHistoryRecord['trigger'];
  triggeredBy?: string;
}): DeployHistoryRecord {
  const rec: DeployHistoryRecord = {
    id: crypto.randomUUID(),
    serverId: input.serverId,
    appName: input.appName,
    branch: input.branch,
    commit: input.commit,
    trigger: input.trigger,
    triggeredBy: input.triggeredBy,
    status: 'queued',
    startedAt: new Date().toISOString()
  };
  insertDeploy(rec, config.deployHistoryKeep);
  return rec;
}

function changeRecord(id: string, change: (rec: DeployHistoryRecord) => void, log?: string): DeployHistoryRecord | null {
  const found = getDeploy<DeployHistoryRecord>(id);
  if (!found) return null;
  const { hasLog: _log, ...rec } = found;
  change(rec);
  updateDeploy(rec, log);
  return rec;
}

/** The deploy left the queue: its duration counts from here. */
export function startDeployRecord(id: string) {
  changeRecord(id, (rec) => {
    rec.status = 'running';
    rec.startedAt = new Date().toISOString();
  });
}

/** The queue lives in memory, so whatever was waiting or running when 7Server stopped will never finish. */
export function failInterruptedDeploys(): Array<DeployHistoryRecord & { log: string }> {
  return listUnfinishedDeploys<DeployHistoryRecord>().map(({ hasLog: _log, ...rec }) => {
    const log = rec.status === 'queued' ? '7Server restarted before this deploy started.' : '7Server restarted while this deploy was running.';
    const failed = { ...rec, status: 'failed' as const, finishedAt: new Date().toISOString() };
    updateDeploy(failed, log);
    return { ...failed, log };
  });
}

export function finishDeployRecord(
  id: string,
  outcome: { status: 'success' | 'failed' | 'skipped'; commit?: string; message?: string; log?: string; spec?: DeploySpec; stages?: StageTime[] }
): DeployHistoryRecord | null {
  return changeRecord(id, (rec) => {
    const finishedAt = new Date().toISOString();
    rec.status = outcome.status;
    rec.finishedAt = finishedAt;
    rec.durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(rec.startedAt));
    if (outcome.commit) rec.commit = outcome.commit;
    if (outcome.message) rec.message = outcome.message.slice(0, 200);
    if (outcome.stages?.length) rec.stages = outcome.stages;
    if (outcome.spec) rec.spec = encryptSpecEnv(outcome.spec);
  }, outcome.log && readableLog(outcome.log).trim());
}

/** Newest first, without the logs. */
export function listDeployHistory(serverId: string, appName: string, limit = 100): DeployHistoryItem[] {
  return listDeploys<DeployHistoryRecord>(serverId, appName, limit).map(({ spec, ...rec }) => ({ ...rec, hasConfig: !!spec }));
}

export function getDeployRecord(serverId: string, appName: string, id: string): DeployHistoryRecord | null {
  const rec = getDeploy<DeployHistoryRecord>(id);
  return rec?.serverId === serverId && rec.appName === appName ? rec : null;
}

/** Null when the record belongs to another app, or has no log. */
export const getDeployLog = (serverId: string, appName: string, id: string) =>
  getDeployRecord(serverId, appName, id) ? readDeployLog(id) : null;

/**
 * The current settings with the commands, env and health check a past deploy ran with. Domains, Nginx options, port, branch,
 * repository and watched paths stay as they are now: they decide where the app is reached and what auto-deploy watches.
 */
export function withRecordedConfig(current: DeploySpec, rec: DeployHistoryRecord): DeploySpec {
  if (!rec.spec) throw badRequest('No settings were saved with this deploy');
  const old = decryptSpecEnv(rec.spec);
  // decrypt() returns "" when the key does not fit; an app started with empty secrets would be worse than an error.
  if (old.env.some((e, i) => !e.value && rec.spec!.env[i].value)) throw badRequest('The saved env values cannot be decrypted (was the encryption key changed?)');
  const { appName, repo, branch, port, domain, aliases, exposure, tunnelName, autoSsl, watchPaths, maxUploadMb, requestTimeout, streaming, assetCaching } = current;
  return { ...old, appName, repo, branch, port, domain, aliases, exposure, tunnelName, autoSsl, watchPaths, maxUploadMb, requestTimeout, streaming, assetCaching };
}

export function extractCommitFromOutput(output: string): string | undefined {
  const match = /^Commit:\s*([0-9a-fA-F]{7,40})\b/m.exec(output);
  return match ? match[1] : undefined;
}

/** The deploy script prints the first line of the commit message right after the commit. */
export const extractCommitMessage = (output: string) => /^Commit: [0-9a-f]+\r?\nMessage: (.+?)\r?$/m.exec(output)?.[1];
