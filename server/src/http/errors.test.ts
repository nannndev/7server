// Run (from server/): VPSHUB_DATA_DIR=$(mktemp -d) npx tsx src/http/errors.test.ts
// Errors reach the client with a code it can translate, and an error about something else never signs the user out.
import assert from 'node:assert/strict';
import { MESSAGES, STATUS, messageText } from './messages.js';

process.env.DASHBOARD_PASSWORD = 'test-password-123';
const { createApp } = await import('../app.js');
const { usersReady, AUTH_TOKEN } = await import('./auth.js');
const { createUser } = await import('../modules/users/store.js');
const { createServer } = await import('../modules/servers/store.js');
await usersReady;
await createUser({ username: 'vera', password: 'vera-password', role: 'viewer', servers: [] });
await createUser({ username: 'olaf', password: 'olaf-password', role: 'viewer', servers: [] }).then(async (u) => {
  const { updateUser } = await import('../modules/users/store.js');
  await updateUser(u.id, { disabled: true });
});
const srv = createServer({ name: 'one', host: '192.0.2.1', port: 22, username: 'root', authType: 'password', password: 'x' } as any);

const http = createApp().listen(0, '127.0.0.1');
await new Promise((r) => http.once('listening', r));
const base = `http://127.0.0.1:${(http.address() as any).port}`;
const realFetch = globalThis.fetch;
async function call(method: string, path: string, body?: unknown, token = AUTH_TOKEN) {
  const r = await realFetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json: any = await r.json();
  return { status: r.status, code: json.code, vars: json.vars, error: json.error, json };
}
const expect = async (p: ReturnType<typeof call>, status: number, code: string, vars?: object) => {
  const r = await p;
  assert.deepEqual([r.status, r.code, r.vars], [status, code, vars], JSON.stringify(r.json));
  assert.equal(r.error, (messageText as any)(code, vars));
};

// Sign-in
await expect(call('POST', '/api/login', { username: 'vera', password: 'no' }, ''), 401, 'INVALID_CREDENTIALS');
await expect(call('POST', '/api/login', { username: 'nobody', password: 'no' }, ''), 401, 'INVALID_CREDENTIALS');
await expect(call('POST', '/api/login', { username: 'olaf', password: 'olaf-password' }, ''), 403, 'ACCOUNT_DISABLED');
await expect(call('POST', '/api/login/totp', { mfaTicket: 'gone', code: '123456' }, ''), 401, 'MFA_EXPIRED');
await expect(call('GET', '/api/servers', undefined, ''), 401, 'AUTH_REQUIRED');
await expect(call('GET', '/api/servers', undefined, 'old'), 401, 'SESSION_EXPIRED');
const vera = (await call('POST', '/api/login', { username: 'vera', password: 'vera-password' }, '')).json.token;
await expect(call('GET', '/api/users', undefined, vera), 403, 'PERMISSION_DENIED', { permission: 'users.manage' });
await expect(call('GET', `/api/servers/${srv.id}/firewall`, undefined, vera), 403, 'SERVER_NOT_ALLOWED');
await expect(call('GET', '/api/servers/nope/firewall'), 404, 'SERVER_NOT_FOUND');

// Users
await expect(call('POST', '/api/users', { username: 'vera', password: 'long-enough', role: 'viewer' }), 400, 'USERNAME_TAKEN', { username: 'vera' });
await expect(call('POST', '/api/auth/change-password', { oldPassword: 'no', newPassword: 'long-enough' }, vera), 400, 'PASSWORD_WRONG');
await expect(call('DELETE', '/api/users/nope'), 404, 'USER_NOT_FOUND');

// Firewall and monitoring: refused before anything reaches the server
await expect(call('POST', `/api/servers/${srv.id}/firewall/rules`, { action: 'deny', port: '22' }), 400, 'FIREWALL_BLOCKS_SSH', { port: 22 });
await expect(call('POST', `/api/servers/${srv.id}/firewall/rules`, { action: 'allow', port: 0 }), 400, 'FIREWALL_PORT');
await expect(call('POST', '/api/monitor/channels/gone/test'), 404, 'CHANNEL_NOT_FOUND');
await expect(call('POST', '/api/uptime/monitors', { target: 'https://a.example.com', timeoutSec: 99 }), 400, 'MONITOR_TIMEOUT', { min: 1, max: 60 });

// Git: what GitHub answers
await expect(call('GET', '/api/git/github/repos'), 400, 'GITHUB_NOT_CONNECTED');
let answer: () => Response | never;
globalThis.fetch = (async () => answer()) as any;
answer = () => new Response('{"message":"Bad credentials"}', { status: 401 });
await expect(call('POST', '/api/git/token', { token: 'x' }), 400, 'GITHUB_TOKEN_REJECTED'); // not 401: that would sign the user out
answer = () => new Response('<html>', { status: 503 });
await expect(call('POST', '/api/git/token', { token: 'x' }), 400, 'GITHUB_FAILED', { detail: '503' });
answer = () => { throw Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND api.github.com') }); };
await expect(call('POST', '/api/git/token', { token: 'x' }), 400, 'GITHUB_UNREACHABLE', { detail: 'getaddrinfo ENOTFOUND api.github.com' });
answer = () => Response.json({ id: 1, login: 'acme', name: null, avatar_url: '' });
assert.equal((await call('POST', '/api/git/token', { token: 'x' })).status, 200);
answer = () => new Response('{"message":"Not Found"}', { status: 404 });
await expect(call('GET', '/api/git/github/repos/acme/shop/branches'), 400, 'GITHUB_NOT_VISIBLE', { repo: 'acme/shop' });
globalThis.fetch = realFetch;

// A 401 signs the user out, so only the codes of the sign-in itself may carry it.
assert.deepEqual(Object.keys(STATUS).filter((c) => (STATUS as any)[c] === 401).sort(), ['AUTH_REQUIRED', 'INVALID_2FA', 'INVALID_CREDENTIALS', 'MFA_BROKEN', 'MFA_EXPIRED', 'SESSION_EXPIRED']);
// A finding needs all three texts.
for (const c of Object.keys(MESSAGES).filter((k) => /^COMPAT_/.test(k) && !/_(TITLE|FIX)$/.test(k))) assert.ok(`${c}_TITLE` in MESSAGES && `${c}_FIX` in MESSAGES, c);

http.close();
console.log('errors: ok');
process.exit(0);
