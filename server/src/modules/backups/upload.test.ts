// Copies between a server and S3 that are cancelled or break: nothing half finished stays behind. Uses a small SSH and
// SFTP server and a fake S3 inside this test (Linux only).
// Run: npx tsx src/modules/backups/upload.test.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import ssh2 from 'ssh2';

if (process.platform !== 'linux') {
  console.log('backup upload skipped (needs Linux)');
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-backup-upload-'));
process.env.VPSHUB_DATA_DIR = path.join(tmp, 'data');
const [out, bin] = [path.join(tmp, 'backups'), path.join(tmp, 'bin')];
for (const d of [out, bin]) fs.mkdirSync(d);
const tool = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
tool('sudo', `while :; do case "$1" in -n|-S|-E|-k) shift;; -p) shift 2;; *) break;; esac; done\nexec "$@"`);
tool('mysqldump', 'head -c 40000000 /dev/urandom');
const here = (text: string) => text.replaceAll('/var/backups/7server', out);

const { OPEN_MODE, STATUS_CODE } = ssh2.utils.sftp;
const sshd = new ssh2.Server({ hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private] }, (client) => {
  client.on('error', () => {});
  client.on('authentication', (ctx) => ctx.accept());
  client.on('ready', () => client.on('session', (accept) => {
    const session = accept();
    session.on('exec', (ok, _no, info) => {
      const stream = ok();
      const p = spawn('bash', ['-c', here(info.command)], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      stream.on('error', () => {});
      p.stdin.on('error', () => {});
      stream.pipe(p.stdin);
      p.stdout.on('data', (d) => stream.writable && stream.write(d));
      p.stderr.on('data', (d) => stream.writable && stream.stderr.write(d));
      p.on('close', (code) => { try { stream.exit(code ?? 1); stream.end(); } catch {} });
    });
    session.on('sftp', (ok) => {
      const sftp = ok();
      const fd = (h: Buffer) => h.readUInt32BE(0);
      const attrs = (st: fs.Stats) => ({ mode: st.mode, uid: st.uid, gid: st.gid, size: st.size, atime: 0, mtime: 0 });
      sftp.on('error', () => {});
      sftp.on('OPEN', (id, file, flags) => {
        const handle = Buffer.alloc(4);
        handle.writeUInt32BE(fs.openSync(here(file), flags & OPEN_MODE.WRITE ? 'w' : 'r'));
        sftp.handle(id, handle);
      });
      sftp.on('READ', (id, h, offset, length) => {
        const buf = Buffer.alloc(length);
        const n = fs.readSync(fd(h), buf, 0, length, offset);
        if (n) sftp.data(id, buf.subarray(0, n)); else sftp.status(id, STATUS_CODE.EOF);
      });
      sftp.on('WRITE', (id, h, offset, data) => { fs.writeSync(fd(h), data, 0, data.length, offset); sftp.status(id, STATUS_CODE.OK); });
      sftp.on('FSTAT', (id, h) => sftp.attrs(id, attrs(fs.fstatSync(fd(h)))));
      sftp.on('STAT', (id, file) => sftp.attrs(id, attrs(fs.statSync(here(file)))));
      sftp.on('FSETSTAT', (id) => sftp.status(id, STATUS_CODE.OK));
      sftp.on('CLOSE', (id, h) => { fs.closeSync(fd(h)); sftp.status(id, STATUS_CODE.OK); });
    });
  }));
});
await new Promise<void>((r) => sshd.listen(0, '127.0.0.1', () => r()));

const seen: string[] = [];
let onPart = () => {};
/** A download that breaks after half of the archive. */
let breaks = false;
const s3 = createServer((req, res) => {
  const u = new URL(req.url!, 'http://x');
  const what = `${req.method} ${u.searchParams.has('uploads') ? 'create' : u.searchParams.get('partNumber') ? 'part' : u.searchParams.has('uploadId') ? 'upload' : 'object'}`;
  seen.push(what);
  req.resume().on('end', () => {
    if (what === 'POST create') res.end('<InitiateMultipartUploadResult><UploadId>u1</UploadId></InitiateMultipartUploadResult>');
    else if (what === 'PUT part') { onPart(); setTimeout(() => res.writeHead(200, { ETag: '"e"' }).end(), 300); }
    else if (what === 'POST upload') res.end('<CompleteMultipartUploadResult><ETag>"e"</ETag></CompleteMultipartUploadResult>');
    else if (what === 'GET object') {
      res.writeHead(200, { 'Content-Length': 200_000 });
      res.write(Buffer.alloc(100_000));
      setTimeout(() => (breaks ? res.destroy() : res.end(Buffer.alloc(100_000))), 100);
    } else res.writeHead(204).end();
  });
});
await new Promise<void>((r) => s3.listen(0, '127.0.0.1', () => r()));

const { executeBackup } = await import('./service.js');
const { pullArchive, saveDestination } = await import('./s3.js');
const target = { id: 's', name: 'one', host: '127.0.0.1', port: (sshd.address() as AddressInfo).port, username: 'x', authType: 'password', password: 'x' } as any;
const destinationId = saveDestination({ name: 'fake', bucket: 'bucket', accessKey: 'a', secretKey: 's', endpoint: `http://127.0.0.1:${(s3.address() as AddressInfo).port}` }).id;
const files = () => fs.readdirSync(out).sort();

// Cancelled while it uploads: the parts are removed from the bucket before it ends, and the backup itself stays.
{
  const ac = new AbortController();
  onPart = () => ac.abort();
  let log = '';
  await assert.rejects(executeBackup(target, { type: 'database', database: 'big', destinationId }, { signal: ac.signal, onLog: (t) => { log += t; } }));
  assert.equal(seen.at(-1), 'DELETE upload');
  assert.match(log, /The backup itself is complete: .*mysql_big_/);
  assert.match(files().join(), /^mysql_big_\d+\.sql\.gz$/);
  onPart = () => {};
}
// Not cancelled.
{
  const r = await executeBackup(target, { type: 'database', database: 'all', destinationId });
  assert.ok(r.success && r.s3 && 'size' in r.s3 && r.s3.size === r.item!.sizeBytes, JSON.stringify(r.s3));
  assert.ok(seen.includes('POST upload'));
}
// Copied back to the server: complete, or not there at all.
{
  const before = files();
  breaks = true;
  await assert.rejects(pullArchive(destinationId, target, 'one/mysql_x_20261223000000.sql.gz'));
  assert.deepEqual(files(), before);
  breaks = false;
  // A name from the bucket is never run by the shell.
  await pullArchive(destinationId, target, 'one/a$(touch pwned)b.sql.gz');
  assert.equal(fs.statSync(path.join(out, 'a$(touch pwned)b.sql.gz')).size, 200_000);
  assert.equal(files().length, before.length + 1);
}

console.log('backup upload ok');
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(0);
