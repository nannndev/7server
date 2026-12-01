// Run: npx tsx src/modules/monitoring/statusPage.test.ts
import assert from 'node:assert/strict';
import { renderStatusPage } from './statusPage.js';

const html = renderStatusPage('<Acme> status', [
  { serverId: '', serverName: '', domain: 'https://shop.example.com/health?token=SECRET', url: '', status: 200, ms: 10, checkedAt: 0, uptime7d: 99.5, recent: [1, 0, 1] },
  { serverId: 's1', serverName: 'prod-web-01', domain: 'api.example.com', url: '', status: 503, ms: 10, checkedAt: 0, uptime7d: null }
], 0);

assert.match(html, /&lt;Acme&gt; status/); // title is escaped
assert.doesNotMatch(html, /<Acme>/);
assert.match(html, /shop\.example\.com</); // host only
assert.doesNotMatch(html, /SECRET|\/health/); // path and query of a custom URL never leak
assert.doesNotMatch(html, /prod-web-01/); // server names stay private
assert.match(html, /Some systems are having issues/);
assert.match(html, /99\.5%/);
assert.match(renderStatusPage('x', [], 0), /No services listed yet/);
console.log('status page tests ok');
