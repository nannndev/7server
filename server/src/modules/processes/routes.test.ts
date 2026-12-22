// The deploy config list is open to viewers, so it must never carry env values or the webhook secret.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-deploy-configs-'));
process.env.VPSHUB_DATA_DIR = dir;

const { createApp } = await import('../../app.js');
const { createServer } = await import('../servers/store.js');
const { createUser, createSession } = await import('../users/store.js');
const { saveDeployConfig } = await import('../deployments/store.js');
const { parseDeploySpec } = await import('../deployments/deploy.js');

const target = createServer({ name: 'test', host: '192.0.2.1', port: 22, username: 'root', authType: 'password', password: 'x' });
const saved = saveDeployConfig(target.id, parseDeploySpec({
  appName: 'shop', repo: 'acme/shop', branch: 'main', port: 3000, env: [{ key: 'DB_PASSWORD', value: 'env-value-1' }]
}), { autoDeploy: true });

const http = createApp().listen(0, '127.0.0.1');
await new Promise((resolve) => http.once('listening', resolve));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api/servers/${target.id}/webapps`;

try {
  for (const role of ['viewer', 'admin'] as const) {
    const user = await createUser({ username: `${role}-test`, password: 'test-password-1', role });
    const { token } = createSession({ userId: user.id, username: user.username, role, ip: '127.0.0.1', userAgent: 'test' });
    const headers = { Authorization: `Bearer ${token}` };

    const res = await fetch(`${base}/configs`, { headers });
    const text = await res.text();
    assert.equal(res.status, 200, text);
    assert.ok(!text.includes('env-value-1'), `${role}: env value must not be in the list`);
    assert.ok(!text.includes(saved.webhookSecret), `${role}: webhook secret must not be in the list`);
    const [cfg] = JSON.parse(text).data;
    assert.equal(cfg.appName, 'shop');
    assert.equal(cfg.autoDeploy, true);
    assert.equal(cfg.spec.branch, 'main');
    assert.deepEqual(cfg.envKeys, ['DB_PASSWORD']);

    if (role === 'viewer') assert.equal((await fetch(`${base}/shop/env`, { headers })).status, 403);
  }
  assert.equal((await fetch(`${base}/configs`)).status, 401);
} finally {
  http.closeAllConnections();
  await new Promise((resolve) => http.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('deploy config list tests passed');
process.exit(0);
