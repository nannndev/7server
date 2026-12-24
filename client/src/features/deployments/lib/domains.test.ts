import assert from 'node:assert/strict';
import { NEW_WEB, toWeb, webSpec, wwwPartner } from './domains';

assert.equal(wwwPartner('example.com', []), 'www.example.com');
assert.equal(wwwPartner('https://WWW.example.com/', []), 'example.com');
assert.equal(wwwPartner('toko.co.id', []), 'www.toko.co.id');
for (const d of ['', 'example', 'example.', 'app.example.com', 'www.app.example.com', 'a.b.co.id']) assert.equal(wwwPartner(d, []), null, d);
assert.equal(wwwPartner('example.com', [{ domain: ' www.Example.com' }]), null);

const aliases = [{ domain: ' https://WWW.example.com/ ', redirect: true as const }, { domain: ' ' }];
assert.deepEqual(webSpec({ ...NEW_WEB, aliases, maxUploadMb: '50' }, 'example.com'), { aliases: [{ domain: 'www.example.com', redirect: true }], maxUploadMb: 50, assetCaching: true });
assert.deepEqual(webSpec({ ...NEW_WEB, aliases, assetCaching: false }, ''), {});
assert.deepEqual(webSpec(toWeb({}), 'example.com'), {}, 'an app from before these settings stays as it is');
console.log('domains ok');
