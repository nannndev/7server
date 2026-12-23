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
console.log('app settings ok');
