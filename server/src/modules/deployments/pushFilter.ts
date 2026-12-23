// Decides from a push payload whether the push concerns an app: watched paths and [skip deploy].
import { badRequest } from '../../http/errors.js';

const MAX_PATHS = 50;
// From here on GitHub leaves commits or files out of the payload.
const GITHUB_MAX_COMMITS = 2048;
const GITHUB_MAX_FILES = 3000;

/** Folders, files or patterns relative to the repo root. Empty: every push counts. */
export function parseWatchPaths(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw badRequest('Watched paths must be a list');
  const paths = new Set<string>();
  for (const raw of value) {
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) continue;
    const path = text.replace(/^(\.?\/)+/, '').replace(/\/+$/, '');
    if (!path || path === '.') return []; // the root folder: the whole repository
    if (path.length > 200 || /[\x00-\x1f\\]/.test(path) || path.split('/').includes('..')) throw badRequest(`Invalid watched path: ${text.slice(0, 80)}`);
    paths.add(path);
  }
  if (paths.size > MAX_PATHS) throw badRequest(`At most ${MAX_PATHS} watched paths`);
  return [...paths];
}

/**
 * Whether the pattern names this file or a folder above it. `*` stays within a folder, `**` does not.
 * Walks the pattern once instead of building a regex: many wildcards would make a regex backtrack for minutes.
 */
export function matchesPath(pattern: string, file: string): boolean {
  let reach = Array.from({ length: file.length + 1 }, (_, i) => i === 0);
  for (const token of pattern.match(/\*\*\/|\*\*|\*|[^*]/g) ?? []) {
    const next: boolean[] = new Array(file.length + 1).fill(false);
    let before = false;
    for (let i = 0; i <= file.length; i++) {
      if (token === '**/') next[i] = reach[i] || (before && file[i - 1] === '/');
      else if (token === '**') next[i] = before || reach[i];
      else if (token === '*') next[i] = reach[i] || (i > 0 && next[i - 1] && file[i - 1] !== '/');
      else next[i] = i > 0 && reach[i - 1] && file[i - 1] === token;
      before ||= reach[i];
    }
    reach = next;
  }
  return reach.some((ok, i) => ok && (i === file.length || file[i] === '/'));
}

/** The files a push changed, or null when the payload does not tell all of them. */
export function changedFiles(body: any): string[] | null {
  const commits = body?.commits;
  if (!Array.isArray(commits) || !commits.length) return null;
  // The commits of a forced push or a new branch are not the difference with what is deployed.
  if (body.forced === true || body.created === true || /^0+$/.test(String(body.before ?? ''))) return null;
  if (commits.length >= GITHUB_MAX_COMMITS || Number(body.total_commits_count) > commits.length) return null;
  const files = new Set<string>();
  for (const c of commits) {
    const lists = [c?.added, c?.removed, c?.modified];
    if (!lists.every(Array.isArray)) return null;
    const names = lists.flat().map(String);
    if (names.length >= GITHUB_MAX_FILES) return null;
    for (const n of names) files.add(n);
  }
  return [...files];
}

const headCommit = (body: any) =>
  body?.head_commit ?? (Array.isArray(body?.commits) ? body.commits.find((c: any) => c?.id && c.id === body.after) : undefined);

export const headMessage = (body: any): string => String(headCommit(body)?.message ?? '');

/** Why this push should not deploy the app, or null when it should. In doubt it deploys. */
export function skipReason(body: any, watchPaths: string[] = []): string | null {
  if (/\[skip deploy\]/i.test(headMessage(body))) return 'The latest commit says [skip deploy]';
  if (!watchPaths.length) return null;
  const files = changedFiles(body);
  if (!files || files.some((f) => watchPaths.some((p) => matchesPath(p, f)))) return null;
  return `No changes in the watched paths (${watchPaths.join(', ')})`;
}
