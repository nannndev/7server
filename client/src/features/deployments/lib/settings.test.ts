import assert from 'node:assert/strict';
import { settingsPatch, toForm } from './settings';

const spec: any = { appName: 'shop', repo: 'a/b', branch: 'main', rootDir: '/', installCmd: 'npm ci', buildCmd: 'npm run build', startCmd: '', port: 3000, domain: '', engine: 'static', env: [] };

assert.deepEqual(settingsPatch(spec, {}), {});
// The form shows "/" for a path that was never set; that is not a change.
assert.deepEqual(settingsPatch(spec, toForm(spec)), {});
assert.deepEqual(settingsPatch(spec, { branch: ' main ', buildCmd: 'npm run build:prod ' }), { buildCmd: 'npm run build:prod' });
assert.deepEqual(settingsPatch(spec, { port: '4000', startupTimeout: '90', worker: true, outputDir: 'dist/app/browser' }), {
  port: 4000, startupTimeout: 90, healthCheck: 'none', outputDir: 'dist/app/browser'
});
// Emptied fields are sent, so the server goes back to the default.
assert.deepEqual(settingsPatch({ ...spec, startupTimeout: 90, healthCheck: 'none', outputDir: 'x' }, { startupTimeout: '', worker: false, outputDir: '' }), {
  startupTimeout: 0, healthCheck: null, outputDir: ''
});
assert.deepEqual(settingsPatch({ ...spec, nodeVersion: '20' }, { nodeVersion: '' }), { nodeVersion: '' }, "back to the server's version");
// Workers and jobs: the whole list is sent, and a row that was added but left empty is no change.
const queue = { name: 'queue', command: 'node w.js', instances: 1 };
const withWorker = { ...spec, processes: [queue] };
assert.deepEqual(settingsPatch(withWorker, { processes: [{ ...queue }, { name: '', command: ' ', instances: 1 }], jobs: [] }), {});
assert.deepEqual(settingsPatch(withWorker, { processes: [] }), { processes: [] });
assert.deepEqual(settingsPatch(withWorker, { processes: [{ ...queue, instances: 2 }] }), { processes: [{ ...queue, instances: 2 }] });
// Domains and Nginx options.
const www = { domain: 'www.example.com', redirect: true as const };
assert.equal(toForm({ ...spec, domain: 'example.com' }).autoSsl, false);
const site = { ...spec, domain: 'example.com', autoSsl: true, aliases: [www], maxUploadMb: 50 };
assert.deepEqual(settingsPatch(site, toForm(site)), {});
assert.deepEqual(settingsPatch(site, { aliases: [{ ...www }, { domain: ' ' }] }), {});
assert.deepEqual(settingsPatch(site, { domain: 'https://shop.example.com/', maxUploadMb: '', streaming: true }), { domain: 'shop.example.com', maxUploadMb: 0, streaming: true });
assert.deepEqual(settingsPatch(site, { domain: '' }), { domain: '', aliases: [] });
assert.deepEqual(settingsPatch({ ...spec, exposure: 'none' }, { domain: 'example.com', aliases: [www] }), { domain: 'example.com', aliases: [www], exposure: 'public', autoSsl: true });
assert.equal(settingsPatch(spec, { domain: 'example.com', autoSsl: false }).autoSsl, false);
console.log('app settings ok');
