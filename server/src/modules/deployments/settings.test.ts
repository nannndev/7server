// What counts as "not live yet", what makes changed variables live, and what the audit log says about a change.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-settings-'));
process.env.VPSHUB_DATA_DIR = dir;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const { describeChanges, envNeeds, movePort, parseDeploySpec, pendingChanges } = await import('./deploy.js');
const store = await import('./store.js');

const base = { appName: 'shop', repo: 'a/b', branch: 'main', port: 3000, engine: 'native_node', installCmd: 'npm ci', buildCmd: 'npm run build', startCmd: 'npm start', env: [{ key: 'A', value: '1' }] };
const spec = (over: object = {}) => parseDeploySpec({ ...base, ...over });

// --- Output folder ---
for (const [typed, saved] of [['dist/app/browser', 'dist/app/browser'], ['./dist/', 'dist'], ['/dist', 'dist'], ['.output/public', '.output/public'], ['.', '.'], ['/', '.'], ['./', '.'], ['', undefined], ['dist/@acme/web', 'dist/@acme/web']] as const) {
  assert.equal(spec({ outputDir: typed }).outputDir, saved, typed);
}
for (const bad of ['../etc', 'dist/../..', 'a b', 'x;id', '$HOME', 'a"b', "a'b"]) assert.throws(() => spec({ outputDir: bad }), /Invalid output folder/, bad);

// --- Not live yet ---
assert.deepEqual(pendingChanges(spec(), undefined), [], 'nothing to compare with');
assert.deepEqual(pendingChanges(spec(), spec()), []);
assert.deepEqual(pendingChanges(spec({ healthCheckPath: '/', autoSsl: false, allowLockfileChanges: true }), spec()), [], 'defaults and install options change nothing for the running app');
assert.deepEqual(pendingChanges(spec({ branch: 'dev', port: 4000, env: [{ key: 'A', value: '2' }] }), spec()).sort(), ['branch', 'env', 'port']);
assert.deepEqual(pendingChanges(spec(), spec({ postDeployCmd: 'x' })), ['postDeployCmd'], 'also a setting that was removed');

// --- What makes variables live ---
const needs = (over: object, ...keys: string[]) => envNeeds(spec(over), keys);
assert.equal(needs({}), null);
assert.equal(needs({}, 'DB_URL'), 'restart');
assert.equal(needs({}, 'DB_URL', 'NEXT_PUBLIC_API'), 'redeploy');
assert.equal(needs({ buildCmd: '' }, 'VITE_API'), 'restart', 'nothing is built');
assert.equal(needs({}, 'NUXT_PUBLIC_API'), 'restart');
assert.equal(needs({ buildCmd: 'npx nuxt generate' }, 'NUXT_PUBLIC_API'), 'redeploy');
assert.equal(needs({ buildCmd: 'npm run build -- --base=$BASE' }, 'BASE'), 'redeploy');
assert.equal(needs({ engine: 'docker' }, 'DB_URL'), 'redeploy');
assert.equal(needs({ engine: 'static', startCmd: '' }, 'X'), 'redeploy');
assert.equal(needs({ engine: 'static', startCmd: '', buildCmd: '' }, 'X'), null);
assert.equal(needs({ engine: 'native_php', startCmd: '' }, 'DB_HOST'), null);
assert.equal(needs({ engine: 'native_php', startCmd: '', postDeployCmd: 'php artisan config:cache' }, 'DB_HOST'), 'redeploy');
assert.equal(needs({ engine: 'native_php', startCmd: '', buildCmd: 'php artisan optimize:clear' }, 'DB_HOST'), null);

// --- Audit text ---
const secret = describeChanges(spec({ env: [{ key: 'A', value: 'old-secret' }, { key: 'GONE', value: 'x' }] }), spec({ branch: 'dev', buildCmd: '', env: [{ key: 'A', value: 'new-secret' }, { key: 'NEW', value: 'y' }] }));
assert.equal(secret, 'branch: "main" -> "dev"; buildCmd: "npm run build" -> empty; env: +NEW ~A -GONE');
assert.equal(describeChanges(spec(), spec()), '');

// --- PORT follows the port ---
const ports = [{ key: 'PORT', value: '3000' }, { key: 'NUXT_PORT', value: '9' }];
assert.deepEqual(movePort(spec({ env: ports }), spec({ env: ports, port: 4000 })).env, [{ key: 'PORT', value: '4000' }, { key: 'NUXT_PORT', value: '9' }]);
assert.deepEqual(movePort(spec({ env: ports, engine: 'docker' }), spec({ env: ports, engine: 'docker', port: 4000 })).env, ports);

// --- Store ---
const get = () => store.listDeployConfigs('s1').find((c) => c.appName === 'shop')!;
store.saveDeployConfig('s1', spec());
assert.deepEqual(get().pending, [], 'never deployed');
store.saveDeployConfig('s1', spec({ branch: 'dev' }));
assert.deepEqual(get().pending, []);
store.updateDeployMeta('s1', 'shop', { lastStatus: 'success', deployedSpec: spec({ branch: 'dev' }) });
assert.deepEqual(get().pending, []);
store.saveDeployConfig('s1', spec({ branch: 'dev', env: [{ key: 'A', value: 'topsecret' }] }));
assert.deepEqual([get().pending, get().envNeeds], [['env'], 'restart']);
store.updateDeployMeta('s1', 'shop', { lastStatus: 'failed' });
assert.deepEqual(get().pending, ['env'], 'a failed deploy makes nothing live');
assert.ok(!('deployedSpec' in get()) && !('webhookSecret' in get()));
store.saveDeployConfig('s1', spec({ branch: 'dev' }));
assert.deepEqual(get().pending, [], 'changed back');
assert.ok(!fs.readdirSync(dir).some((f) => fs.readFileSync(path.join(dir, f)).includes('topsecret')), 'env values are encrypted, also in the copy');
// An app from before the live settings were recorded: the saved ones are what its last deploy used.
store.saveDeployConfig('s1', spec({ appName: 'old' }));
const { getKv, setKv } = await import('../../infra/db.js');
setKv('deploy_configs', getKv<any[]>('deploy_configs', []).map((c) => (c.appName === 'old' ? { ...c, lastStatus: 'success' } : c)));
store.saveDeployConfig('s1', spec({ appName: 'old', port: 4000 }));
assert.deepEqual(store.listDeployConfigs('s1').find((c) => c.appName === 'old')!.pending, ['port']);
console.log('settings ok');
