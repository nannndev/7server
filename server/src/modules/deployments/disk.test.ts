// Run: npx tsx src/modules/deployments/disk.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DEPLOY_MIN_FREE_MB = '1000';
process.env.DEPLOY_BUILD_CACHE_GB = '';
const { config } = await import('../../config.js');
const { diskFullHint, diskFunctions, ensureSwap } = await import('./disk.js');
const { buildDeployScript } = await import('./deploy.js');
const { parseDeploySpec } = await import('./types.js');
assert.deepEqual([config.deployMinFreeMb, config.deployBuildCacheGb], [1000, 5]);

// ---- the message for a full disk
for (const line of ['ERROR: write /var/lib/docker/x: no space left on device', 'npm ERR! ENOSPC: no space left on device, write', 'fatal: write error: No space left on device'])
  assert.match(diskFullHint(`a\n${line}\nb`)!, /ran out of disk space/, line);
for (const line of ['Error: ENOSPC: System limit for number of file watchers reached', 'inotify_add_watch: no space left on device', 'build failed'])
  assert.equal(diskFullHint(line), undefined, line);

const spec = (engine: string) => parseDeploySpec({ appName: 'shop', repo: 'a/b', branch: 'main', port: 3000, engine, startCmd: 'npm start' });

// ---- the order: nothing is touched before the check, and it runs again before the build
for (const engine of ['docker', 'nixpacks', 'native_node']) {
  const script = buildDeployScript(spec(engine));
  const at = ['need_disk 1000\n', 'swapon /swapfile', '\nCHANGING=1\nsave_previous', 'step clone\n', 'step build\n', 'need_disk 500\n'].map((x) => script.indexOf(x));
  assert.deepEqual(at, [...at].sort((a, b) => a - b), engine);
  assert.ok(!at.includes(-1), engine);
}

if (process.platform === 'win32') {
  console.log('disk space ok (without the parts that need a Linux shell)');
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-disk-'));
const bin = (name: string, body: string) => fs.writeFileSync(path.join(tmp, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
const calls = () => { const f = path.join(tmp, 'calls'); const c = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; fs.rmSync(f, { force: true }); return c; };
const run = (engine: string, body: string, env: Record<string, string> = {}) => {
  const opts = { encoding: 'utf8' as const, stdio: 'pipe' as const, env: { ...process.env, PATH: `${tmp}:${process.env.PATH}`, T: tmp, ...env } };
  try { return { code: 0, out: execFileSync('bash', ['-c', `set -eo pipefail\nhas() { command -v "$1" >/dev/null 2>&1; }\n${diskFunctions(spec(engine))}\n${body}`], opts) }; }
  catch (e: any) { return { code: e.status, out: e.stdout as string }; }
};
// FREE and INODES: what is free on "/"; DOCKER_FREE on Docker's own disk, more once something was cleaned up.
bin('df', `echo "$@" >> $T/df
row() { if [ "$1" = -Pi ]; then echo "/dev/x \${TOTAL_INODES:-900000} 1 \${INODES:-500000} 1% $2"; else echo "/dev/x 99999999 1 $(($3 * 1024)) 1% $2"; fi; }
echo "Filesystem blocks Used Available Capacity Mounted on"
o=$1; shift; [ "$1" != -- ] || shift
for d; do case "$d" in /data/docker) f=$DOCKER_FREE; [ ! -f $T/cleaned ] || f=\${CLEANED:-$f}; row $o /data "$f" ;; *) row $o / "\${FREE:-5000}" ;; esac; done`);
bin('docker', `case "$1" in
  info) echo /data/docker ;;
  images) echo "$@" >> $T/calls; echo img1; ;;
  rmi) echo "$@" >> $T/calls; exit 1 ;;
  builder) echo "$@" >> $T/calls; touch $T/cleaned; case "$*" in *--reserved-space*) [ -z "$OLD" ] || exit 125 ;; esac ;;
esac`);

try {
  assert.deepEqual(run('native_node', 'need_disk 1000; echo go'), { code: 0, out: 'go\n' });
  const low = run('native_node', 'need_disk 1000; echo go', { FREE: '999' });
  assert.equal(low.code, 1);
  assert.match(low.out, /Not enough disk space for this deploy \(needs 1000 MB[^\n]*\n  \/ has 999 MB free\n/);
  assert.ok(!low.out.includes('go'));
  assert.equal(calls(), '', 'without Docker, Docker is left alone');
  assert.equal(run('native_node', 'need_disk 0; echo go', { FREE: '1' }).code, 0, 'turned off');
  assert.match(run('native_node', 'need_disk 1000', { INODES: '12' }).out, /\/ has room for only 12 more files/);
  assert.equal(run('native_node', 'need_disk 1000', { INODES: '0', TOTAL_INODES: '0' }).code, 0, 'btrfs has no fixed number');

  // Docker's own disk counts too. It is cleaned up first, and the deploy goes on when that was enough.
  const cleaned = run('docker', 'need_disk 1000; echo go', { DOCKER_FREE: '10', CLEANED: '4000' });
  assert.equal(cleaned.code, 0);
  assert.match(cleaned.out, /Removing leftovers[^]*go/);
  fs.rmSync(path.join(tmp, 'cleaned'));
  const full = run('docker', 'need_disk 1000; echo go', { DOCKER_FREE: '10' });
  assert.equal(full.code, 1);
  assert.match(full.out, /  \/data has 10 MB free/);
  calls();

  // ---- what is removed: unnamed images of this app only, and an image in use (rmi fails) is no problem
  assert.equal(run('docker', 'clean_docker; echo go', { DOCKER_FREE: '9999' }).out, 'go\n');
  assert.deepEqual(calls().trim().split('\n'), [
    'images -q --filter dangling=true --filter label=7server.app=shop',
    'images -q --filter dangling=true --filter label=com.docker.compose.project=7server-shop',
    'rmi img1',
    'builder prune -f --reserved-space 5GB'
  ]);
  run('docker', 'clean_docker', { OLD: '1' });
  assert.match(calls(), /--reserved-space 5GB\nbuilder prune -f --keep-storage 5GB\n$/, 'older Docker');
  run('native_node', 'clean_docker');
  assert.equal(calls(), '');

  // ---- no swap file on a disk that has no room for it
  bin('free', 'echo "Mem: 900"; echo "Swap: 0"');
  for (const cmd of ['fallocate', 'dd', 'chmod', 'mkswap', 'swapon']) bin(cmd, `echo ${cmd} >> $T/calls`);
  const swap = ensureSwap().replaceAll('/swapfile', `${tmp}/swapfile`).replaceAll('/etc/fstab', `${tmp}/fstab`);
  assert.match(run('native_node', swap, { FREE: '3047' }).out, /not enough disk space for a swap file/);
  assert.equal(calls(), '');
  assert.match(run('native_node', swap, { FREE: '3048' }).out, /Creating a 2GB swap file/);
  assert.match(calls(), /^fallocate\n/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('disk space ok');
