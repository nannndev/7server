// Off-site backup destinations (any S3-compatible store: AWS, R2, B2, MinIO, Spaces).
// Archives are streamed VPS -> 7Server (SFTP) -> bucket with a multipart upload, never buffered whole.
import { S3Client, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command, GetObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import path from 'path';
import { listDocs, replaceDocs } from '../../infra/db.js';
import { encrypt, decrypt } from '../../infra/crypto.js';
import { withSftp } from '../../infra/ssh.js';
import { executeAsRoot } from '../../infra/sudo.js';
import { sq } from '../../databases/shell.js';
import { badRequest, notFound } from '../../http/errors.js';
import type { ServerCredentials } from '../servers/types.js';

export const BACKUP_DIR = '/var/backups/7server';
/** Shell prefix for scripts run as root: SFTP downloads and uploads work as the SSH user, so it must own the archives. */
export const OWN_BY_SSH_USER = '[ -z "$SUDO_UID" ] || chown "$SUDO_UID:$SUDO_GID"';

export interface S3Destination {
  id: string;
  name: string;
  endpoint: string; // empty = AWS
  region: string;
  bucket: string;
  prefix: string;
  accessKey: string;
  secretKeyEnc: string;
  createdAt: string;
}
export type SafeDestination = Omit<S3Destination, 'secretKeyEnc'> & { hasSecret: boolean };
export interface S3Object { key: string; size: number; lastModified: string | null }

const COLL = 'backup_destinations';
const readAll = () => listDocs<S3Destination>(COLL);
const writeAll = (d: S3Destination[]) => replaceDocs(COLL, d, (x) => x.id);
const safe = ({ secretKeyEnc, ...d }: S3Destination): SafeDestination => ({ ...d, hasSecret: !!secretKeyEnc });

export const listDestinations = () => readAll().map(safe);

function getDestination(id: string): S3Destination {
  const d = readAll().find((x) => x.id === id);
  if (!d) throw notFound('Backup destination not found');
  return d;
}

export function normalizeDestination(input: any, existing?: S3Destination): Omit<S3Destination, 'id' | 'createdAt'> {
  const str = (v: unknown, max = 512) => String(v ?? '').trim().slice(0, max);
  const name = str(input?.name, 80);
  const bucket = str(input?.bucket, 63);
  const accessKey = str(input?.accessKey, 256);
  const endpoint = str(input?.endpoint);
  if (!name) throw badRequest('Name is required');
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw badRequest('Invalid bucket name');
  if (!accessKey) throw badRequest('Access key is required');
  if (endpoint) {
    let u: URL;
    try { u = new URL(endpoint); } catch { throw badRequest('Invalid endpoint URL'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw badRequest('Endpoint must use http:// or https://');
  }
  const secret = str(input?.secretKey, 512);
  if (!secret && !existing) throw badRequest('Secret key is required');
  return {
    name, bucket, accessKey,
    endpoint: endpoint.replace(/\/+$/, ''),
    region: str(input?.region, 64) || 'auto',
    // "backups/prod" -> "backups/prod/": keys are always prefix + filename.
    prefix: str(input?.prefix, 200).replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9._/-]/g, '') + (str(input?.prefix) ? '/' : ''),
    secretKeyEnc: secret ? encrypt(secret) : existing!.secretKeyEnc
  };
}

export function saveDestination(input: any): SafeDestination {
  const all = readAll();
  const idx = input?.id ? all.findIndex((d) => d.id === input.id) : -1;
  const data = normalizeDestination(input, idx >= 0 ? all[idx] : undefined);
  const dest: S3Destination = idx >= 0
    ? { ...all[idx], ...data }
    : { ...data, id: `s3-${Date.now().toString(36)}`, createdAt: new Date().toISOString() };
  if (idx >= 0) all[idx] = dest; else all.push(dest);
  writeAll(all);
  return safe(dest);
}

export function deleteDestination(id: string) {
  writeAll(readAll().filter((d) => d.id !== id));
}

function client(d: S3Destination): S3Client {
  return new S3Client({
    region: d.region || 'auto',
    ...(d.endpoint ? { endpoint: d.endpoint, forcePathStyle: true } : {}),
    credentials: { accessKeyId: d.accessKey, secretAccessKey: decrypt(d.secretKeyEnc) }
  });
}

/** Writes and deletes a tiny object: proves the credentials can do what a backup needs. */
export async function testDestination(id: string): Promise<{ ok: true }> {
  const d = getDestination(id);
  const s3 = client(d);
  const Key = `${d.prefix}.7server-connection-test`;
  try {
    await s3.send(new PutObjectCommand({ Bucket: d.bucket, Key, Body: 'ok' }));
    await s3.send(new DeleteObjectCommand({ Bucket: d.bucket, Key }));
    return { ok: true };
  } catch (e: any) {
    throw badRequest(`S3 test failed: ${e.name || ''} ${e.message || e}`.trim());
  } finally {
    s3.destroy();
  }
}

/** Server folder per VPS so one bucket can hold several servers. */
export const objectKey = (d: Pick<S3Destination, 'prefix'>, serverName: string, filename: string) =>
  `${d.prefix}${serverName.replace(/[^a-zA-Z0-9._-]/g, '_')}/${path.basename(filename)}`;

const PROGRESS_MS = 5000;
/** An SFTP stream that was stopped fails once more when its connection closes. Unhandled, that would end 7Server. */
const ignoreLate = () => {};

export async function uploadArchive(
  destId: string,
  target: ServerCredentials,
  remoteFile: string,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (sent: number, size: number) => void } = {}
): Promise<{ key: string; size: number }> {
  const d = getDestination(destId);
  const s3 = client(d);
  const key = objectKey(d, target.name, remoteFile);
  try {
    return await withSftp(target, async (sftp) => {
      const size = await new Promise<number>((res, rej) => sftp.stat(remoteFile, (err, st) => (err ? rej(err) : res(st.size))));
      const body = sftp.createReadStream(remoteFile);
      body.on('error', ignoreLate);
      const upload = new Upload({ client: s3, params: { Bucket: d.bucket, Key: key, Body: body }, queueSize: 2, partSize: 8 * 1024 * 1024 });
      let shown = Date.now();
      upload.on('httpUploadProgress', ({ loaded = 0 }) => {
        if (Date.now() - shown < PROGRESS_MS) return;
        shown = Date.now();
        onProgress?.(loaded, size);
      });
      // Ending the source makes the upload remove its parts from the bucket before it fails; upload.abort() doesn't wait
      // for that. It is only for a bucket that no longer answers.
      let force: NodeJS.Timeout | undefined;
      const stop = () => {
        body.destroy(new Error('The upload was stopped'));
        force = setTimeout(() => upload.abort(), 15_000);
      };
      if (signal?.aborted) stop();
      else signal?.addEventListener('abort', stop, { once: true });
      try {
        await upload.done();
      } finally {
        clearTimeout(force);
        signal?.removeEventListener('abort', stop);
      }
      return { key, size };
    }, { bulk: true });
  } finally {
    s3.destroy();
  }
}

export async function listArchives(destId: string, serverName: string): Promise<S3Object[]> {
  const d = getDestination(destId);
  const s3 = client(d);
  const Prefix = objectKey(d, serverName, '');
  const out: S3Object[] = [];
  try {
    let token: string | undefined;
    do {
      const r = await s3.send(new ListObjectsV2Command({ Bucket: d.bucket, Prefix, ContinuationToken: token }));
      for (const o of r.Contents || []) if (o.Key) out.push({ key: o.Key, size: o.Size || 0, lastModified: o.LastModified?.toISOString() || null });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token && out.length < 5000);
  } finally {
    s3.destroy();
  }
  return out.sort((a, b) => (b.lastModified || '').localeCompare(a.lastModified || ''));
}

/** Keeps the newest `keep` archives of one kind: `filePrefix` + timestamp, so "mysql_shop_" leaves "mysql_shop_eu_..." alone. */
export function archivesToPrune(objects: S3Object[], filePrefix: string, keep: number): string[] {
  if (keep <= 0) return [];
  return objects
    .filter((o) => {
      const name = path.basename(o.key);
      return name.startsWith(filePrefix) && /^\d{14}\./.test(name.slice(filePrefix.length));
    })
    .sort((a, b) => (b.lastModified || '').localeCompare(a.lastModified || ''))
    .slice(keep)
    .map((o) => o.key);
}

export async function pruneArchives(destId: string, serverName: string, filePrefix: string, keep: number): Promise<number> {
  const victims = archivesToPrune(await listArchives(destId, serverName), filePrefix, keep);
  if (!victims.length) return 0;
  const d = getDestination(destId);
  const s3 = client(d);
  try {
    for (const Key of victims) await s3.send(new DeleteObjectCommand({ Bucket: d.bucket, Key }));
  } finally {
    s3.destroy();
  }
  return victims.length;
}

/** A key must sit under this server's folder: one server's users can't read or delete another's archives. */
function assertOwnKey(d: S3Destination, serverName: string, key: string) {
  if (!key.startsWith(objectKey(d, serverName, '')) || key.split('/').includes('..')) throw badRequest('Archive does not belong to this server');
}

export async function downloadArchive(destId: string, serverName: string, key: string): Promise<{ body: Readable; size?: number }> {
  const d = getDestination(destId);
  assertOwnKey(d, serverName, key);
  const s3 = client(d);
  const r = await s3.send(new GetObjectCommand({ Bucket: d.bucket, Key: key }));
  const body = r.Body as Readable;
  body.once('close', () => s3.destroy());
  return { body, size: r.ContentLength };
}

/** Streams an archive from the bucket back to /var/backups/7server on the VPS, ready for the normal restore. */
export async function pullArchive(destId: string, target: ServerCredentials, key: string): Promise<string> {
  const remote = `${BACKUP_DIR}/${path.basename(key)}`;
  const dir = await executeAsRoot(target, `mkdir -p ${BACKUP_DIR} && { ${OWN_BY_SSH_USER} ${BACKUP_DIR}; }`);
  if (dir.code !== 0) throw badRequest(dir.stderr.trim() || `Could not create ${BACKUP_DIR}`);
  const { body } = await downloadArchive(destId, target.name, key);
  // Renamed once complete, so a broken copy never looks like a backup.
  const partial = `${remote}.partial`;
  try {
    await withSftp(target, (sftp) => {
      const ws = sftp.createWriteStream(partial, { mode: 0o600 }); // dumps can hold credentials and user data
      ws.on('error', ignoreLate);
      return pipeline(body, ws);
    }, { bulk: true });
    const moved = await executeAsRoot(target, `mv -f ${sq(partial)} ${sq(remote)}`);
    if (moved.code !== 0) throw new Error(moved.stderr.trim() || `Could not write ${remote}`);
  } catch (err) {
    await executeAsRoot(target, `rm -f ${sq(partial)}`).catch(() => {});
    throw err;
  }
  return remote;
}

export async function deleteArchive(destId: string, serverName: string, key: string): Promise<void> {
  const d = getDestination(destId);
  assertOwnKey(d, serverName, key);
  const s3 = client(d);
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: d.bucket, Key: key }));
  } finally {
    s3.destroy();
  }
}
