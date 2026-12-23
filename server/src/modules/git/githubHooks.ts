// The push webhook of one app on GitHub: create, update, remove.
import { badRequest } from '../../http/errors.js';
import { GITHUB_API_BASE, ghHeaders } from './githubService.js';

export interface GitHubHook {
  id: number;
  repo: string; // owner/name
  url: string;
}

interface ApiHook { id: number; events?: string[]; config?: { url?: string; insecure_ssl?: string | number } }

export async function repoCall(token: string, method: string, path: string, body?: unknown) {
  let res: Response;
  try {
    res = await fetch(`${GITHUB_API_BASE}/repos/${path}`, {
      method,
      headers: { ...ghHeaders(token), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000)
    });
  } catch (err: any) {
    throw badRequest(`GitHub could not be reached: ${err?.cause?.message || err?.message || err}`);
  }
  const data: any = res.status === 204 ? null : await res.json().catch(() => null);
  return { res, data };
}

// Always 400: a 401 would sign the user out of the dashboard, and proxies replace the text of a 502.
function failure(res: Response, data: any, repo: string) {
  if (res.status === 401) return badRequest('GitHub rejected the saved token. Connect the GitHub account again.');
  // GitHub answers 404 when the token may not see the webhooks.
  if (res.status === 404 || res.status === 403) {
    const detail = res.status === 403 && data?.message ? ` GitHub says: ${data.message}` : '';
    return badRequest(`The connected GitHub account may not manage the webhooks of ${repo}. It needs admin access to the repository and a token with the admin:repo_hook scope (fine-grained tokens: Webhooks, read and write).${detail}`);
  }
  const details = (Array.isArray(data?.errors) ? data.errors : []).map((e: any) => (typeof e === 'string' ? e : e?.message)).filter(Boolean);
  return badRequest(`GitHub did not accept the webhook: ${[data?.message || `HTTP ${res.status}`, ...details].join('. ')}`);
}

async function listHooks(token: string, repo: string): Promise<ApiHook[]> {
  const all: ApiHook[] = [];
  for (let page = 1; page <= 10; page++) {
    const { res, data } = await repoCall(token, 'GET', `${repo}/hooks?per_page=100&page=${page}`);
    if (!res.ok || !Array.isArray(data)) throw failure(res, data, repo);
    all.push(...data);
    if (data.length < 100) break;
  }
  return all;
}

/** Makes sure the repo has one working push webhook for this URL. `known` is the one set up earlier, if any. */
export async function ensurePushHook(token: string, repo: string, url: string, secret: string, known?: GitHubHook): Promise<GitHubHook> {
  const hooks = await listHooks(token, repo);
  const mine = known?.repo === repo ? hooks.find((h) => h.id === known.id) : undefined;
  const found = hooks.find((h) => h.config?.url === url) ?? mine;
  const { res, data } = await repoCall(token, found ? 'PATCH' : 'POST', found ? `${repo}/hooks/${found.id}` : `${repo}/hooks`, {
    ...(found ? {} : { name: 'web' }),
    active: true,
    events: [...new Set([...(found?.events ?? []), 'push'])],
    // Certificate checks turned off by hand, for a self-signed dashboard, stay off.
    config: { url, content_type: 'json', secret, insecure_ssl: String(found?.config?.insecure_ssl ?? '0') }
  });
  if (!res.ok || !data?.id) throw failure(res, data, repo);
  return { id: data.id, repo, url };
}

export async function updateHookSecret(token: string, hook: GitHubHook, secret: string): Promise<void> {
  const { res, data } = await repoCall(token, 'PATCH', `${hook.repo}/hooks/${hook.id}/config`, { secret });
  if (!res.ok) throw failure(res, data, hook.repo);
}

export async function removeHook(token: string, hook: GitHubHook): Promise<void> {
  const { res, data } = await repoCall(token, 'DELETE', `${hook.repo}/hooks/${hook.id}`);
  if (res.ok) return;
  // Already gone, or not visible to this token? Listing fails in the second case.
  if (res.status === 404 && !(await listHooks(token, hook.repo)).some((h) => h.id === hook.id)) return;
  throw failure(res, data, hook.repo);
}
