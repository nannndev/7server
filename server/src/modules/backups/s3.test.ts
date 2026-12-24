// Run: npx tsx src/modules/backups/s3.test.ts
import assert from 'node:assert/strict';
import { normalizeDestination, objectKey, archivesToPrune } from './s3.js';

// Destination validation
const d = normalizeDestination({ name: ' R2 ', bucket: 'my-backups', accessKey: 'AK', secretKey: 'SK', prefix: '/prod/db/', endpoint: 'https://acc.r2.cloudflarestorage.com/' });
assert.equal(d.prefix, 'prod/db/');
assert.equal(d.endpoint, 'https://acc.r2.cloudflarestorage.com');
assert.equal(d.region, 'auto');
assert.notEqual(d.secretKeyEnc, 'SK'); // stored encrypted
assert.equal(normalizeDestination({ name: 'x', bucket: 'abc', accessKey: 'a', secretKey: 's' }).prefix, '');
for (const bad of [
  { bucket: 'abc', accessKey: 'a', secretKey: 's' }, // no name
  { name: 'x', bucket: 'A_B', accessKey: 'a', secretKey: 's' },
  { name: 'x', bucket: 'abc', secretKey: 's' },
  { name: 'x', bucket: 'abc', accessKey: 'a' }, // new destination needs a secret
  { name: 'x', bucket: 'abc', accessKey: 'a', secretKey: 's', endpoint: 'ftp://x' }
]) assert.throws(() => normalizeDestination(bad), JSON.stringify(bad));

// Keys: one folder per server, file name only (no path traversal from the VPS path)
assert.equal(objectKey({ prefix: 'p/' }, 'prod web/01', '/var/backups/7server/mysql_shop_20261201103000.sql.gz'), 'p/prod_web_01/mysql_shop_20261201103000.sql.gz');

// Retention groups archives by kind
const objs = ['01', '02', '03', '04'].map((day) => ({ key: `p/s/mysql_shop_202612${day}103000.sql.gz`, size: 1, lastModified: `2026-12-${day}T10:30:00Z` }));
objs.push({ key: 'p/s/mysql_shop_eu_20261130103000.sql.gz', size: 1, lastModified: '2026-11-30T10:30:00Z' }); // another database
objs.push({ key: 'p/s/files_www_20261201103000.tar.gz', size: 1, lastModified: '2026-11-01T00:00:00Z' });
assert.deepEqual(archivesToPrune(objs, 'mysql_shop_', 2), ['p/s/mysql_shop_20261202103000.sql.gz', 'p/s/mysql_shop_20261201103000.sql.gz']);
assert.deepEqual(archivesToPrune(objs, 'mysql_shop_', 0), []); // 0 = keep everything

console.log('s3 backup tests ok');
