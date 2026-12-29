// Run: npx tsx src/modules/deployments/report.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VPSHUB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-report-'));

const { lastStage, logExcerpt, maskSecrets, notifyDeploy, reportCommit, reportInterrupted } = await import('./report.js');
const { createDeployRecord, deleteDeployConfig, failInterruptedDeploys, getDeployConfig, publicDeployConfig, saveDeployConfig, updateDeployMeta } = await import('./store.js');
const { parseDeploySpec } = await import('./types.js');
const { saveIntegration } = await import('../git/store.js');
const { addChannel } = await import('../monitoring/channels.js');
const { updateSettings } = await import('../monitoring/monitor.js');

// ---- the log
assert.equal(lastStage('@@STAGE clone\nx\n@@STAGE build\nboom'), 'Build');
assert.equal(lastStage('@@STAGE other\n'), 'other');
assert.equal(lastStage('no stages'), undefined);
assert.equal(maskSecrets('url=postgres://u:hunter22@db key=hunter22-long n=1', ['hunter22', 'hunter22-long', '1', '', undefined]), 'url=postgres://u:***@db key=*** n=1');
assert.equal(maskSecrets('line-one\nother\nline-two', ['line-one\r\nline-two']), '***\nother\n***', 'each line of a value with several lines');
assert.equal(maskSecrets('a $& b', ['$& b']), 'a ***', 'values are not patterns');
assert.equal(logExcerpt('@@STAGE build\n\x1b[31mred\x1b[0m\n\n  at x  \r\n', []), 'red\n  at x');
assert.equal(logExcerpt(Array.from({ length: 40 }, (_, i) => `l${i}`).join('\n'), []).split('\n').length, 15);
const long = logExcerpt(`${'x'.repeat(100)}secret-value${'y'.repeat(1495)}`, ['secret-value']);
assert.ok(!/secret|value/.test(long) && long.length <= 1501, 'masked before it is cut');

// ---- alerts and commit statuses, with Discord and GitHub in memory
let alerts: string[] = [];
let statuses: any[] = [];
let githubStatus = 201;
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input);
  const body = JSON.parse(init.body);
  if (url.startsWith('https://discord.com/')) { alerts.push(body.embeds[0].description); return new Response(null, { status: 204 }); }
  assert.equal(init.headers.Authorization, 'Bearer gh-token');
  assert.match(url, /^https:\/\/api\.github\.com\/repos\/me\/mono\/statuses\/[0-9a-f]{40}$/);
  statuses.push(body);
  return new Response(JSON.stringify({ message: 'nope' }), { status: githubStatus });
}) as typeof fetch;
addChannel({ type: 'discord', url: 'https://discord.com/api/webhooks/1/abc' });
updateSettings({ enabled: false });

const sid = 'srv';
const sha = 'a'.repeat(40);
const spec = parseDeploySpec({ appName: 'my_api', repo: 'me/mono', branch: 'main', port: 3000, engine: 'native_node', startCmd: 'npm start' });
const rec = { ...createDeployRecord({ serverId: sid, appName: 'my_api', branch: 'main', commit: sha, trigger: 'webhook', triggeredBy: 'octo' }) };
saveDeployConfig(sid, spec);
const fail = () => notifyDeploy('prod', rec, { ok: false, log: '@@STAGE build\nkey=hunter22 broke', secrets: ['hunter22'] });
const ok = () => notifyDeploy('prod', rec, { ok: true, log: '', secrets: [] });
const sent = async (fn: () => void) => { alerts = []; fn(); await new Promise((r) => setTimeout(r, 5)); return alerts; };

assert.deepEqual(await sent(ok), [], 'a success alone is no news');
const [failure] = await sent(fail);
for (const part of ['my\\_api', 'prod', 'Stage: Build', 'Branch: main', 'Commit: aaaaaaa', 'Trigger: push by octo', 'broke']) assert.ok(failure.includes(part), part);
assert.ok(!failure.includes('hunter22'));
assert.equal((await sent(fail)).length, 1, 'every failure is sent');
assert.match((await sent(ok))[0], /works again/);
assert.deepEqual(await sent(ok), []);
updateDeployMeta(sid, 'my_api', { notify: 'all' });
assert.match((await sent(ok))[0], /was deployed/);
await sent(fail);
updateDeployMeta(sid, 'my_api', { notify: 'off' });
assert.deepEqual(await sent(fail), []);
assert.deepEqual(await sent(ok), []);
updateDeployMeta(sid, 'my_api', { notify: 'failures' });
assert.deepEqual(await sent(ok), [], 'the recovery happened while alerts were off');
saveDeployConfig(sid, spec);
assert.equal(getDeployConfig(sid, 'my_api')!.notify, 'failures', 'a deploy keeps the setting');

const report = (r = rec) => reportCommit(r, 'me/mono', 'failure', 'x'.repeat(200));
await report();
assert.equal(statuses.length, 0, 'no GitHub account');
saveIntegration({ provider: 'github', account_id: '1', username: 'me', display_name: 'me', avatar_url: '', scopes: [], access_token: 'gh-token' });
await report();
assert.equal(statuses.length, 0, 'off without the webhook of 7Server');
assert.equal(publicDeployConfig(getDeployConfig(sid, 'my_api')!).commitStatus, false);
updateDeployMeta(sid, 'my_api', { githubHook: { id: 1, repo: 'me/mono', url: 'https://x' } });
assert.equal(await report(), undefined);
assert.deepEqual([statuses[0].state, statuses[0].context, statuses[0].description.length], ['failure', '7server/my_api', 140]);
await report({ ...rec, commit: 'abc1234' });
await report({ ...rec, commit: undefined });
assert.equal(statuses.length, 1, 'only full commit ids');
githubStatus = 404;
assert.match((await report())!, /Commit statuses, read and write/);
githubStatus = 500;
assert.match((await report())!, /500 nope/);
updateDeployMeta(sid, 'my_api', { commitStatus: false });
statuses = [];
await report();
assert.equal(statuses.length, 0, 'turned off by hand');

// ---- a restart ends the running deploy
updateDeployMeta(sid, 'my_api', { commitStatus: true });
githubStatus = 201;
alerts = [];
reportInterrupted(failInterruptedDeploys());
await new Promise((r) => setTimeout(r, 20));
assert.match(alerts[0], /restarted/);
assert.deepEqual(statuses.map((s) => [s.state, s.description]), [['error', 'Interrupted: 7Server restarted']]);
assert.deepEqual(failInterruptedDeploys(), []);

// ---- nothing internal in the public config
assert.ok(!('failureNotified' in publicDeployConfig(getDeployConfig(sid, 'my_api')!)));
deleteDeployConfig(sid, 'my_api');
console.log('deploy report ok');
process.exit(0);
