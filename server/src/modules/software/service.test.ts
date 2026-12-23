// Run (from server/): npx tsx src/modules/software/service.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { buildProbe, parseInventory, parseVersion, parseUpgradable, summarizeUpgradable } from './service.js';

// Version banners as real tools print them.
assert.equal(parseVersion('v20.11.1'), '20.11.1');
assert.equal(parseVersion('nginx version: nginx/1.24.0 (Ubuntu)'), '1.24.0');
assert.equal(parseVersion('PHP 8.3.6 (cli) (built: Apr 15 2024)'), '8.3.6');
assert.equal(parseVersion('Docker version 27.1.1, build 6312585'), '27.1.1');
assert.equal(parseVersion('mysqld  Ver 8.0.39-0ubuntu0.22.04.1 for Linux'), '8.0.39-0ubuntu0.22.04.1');
assert.equal(parseVersion('psql (PostgreSQL) 14.13'), '14.13');
assert.equal(parseVersion('git version 2.34.1'), '2.34.1');
assert.equal(parseVersion('weird'), 'weird');
assert.equal(parseVersion(''), null);

const inv = parseInventory([
  'noise from motd',
  '@@node|1|v20.11.1|',
  '@@nginx|1|nginx version: nginx/1.24.0|active',
  '@@docker|1|Docker version 27.1.1, build x|inactive',
  "@@compose|1|docker: 'compose' is not a docker command.|",
  '@@php|0||'
].join('\n'));
const by = Object.fromEntries(inv.map((i) => [i.id, i]));
assert.deepEqual(by.node, { id: 'node', name: 'Node.js', category: 'runtime', installed: true, version: '20.11.1' });
assert.equal(by.nginx.service, 'active');
assert.equal(by.docker.service, 'inactive');
assert.equal(by.compose.installed, false, 'docker without the compose plugin is not compose');
assert.equal(by.php.installed, false);
assert.equal(by.php.service, null);
assert.equal(by.redis.installed, false, 'tools missing from output count as not installed');

// The generated probe must be valid sh and emit one well-formed line per catalog entry,
// even on a machine where most tools are absent.
const out = execFileSync('sh', ['-c', buildProbe()], { encoding: 'utf8', timeout: 60000 });
const lines = out.split('\n').filter((l) => l.startsWith('@@'));
assert.equal(lines.length, inv.length);
for (const l of lines) assert.match(l, /^@@[a-z0-9_-]+\|[01]\|[^|]*\|[^|]*$/, l);
assert.equal(parseInventory(out).find((i) => i.id === 'node')?.installed, true, 'node runs this test, so it is installed');

const upg = parseUpgradable([
  'Listing... Done',
  'nginx/jammy-updates 1.18.0-6ubuntu14.5 amd64 [upgradable from: 1.18.0-6ubuntu14.4]',
  'docker-ce/jammy 5:27.3.1-1~ubuntu.22.04~jammy amd64 [upgradable from: 5:26.1.4-1~ubuntu.22.04~jammy]'
].join('\n'));
assert.equal(upg.nginx?.newVersion, '1.18.0-6ubuntu14.5');
assert.equal(upg.nginx?.currentVersion, '1.18.0-6ubuntu14.4');
assert.equal(upg['docker-ce']?.newVersion, '5:27.3.1-1~ubuntu.22.04~jammy');

console.log('software tests ok');

// The wrapper must report the script's real exit code (a failed deploy step was reported as success before).
{
  const { wrapScript } = await import('./service.js');
  const run = (script: string) => execFileSync('bash', ['-c', wrapScript(script, `/tmp/__7server_test_${process.pid}.sh`)], { encoding: 'utf8' });
  if (process.getuid?.() === 0) {
    assert.match(run('echo hi; exit 3'), /hi\n__7SERVER_EXIT_CODE:3/);
    assert.match(run('true'), /__7SERVER_EXIT_CODE:0/);
  } else {
    // Non-root without sudo access: the sudo branch is taken; check the plain branch by faking root.
    const asRoot = (script: string) => execFileSync('bash', ['-c', `id() { echo 0; }; export -f id; ${wrapScript(script, `/tmp/__7server_test_${process.pid}.sh`)}`], { encoding: 'utf8' });
    assert.match(asRoot('echo hi; exit 3'), /hi\n__7SERVER_EXIT_CODE:3/);
    assert.match(asRoot('true'), /__7SERVER_EXIT_CODE:0/);
  }
}
console.log('wrapper exit code ok');

// The temp script holds secrets: private while it runs, and gone after a cancel.
if (process.platform === 'linux') {
  const fs = await import('node:fs');
  const { spawn } = await import('node:child_process');
  const { wrapScript, stopScript } = await import('./service.js');
  const file = `/tmp/__7server_test_cancel_${process.pid}.sh`;
  const child = spawn('bash', ['-c', `id() { echo 0; }; export -f id; ${wrapScript('echo started; sleep 30', file)}`]);
  await new Promise((ok) => child.stdout.once('data', ok));
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '700');
  spawn('bash', ['-c', stopScript(file)]);
  await new Promise((ok) => child.on('exit', ok));
  assert.ok(!fs.existsSync(file), 'script removed on cancel');
  console.log('temp script ok');
}

// Pending-update summary: security pocket counted separately; header lines ignored.
{
  const sum = summarizeUpgradable([
    'Listing... Done',
    'openssl/jammy-security,jammy-updates 3.0.2-0ubuntu1.18 amd64 [upgradable from: 3.0.2-0ubuntu1.17]',
    'libssl3/noble-security 3.0.13-0ubuntu3.4 amd64 [upgradable from: 3.0.13-0ubuntu3.3]',
    'nginx/jammy-updates 1.18.0-6ubuntu14.5 amd64 [upgradable from: 1.18.0-6ubuntu14.4]',
    'curl/bookworm 7.88.1-10+deb12u8 amd64 [upgradable from: 7.88.1-10+deb12u7]'
  ].join('\n'), new Date(0));
  assert.deepEqual(sum, { total: 4, security: 2, checkedAt: '1970-01-01T00:00:00.000Z' });
  assert.equal(summarizeUpgradable('Listing... Done\n').total, 0);
}
