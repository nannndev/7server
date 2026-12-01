// Run: npx tsx src/modules/backups/s3.test.ts
import assert from 'node:assert/strict';
import { normalizeDestination, objectKey, archivesToPrune } from './s3.js';
import { archiveKindPrefix } from './service.js';
import { cronMatches } from './scheduler.js';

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
assert.equal(archiveKindPrefix('mysql_shop_20261201103000.sql.gz'), 'mysql_shop_');
assert.equal(archiveKindPrefix('files_www_20261201103000.tar.gz'), 'files_www_');
const objs = ['01', '02', '03', '04'].map((day) => ({ key: `p/s/mysql_shop_202612${day}103000.sql.gz`, size: 1, lastModified: `2026-12-${day}T10:30:00Z` }));
objs.push({ key: 'p/s/files_www_20261201103000.tar.gz', size: 1, lastModified: '2026-11-01T00:00:00Z' });
assert.deepEqual(archivesToPrune(objs, 'mysql_shop_', 2), ['p/s/mysql_shop_20261202103000.sql.gz', 'p/s/mysql_shop_20261201103000.sql.gz']);
assert.deepEqual(archivesToPrune(objs, 'mysql_shop_', 0), []); // 0 = keep everything

// Cron matching (local time)
const at = (s: string) => new Date(s);
assert.equal(cronMatches('0 2 * * *', at('2026-12-01T02:00:00')), true);
assert.equal(cronMatches('0 2 * * *', at('2026-12-01T02:01:00')), false);
assert.equal(cronMatches('*/15 * * * *', at('2026-12-01T05:45:00')), true);
assert.equal(cronMatches('*/15 * * * *', at('2026-12-01T05:46:00')), false);
assert.equal(cronMatches('30 3 * * 0', at('2026-12-06T03:30:00')), true); // Sunday
assert.equal(cronMatches('30 3 * * 7', at('2026-12-06T03:30:00')), true); // Sunday as 7
assert.equal(cronMatches('0 4 1-7 * 1-5', at('2026-12-03T04:00:00')), true); // Thursday, within 1-7
assert.equal(cronMatches('0 0 1,15 * *', at('2026-12-15T00:00:00')), true);
assert.equal(cronMatches('manual', at('2026-12-01T00:00:00')), false);
assert.equal(cronMatches('0 2 * *', at('2026-12-01T02:00:00')), false);
assert.equal(archiveKindPrefix('files_shop_20261201142249..tar.gz'), 'files_shop_'); // archives from before the timestamp fix
console.log('s3 backup tests ok');
