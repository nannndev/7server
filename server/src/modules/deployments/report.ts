// Tells the outside how a deploy went: alert channels and the commit status on GitHub.
import { getActiveIntegration, getDecryptedAccessToken } from '../git/store.js';
import { setCommitStatus, type CommitState } from '../git/commitStatus.js';
import { esc, notify } from '../monitoring/channels.js';
import { getServerById } from '../servers/store.js';
import { stripAnsi } from './stages.js';
import { commitStatusOn, getDeployConfig, updateDeployMeta, type DeployHistoryRecord } from './store.js';

const STAGES: Record<string, string> = {
  deps: 'Install server software', clone: 'Clone', env: 'Environment', install: 'Install', build: 'Build', process: 'Start', health: 'Health check'
};
const EXCERPT_LINES = 15;
const EXCERPT_CHARS = 1500;

/** The stage the log ended in. */
export function lastStage(log: string): string | undefined {
  const id = [...log.matchAll(/^@@STAGE (\S+)/gm)].at(-1)?.[1];
  return id && (STAGES[id] ?? id);
}

/** Replaces the values wherever they appear. Very short ones stay: hiding every "1" would make the text useless. */
export function maskSecrets(text: string, values: Array<string | undefined>): string {
  const parts = values.flatMap((v) => (v ? [v, ...v.split(/\r?\n/)] : [])).map((v) => v.trim()).filter((v) => v.length >= 4);
  // Longest first, so a value that contains another one is hidden as a whole.
  for (const v of [...new Set(parts)].sort((a, b) => b.length - a.length)) text = text.replaceAll(v, '***');
  return text;
}

/** The end of the log, readable in a chat message. Masked before it is cut, or half a secret could remain. */
export function logExcerpt(log: string, secrets: Array<string | undefined>): string {
  const lines = stripAnsi(maskSecrets(log, secrets))
    .split(/\r?\n|\r/)
    .map((l) => l.trimEnd())
    .filter((l) => l && !l.startsWith('@@STAGE'));
  const text = lines.slice(-EXCERPT_LINES).join('\n');
  return text.length > EXCERPT_CHARS ? `…${text.slice(-EXCERPT_CHARS)}` : text;
}

const TRIGGERS: Record<DeployHistoryRecord['trigger'], string> = { manual: 'deploy', redeploy: 'redeploy', rollback: 'rollback', webhook: 'push' };

function facts(rec: DeployHistoryRecord, stage?: string) {
  return [
    stage && `Stage: ${stage}`,
    `Branch: ${esc(rec.branch)}`,
    rec.commit && `Commit: ${rec.commit.slice(0, 7)}`,
    `Trigger: ${TRIGGERS[rec.trigger]}${rec.triggeredBy ? ` by ${esc(rec.triggeredBy)}` : ''}`
  ].filter(Boolean).join(' · ');
}

/** Sends the alert for a finished deploy, if the app's setting asks for one. */
export function notifyDeploy(serverName: string, rec: DeployHistoryRecord, result: { ok: boolean; log: string; secrets: Array<string | undefined> }) {
  const cfg = getDeployConfig(rec.serverId, rec.appName);
  const mode = cfg?.notify ?? 'failures';
  const serverIds = [rec.serverId];
  const what = `**${esc(rec.appName)}** on **${esc(serverName)}**`;
  if (!result.ok) {
    if (mode === 'off') return;
    notify(`🔴 Deploy of ${what} failed\n${facts(rec, lastStage(result.log))}\n\n${esc(logExcerpt(result.log, result.secrets))}`, 'alert', { serverIds });
    if (cfg && !cfg.failureNotified) updateDeployMeta(rec.serverId, rec.appName, { failureNotified: true });
    return;
  }
  // Only after a failure someone was told about: a cancelled deploy counts as failed too.
  if (cfg?.failureNotified) {
    updateDeployMeta(rec.serverId, rec.appName, { failureNotified: false });
    if (mode !== 'off') notify(`✅ Deploy of ${what} works again\n${facts(rec)}`, 'ok', { serverIds, severity: 'critical' });
  } else if (mode === 'all') {
    notify(`✅ ${what} was deployed\n${facts(rec)}`, 'ok', { serverIds });
  }
}

/** Sets the status of the deployed commit. Returns a warning when GitHub refuses; that never fails a deploy. */
export async function reportCommit(rec: DeployHistoryRecord, repo: string, state: CommitState, description: string): Promise<string | undefined> {
  // A short id is not accepted by GitHub. The full one is known from the push or once the repo is cloned.
  if (!rec.commit || !/^[0-9a-f]{40}$/i.test(rec.commit)) return;
  const cfg = getDeployConfig(rec.serverId, rec.appName);
  const integration = getActiveIntegration('github');
  if (!cfg || !commitStatusOn(cfg) || !integration) return;
  try {
    await setCommitStatus(getDecryptedAccessToken(integration), repo, rec.commit, state, `7server/${rec.appName}`, description);
  } catch (err: any) {
    return `Warning: the commit status on GitHub was not set: ${err.message}`;
  }
}

/** Deploys that a restart of 7Server ended: without this, GitHub would show them as running forever. */
export function reportInterrupted(records: Array<DeployHistoryRecord & { log: string }>) {
  for (const rec of records) {
    notifyDeploy(getServerById(rec.serverId, false)?.name ?? rec.serverId, rec, { ok: false, log: rec.log, secrets: [] });
    const repo = getDeployConfig(rec.serverId, rec.appName)?.spec.repo;
    if (repo) reportCommit(rec, repo, 'error', 'Interrupted: 7Server restarted').then((w) => w && console.warn('[deploy] %s', w));
  }
}
