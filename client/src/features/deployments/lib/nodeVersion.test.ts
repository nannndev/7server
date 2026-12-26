import assert from 'node:assert/strict';
import { fitsRange, isNodeVersion, isOutdated, suggestNodeVersion, usesNode } from './nodeVersion';

const cases: Array<[Parameters<typeof suggestNodeVersion>[0], string | null, string]> = [
  // .nvmrc and .node-version name one version.
  [{ file: 'v20.11.1\n' }, '22.1.0', '20.11.1'],
  [{ file: '# ours\n18 # old\n' }, null, '18'],
  [{ file: 'lts/iron' }, null, '20'],
  [{ file: 'lts/*' }, null, '26'],
  [{ file: '20', range: '>=22' }, null, '20'],
  // A file that says nothing useful: package.json decides.
  [{ file: 'system', range: '^18' }, null, '18'],
  // A range: the server's major when it fits, else the newest long-term release that does.
  [{ range: '>=18' }, '22.23.4', '22'],
  [{ range: '>=18' }, null, '26'],
  [{ range: '^18 || ^20' }, '22.23.4', '20'],
  [{ range: '21.x' }, '22.23.4', '21'],
  [{ range: '20.11.1' }, '20.20.2', '20.11.1'],
  // Nothing asked for: the server's version stays.
  [{ range: '*' }, '22.23.4', ''],
  [{ range: 'whatever' }, '22.23.4', ''],
  [{}, '22.23.4', ''],
  [undefined, null, '']
];
for (const [asked, server, want] of cases) assert.equal(suggestNodeVersion(asked, server), want, JSON.stringify([asked, server]));

assert.ok(fitsRange('20', '>=20.9.0'), '"20" is the newest 20.x');
assert.ok(!fitsRange('20.8.0', '>=20.9.0') && !fitsRange('18', '>=20'));
assert.ok(fitsRange('18', 'not a range'), 'nothing to compare with');
for (const v of ['22', 'v22', '22.11', '22.11.0', ' 8 ']) assert.ok(isNodeVersion(v), v);
for (const v of ['', '2', '22.x', '22; id', '22.11.0.1', 'lts/*']) assert.ok(!isNodeVersion(v), v);

assert.ok(usesNode('native_node', []) && usesNode('native_php', ['composer install && npm ci']) && usesNode('static', ['pnpm build']));
assert.ok(!usesNode('docker', ['npm ci']) && !usesNode('native_python', ['pip install x']) && !usesNode(undefined, ['npm ci']));

const now = new Date('2026-12-26');
assert.deepEqual(['18', '20.20.2', '22', '24.1', '25', '26', '27'].map((v) => isOutdated(v, now)), [true, true, false, false, true, false, false]);
assert.ok(isOutdated('22', new Date('2027-05-02')));
console.log('node version ok');
