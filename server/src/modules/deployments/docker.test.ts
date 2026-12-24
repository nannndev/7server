// Run: npx tsx src/modules/deployments/docker.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keepOpenSearchPassword, openSearchPassword } from './docker.js';

if (process.platform === 'win32') {
  console.log('docker deploy skipped (needs a Linux shell)');
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-docker-'));

// ---- the OpenSearch password: random, and the same one on every deploy
const KEY = 'OPENSEARCH_INITIAL_ADMIN_PASSWORD';
/** One deploy: .env is written again from the user's variables. Returns the passwords in it. */
const deploy = (dir: string, userEnv = 'A=1') => {
  const cwd = path.join(tmp, dir);
  fs.mkdirSync(cwd, { recursive: true });
  const log = execFileSync('bash', ['-c', `set -eo pipefail\n${keepOpenSearchPassword}\nprintf '%s\\n' "$1" > .env\n${openSearchPassword}`, 'deploy', userEnv], { cwd, encoding: 'utf8' });
  const env = fs.readFileSync(path.join(cwd, '.env'), 'utf8');
  assert.ok(env.startsWith(userEnv + '\n'));
  const passwords = [...env.matchAll(new RegExp(`^${KEY}=(.*)$`, 'gm'))].map((m) => m[1]);
  assert.ok(passwords.every((p) => !log.includes(p)), 'not in the log');
  return passwords;
};
const [first, ...more] = deploy('a');
assert.match(first, /^Os1-[0-9a-f]{32}$/);
assert.deepEqual(more, []);
assert.deepEqual(deploy('a'), [first], 'kept, or the app and OpenSearch would no longer agree');
assert.notEqual(deploy('b')[0], first, 'another app gets its own');
assert.deepEqual(deploy('a', `${KEY}=mine`), ['mine'], 'one the user set wins');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('docker deploy ok');
