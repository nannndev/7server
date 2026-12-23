// Run: npx tsx src/http/rbac.test.ts
// Walks every mounted route, so a new write route without a permission check fails here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

// Set before the app is imported: config.ts reads VPSHUB_DATA_DIR at load time.
process.env.VPSHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-rbac-'));

const { createApp } = await import('../app.js');
const { createUser, createSession } = await import('../modules/users/store.js');
const { createServer: addServer } = await import('../modules/servers/store.js');
const { createConnection } = await import('../databases/store.js');
const { saveDeployConfig } = await import('../modules/deployments/store.js');
const { parseDeploySpec } = await import('../modules/deployments/deploy.js');

// Port 1 on loopback: anything that gets past the checks fails to connect at once.
const mk = (name: string) => addServer({ name, host: '127.0.0.1', port: 1, username: 'x', password: 'x' } as any);
const mine = mk('mine');
const other = mk('other');

const app = createApp();
const http = createServer(app);
await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

const login = async (role: 'admin' | 'operator' | 'viewer', servers: string[] | '*' = '*') => {
  const u = await createUser({ username: `${role}-${Math.random().toString(16).slice(2)}`, password: 'test-password-1', role, servers });
  return createSession({ userId: u.id, username: u.username, role, ip: '127.0.0.1', userAgent: 'rbac-test' }).token;
};
const call = async (token: string, method: string, url: string, body?: unknown) => {
  const res = await fetch(base + url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* download */ }
  return { status: res.status, json };
};

const viewer = await login('viewer');
const operator = await login('operator');
const admin = await login('admin');
const scoped = await login('operator', [mine.id]);

// 1) Every write route rejects a viewer, except the ones listed here.
const routes: { method: string; path: string }[] = [];
const walk = (stack: any[]) => {
  for (const layer of stack) {
    if (layer.route) for (const m of Object.keys(layer.route.methods)) routes.push({ method: m.toUpperCase(), path: String(layer.route.path) });
    else if (layer.handle?.stack) walk(layer.handle.stack);
  }
};
walk((app as any).router.stack);
assert.ok(routes.length > 150, `found only ${routes.length} routes`);

const OPEN_TO_VIEWERS = new Set([
  // before login, or with their own credential
  'POST /api/login', 'POST /api/login/totp', 'POST /api/setup', 'POST /webhooks/deploy/:serverId/:appName',
  // own account
  'POST /auth/change-password', 'POST /auth/2fa/setup', 'POST /auth/2fa/confirm', 'POST /auth/2fa/disable', 'POST /auth/logout', 'DELETE /sessions/:id',
  // read-only actions that take a body
  'POST /git/github/inspect', 'POST /db/connections/:cid/browse', 'POST /db/connections/:cid/query', 'POST /integrations/cloudflare/action',
  // text answers only
  'POST /ai-copilot/chat'
]);
const seen = new Set<string>();
const open: string[] = [];
for (const { method, path: p } of routes) {
  if (method === 'GET' || method === 'HEAD' || p.startsWith('/v1/')) continue; // /v1 = AI gateway, own virtual keys
  const key = `${method} ${p}`;
  if (OPEN_TO_VIEWERS.has(key)) { seen.add(key); continue; }
  const url = '/api' + p.replace(/:id\b/, mine.id).replace(/:\w+/g, 'x');
  const r = await call(viewer, method, url, {});
  if (r.status !== 403) open.push(`${key} -> ${r.status}`);
}
assert.deepEqual(open, [], 'write routes a viewer can reach');
assert.deepEqual([...OPEN_TO_VIEWERS].filter((k) => !seen.has(k)), [], 'stale entries in OPEN_TO_VIEWERS');

// 2) Reads that return secrets, dumps or file contents.
const conn = createConnection({ engine: 'mysql', serverId: other.id, name: 'db', allowWrite: true });
const secretReads = ['/api/export', `/api/servers/${mine.id}/files/read?path=/x`, `/api/servers/${mine.id}/files/download?path=/x`,
  `/api/servers/${mine.id}/backups/download?path=/x`, `/api/servers/${mine.id}/backups/s3/d/download?key=x`,
  `/api/servers/${mine.id}/docker/compose/file`, `/api/db/connections/${conn.id}/dump`];
for (const url of secretReads) assert.equal((await call(viewer, 'GET', url)).status, 403, url);

// Fleet-wide settings are admin only; day-to-day actions stay open to operators.
for (const [m, url] of [['GET', '/api/export'], ['POST', '/api/import'], ['PUT', '/api/monitor'], ['POST', '/api/servers/test']] as const) {
  assert.equal((await call(operator, m, url, m === 'GET' ? undefined : {})).status, 403, `operator ${m} ${url}`);
}
assert.equal((await call(admin, 'GET', '/api/export')).status, 200);
assert.notEqual((await call(operator, 'POST', `/api/servers/${mine.id}/certificates/renew`, {})).status, 403);

// Deploy env values are hidden from viewers.
saveDeployConfig(mine.id, parseDeploySpec({ appName: 'shop', repo: 'a/b', branch: 'main', port: 3000, engine: 'native_node', startCmd: 'node .', env: [{ key: 'DB_PASS', value: 'hunter2' }] }));
const envOf = async (t: string) => (await call(t, 'GET', `/api/servers/${mine.id}/webapps/configs`)).json.data[0].spec.env;
assert.deepEqual(await envOf(viewer), [{ key: 'DB_PASS', value: '' }]);
assert.deepEqual(await envOf(operator), [{ key: 'DB_PASS', value: 'hunter2' }]);

// Webhooks on GitHub are set up with the shared account: admins only, also through the deploy wizard.
const hookBody = { origin: 'https://panel.example.com' };
assert.equal((await call(operator, 'POST', `/api/servers/${mine.id}/webapps/shop/auto-deploy`, hookBody)).status, 403);
assert.match((await call(admin, 'POST', `/api/servers/${mine.id}/webapps/shop/auto-deploy`, hookBody)).json.error, /No GitHub account/);
const deployBody = { appName: 'shop', repo: 'a/b', branch: 'main', port: 3000, engine: 'native_node', startCmd: 'node .', autoDeployOrigin: hookBody.origin };
assert.equal((await call(operator, 'POST', `/api/servers/${mine.id}/webapps/deploy`, deployBody)).status, 403);
assert.equal((await call(admin, 'POST', `/api/servers/${mine.id}/webapps/deploy`, { ...deployBody, autoDeployOrigin: 'http://localhost:5000' })).status, 400);

// 3) A viewer's query is read-only even on a write-enabled connection.
const del = await call(viewer, 'POST', `/api/db/connections/${conn.id}/query`, { query: 'DELETE FROM users' });
assert.equal(del.status, 400, JSON.stringify(del.json));

// 4) Server scope covers every /servers/:id route and database connections.
for (const p of ['', '/logs?name=nginx', '/metrics', '/history', '/ping', '/db/connections', '/processes', '/files?path=/']) {
  assert.equal((await call(scoped, 'GET', `/api/servers/${other.id}${p}`)).status, 403, `scope ${p}`);
}
for (const [m, p] of [['PUT', ''], ['DELETE', ''], ['GET', '/ping'], ['GET', '/dump']] as const) {
  assert.equal((await call(scoped, m, `/api/db/connections/${conn.id}${p}`, m === 'PUT' ? {} : undefined)).status, 403, `scope ${m} connection${p}`);
}
assert.equal((await call(scoped, 'GET', `/api/servers/${mine.id}/history`)).status, 200);

// 5) Adding a server keeps every credential the form sends, and never returns it.
const added = await call(admin, 'POST', '/api/servers', { name: 'new', host: '127.0.0.1', authType: 'key', privateKey: 'k', sudoPassword: 's3cret' });
assert.equal(added.status, 201);
assert.equal(added.json.data.hasSudoPassword, true);
assert.ok(!JSON.stringify(added.json).includes('s3cret'));

http.close();
console.log(`rbac tests ok (${routes.length} routes)`);
process.exit(0);
