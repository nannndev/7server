// Run: npx tsx src/modules/deployments/autoDeploy.test.ts
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VPSHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-autodeploy-'));

const { changedFiles, matchesPath, parseWatchPaths, skipReason } = await import('./pushFilter.js');
const { publicOrigin, removeAppHook, setupAutoDeploy, syncHook } = await import('./autoDeploy.js');
const { handleDeployWebhook } = await import('./runner.js');
const { listDeliveries } = await import('./deliveries.js');
const { parseDeploySpec } = await import('./types.js');
const { deleteDeployConfig, getDeployConfig, listDeployConfigs, saveDeployConfig, updateDeployMeta, withRecordedConfig } = await import('./store.js');
const { pendingChanges } = await import('./settings.js');
const { deleteIntegration, saveIntegration } = await import('../git/store.js');

// ---- patterns
for (const [pattern, file, expected] of [
  ['backend', 'backend/src/a.ts', true], ['backend', 'backend', true], ['backend', 'backend-old/a.ts', false], ['backend', 'apps/backend/a.ts', false],
  ['package.json', 'package.json', true], ['package.json', 'web/package.json', false],
  ['*.json', 'package.json', true], ['*.json', 'web/package.json', false], ['**/*.json', 'web/a/package.json', true], ['**/*.json', 'package.json', true],
  ['apps/*/src', 'apps/web/src/x.ts', true], ['apps/*/src', 'apps/web/lib/src/x.ts', false], ['apps/**/src', 'apps/web/lib/src/x.ts', true], ['apps/**/src', 'apps/src/x.ts', true],
  ['backend/**', 'backend/a/b', true], ['a.c', 'abc', false], ['web', 'Web/a', false]
] as const) assert.equal(matchesPath(pattern, file), expected, `${pattern} ~ ${file}`);
const start = Date.now();
matchesPath('*a'.repeat(100), 'a'.repeat(4000) + 'b');
assert.ok(Date.now() - start < 2000, 'many wildcards stay fast');

assert.deepEqual(parseWatchPaths(['/backend/', './shared', ' ', 'backend']), ['backend', 'shared']);
assert.deepEqual(parseWatchPaths(['backend', '/']), [], 'the root folder means everything');
assert.deepEqual(parseWatchPaths(undefined), []);
for (const bad of ['backend', ['../x'], ['a\nb'], ['x'.repeat(201)], Array.from({ length: 51 }, (_, i) => `p${i}`)]) assert.throws(() => parseWatchPaths(bad));

// ---- what a push changed
const sha = 'a'.repeat(40);
const commit = (files: string[], extra = {}) => ({ id: sha, message: 'x', added: [], removed: [], modified: files, ...extra });
const push = (commits: any[], extra = {}) => ({ ref: 'refs/heads/main', before: 'b'.repeat(40), after: sha, commits, head_commit: commits.at(-1), ...extra });
assert.deepEqual(changedFiles(push([commit(['a']), { ...commit(['b']), added: ['c'], removed: ['d'] }]))!.sort(), ['a', 'b', 'c', 'd']);
for (const unknown of [
  push([commit(['a'])], { forced: true }), push([commit(['a'])], { created: true }), push([commit(['a'])], { before: '0'.repeat(40) }),
  push([]), {}, push([commit(['a'])], { total_commits_count: 30 }), push([{ id: sha, message: 'x' }]), push([commit(Array.from({ length: 3000 }, (_, i) => `f${i}`))])
]) assert.equal(skipReason(unknown, ['backend']), null, 'deploys when the files are not known');
assert.match(skipReason(push([commit(['frontend/a.ts'])]), ['backend'])!, /watched paths \(backend\)/);
assert.equal(skipReason(push([commit(['frontend/a.ts']), commit(['backend/a.ts'])]), ['backend']), null);
assert.equal(skipReason(push([commit(['frontend/a.ts'])])), null);
assert.match(skipReason(push([commit(['a'], { message: 'docs\n\n[Skip Deploy]' })]))!, /skip deploy/);
assert.equal(skipReason(push([commit(['a'], { message: '[skip deploy]' }), commit(['a'])])), null, 'only the latest commit counts');
assert.match(skipReason({ after: sha, commits: [commit(['a'], { message: '[skip deploy]' })] })!, /skip deploy/, 'GitLab has no head_commit');

// ---- the public address
assert.equal(publicOrigin(' https://panel.example.com/servers?x=1 '), 'https://panel.example.com');
assert.equal(publicOrigin('http://203.0.113.5:5000'), 'http://203.0.113.5:5000');
for (const bad of ['', 'panel.example.com', 'ftp://a.com', 'https://u:p@a.com', 'http://localhost:5000', 'http://127.0.0.1', 'http://2130706433', 'http://192.168.1.4:5000', 'http://100.101.1.1', 'http://[::1]:5000', 'http://[fd00::1]', 'http://[::ffff:10.0.0.1]', 'http://nas', 'http://nas.local', 'http://localhost.'])
  assert.throws(() => publicOrigin(bad), { status: 400 }, bad);

// ---- GitHub, in memory
type Hook = { id: number; events: string[]; active: boolean; config: Record<string, string> };
const repos: Record<string, Hook[]> = { 'me/mono': [], 'me/other': [] };
let nextId = 1;
let refuse: { status: number; body: any } | null = null;
let calls: string[] = [];
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input));
  assert.equal(url.hostname, 'api.github.com');
  assert.equal(init.headers.Authorization, 'Bearer gh-token');
  const [, repo, id, config] = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/hooks(?:\/(\d+)(\/config)?)?$/)!;
  calls.push(`${init.method} ${repo}`);
  const json = (status: number, body: any) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  if (refuse) return json(refuse.status, refuse.body);
  const hooks = repos[repo];
  if (!hooks) return json(404, { message: 'Not Found' });
  const body = init.body ? JSON.parse(init.body) : null;
  if (init.method === 'GET') { const page = Number(url.searchParams.get('page')); return json(200, hooks.slice((page - 1) * 100, page * 100)); }
  if (init.method === 'POST') {
    if (hooks.some((h) => h.config.url === body.config.url)) return json(422, { message: 'Validation Failed', errors: [{ message: 'Hook already exists on this repository' }] });
    const h = { id: nextId++, events: body.events, active: body.active, config: body.config };
    hooks.push(h);
    return json(201, h);
  }
  const h = hooks.find((x) => x.id === Number(id));
  if (!h) return json(404, { message: 'Not Found' });
  if (init.method === 'DELETE') { hooks.splice(hooks.indexOf(h), 1); return json(204, null); }
  if (config) Object.assign(h.config, body); else Object.assign(h, body);
  return json(200, h);
}) as typeof fetch;

const sid = 'srv';
const spec = (extra = {}) => parseDeploySpec({ appName: 'api', repo: 'me/mono', branch: 'main', port: 3000, engine: 'native_node', startCmd: 'npm start', rootDir: '/backend', ...extra });
saveDeployConfig(sid, spec({ watchPaths: ['/backend'] }));
const cfg = () => getDeployConfig(sid, 'api')!;
const PANEL = 'https://panel.example.com';
const HOOK_URL = `${PANEL}/api/webhooks/deploy/srv/api`;

await assert.rejects(setupAutoDeploy(sid, 'api', PANEL), /No GitHub account/);
assert.equal(cfg().autoDeploy, false);
const account = saveIntegration({ provider: 'github', account_id: '1', username: 'me', display_name: 'me', avatar_url: '', scopes: [], access_token: 'gh-token' });
await assert.rejects(setupAutoDeploy(sid, 'nope', PANEL), /not found/);

// New webhook, next to ones that belong to something else (more than one page of them).
const foreign = Array.from({ length: 101 }, () => ({ id: nextId++, events: ['push'], active: true, config: { url: `https://ci.example.com/${nextId}` } }));
repos['me/mono'].push(...foreign);
await setupAutoDeploy(sid, 'api', PANEL);
const mine = () => repos['me/mono'].filter((h) => h.config.url.includes('/webhooks/deploy/'));
assert.equal(mine().length, 1);
assert.deepEqual([mine()[0].events, mine()[0].config.secret, mine()[0].config.url, mine()[0].config.content_type], [['push'], cfg().webhookSecret, HOOK_URL, 'json']);
assert.equal(cfg().autoDeploy, true);
assert.equal(cfg().githubHook!.id, mine()[0].id);

// One that is already there, with an old secret, switched off, and settings made by hand.
Object.assign(mine()[0], { active: false, events: ['release'] });
Object.assign(mine()[0].config, { secret: 'old', insecure_ssl: '1' });
updateDeployMeta(sid, 'api', { githubHook: null, autoDeploy: false });
await setupAutoDeploy(sid, 'api', PANEL);
assert.equal(mine().length, 1);
assert.deepEqual([mine()[0].active, mine()[0].events, mine()[0].config.secret, mine()[0].config.insecure_ssl], [true, ['release', 'push'], cfg().webhookSecret, '1']);

// Another address, then another repository: the webhook moves along.
await setupAutoDeploy(sid, 'api', 'https://new.example.com');
assert.deepEqual(mine().map((h) => h.config.url), ['https://new.example.com/api/webhooks/deploy/srv/api']);
saveDeployConfig(sid, spec({ repo: 'me/other', watchPaths: ['backend'] }));
await setupAutoDeploy(sid, 'api', PANEL);
assert.equal(mine().length, 0);
assert.equal(repos['me/other'].length, 1);
saveDeployConfig(sid, spec({ watchPaths: ['backend'] }));
await setupAutoDeploy(sid, 'api', PANEL);
assert.equal(repos['me/other'].length, 0);

// A new secret reaches GitHub.
const change = async (patch: Parameters<typeof updateDeployMeta>[2]) => { const before = cfg(); updateDeployMeta(sid, 'api', patch); return syncHook(before, cfg()); };
assert.equal(await change({ regenerateWebhook: true }), undefined);
assert.equal(mine()[0].config.secret, cfg().webhookSecret);

// Other 422 errors are not "already exists", and missing access is explained.
refuse = { status: 422, body: { message: 'Validation Failed', errors: [{ message: 'url is missing a scheme' }] } };
await assert.rejects(setupAutoDeploy(sid, 'api', PANEL), /url is missing a scheme/);
refuse = { status: 404, body: { message: 'Not Found' } };
await assert.rejects(setupAutoDeploy(sid, 'api', PANEL), /admin:repo_hook/);
await assert.rejects(setupAutoDeploy(sid, 'api', PANEL), (e: any) => e.status === 400);
assert.match((await change({ regenerateWebhook: true }))!, /old secret/);
// Turning off without access: a warning, and the webhook is not forgotten.
assert.match((await change({ autoDeploy: false }))!, /was not removed.*settings\/hooks/);
assert.ok(cfg().githubHook);
refuse = null;
await setupAutoDeploy(sid, 'api', PANEL);

// The pause of a rollback keeps the webhook; the user turning it off removes it, and only this one.
updateDeployMeta(sid, 'api', { autoDeploy: false });
assert.equal(mine().length, 1);
updateDeployMeta(sid, 'api', { autoDeploy: true });
assert.equal(await change({ autoDeploy: false }), undefined);
assert.equal(mine().length, 0);
assert.equal(cfg().githubHook, undefined);
assert.equal(repos['me/mono'].length, foreign.length);
calls = [];
await change({ autoDeploy: true });
await change({ autoDeploy: false });
assert.deepEqual(calls, [], 'a webhook added by hand is left alone');

// Deleting the app; someone deleted the webhook on GitHub before.
await setupAutoDeploy(sid, 'api', PANEL);
assert.equal(await removeAppHook(cfg()), undefined);
assert.equal(mine().length, 0);
assert.equal(await removeAppHook(cfg()), undefined, 'already gone');

// ---- pushes. The server does not exist, so an accepted one ends in "Server not found".
const hook = (body: any, event = 'push', secret = cfg().webhookSecret) => {
  const raw = JSON.stringify(body);
  return handleDeployWebhook(sid, 'api', raw, body, `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`, undefined, event).payload;
};
assert.match(hook(push([commit(['frontend/a.ts'])])).reason, /No changes in the watched paths/);
assert.equal(hook(push([commit(['backend/a.ts'])])).error, 'Server not found');
assert.match(hook(push([commit(['backend/a.ts'], { message: 'wip [skip deploy]' })])).reason, /skip deploy/);
assert.match(hook({ zen: 'x' }, 'ping').reason, /webhook works/);
let log = listDeliveries(sid, 'api');
assert.deepEqual(log.map((d) => d.event), ['ping', 'push', 'push', 'push']);
assert.deepEqual([log[1].branch, log[1].commit, log[1].message, log[1].result], ['main', sha, 'wip [skip deploy]', 'ignored']);
// Calls with a wrong secret take one place, whatever they send, and don't push out the real ones.
for (let i = 0; i < 30; i++) assert.equal(hook({ ref: 'refs/heads/evil' }, 'push', 'wrong').error, 'Invalid webhook signature');
log = listDeliveries(sid, 'api');
assert.equal(log.length, 5);
assert.deepEqual(Object.keys(log[0]).sort(), ['at', 'reason', 'result']);
for (let i = 0; i < 30; i++) hook({ zen: 'x' }, 'ping');
assert.equal(listDeliveries(sid, 'api').length, 20);

// ---- settings
assert.deepEqual(pendingChanges(spec({ watchPaths: ['a'] }), spec()), [], 'nothing to redeploy');
assert.deepEqual(withRecordedConfig(spec({ watchPaths: ['now'] }), { spec: spec({ watchPaths: ['then'] }) } as any).watchPaths, ['now']);
updateDeployMeta(sid, 'api', { githubHook: { id: 1, repo: 'me/mono', url: HOOK_URL } });
assert.ok(!JSON.stringify(listDeployConfigs(sid)).includes(PANEL));
saveDeployConfig(sid, cfg().spec, { lastStatus: 'success' });
assert.ok(cfg().githubHook, 'a deploy keeps the webhook');
deleteDeployConfig(sid, 'api');
assert.deepEqual(listDeliveries(sid, 'api'), []);
deleteIntegration(account.id);
console.log('auto-deploy ok');
