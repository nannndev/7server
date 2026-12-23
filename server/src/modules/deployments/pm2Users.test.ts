// Runs the PM2 user and boot functions with fake id, sudo, getent, pm2 and systemctl commands (Linux only).
// Run: npx tsx src/modules/deployments/pm2Users.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDeployScript, parseDeploySpec } from './deploy.js';
import { pm2BootFunctions, pm2Functions } from './pm2Users.js';

const base = { appName: 'shop', repo: 'acme/web', branch: 'main', port: 3000, engine: 'native_node', startCmd: 'node server.js' };
const script = buildDeployScript(parseDeploySpec(base));
assert.ok(/^pm2_boot \|\| true$/m.test(script), 'every PM2 deploy checks the boot service');
assert.ok(!/^pm2_boot \|\| true$/m.test(buildDeployScript(parseDeploySpec({ ...base, engine: 'docker' }))));
// Under "sudo -E" a plain pm2 is root's daemon in the user's home. Only pm2_as and the startup command may call it.
const plain = script.split('\n').filter((l) => /(^ *|[;|&({] *|\bdo |\bthen )pm2 (start|delete|save|jlist|logs|describe|pid|kill)\b/.test(l.replace(/"[^"]*"/g, '')));
assert.ok(script.includes('pm2_as "$PM2_USER" start '));
assert.deepEqual(plain, []);

if (process.platform !== 'linux') {
  console.log('pm2 users skipped (needs Linux)');
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-pm2-'));
const at = (...p: string[]) => path.join(tmp, ...p);
fs.mkdirSync(at('bin'));
const bin = (name: string, body: string) => fs.writeFileSync(at('bin', name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
bin('id', '[ "$1" = -un ] && echo "$ME" || { [ "$ME" = root ] && echo 0 || echo 1000; }');
bin('getent', `echo "$2:x:1:1::${tmp}/home/$2:/bin/bash"`);
bin('sudo', `[ "$1" = -u ] && [ "$3" = -H ] || exit 9; u=$2; shift 3; HOME=${tmp}/home/$u AS=$u "$@"`);
bin('chown', `echo "chown $*" >> ${at('log')}`);
bin('pm2', `echo "\${AS:-$ME} \${HOME##*/} $*" >> ${at('log')}
if [ "$1" = startup ] && [ -z "$REFUSE" ]; then printf 'Environment=PM2_HOME=%s/.pm2\\nExecStart=%s resurrect\\n' "$6" ${at('bin/pm2')} > ${at('unit-')}$4; fi
[ "$1" = startup ] && [ -n "$REFUSE" ] && { echo refused; exit 1; }
exit 0`);
bin('systemctl', `u=${at('unit-')}\${!#}; u=\${u/unit-pm2-/unit-}; case $1 in is-enabled|cat) cat $u 2>/dev/null;; esac`);
const log = () => (fs.existsSync(at('log')) ? fs.readFileSync(at('log'), 'utf8').trim().split('\n') : []);
const run = (me: string, sudoUser: string, body: string, extra: Record<string, string> = {}) => {
  fs.rmSync(at('log'), { force: true });
  const s = `set -eo pipefail\nAPP_NAME=shop\n${pm2Functions}\n${pm2BootFunctions}\n${body}`.replaceAll('/run/systemd/system', at('systemd'));
  // sudo -E keeps the HOME of the SSH user.
  return execFileSync('bash', ['-c', s], { encoding: 'utf8', env: { PATH: `${at('bin')}:${process.env.PATH}`, ME: me, SUDO_USER: sudoUser, HOME: at('home', sudoUser || me), PM2_HOME: 'x', ...extra } });
};
try {
  for (const u of ['root', 'dev']) fs.mkdirSync(at('home', u, '.pm2'), { recursive: true });

  run('root', 'dev', 'for u in $(pm2_users); do pm2_as $u jlist; done; pm2_as self jlist');
  assert.deepEqual(log(), ['dev dev jlist', 'root root jlist'], 'root never uses the home of the user');
  fs.writeFileSync(at('home/root/.pm2/pm2.pid'), String(process.pid));
  assert.equal(run('root', 'dev', 'pm2_users'), 'self\ndev\n', "root's list counts while its daemon runs");
  assert.equal(run('root', '', 'pm2_users'), 'self\n');
  assert.equal(run('dev', '', 'pm2_users'), 'self\n');

  // Registered once, for the user that runs the app.
  assert.match(run('root', 'dev', 'pm2_boot'), /does not use systemd/);
  fs.mkdirSync(at('systemd'));
  const startup = (l: string) => l.includes('startup');
  assert.match(run('root', 'dev', 'pm2_boot'), /starts on boot \(service pm2-dev\)/);
  assert.deepEqual(log().filter(startup), [`root root startup systemd -u dev --hp ${at('home/dev')}`]);
  assert.match(run('root', 'dev', 'pm2_boot'), /starts on boot/);
  assert.deepEqual(log().filter(startup), []);
  assert.match(run('root', '', 'pm2_boot'), /service pm2-root/);

  // A service whose pm2 is gone (Node was replaced) does not count.
  fs.writeFileSync(at('unit-dev'), `Environment=PM2_HOME=${at('home/dev')}/.pm2\nExecStart=/gone/pm2 resurrect\n`);
  run('root', 'dev', 'pm2_boot');
  assert.equal(log().filter(startup).length, 1);

  fs.rmSync(at('unit-dev'));
  const refused = run('root', 'dev', 'pm2_boot', { REFUSE: '1' });
  assert.ok(refused.includes('refused') && refused.includes('stays down after a reboot') && refused.includes('PATH=$PATH pm2 startup systemd -u dev'), refused);
  assert.match(run('dev', '', 'pm2_boot'), /stays down after a reboot/);
  assert.deepEqual(log().filter(startup), [], 'without root there is nothing to try');

  // The app moved to the user: root's saved list must not start it again.
  fs.writeFileSync(at('home/root/.pm2/dump.pm2'), '[{\n  "name": "shop"\n}]');
  run('root', 'dev', 'pm2_boot');
  assert.ok(log().includes('root root save --force'), log().join('\n'));
  console.log('pm2 users ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
