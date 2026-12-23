import assert from 'node:assert/strict';
import { splitPaths, suggestedOrigin, suggestedPaths } from './autoDeploy';

for (const o of ['https://panel.example.com', 'http://203.0.113.5:5000']) assert.equal(suggestedOrigin(o), o);
for (const o of ['http://localhost:5000', 'http://127.0.0.1:5000', 'http://192.168.1.4', 'http://100.101.1.1:5000', 'http://nas:5000', 'http://nas.local', 'http://[::1]:5000']) assert.equal(suggestedOrigin(o), '', o);

assert.deepEqual(splitPaths(' backend \n\nshared, backend\n'), ['backend', 'shared']);
assert.deepEqual(suggestedPaths('/apps/api/'), ['apps/api']);
for (const root of ['/', '', './', '.']) assert.deepEqual(suggestedPaths(root), []);
console.log('auto-deploy helpers ok');
