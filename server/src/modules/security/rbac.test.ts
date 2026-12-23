// A logged-in viewer must not reach SSH key changes. Permission is checked
// before the server lookup, so a missing server is 404 only after the role passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Set before the app is imported: config.ts reads VPSHUB_DATA_DIR at load time.
process.env.VPSHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-security-rbac-'));

const { createApp } = await import('../../app.js');
const { createUser, createSession } = await import('../users/store.js');

async function listen(app: ReturnType<typeof createApp>): Promise<{ server: Server; port: number }> {
  const server = createHttpServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  return { server, port: address.port };
}

async function call(port: number, method: string, token: string, path: string, body?: unknown) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json() as { success: boolean; error?: string };
  return { status: res.status, error: json.error || '' };
}

async function tokenFor(role: 'viewer' | 'operator' | 'admin') {
  const user = await createUser({
    username: `${role}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    password: 'test-password-1',
    role,
  });
  const { token } = createSession({
    userId: user.id,
    username: user.username,
    role,
    ip: '127.0.0.1',
    userAgent: 'rbac-test',
  });
  return token;
}

test('security routes enforce role permissions before touching a server', async () => {
  const viewer = await tokenFor('viewer');
  const operator = await tokenFor('operator');
  const admin = await tokenFor('admin');
  const { server, port } = await listen(createApp());
  try {
    const missing = '/api/servers/missing-server';

    const viewerWrite = await call(port, 'POST', viewer, `${missing}/security/keys`, { key: 'ssh-ed25519 AAAA' });
    assert.equal(viewerWrite.status, 403);
    assert.match(viewerWrite.error, /server\.manage/);

    const viewerRead = await call(port, 'GET', viewer, `${missing}/security/keys`);
    assert.equal(viewerRead.status, 404);
    assert.match(viewerRead.error, /Server not found/);

    const operatorWrite = await call(port, 'POST', operator, `${missing}/security/keys`, { key: 'ssh-ed25519 AAAA' });
    assert.equal(operatorWrite.status, 403);

    const operatorUnban = await call(port, 'POST', operator, `${missing}/security/fail2ban/unban`, {});
    assert.equal(operatorUnban.status, 404);
    assert.match(operatorUnban.error, /Server not found/);

    const viewerUnban = await call(port, 'POST', viewer, `${missing}/security/fail2ban/unban`, { ip: '203.0.113.5' });
    assert.equal(viewerUnban.status, 403);
    assert.match(viewerUnban.error, /firewall\.manage/);

    const adminWrite = await call(port, 'POST', admin, `${missing}/security/keys`, { key: 'ssh-ed25519 AAAA' });
    assert.equal(adminWrite.status, 404);
    assert.match(adminWrite.error, /Server not found/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
