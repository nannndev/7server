// Run: npx tsx src/modules/deployments/jsInstall.test.ts
// Installs follow the committed lockfile, with the package manager version of the project. Package managers are fakes that print their arguments.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildInstallBlock } from './buildBlocks.js';
import { buildDeployScript, parseDeploySpec } from './deploy.js';
import { jsToolsSetup, parseJsInstall, usesJsTools } from './jsInstall.js';

const spec = (o: object = {}) => parseDeploySpec({ appName: 'web', repo: 'a/web', branch: 'main', port: 3000, engine: 'native_node', installCmd: 'npm ci', startCmd: 'npm start', ...o });

assert.deepEqual(parseJsInstall('npm ci'), { manager: 'npm', flags: '', rest: '' });
assert.deepEqual(parseJsInstall('npm install --legacy-peer-deps && npx prisma generate'), { manager: 'npm', flags: '--legacy-peer-deps', rest: 'npx prisma generate' });
assert.equal(parseJsInstall('yarn')?.manager, 'yarn');
for (const typed of ['npm', 'npm install left-pad', 'npm ci --prefix client', 'npm ci --prefix=client', 'pnpm -C web install', 'npm install -g x', 'npm ci || true', 'npm ci; id', 'npm run setup', 'make', 'pip install x', 'npm ci --x=$(id)']) {
  assert.equal(parseJsInstall(typed), null, typed);
}
assert.ok(usesJsTools(spec()) && usesJsTools(spec({ engine: 'native_php', installCmd: 'composer install', buildCmd: 'npm run build', startCmd: '' })));
assert.ok(!usesJsTools(spec({ engine: 'docker' })) && !usesJsTools(spec({ installCmd: 'go mod download', startCmd: './app' })));
assert.equal(spec({ allowLockfileChanges: true }).allowLockfileChanges, true);
assert.equal(spec({ allowLockfileChanges: 'yes' }).allowLockfileChanges, undefined);
const script = buildDeployScript(spec());
assert.ok(script.lastIndexOf('. ./.7server-path.sh') > script.indexOf('cat > .7server-start.sh'), 'the app starts with the same version');
assert.ok(!script.includes('|| npm install'), 'a failing npm ci is not replaced');

if (process.platform !== 'win32') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-js-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  const fake = (name: string, version: string) => fs.writeFileSync(path.join(dir, 'bin', name), `#!/bin/bash
if [ "$1" = --version ]; then echo ${version}; exit; fi
if [ "$1" = prefix ]; then echo "\${NPM_ROOT:-$PWD}"; exit; fi
if [ "$2" = --prefix ]; then mkdir -p "$3/node_modules/.bin"; printf '#!/bin/bash\\n[ "$1" = --version ] && { echo "%s"; exit; }\\necho "RAN \${0##*/} (own %s) $*"\\n' "\${@: -1}" "\${@: -1}" | sed 's#echo "@yarnpkg/cli-dist@#echo "#' > "$3/node_modules/.bin/$MAKES"; chmod +x "$3/node_modules/.bin/$MAKES"; exit; fi
echo "RAN ${name} $*"
[ -z "$FAIL" ] || { echo "$FAIL" >&2; exit 3; }
`, { mode: 0o755 });
  fake('npm', '10.9.0'); fake('pnpm', '12.1.0'); fake('yarn', '1.22.22'); fake('bun', '1.5.0');
  let n = 0;
  /** Commits `files`, adds `extra` without committing it, and runs the install step in `sub`. */
  const run = (files: Record<string, string>, o: { spec?: object; sub?: string; extra?: Record<string, string>; env?: Record<string, string> } = {}) => {
    const app = path.join(dir, `app${++n}`);
    const put = (all: Record<string, string>) => { for (const [f, text] of Object.entries(all)) { fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true }); fs.writeFileSync(path.join(app, f), text); } };
    put({ 'package.json': '{}', ...files });
    execFileSync('bash', ['-c', 'git init -q && git add -A && git -c user.name=t -c user.email=t@t commit -qm x'], { cwd: app });
    put(o.extra ?? {});
    const s = spec(o.spec);
    const text = `set -eo pipefail\nrun_step() { set +e; bash -c "$1"; rc=$?; set -e; [ $rc -eq 0 ] || exit $rc; }\ncd ${app}/${o.sub ?? ''}\n${jsToolsSetup(s, app)}\n${buildInstallBlock(s)}`.replaceAll('/opt/7server', `${dir}/opt${n}`);
    try {
      return execFileSync('bash', ['-c', `{ ${text}\n} 2>&1`], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}/bin:/usr/bin:/bin`, ...o.env } });
    } catch (e: any) { return `EXIT ${e.status}\n${e.stdout}`; }
  };
  const has = (out: string, text: string, not = '') => { assert.ok(out.includes(text), `expected "${text}" in:\n${out}`); if (not) assert.ok(!out.includes(not), `unexpected "${not}" in:\n${out}`); };
  const loose = { spec: { allowLockfileChanges: true } };

  // Frozen by default, whatever the saved command says.
  has(run({ 'package-lock.json': '{}' }, { spec: { installCmd: 'npm install --legacy-peer-deps' } }), 'RAN npm ci --legacy-peer-deps --no-audit', 'Warning');
  has(run({ 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }), 'RAN pnpm install --frozen-lockfile');
  has(run({ 'yarn.lock': '# yarn lockfile v1\n' }), 'RAN yarn install --frozen-lockfile');
  has(run({ 'bun.lock': '{}' }), 'RAN bun install --frozen-lockfile');
  has(run({ 'package-lock.json': '{}' }, { spec: { installCmd: 'npm ci && echo then-this' } }), '\nthen-this');

  // The option, and a flag in the command.
  has(run({ 'package-lock.json': '{}' }, loose), 'RAN npm install --no-audit');
  has(run({ 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }, loose), 'RAN pnpm install --no-frozen-lockfile');
  has(run({ 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }, { spec: { installCmd: 'pnpm install --no-frozen-lockfile --prod' } }), 'RAN pnpm install --no-frozen-lockfile --prod\n');

  // Only an out-of-sync lockfile gets the message; other failures keep theirs. The exit code stays.
  const sync = run({ 'package-lock.json': '{}' }, { env: { FAIL: '`npm ci` can only install packages when your package.json and package-lock.json are in sync.' } });
  has(sync, 'EXIT 3'); has(sync, 'The lockfile does not match package.json');
  const net = run({ 'package-lock.json': '{}' }, { env: { FAIL: 'npm error code ECONNRESET' } });
  has(net, 'EXIT 3', 'does not match'); has(net, 'RAN npm ci', 'RAN npm install');

  // Without a committed lockfile there is nothing to follow, also not the one an earlier deploy left behind.
  has(run({}), 'RAN npm install --no-audit'); has(run({}, { extra: { 'package-lock.json': '{}' } }), 'Warning: no lockfile is committed', 'npm ci');

  // packageManager: its version is installed and used; it also decides between two lockfiles.
  const own = run({ 'package.json': '{ "packageManager": "pnpm@9.1.0+sha512.abc" }', 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n" }, { env: { MAKES: 'pnpm' } });
  has(own, 'Installing pnpm 9.1.0'); has(own, '(own pnpm@9.1.0) install --frozen-lockfile');
  has(run({ 'package.json': '{"packageManager":"yarn@4.5.3"}', 'yarn.lock': '__metadata:\n  version: 8\n', 'package-lock.json': '{}' }, { env: { MAKES: 'yarn' } }), 'Installing yarn 4.5.3');
  has(run({ 'package.json': '{"packageManager":"yarn@4.5.3"}', 'yarn.lock': '__metadata:\n  version: 8\n', '.yarnrc.yml': 'yarnPath: .yarn/yarn.cjs\n' }), 'RAN yarn install', 'Installing');

  // Without it, the lockfile format decides.
  has(run({ 'pnpm-lock.yaml': "lockfileVersion: '6.0'\n" }, { env: { MAKES: 'pnpm' } }), 'Installing pnpm 8...');
  has(run({ 'pnpm-lock.yaml': 'lockfileVersion: 5.4\n' }, { env: { MAKES: 'pnpm' } }), 'Installing pnpm 7...');
  for (const [lock, version] of [['6\n  cacheKey: 8', '3'], ['8\n"x@npm:1":\n  checksum: 5da4c6', '4.0.2'], ['8\n"x@npm:1":\n  checksum: 10c0/5da4c6', '4.12.0'], ['10\n  cacheKey: 10c0', '4']]) {
    has(run({ 'yarn.lock': `# x\n__metadata:\n  version: ${lock}\n` }, { env: { MAKES: 'yarn' } }), `Installing yarn ${version}...`);
  }

  // Monorepo: the root lockfile counts for a workspace, not for an unrelated folder.
  const mono = { 'package-lock.json': '{}', 'web/package.json': '{}' };
  has(run(mono, { sub: 'web', env: { NPM_ROOT: path.join(dir, `app${n + 1}`) } }), 'RAN npm ci', 'Warning');
  has(run(mono, { sub: 'web' }), 'does not cover this folder', 'npm ci');
  has(run({ ...mono, 'web/yarn.lock': '# yarn lockfile v1\n' }, { sub: 'web' }), 'RAN yarn install --frozen-lockfile');
  has(run({ 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n", 'pnpm-workspace.yaml': '', 'web/package.json': '{}' }, { sub: 'web' }), 'RAN pnpm install --frozen-lockfile');
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('js install ok');
