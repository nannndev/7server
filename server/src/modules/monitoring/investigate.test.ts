// Run: npx tsx src/modules/monitoring/investigate.test.ts
import assert from 'node:assert/strict';
import { diagnosticFor, shouldInvestigate } from './investigate.js';

// Only fixed read-only scripts, chosen by alert kind.
assert.match(diagnosticFor('srv:abc:cpu')!, /ps -eo/);
assert.match(diagnosticFor('srv:abc:disk')!, /df -h/);
assert.match(diagnosticFor('url:shop.example.com:down')!, /nginx -t/);
assert.equal(diagnosticFor('srv:abc:down'), null); // unreachable server: nothing to run
assert.equal(diagnosticFor('url:shop.example.com:ssl'), null);
assert.equal(diagnosticFor('srv:abc:updates'), null);
for (const k of ['cpu', 'mem', 'disk']) {
  assert.doesNotMatch(diagnosticFor(`srv:x:${k}`)!, /\b(rm|kill|restart|reboot|apt|systemctl (stop|start|restart))\b/);
}

assert.equal(shouldInvestigate('srv:abc:cpu'), true);
assert.equal(shouldInvestigate('srv:abc:ssl'), false);
console.log('investigate tests ok');
