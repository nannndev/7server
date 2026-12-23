// Auto-deploy of an app: its settings here and its webhook on GitHub, kept in step.
import net from 'node:net';
import { badRequest, notFound } from '../../http/errors.js';
import { getActiveIntegration, getDecryptedAccessToken } from '../git/store.js';
import { ensurePushHook, removeHook, updateHookSecret, type GitHubHook } from '../git/githubHooks.js';
import { getDeployConfig, updateDeployMeta, type SavedDeployConfig } from './store.js';

const PRIVATE = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) PRIVATE.addSubnet(ip, bits);
for (const [ip, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) PRIVATE.addSubnet(ip, bits, 'ipv6');

/** The address GitHub calls. Rejects one that only works inside the user's own network. */
export function publicOrigin(raw: unknown): string {
  let url: URL;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    throw badRequest('Enter the public address of this dashboard, e.g. https://panel.example.com');
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw badRequest('The public address must start with http:// or https://');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const family = net.isIP(host);
  const local = family
    ? PRIVATE.check(host, family === 6 ? 'ipv6' : 'ipv4')
    : !host.includes('.') || /\.(localhost|local|internal|lan|home\.arpa|test)$/i.test(host);
  if (local) throw badRequest(`GitHub cannot reach ${url.host}. Enter an address of this dashboard that works from the internet.`);
  return url.origin;
}

const githubToken = () => {
  const integration = getActiveIntegration('github');
  return integration ? getDecryptedAccessToken(integration) : '';
};
export const githubConnected = () => !!getActiveIntegration('github');

function requireToken() {
  const token = githubToken();
  if (!token) throw badRequest('No GitHub account is connected');
  return token;
}

/** Removes a webhook. Returns what the user has to do when that fails, because the rest should go on. */
async function dropHook(hook: GitHubHook): Promise<string | undefined> {
  try {
    await removeHook(requireToken(), hook);
  } catch (err: any) {
    return `The webhook on GitHub was not removed: ${err.message} Delete it by hand: https://github.com/${hook.repo}/settings/hooks`;
  }
}

/** One click: webhook on GitHub plus auto-deploy on. */
export async function setupAutoDeploy(serverId: string, appName: string, origin: string): Promise<{ hook: GitHubHook; warning?: string }> {
  const cfg = getDeployConfig(serverId, appName);
  if (!cfg) throw notFound('Deploy configuration not found for this app');
  const url = `${publicOrigin(origin)}/api/webhooks/deploy/${encodeURIComponent(serverId)}/${encodeURIComponent(appName)}`;
  const old = cfg.githubHook;
  const hook = await ensurePushHook(requireToken(), cfg.spec.repo, url, cfg.webhookSecret, old);
  const now = updateDeployMeta(serverId, appName, { autoDeploy: true, githubHook: hook });
  if (!now) {
    await dropHook(hook);
    throw notFound('The app was removed meanwhile');
  }
  // The secret was replaced while GitHub was being called.
  if (now.webhookSecret !== cfg.webhookSecret) await updateHookSecret(requireToken(), hook, now.webhookSecret);
  // The app was moved to another repository, or another webhook already had the new address.
  const warning = old && (old.id !== hook.id || old.repo !== hook.repo) ? await dropHook(old) : undefined;
  return { hook, warning };
}

/** After auto-deploy was turned off or the secret was replaced: does the same on GitHub. */
export async function syncHook(before: SavedDeployConfig, after: SavedDeployConfig): Promise<string | undefined> {
  const hook = after.githubHook;
  if (!hook) return;
  if (before.autoDeploy && !after.autoDeploy) {
    const warning = await dropHook(hook);
    if (!warning) updateDeployMeta(after.serverId, after.appName, { githubHook: null });
    return warning;
  }
  if (before.webhookSecret !== after.webhookSecret) {
    try {
      await updateHookSecret(requireToken(), hook, after.webhookSecret);
    } catch (err: any) {
      return `GitHub still has the old secret, so pushes will be rejected: ${err.message}`;
    }
  }
}

/** For an app that is being deleted. */
export const removeAppHook = async (cfg: SavedDeployConfig | null) => (cfg?.githubHook ? dropHook(cfg.githubHook) : undefined);
