// Run: npx tsx src/http/staticPage.test.ts
// The dashboard after an update: a browser that still has the old page must get the new one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-static-'));
const client = path.join(dir, '.dotdir', 'client');
fs.mkdirSync(path.join(client, 'assets'), { recursive: true });
const index = path.join(client, 'index.html');
// Like two releases: same length, and the fixed date npm gives every file.
const release = (hash: string) => {
  fs.writeFileSync(index, `<script src="/assets/index-${hash}.js"></script>`);
  fs.utimesSync(index, new Date('1985-10-26T08:15:00Z'), new Date('1985-10-26T08:15:00Z'));
};
release('old1');
fs.writeFileSync(path.join(client, 'assets', 'index-new1.js'), '1');
// Set before the app is imported: config.ts reads both at load time.
process.env.VPSHUB_DATA_DIR = path.join(dir, 'data');
process.env.STATIC_DIR = client;
fs.mkdirSync(process.env.VPSHUB_DATA_DIR);

const { createApp } = await import('../app.js');
const { __closeDb } = await import('../infra/db.js');
const http = createServer(createApp());
await new Promise<void>((r) => http.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;

for (const url of ['/', '/index.html', '/servers/x']) {
  release('old1');
  const first = await fetch(base + url);
  assert.match(await first.text(), /index-old1/, url);
  assert.equal(first.headers.get('cache-control'), 'no-cache');
  release('new1');
  // What a browser sends to ask whether its copy is current, including the ETag of older 7Server versions.
  const headers: Record<string, string> = {
    'If-None-Match': first.headers.get('etag') ?? `W/"${fs.statSync(index).size.toString(16)}-${fs.statSync(index).mtime.getTime().toString(16)}"`,
    'If-Modified-Since': first.headers.get('last-modified') ?? 'Sat, 26 Oct 1985 08:15:00 GMT',
    'Cache-Control': 'max-age=0'
  };
  const second = await fetch(base + url, { headers });
  assert.equal(second.status, 200, url);
  assert.match(await second.text(), /index-new1/, url);
}

const script = await fetch(`${base}/assets/index-new1.js`);
assert.equal(script.status, 200);
assert.match(script.headers.get('content-type') ?? '', /javascript/);
const missing = await fetch(`${base}/assets/index-old1.js`);
assert.equal(missing.status, 404);
assert.doesNotMatch(missing.headers.get('content-type') ?? '', /html/);
await missing.text();

http.close();
http.closeAllConnections();
__closeDb();
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
console.log('static page tests ok');
process.exit(0);
