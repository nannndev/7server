// Run: npx tsx src/infra/sudo.test.ts
// Runs the generated command in bash with a fake `id` and `sudo` on PATH.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { rootCommand } from './sudo.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-sudo-'));
const tool = (name: string, body: string) => fs.writeFileSync(path.join(tmp, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
// Accepts "pw" on stdin (-S), or nothing when NOPASS=1 (-n). Marks what it runs with AS_ROOT=1.
tool('sudo', `n=; s=
while [ $# -gt 0 ]; do case "$1" in -n) n=1; shift ;; -S) s=1; shift ;; -k) shift ;; -p) shift 2 ;; *) break ;; esac; done
if [ -n "$s" ]; then IFS= read -r p; [ "$p" = pw ] || { echo "sudo: 1 incorrect password attempt" >&2; exit 1; }
elif [ -n "$n" ] && [ "$NOPASS" != 1 ]; then echo "sudo: a password is required" >&2; exit 1; fi
AS_ROOT=1 "$@"`);
const run = (uid: number, script: string, pass?: string, env: Record<string, string> = {}) => {
  tool('id', `echo ${uid}`);
  const r = spawnSync('bash', ['-c', rootCommand(script, pass !== undefined)], {
    encoding: 'utf8', input: pass === undefined ? '' : `${pass}\n`, env: { ...process.env, PATH: `${tmp}:${process.env.PATH}`, HOME: '/home/dev', ...env }
  });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr };
};
const script = `echo "root=$AS_ROOT home=$HOME it's $(cat | wc -c)"; exit 3`;

assert.deepEqual(run(0, script), { code: 3, out: "root= home=/home/dev it's 0", err: '' });
// The password reaches sudo only: the script's own stdin is empty.
assert.deepEqual(run(1000, script, 'pw'), { code: 3, out: "root=1 home=/home/dev it's 0", err: '' });
assert.deepEqual(run(1000, script, undefined, { NOPASS: '1' }), { code: 3, out: "root=1 home=/home/dev it's 0", err: '' });

const wrong = run(1000, script, 'nope');
assert.equal(wrong.code, 1);
assert.equal(wrong.out, '', 'never falls back to running without root');

const none = run(1000, script);
assert.equal(none.code, 3);
assert.match(none.out, /root= /);
assert.match(none.err, /save the password in Edit server/);
assert.equal(run(1000, 'true').err, '');

fs.rmSync(tmp, { recursive: true, force: true });
console.log('sudo command ok');
