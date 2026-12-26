// Run: npx tsx src/modules/deployments/nodeVersion.test.ts
// An app gets its own Node.js version. nodejs.org is a folder here, and the releases in it are small scripts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDeployScript, parseDeploySpec } from './deploy.js';
import { jsToolsSetup } from './jsInstall.js';
import { nodeRangeCheck, nodeSetup, parseNodeVersion, pruneNodeVersions } from './nodeVersion.js';

const spec = (o: object = {}) => parseDeploySpec({ appName: 'web', repo: 'a/web', branch: 'main', port: 3000, engine: 'native_node', installCmd: 'npm ci', startCmd: 'npm start', ...o });

for (const [raw, want] of [['22', '22'], [' v20.11.1 ', '20.11.1'], ['22.11', '22.11'], ['', ''], [undefined, '']] as const) assert.equal(parseNodeVersion(raw), want);
for (const bad of ['22; id', '$(id)', 'lts/*', '22.x', '3', '22.1.1.1', '22\n']) {
  if (bad === '22\n') assert.equal(parseNodeVersion(bad), '22');
  else assert.throws(() => parseNodeVersion(bad), /Invalid Node\.js version/, bad);
}
assert.ok(!('nodeVersion' in spec()), 'not saved when empty');
const own = buildDeployScript(spec({ nodeVersion: '24', nodeMajor: 22 }));
assert.ok(!own.includes('-lt 22 ]'), 'the version of the server does not matter any more');
assert.ok(own.indexOf('NODE_WANTED=') < own.indexOf('JS_ROOT='), 'the package manager runs on the version of the app');
assert.ok(buildDeployScript(spec({ nodeMajor: 22 })).includes('-lt 22 ]'));
for (const engine of ['docker', 'nixpacks']) assert.ok(!buildDeployScript(spec({ engine, nodeVersion: '24' })).includes('NODE_WANTED'), 'containers bring their own');

if (process.platform === 'linux') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-node-'));
  const at = (...p: string[]) => path.join(dir, ...p);
  const arch = process.arch === 'x64' ? 'linux-x64' : `linux-${process.arch}`;
  const put = (file: string, text: string, mode = 0o644) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text, { mode }); };
  /** A release whose node prints its version, and an npm next to it. */
  const publish = (v: string, o: { broken?: boolean; badSum?: boolean } = {}) => {
    const name = `node-v${v}-${arch}`;
    put(`build/${name}/bin/node`, o.broken ? '#!/bin/bash\necho "GLIBC_2.28 not found" >&2; exit 1\n' : `#!/bin/bash\necho v${v}\n`, 0o755);
    put(`build/${name}/bin/npm`, `#!/bin/bash\necho "npm of ${v}"\n`, 0o755);
    fs.mkdirSync(at('site', `v${v}`), { recursive: true });
    execFileSync('tar', ['-czf', at('site', `v${v}`, `${name}.tar.gz`), '-C', at('build'), name]);
    const sum = execFileSync('sha256sum', [at('site', `v${v}`, `${name}.tar.gz`)], { encoding: 'utf8' }).slice(0, 64);
    put(`site/v${v}/SHASUMS256.txt`, `${'0'.repeat(64)}  node-v${v}.tar.gz\n${o.badSum ? '1'.repeat(64) : sum}  ${name}.tar.gz\n`);
  };
  const line = (v: string, files = arch) => `v${v}\t2026-01-01\taix-ppc64,${files},src\t10\n`;
  put('site/index.tab', `version\tdate\tfiles\tnpm\n${line('23.0.0-alpha.1')}${line('22.9.0')}${line('22.10.0')}${line('22.11.0', 'osx-arm64-tar')}${line('20.2.0')}${line('19.0.0')}${line('18.0.0')}${line('2.20.0')}`);
  for (const v of ['22.9.0', '22.10.0', '20.2.0']) publish(v);
  publish('19.0.0', { badSum: true }); publish('18.0.0', { broken: true });
  put('bin/curl', `#!/bin/bash
echo "$*" >> ${at('curl.log')}
[ -z "$OFFLINE" ] || exit 6
out=/dev/stdout; [[ "$*" =~ \\ -o\\ ([^ ]+) ]] && out=\${BASH_REMATCH[1]}
cat "${at('site')}\${!##https://nodejs.org/dist}" > "$out"
`, 0o755);
  put('bin/node', '#!/bin/bash\necho v16.0.0\n', 0o755);
  const bash = (body: string, cwd: string, env: Record<string, string> = {}) => {
    const text = `set -eo pipefail\nrun_step() { set +e; bash -c "$1"; rc=$?; set -e; [ $rc -eq 0 ] || exit $rc; }\n${body}`.replaceAll('/opt/7server', at('opt')).replaceAll('/var/www', at('www'));
    try { return execFileSync('bash', ['-c', `{ ${text}\n} 2>&1`], { cwd, encoding: 'utf8', env: { ...process.env, PATH: `${at('bin')}:${process.env.PATH}`, ...env } }); }
    catch (e: any) { return `EXIT ${e.status}\n${e.stdout}`; }
  };
  const has = (out: string, ...texts: string[]) => { for (const t of texts) assert.ok(out.includes(t), `expected "${t}" in:\n${out}`); };
  const tools = at('opt/node');
  const installed = () => fs.readdirSync(tools).sort();
  /** The install step of an app; afterwards the version its start script would get. */
  const deploy = (app: string, nodeVersion: string, env = {}) => {
    fs.mkdirSync(at('www', app), { recursive: true });
    return bash(`rm -f .7server-path.sh\n${nodeSetup(spec({ nodeVersion }))}\nnode -v; npm`, at('www', app), env);
  };
  const runs = (app: string) => bash('[ ! -f .7server-path.sh ] || . ./.7server-path.sh; node -v', at('www', app)).trim();
  try {
    // The newest release for this kind of server: no alpha, and none that only exists for macOS.
    has(deploy('shop', '22'), 'Installing Node.js 22.10.0', 'This app uses Node.js 22.10.0', '\nv22.10.0\n', 'npm of 22.10.0');
    has(deploy('blog', '20'), 'v20.2.0');
    assert.deepEqual([runs('shop'), runs('blog')], ['v22.10.0', 'v20.2.0'], 'side by side');
    deploy('blog', '22.9');
    assert.deepEqual([runs('shop'), runs('blog')], ['v22.10.0', 'v22.9.0'], 'one app changes, the other does not');
    deploy('blog', '');
    assert.equal(runs('blog'), 'v16.0.0', "back to the server's");
    assert.deepEqual(installed(), ['node-v20.2.0', 'node-v22.10.0', 'node-v22.9.0']);

    // Installed before: an exact version needs no internet, and another one falls back on what is there.
    fs.rmSync(at('curl.log'));
    assert.ok(!deploy('shop', '22.10.0').includes('Installing') && !fs.existsSync(at('curl.log')));
    has(deploy('shop', '22', { OFFLINE: '1' }), 'nodejs.org cannot be reached. Using Node.js 22.10.0', '\nv22.10.0\n');
    has(deploy('shop', '20.3', { OFFLINE: '1' }), 'EXIT 1', 'nodejs.org cannot be reached from this server');

    // Nothing half installed stays behind.
    has(deploy('bad', '19'), 'EXIT 1', 'wrong checksum'); has(deploy('bad', '18'), 'EXIT 1', 'does not run on this server', 'GLIBC_2.28');
    has(deploy('bad', '21'), 'EXIT 1', `nodejs.org has no Node.js 21 for this server (${arch})`); has(deploy('bad', '22.11.0'), 'EXIT 1', 'nodejs.org has no Node.js 22.11.0');
    assert.deepEqual(installed(), ['node-v20.2.0', 'node-v22.10.0', 'node-v22.9.0']);

    // A pnpm that is too new for the app's version is not used. The package manager goes in front of Node.js.
    put('bin/pnpm', '#!/bin/bash\n[ "$(node -v)" = v16.0.0 ] && exit 1; echo 12.0.0\n', 0o755);
    put('bin/npm', '#!/bin/bash\nmkdir -p "$3/node_modules/.bin"\n', 0o755);
    has(bash(jsToolsSetup(spec({ installCmd: 'pnpm install' }), at('www/blog')), at('www/blog')), 'Installing pnpm 8...');
    deploy('blog', '20');
    assert.ok(!bash(`. ./.7server-path.sh\n${jsToolsSetup(spec({ installCmd: 'pnpm install' }), at('www/blog'))}`, at('www/blog')).includes('Installing'));

    // Versions nobody uses go away after a day, except when a saved copy or a running program still needs them.
    fs.rmSync(path.join(tools, 'pnpm-8'), { recursive: true });
    deploy('shop', '22.10.0');
    const old = new Date(Date.now() - 3 * 864e5);
    const prune = () => bash(`${pruneNodeVersions}\nprune_node_versions || true`, dir);
    assert.equal(prune(), '', 'used in the last day');
    for (const d of installed()) fs.utimesSync(path.join(tools, d), old, old);
    put('www/.7server-prev-blog/files/.7server-path.sh', `export PATH=${tools}/node-v22.9.0/bin:$PATH\n`);
    assert.equal(prune(), ''); // shop, blog and the saved copy use all three
    fs.rmSync(at('www/.7server-prev-blog'), { recursive: true }); fs.rmSync(at('www/blog'), { recursive: true });
    has(prune(), 'Removed node-v20.2.0', 'Removed node-v22.9.0');
    assert.deepEqual(installed(), ['node-v22.10.0']);
    fs.rmSync(tools, { recursive: true });
    assert.equal(prune(), '', 'no folder at all');

    // engines.node, compared by the semver of a real npm.
    const real = path.dirname(process.execPath);
    const check = (engines: string, nodeVersion = '') => { put('www/shop/package.json', engines); return bash(nodeRangeCheck(spec({ nodeVersion })), at('www/shop'), { PATH: `${real}:${process.env.PATH}` }); };
    if (check('{"engines":{"node":"<4"}}') !== '') {
      has(check('{"engines":{"node":"<4"}}'), 'Warning: package.json asks for Node.js <4, but this app uses', 'Choose a version in the settings of this app');
      assert.ok(!check('{"engines":{"node":"<4"}}', '20').includes('Choose a version'));
    } else assert.fail('npm has no semver here');
    for (const fine of ['{"engines":{"node":">=4"}}', '{}', 'not json']) assert.equal(check(fine), '', fine);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
console.log('node version ok');
