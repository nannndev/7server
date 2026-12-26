import { API_BASE, apiFetch, jsonPost, unwrap, serverError } from '@/shared/api/client';
import type { WebAppInfo, NginxSiteInfo, ListeningPortInfo, SavedDeployConfig, DeployHistoryRecord, DeployJobInfo, AppWebhook, DeployNotify } from '@/features/deployments/types';

export async function fetchWebApps(id: string): Promise<WebAppInfo[]> {
  const res = await apiFetch(`${API_BASE}/servers/${id}/webapps`);
  const data = await res.json();
  if (!res.ok) throw new Error(serverError(data, 'Failed to fetch webapps'));
  return data.data;
}

export async function fetchNginxSites(id: string): Promise<{ sites: NginxSiteInfo[]; configTest: string }> {
  return unwrap(await apiFetch(`${API_BASE}/servers/${id}/nginx`), 'Failed to fetch Nginx sites');
}

export async function fetchListeningPorts(id: string): Promise<{ ports: ListeningPortInfo[]; ufwStatus: string; raw: string; probed?: number[] }> {
  return unwrap(await apiFetch(`${API_BASE}/servers/${id}/ports`), 'Failed to fetch listening ports');
}

export async function fetchDeployConfigs(serverId: string): Promise<SavedDeployConfig[]> {
  return unwrap(await apiFetch(`${API_BASE}/servers/${serverId}/webapps/configs`), 'Failed to fetch deploy configs');
}

export async function fetchDeployHistory(serverId: string, appName: string): Promise<DeployHistoryRecord[]> {
  return unwrap(await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/history`), 'Failed to fetch deploy history');
}

export async function fetchDeployJobs(): Promise<DeployJobInfo[]> {
  return unwrap(await apiFetch(`${API_BASE}/deploys`), 'Failed to fetch running deploys');
}

export async function fetchDeployLog(serverId: string, appName: string, id: string): Promise<string> {
  const res = await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/history/${encodeURIComponent(id)}/log`);
  if (!res.ok) return unwrap(res, 'Failed to fetch the deploy log');
  return res.text();
}

export async function fetchAppWebhook(serverId: string, appName: string): Promise<AppWebhook> {
  return unwrap(await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/webhook`), 'Failed to fetch webhook config');
}

export async function updateDeployConfig(
  serverId: string,
  appName: string,
  patch: { autoDeploy?: boolean; regenerateWebhook?: boolean; notify?: DeployNotify; commitStatus?: boolean; specPatch?: Record<string, any> }
): Promise<SavedDeployConfig & { warning?: string }> {
  const res = await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/config`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch)
  });
  return unwrap(res, 'Failed to update deploy config');
}

export async function fetchAppLogs(serverId: string, appName: string, lines = 120): Promise<{ logs: string }> {
  return unwrap(await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/logs?lines=${lines}`), 'Failed to fetch app logs');
}

export async function fetchAppEnv(serverId: string, appName: string): Promise<{ content: string; path: string }> {
  return unwrap(await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/env`), 'Failed to read .env');
}

export async function saveAppEnv(serverId: string, appName: string, content: string): Promise<{ saved: boolean; path: string; needs: 'restart' | 'redeploy' | null }> {
  const res = await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/env`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content })
  });
  return unwrap(res, 'Failed to save .env');
}

/** Creates or updates the webhook on GitHub and turns auto-deploy on. `origin`: where GitHub reaches this dashboard. */
export async function setupAutoDeploy(serverId: string, appName: string, origin: string): Promise<{ hook: { repo: string; url: string }; warning?: string }> {
  const res = await apiFetch(`${API_BASE}/servers/${serverId}/webapps/${encodeURIComponent(appName)}/auto-deploy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ origin })
  });
  return unwrap(res, 'Failed to set up auto-deploy');
}

export { jsonPost };
