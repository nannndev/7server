import { badRequest } from '../../http/errors.js';
import { repoCall } from './githubHooks.js';

export type CommitState = 'pending' | 'success' | 'failure' | 'error';

/** The mark next to a commit on GitHub. Everyone who can see the repository can read the description. */
export async function setCommitStatus(token: string, repo: string, sha: string, state: CommitState, context: string, description: string): Promise<void> {
  const { res, data } = await repoCall(token, 'POST', `${repo}/statuses/${sha}`, { state, context, description: description.slice(0, 140) });
  if (res.ok) return;
  const access = res.status === 404 || res.status === 403;
  throw badRequest(access
    ? `the connected GitHub account may not set commit statuses on ${repo} (classic tokens: repo scope, fine-grained tokens: Commit statuses, read and write)`
    : `GitHub answered ${res.status} ${data?.message ?? ''}`.trim());
}
