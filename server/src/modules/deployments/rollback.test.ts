// Runs the real deploy script against a temporary folder, a local git repo and fake pm2/docker/nginx/curl commands.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { buildDeployScript, buildRestartScript, parseDeploySpec } from './deploy.js';

if (process.platform !== 'linux') {
  console.log('rollback skipped (needs Linux)');
  process.exit(0);
}

const PORT = 39471;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-rollback-'));
const at = (...p: string[]) => path.join(tmp, ...p);
const read = (...p: string[]) => fs.readFileSync(at(...p), 'utf8');
for (const d of ['www', 'cron.d', 'nginx/sites-available', 'nginx/sites-enabled', 'bin', 'repo']) fs.mkdirSync(at(d), { recursive: true });
const bin = (name: string, body: string) => fs.writeFileSync(at('bin', name), body, { mode: 0o755 });

// Never reach the real machine: everything that touches the system is replaced.
for (const c of ['certbot', 'cloudflared', 'systemctl', 'ufw', 'nginx', 'swapon', 'dmesg', 'nsenter', 'sudo', 'chown', 'cron', 'logger']) bin(c, '#!/bin/bash\nexit 0\n');
bin('free', '#!/bin/bash\necho "Mem: 8000 1 1 1 1 8000"; echo "Swap: 2000 0 2000"\n');
// The app only listens on localhost: Nginx bridges the public address to it, and holds the port until its site is gone.
bin('hostname', '#!/bin/bash\necho 192.0.2.1\n');
bin('ss', `#!/usr/bin/env node
const fs = require('fs'); const s = JSON.parse(fs.readFileSync('${at('state.json')}'));
const out = s.pm2.shop ? ['127.0.0.1:${PORT} node'] : [];
try { if (/listen 192/.test(fs.readFileSync('${at('nginx/sites-enabled/7server-shop')}', 'utf8'))) out.push('192.0.2.1:${PORT} nginx'); } catch {}
try { out.push('0.0.0.0:' + fs.readFileSync('${at('taken')}', 'utf8') + ' other'); } catch {}
try { if (/listen ${PORT};/.test(fs.readFileSync('${at('nginx/sites-enabled/7server-shop')}', 'utf8'))) out.push('0.0.0.0:${PORT} nginx'); } catch {}
for (const o of out) console.log('LISTEN 0 1 ' + o.replace(' ', ' 0.0.0.0:* '));
`);
bin('sleep', '#!/bin/bash\n[ "$1" -ge 30 ] && exec /bin/sleep "$1"\nexit 0\n');
// The app's answer depends on the app.txt of the commit it was built from: "broken" and workers answer nothing,
// "http500" only errors, "warming" answers 503 to the first 8 requests.
bin('curl', `#!/usr/bin/env node
const fs = require('fs'); const s = JSON.parse(fs.readFileSync('${at('state.json')}'));
const app = [...Object.values(s.pm2), ...Object.values(s.containers)].find((x) => x.running && !['broken', 'worker', 'crashloop'].includes(x.version));
let code = app || fs.existsSync('${at('static')}') ? 200 : 0; const url = process.argv.at(-1);
if (fs.existsSync('${at('noanswer')}') && !app) code = 0;
if (app?.version === 'http500') code = 500;
if (app?.version === 'warming') { s.hits = (s.hits || 0) + 1; fs.writeFileSync('${at('state.json')}', JSON.stringify(s)); if (s.hits <= 8) code = 503; }
if (code === 200 && url.endsWith('/missing')) code = 404;
process.stdout.write(process.argv.includes('-w') ? String(code).padStart(3, '0') : '@@STAGE done\\nboom at db.js:12');
`);
// Workers are stopped at the same time; without the lock the calls would overwrite each other's state.
bin('pm2', `#!/bin/bash\nexec flock ${at('pm2.lock')} ${at('bin/fake-pm2')} "$@"\n`);
bin('fake-pm2', `#!/usr/bin/env node
const fs = require('fs'); const F = '${at('state.json')}'; const s = JSON.parse(fs.readFileSync(F)); const a = process.argv.slice(2);
const opt = (k) => a[a.indexOf(k) + 1];
if (a[0] !== 'jlist') s.log.push('pm2 ' + a.slice(0, 2).join(' '));
if (a[0] === 'jlist') { console.log('[PM2] Spawning daemon'); console.log(JSON.stringify(Object.entries(s.pm2).map(([name, p]) => ({ name, pm2_env: { pm_cwd: p.cwd, pm_exec_path: p.script, exec_interpreter: 'bash', status: 'online', restart_time: p.version === 'crashloop' ? 4 : 0, args: [] } })))); }
if (a[0] === 'delete') delete s.pm2[a[1]];
if (a[0] === 'restart') { if (!s.pm2[a[1]]) process.exit(1); s.pm2[a[1]].version = fs.readFileSync(s.pm2[a[1]].cwd + '/dist/app.txt', 'utf8').trim(); }
if (a[0] === 'start') { const cwd = opt('--cwd'); s.pm2[opt('--name')] = { cwd, script: require('path').resolve(cwd, a[1]), running: true, version: fs.readFileSync(cwd + '/dist/app.txt', 'utf8').trim() }; }
fs.writeFileSync(F, JSON.stringify(s));
`);
bin('docker', `#!/usr/bin/env node
const fs = require('fs'); const F = '${at('state.json')}'; const s = JSON.parse(fs.readFileSync(F)); const a = process.argv.slice(2);
const save = () => fs.writeFileSync(F, JSON.stringify(s)); const fail = (m) => { save(); console.error(m); process.exit(1); };
const C = s.containers; const src = () => fs.readFileSync('app.txt', 'utf8').trim();
// Like Docker's containerd store: an image is gone once no name points at it.
const idOf = (v) => 'sha256:' + Buffer.from(v).toString('hex').padStart(64, '0');
const versionOf = (id) => Buffer.from(id.slice(7), 'hex').toString().replaceAll(String.fromCharCode(0), '');
const known = (ref) => s.images[ref] || Object.values(s.images).find((i) => i === ref);
const build = (tag) => { const v = src(); if (v === 'nobuild') fail('build failed'); s.images[tag] = idOf(v); };
const run = (name, tag, labels) => { if (!s.images[tag]) fail('No such image: ' + tag); C[name] = { image: s.images[tag], tag, version: versionOf(s.images[tag]), running: s.images[tag] !== idOf('broken'), labels }; };
if (!['inspect', 'ps', 'image', 'images', 'container', 'logs', 'rmi'].includes(a[0]) && !(a[0] === 'rm' && !a.some((n) => C[n]))) s.log.push('docker ' + a.join(' '));
if (a[0] === 'container' || a[0] === 'inspect') {
  const c = C[a.at(-1)]; if (!c) fail('No such container');
  const f = a.includes('-f') ? a[a.indexOf('-f') + 1] : '';
  if (f === '{{.Image}}') console.log(c.image);
  else if (f.includes('working_dir')) console.log([...['project', 'project.working_dir', 'service', 'project.config_files', 'project.environment_file'].map((k) => c.labels?.[k] || ''), c.image, c.tag].join('|'));
  else if (f === '{{.State.Status}}|{{.State.ExitCode}}|') console.log(c.running ? 'running|0|' : 'restarting|1|');
  else if (f === '{{.State.Status}}') console.log(c.running ? 'running' : 'exited');
  else if (f === '{{.State.Status}} {{.RestartCount}}') console.log((c.running ? 'running' : 'exited') + ' 0');
  else if (f.includes('State.Status}}|')) console.log((c.running ? 'running|0' : 'exited|1') + '|0|false');
} else if (a[0] === 'ps') {
  const f = a.includes('--filter') ? a[a.indexOf('--filter') + 1] : '';
  for (const [n, c] of Object.entries(C)) {
    if (!a.includes('-a') && !a.includes('-aq') && !c.running) continue;
    if (f.startsWith('name=') && !new RegExp(f.slice(5).replace('^/', '^')).test(n)) continue;
    if (f.startsWith('label=') && !(f.split('=').length === 2 ? c.labels : c.labels?.project === f.split('=')[2])) continue;
    console.log(n);
  }
} else if (a[0] === 'build') build(a[a.indexOf('-t') + 1]);
else if (a[0] === 'run' && a.includes('--rm')) { if (a.at(-1).includes('fail')) fail('migration failed'); }
else if (a[0] === 'exec') { if (!C[a[1]]?.running) fail('not running'); }
else if (a[0] === 'run') run(a[a.indexOf('--name') + 1], a.findLast((x) => x === '7server-shop'));
else if (a[0] === 'stop') { for (const n of a.slice(1)) if (C[n]) C[n].running = false; }
else if (a[0] === 'start') { if (!C[a[1]]) fail('No such container'); C[a[1]].running = true; }
else if (a[0] === 'rename') { if (!C[a[1]] || C[a[2]]) fail('rename conflict'); C[a[2]] = C[a[1]]; delete C[a[1]]; }
else if (a[0] === 'rm') { for (const n of a.slice(1)) delete C[n]; }
else if (a[0] === 'tag') { const i = known(a[1]); if (!i) fail('No such image'); s.images[a[2]] = i; }
else if (a[0] === 'images') a.includes('dangling=true') || console.log(Object.keys(s.images).join(' ').replaceAll(' ', String.fromCharCode(10)));
else if (a[0] === 'rmi') { for (const n of a.slice(1)) delete s.images[n]; }
else if (a[0] === 'compose') {
  const p = a.includes('-p') ? a[a.indexOf('-p') + 1] : 'default'; const file = a[a.indexOf('-f') + 1]; const n = p + '-web-1'; const tag = p + '-web';
  if (a.includes('build')) build(tag);
  if (a.includes('down')) delete C[n];
  if (a.includes('up')) {
    if (!a.includes('--no-build')) build(tag);
    run(n, tag, { project: p, 'project.working_dir': process.cwd(), service: 'web', 'project.config_files': require('path').resolve(file) });
    if (src() === 'broken') fail('up failed');
  }
}
save();
`);

const git = (...a: string[]) => execFileSync('git', ['-C', at('repo'), '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
git('init', '-q', '-b', 'main');
const commit = (version: string, files: Record<string, string> = {}) => {
  for (const [f, c] of Object.entries({ 'app.txt': version, '.gitignore': 'dist\nnode_modules\n.env\n', ...files })) fs.writeFileSync(at('repo', f), c);
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', version);
  return git('rev-parse', 'HEAD');
};
const env = {
  ...process.env, PATH: `${at('bin')}:${process.env.PATH}`, SUDO_USER: '',
  GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.file://${at('repo')}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/acme/web.git'
};
const imageId = (v: string) => 'sha256:' + Buffer.from(v).toString('hex').padStart(64, '0');
const state = () => JSON.parse(read('state.json'));
const reset = () => {
  fs.rmSync(at('www'), { recursive: true, force: true });
  fs.mkdirSync(at('www'));
  for (const d of ['sites-available', 'sites-enabled']) for (const f of fs.readdirSync(at('nginx', d))) fs.rmSync(at('nginx', d, f));
  fs.writeFileSync(at('state.json'), JSON.stringify({ pm2: {}, containers: {}, images: {}, log: [] }));
};
const clearLog = () => fs.writeFileSync(at('state.json'), JSON.stringify({ ...state(), log: [] }));
const scriptFor = (over: object = {}) => {
  const s = buildDeployScript(parseDeploySpec({
    appName: 'shop', repo: 'acme/web', branch: 'main', port: PORT, domain: 'shop.example.com', engine: 'native_node', startCmd: 'node server.js',
    installCmd: 'rm -rf node_modules; mkdir node_modules; cp app.txt node_modules/dep.txt',
    buildCmd: 'rm -rf dist; mkdir dist; cp app.txt dist/app.txt; ! grep -q nobuild app.txt', ...over
  })).replaceAll('/var/www', at('www')).replaceAll('/etc/nginx', at('nginx')).replaceAll('/etc/cron.d', at('cron.d'));
  fs.writeFileSync(at('deploy.sh'), s);
  return at('deploy.sh');
};
const deploy = (over: object = {}) => {
  const file = scriptFor(over);
  try { return { ok: true, out: execFileSync('bash', ['-c', `bash ${file} 2>&1`], { env, encoding: 'utf8' }) }; }
  catch (e: any) { return { ok: false, out: String(e.stdout) }; }
};
const envVar = (v: string) => ({ env: [{ key: 'MODE', value: v }] });
const site = () => read('nginx/sites-available/7server-shop');
const leftovers = () => fs.readdirSync(at('www')).filter((f) => f !== 'shop');
const assertFiles = (sha: string, version: string, mode: string, out: string) => {
  assert.equal(execFileSync('git', ['-C', at('www/shop'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), sha, out);
  assert.equal(read('www/shop/dist/app.txt'), version, 'build output');
  assert.equal(read('www/shop/node_modules/dep.txt'), version, 'dependencies');
  assert.match(read('www/shop/.env'), new RegExp(`^MODE=${mode}$`, 'm'));
  assert.deepEqual(leftovers(), [], 'saved copy removed');
};

try {
  // --- Commits outside the shallow clone ---
  const liveVersion = () => state().pm2.shop?.version;
  const old = commit('v1');
  commit('v2');
  const tip = commit('v3');
  let g: ReturnType<typeof deploy>;
  // Deployed again after a removal: the old history still lists v1, the new clone only holds v3.
  reset();
  assert.ok((g = deploy()).ok && g.out.includes(`Commit: ${tip}`), g.out);
  assert.ok((g = deploy({ commitSha: old })).ok && g.out.includes(`Commit: ${old}`), g.out);
  assert.equal(liveVersion(), 'v1');
  assert.equal(execFileSync('git', ['-C', at('www/shop'), 'rev-list', '--all', '--count', 'HEAD'], { encoding: 'utf8' }).trim(), '2', 'only the needed commits are fetched');
  assert.ok((g = deploy()).ok && liveVersion() === 'v3', g.out);
  // Records from before the full SHA was stored.
  reset();
  assert.ok(deploy().ok);
  assert.ok((g = deploy({ commitSha: old.slice(0, 7) })).ok && liveVersion() === 'v1', g.out);
  assert.ok((g = deploy({ commitSha: tip.slice(0, 7) })).ok && liveVersion() === 'v3', g.out);
  // The watched branch was switched: the pushed commit is on a branch the clone does not know.
  reset();
  assert.ok(deploy().ok);
  git('checkout', '-q', '-b', 'next');
  const pushed = commit('v4');
  git('checkout', '-q', 'main');
  assert.ok((g = deploy({ branch: 'next', commitSha: pushed })).ok && liveVersion() === 'v4', g.out);
  // Gone from the remote: a clear message, and the live version stays.
  for (const gone of ['f'.repeat(40), 'fffffff']) {
    g = deploy({ commitSha: gone });
    assert.ok(!g.ok && g.out.includes('could not be fetched from acme/web') && g.out.includes('keeps running'), g.out);
    assert.equal(liveVersion(), 'v4');
  }
  // Also as the very first deploy.
  reset();
  assert.ok(!deploy({ commitSha: 'f'.repeat(40) }).ok);
  assert.deepEqual(fs.readdirSync(at('www')), []);
  assert.ok((g = deploy({ commitSha: old })).ok && liveVersion() === 'v1', g.out);
  console.log('commit checkout ok');

  // --- Env values reach the app unchanged ---
  {
    const values: Record<string, string> = {
      DB_URL: 'postgres://u:p@h/db?a=1&b=2', PASS: 'pa$word1', SEMI: 'a;b', PAREN: 'x(y)', QUOTES: `it's "a" \`id\` \\n \${HOME}\\`,
      KEY: '-----BEGIN KEY-----\nab+/=\n$x "q" \\\n-----END KEY-----\n', LAST: 'hello world', val: '1', key: '2', s: '3'
    };
    const env2 = Object.entries(values).map(([key, value]) => ({ key, value }));
    const example = 'LAST=example\nONLY_EXAMPLE="two\nlines"\nAPP_REF="${LAST}!"\n';
    commit('env', { '.env.example': example, 'print.js': 'console.log(JSON.stringify(process.env))' });
    reset();
    assert.ok((g = deploy({ env: env2, startCmd: 'node print.js' })).ok, g.out);
    const got = JSON.parse(execFileSync('bash', ['.7server-start.sh'], { cwd: at('www/shop'), env: { PATH: process.env.PATH, HOME: '/h' }, encoding: 'utf8' }));
    for (const [k, v] of Object.entries({ ...values, ONLY_EXAMPLE: 'two\nlines', APP_REF: 'hello world!' })) assert.equal(got[k], v, k);
    // An .env edited by hand into something unreadable must not start the app half configured.
    fs.appendFileSync(at('www/shop/.env'), 'BAD="open\n');
    assert.throws(() => execFileSync('bash', ['.7server-start.sh'], { cwd: at('www/shop'), stdio: 'pipe' }), (e: any) => /quote of BAD is not closed/.test(String(e.stdout)));
    reset();
    commit('env', { Dockerfile: 'FROM scratch\n' });
    assert.ok((g = deploy({ engine: 'docker', env: env2 })).ok, g.out);
    const run = state().log.find((l: string) => l.startsWith('docker run -d'));
    for (const [k, v] of Object.entries(values)) assert.ok(run.includes(` -e ${k}=${v} -e `), k);
    git('rm', '-q', 'Dockerfile', '.env.example', 'print.js');
    console.log('env values ok');
  }

  // --- PM2 ---
  reset();
  commit('broken');
  let r = deploy(envVar('one'));
  assert.ok(!r.ok && r.out.includes('Nothing is answering'), r.out);
  assert.deepEqual(state().pm2, {}, 'a failed first deploy is removed');
  assert.deepEqual(fs.readdirSync(at('nginx/sites-enabled')), [], 'and so is its Nginx site');
  assert.ok(!r.out.includes('Restoring'), r.out);

  const v1 = commit('v1');
  r = deploy(envVar('one'));
  assert.ok(r.ok, r.out);
  assert.equal(state().pm2.shop.version, 'v1');
  assert.deepEqual(leftovers(), []);
  // A manual Nginx edit must survive a failed deploy, and so must user data.
  fs.appendFileSync(at('nginx/sites-available/7server-shop'), '# edited by hand\n');
  const nginxV1 = site();
  fs.mkdirSync(at('www/shop/uploads'));
  fs.writeFileSync(at('www/shop/uploads/photo'), 'mine');

  commit('nobuild');
  clearLog();
  r = deploy(envVar('two'));
  assert.ok(!r.ok && r.out.includes('keeps running'), r.out);
  assert.deepEqual(state().log, [], 'a failed build never touches the process');
  assertFiles(v1, 'v1', 'one', r.out);
  assert.equal(site(), nginxV1);

  commit('broken');
  r = deploy(envVar('three'));
  assert.ok(!r.ok && r.out.includes('is running again'), r.out);
  assert.equal(state().pm2.shop.version, 'v1');
  assertFiles(v1, 'v1', 'one', r.out);
  assert.equal(site(), nginxV1);

  // An app that only answers errors is not live, however often it is asked.
  commit('http500');
  r = deploy(envVar('three'));
  assert.ok(!r.ok && r.out.includes('answers HTTP 500, expected 2xx,3xx,4xx') && r.out.includes('is running again'), r.out);
  assert.match(r.out, /^  boom at db\.js:12$/m, 'response excerpt');
  assert.ok(!/^@@STAGE done/m.test(r.out), 'a response cannot fake a stage');
  assert.equal(state().pm2.shop.version, 'v1');
  assertFiles(v1, 'v1', 'one', r.out);

  // Cancelled in the middle of the build.
  const file = scriptFor({ ...envVar('four'), buildCmd: `rm -rf dist; touch ${at('building')}; /bin/sleep 20` });
  clearLog();
  const child = spawn('bash', [file], { env });
  while (!fs.existsSync(at('building'))) await new Promise((ok) => setTimeout(ok, 50));
  child.stdout.destroy(); // a closed browser tab closes the output first
  child.stderr.destroy();
  execFileSync('bash', ['-c', `pkill -TERM -P ${child.pid}; kill -TERM ${child.pid}`]);
  await new Promise((ok) => child.on('exit', ok));
  assert.deepEqual(state().log, []);
  assertFiles(v1, 'v1', 'one', 'cancelled');
  assert.equal(read('www/shop/uploads/photo'), 'mine');

  // Killed outright after the old process was replaced: the next failing deploy still goes back to v1.
  commit('v4');
  const killed = spawn('bash', [scriptFor({ ...envVar('killed'), postDeployCmd: `touch ${at('swapped')}; exec /bin/sleep 5` })], { env, stdio: 'ignore' });
  while (!fs.existsSync(at('swapped'))) await new Promise((ok) => setTimeout(ok, 50));
  killed.kill('SIGKILL');
  await new Promise((ok) => killed.on('exit', ok));
  assert.equal(state().pm2.shop.version, 'v4');
  commit('nobuild');
  r = deploy(envVar('five'));
  assert.ok(!r.ok && r.out.includes('is running again'), r.out);
  assert.equal(state().pm2.shop.version, 'v1');
  assertFiles(v1, 'v1', 'one', r.out);

  // A script that is still busy on the server (cancelled, timed out) makes the next one wait.
  commit('v4');
  const order = at('order');
  const slow = scriptFor({ ...envVar('slow'), postDeployCmd: `echo in >> ${order}; /bin/sleep 1; echo out >> ${order}` });
  const both = await Promise.all([0, 1].map(() => new Promise((ok) => spawn('bash', [slow], { env, stdio: 'ignore' }).on('exit', ok))));
  assert.deepEqual(both, [0, 0]);
  assert.equal(fs.readFileSync(order, 'utf8'), 'in\nout\nin\nout\n');

  const v5 = commit('v5');
  r = deploy(envVar('five'));
  assert.ok(r.ok, r.out);
  assert.equal(state().pm2.shop.version, 'v5');
  assertFiles(v5, 'v5', 'five', r.out);

  // 503 while warming up is fine within the startup timeout, and a failure beyond it.
  commit('warming');
  r = deploy({ ...envVar('five'), startupTimeout: 10 });
  assert.ok(!r.ok && r.out.includes('answers HTTP 503'), r.out);
  assert.equal(state().pm2.shop.version, 'v5');
  clearLog();
  fs.writeFileSync(at('state.json'), JSON.stringify({ ...state(), hits: 0 }));
  assert.ok((r = deploy(envVar('five'))).ok, r.out);
  // 404 is an answer on "/", but not on a path someone typed, unless they expect it.
  commit('v6');
  r = deploy({ healthCheckPath: '/missing' });
  assert.ok(!r.ok && r.out.includes('answers HTTP 404, expected 2xx,3xx'), r.out);
  assert.ok((r = deploy({ healthCheckPath: '/missing', healthCheckStatus: '404' })).ok, r.out);
  // Workers open no port: they only have to keep running.
  commit('worker');
  assert.ok(!(r = deploy()).ok, r.out);
  assert.ok((r = deploy({ healthCheck: 'none' })).ok && r.out.includes('shop is running'), r.out);
  commit('crashloop');
  r = deploy({ healthCheck: 'none' });
  assert.ok(!r.ok && r.out.includes('online 4') && r.out.includes('is running again'), r.out);
  assert.equal(state().pm2.shop.version, 'worker');

  // Without a domain the app gets a bridge on its own port, which must not block the next deploy.
  reset();
  const b1 = commit('v1');
  const local = { ...envVar('local'), domain: '' };
  assert.ok((r = deploy(local)).ok, r.out);
  assert.match(site(), /listen 192\.0\.2\.1/);
  const bridge = site();
  commit('nobuild');
  assert.ok(!(r = deploy(local)).ok && site() === bridge, r.out);
  commit('broken');
  r = deploy(local);
  assert.ok(!r.ok && r.out.includes('Nothing is answering') && r.out.includes('is running again'), r.out);
  assertFiles(b1, 'v1', 'local', r.out);
  assert.equal(site(), bridge);
  commit('v2');
  assert.ok((r = deploy(local)).ok, r.out);
  assert.equal(site(), bridge);
  console.log('rollback pm2 ok');

  // --- Settings changed between deploys ---
  // Another port: the bridge on the old one goes, and comes back when the deploy fails.
  const moved = { ...local, port: PORT + 1 };
  commit('broken');
  assert.ok(!(r = deploy(moved)).ok && r.out.includes('is running again'), r.out);
  assert.equal(site(), bridge);
  commit('v3');
  r = deploy({ ...moved, healthCheck: 'none' });
  assert.ok(r.ok && !fs.existsSync(at('nginx/sites-available/7server-shop')), r.out);

  // The start command was cleared: Nginx takes over the port of the old process, which is back when the new site fails.
  const web = { ...local, engine: 'static', startCmd: '', outputDir: 'www/site', buildCmd: 'rm -rf www; mkdir -p www/site; cp app.txt www/site/index.html; mkdir -p dist; cp app.txt dist/app.txt' };
  reset();
  commit('v1');
  assert.ok((r = deploy(local)).ok, r.out);
  r = deploy({ ...web, outputDir: 'www/typo' });
  assert.ok(!r.ok && r.out.includes('www/typo does not exist after the build') && /^  www\/site$/m.test(r.out) && r.out.includes('was not stopped'), r.out);
  assert.equal(liveVersion(), 'v1');
  r = deploy({ ...web, buildCmd: `${web.buildCmd}; touch ${at('noanswer')}` });
  assert.ok(!r.ok && r.out.includes('stopping its old process') && r.out.includes('is running again'), r.out);
  assert.equal(liveVersion(), 'v1');
  assert.match(site(), /listen 192\.0\.2\.1/);
  fs.rmSync(at('noanswer'));
  clearLog();
  fs.writeFileSync(at('static'), '');
  r = deploy(web);
  assert.ok(r.ok, r.out);
  assert.deepEqual(state().pm2, {});
  assert.ok(state().log.includes('pm2 save --force'), 'not started again after a reboot');
  assert.ok(site().includes(`root ${at('www/shop/www/site')};`), site());
  // A failed build must not leave its half-finished output behind.
  r = deploy({ ...web, buildCmd: 'echo half > www/site/index.html; exit 37' });
  assert.ok(!r.ok && read('www/shop/www/site/index.html') === 'v1', r.out);
  assert.ok(r.out.includes('DEPLOYMENT FAILED (exit code 37)'), 'the exit code of the failed step');
  // The port of another app is refused before anything is stopped, instead of finding that app healthy.
  fs.writeFileSync(at('taken'), String(PORT + 2));
  const before = site();
  r = deploy({ ...web, port: PORT + 2 });
  assert.ok(!r.ok && r.out.includes(`Port ${PORT + 2} is already used by another app`), r.out);
  assert.equal(site(), before);
  fs.rmSync(at('taken'));
  // And back to a process.
  fs.rmSync(at('static'));
  assert.ok((r = deploy(local)).ok && liveVersion() === 'v1', r.out);
  assert.match(site(), /listen 192\.0\.2\.1/);
  console.log('changed settings ok');

  // --- Restart ---
  const restart = (over: object = {}) => {
    const s = buildRestartScript(parseDeploySpec({ appName: 'shop', repo: 'acme/web', branch: 'main', port: PORT, startCmd: 'node server.js', ...over }));
    fs.writeFileSync(at('restart.sh'), s.replaceAll('/var/www', at('www')).replaceAll('/etc/nginx', at('nginx')));
    try { return { ok: true, out: execFileSync('bash', ['-c', `bash ${at('restart.sh')} 2>&1`], { env, encoding: 'utf8' }) }; }
    catch (e: any) { return { ok: false, out: String(e.stdout) }; }
  };
  clearLog();
  r = restart();
  assert.ok(r.ok && r.out.includes('-> HTTP 200') && r.out.includes('runs with the new .env'), r.out);
  assert.deepEqual(state().log, ['pm2 restart shop', 'pm2 reset shop']);
  assert.ok((r = restart({ healthCheck: 'none' })).ok, r.out);
  fs.writeFileSync(at('www/shop/dist/app.txt'), 'broken');
  r = restart({ startupTimeout: 10 });
  assert.ok(!r.ok && r.out.includes('Nothing is answering'), r.out);
  fs.writeFileSync(at('www/shop/dist/app.txt'), 'v1');
  // An unreadable .env and a running deploy leave the process alone.
  clearLog();
  fs.appendFileSync(at('www/shop/.env'), 'BAD="open\n');
  r = restart();
  assert.ok(!r.ok && r.out.includes('quote of BAD is not closed') && r.out.includes('was not restarted'), r.out);
  const holder = spawn('bash', ['-c', '/bin/sleep 30; :']);
  fs.writeFileSync(at('www/.7server-lock-shop'), String(holder.pid));
  r = restart();
  holder.kill();
  assert.ok(!r.ok && r.out.includes('A deploy of shop is running'), r.out);
  assert.deepEqual(state().log, []);
  fs.rmSync(at('www/.7server-lock-shop'));
  reset();
  fs.mkdirSync(at('www/shop'));
  assert.ok(!(r = restart()).ok && r.out.includes('no process named shop'), r.out);
  console.log('restart ok');

  // --- Workers, pre-release command and scheduled jobs ---
  {
    const cron = () => (fs.existsSync(at('cron.d/7server-shop')) ? read('cron.d/7server-shop') : '');
    const w = (command: string, instances = 1, name = 'queue') => ({ name, command, instances });
    const names = () => Object.keys(state().pm2).sort();
    reset();
    commit('v1');
    const full = { processes: [w('node worker.js', 2)], preDeployCmd: 'echo "migrating $MODE $(cat dist/app.txt)"', jobs: [{ name: 'tidy', schedule: '*/5 * * * *', command: 'echo "tidy $MODE"' }], ...envVar('one') };
    r = deploy(full);
    assert.ok(r.ok && r.out.includes('migrating one v1') && r.out.includes('Workers running: queue-1, queue-2'), r.out);
    assert.deepEqual(names(), ['shop', 'shop.queue-1', 'shop.queue-2']);
    assert.match(cron(), /^\*\/5 \* \* \* \* \S+ cd \S+\/www\/shop && bash \.\/\.7server-job-tidy\.sh 2>&1 \| logger -t 7server-shop\.tidy$/m);
    assert.deepEqual(fs.readdirSync(at('cron.d')), ['7server-shop']);
    assert.equal(execFileSync('bash', ['.7server-job-tidy.sh'], { cwd: at('www/shop'), env, encoding: 'utf8' }), 'tidy one\n');

    // A failed migration: nothing was stopped, and the old files are back.
    const cronBefore = cron();
    commit('v2');
    clearLog();
    r = deploy({ ...full, preDeployCmd: 'echo migrating; exit 3', jobs: [], ...envVar('two') });
    assert.ok(!r.ok && r.out.includes('keeps running'), r.out);
    assert.deepEqual(state().log, []);
    assert.equal(cron(), cronBefore);
    assert.match(read('www/shop/.env'), /^MODE=one$/m);

    // The new version breaks after the swap: app and workers of the old one run again, the new worker is gone.
    commit('broken');
    r = deploy({ ...full, processes: [w('node other.js', 1, 'mail')], jobs: [] });
    assert.ok(!r.ok && r.out.includes('is running again'), r.out);
    assert.deepEqual(names(), ['shop', 'shop.queue-1', 'shop.queue-2']);
    assert.ok(Object.values<any>(state().pm2).every((p) => p.version === 'v1'), JSON.stringify(state().pm2));
    assert.ok(read('www/shop/.7server-worker-queue.sh').includes('node worker.js') && !fs.existsSync(at('www/shop/.7server-worker-mail.sh')));
    assert.equal(cron(), cronBefore);

    // Restarting the app for a new .env also restarts its workers.
    clearLog();
    assert.ok((r = restart(full)).ok, r.out);
    assert.deepEqual(state().log.filter((l: string) => l.startsWith('pm2 restart')), ['pm2 restart shop', 'pm2 restart shop.queue-1', 'pm2 restart shop.queue-2']);

    // Workers are replaced on every deploy, and go when they are removed from the settings.
    commit('v3');
    assert.ok((r = deploy({ processes: [w('node worker.js')] })).ok, r.out);
    assert.deepEqual(Object.entries<any>(state().pm2).map(([n, p]) => [n, p.version]), [['shop', 'v3'], ['shop.queue-1', 'v3']]);
    assert.equal(cron(), '', 'jobs removed from the settings are removed from cron');
    assert.ok((r = deploy()).ok, r.out);
    assert.deepEqual(names(), ['shop']);

    // A process of somebody else whose name looks like one of our workers is left alone.
    const other = { cwd: '/srv/else', script: '/srv/else/x.sh', running: true, version: 'x' };
    fs.writeFileSync(at('state.json'), JSON.stringify({ ...state(), pm2: { ...state().pm2, 'shop.other-1': other } }));
    assert.ok((r = deploy()).ok, r.out);
    assert.deepEqual(state().pm2['shop.other-1'], other);

    // A worker that crashes fails the deploy, also of a site that Nginx serves.
    reset();
    fs.writeFileSync(at('static'), '');
    const phpSite = { engine: 'native_php', startCmd: '', buildCmd: 'mkdir -p dist; cp app.txt dist/app.txt; echo hi > dist/index.html', processes: [w('php artisan queue:work')] };
    commit('v4');
    assert.ok((r = deploy(phpSite)).ok, r.out);
    assert.deepEqual(names(), ['shop.queue-1']);
    commit('crashloop');
    r = deploy(phpSite);
    assert.ok(!r.ok && r.out.includes('a worker stopped or keeps restarting: shop.queue-1') && r.out.includes('is running again'), r.out);
    assert.equal(state().pm2['shop.queue-1'].version, 'v4');
    commit('v5');
    assert.ok((r = deploy({ ...phpSite, processes: [] })).ok, r.out);
    assert.deepEqual(names(), []);
    fs.rmSync(at('static'));
    assert.deepEqual(leftovers(), []);
    console.log('workers and jobs ok');

    // The same for a container.
    const inDocker = { engine: 'docker', installCmd: '', buildCmd: '', startCmd: '', processes: [w('node worker.js', 2)] };
    const boxes = () => Object.entries<any>(state().containers).map(([n, c]) => [n, c.version, c.running]).sort();
    reset();
    commit('v1', { Dockerfile: 'FROM scratch\nCOPY . .\n' });
    r = deploy({ ...inDocker, preDeployCmd: 'migrate', postDeployCmd: 'warm-cache', jobs: [{ name: 'tidy', schedule: '@daily', command: 'tidy "a b"' }] });
    assert.ok(r.ok, r.out);
    const one = [['7server-shop', 'v1', true], ['7server-shop.queue-1', 'v1', true], ['7server-shop.queue-2', 'v1', true]];
    assert.deepEqual(boxes(), one);
    const steps = state().log.map((l: string) => /--rm|exec|run -d --name \S+/.exec(l)?.[0]).filter(Boolean);
    assert.deepEqual(steps, ['--rm', 'run -d --name 7server-shop', 'run -d --name 7server-shop.queue-1', 'run -d --name 7server-shop.queue-2', 'exec'], 'migrate before the start, then the app, its workers and the post-deploy command');
    assert.match(cron(), /^@daily root cd /m);
    assert.match(read('www/shop/.7server-job-tidy.sh'), /^exec docker exec "\$c" sh -c tidy\\ \\"a\\ b\\"/m);
    commit('v2');
    clearLog();
    assert.ok(!(r = deploy({ ...inDocker, preDeployCmd: 'fail' })).ok && r.out.includes('keeps running'), r.out);
    assert.deepEqual(boxes(), one);
    assert.ok(!state().log.some((l: string) => /^docker (stop|rename)/.test(l)), `${state().log}`);
    commit('broken');
    assert.ok(!(r = deploy(inDocker)).ok && r.out.includes('is running again'), r.out);
    assert.deepEqual(boxes(), one);
    commit('v3');
    assert.ok((r = deploy({ ...inDocker, processes: [w('node mail.js', 1, 'mail')] })).ok, r.out);
    assert.deepEqual(boxes(), [['7server-shop', 'v3', true], ['7server-shop.mail-1', 'v3', true]]);
    console.log('container workers ok');
  }

  // --- One container ---
  const dockerfile = { Dockerfile: 'FROM scratch\nCOPY . .\n' };
  const docker = { engine: 'docker', installCmd: '', buildCmd: '', startCmd: '' };
  reset();
  commit('http500', dockerfile);
  r = deploy(docker);
  assert.ok(!r.ok && r.out.includes('answers HTTP 500'), r.out);
  commit('broken');
  assert.ok(!(r = deploy({ ...docker, healthCheck: 'none' })).ok && r.out.includes('stopped or keep restarting'), r.out);
  commit('worker');
  assert.ok((r = deploy({ ...docker, healthCheck: 'none' })).ok, r.out);
  reset();
  commit('v1', dockerfile);
  r = deploy(docker);
  assert.ok(r.ok, r.out);
  const live = state().containers['7server-shop'];
  assert.equal(live.version, 'v1');

  commit('nobuild');
  clearLog();
  r = deploy(docker);
  assert.ok(!r.ok && r.out.includes('keeps running'), r.out);
  assert.ok(!state().log.some((l: string) => /^docker (stop|rm|rename)/.test(l)), `container left alone: ${state().log}`);

  commit('broken');
  r = deploy(docker);
  assert.ok(!r.ok && r.out.includes('is running again'), r.out);
  assert.deepEqual(state().containers, { '7server-shop': live }, 'the same container is back');
  assert.equal(state().images['7server-shop'], imageId('v1'), 'the image name points at the live image again');

  commit('v2');
  r = deploy(docker);
  assert.ok(r.ok, r.out);
  assert.deepEqual(Object.keys(state().containers), ['7server-shop'], 'the old container is removed after success');
  assert.equal(state().containers['7server-shop'].version, 'v2');
  console.log('rollback container ok');

  // --- Compose ---
  const compose = { 'docker-compose.yml': 'services:\n  web:\n    build: .\n    ports:\n      - "8080:8080"\n' };
  reset();
  commit('v1', compose);
  r = deploy(docker);
  assert.ok(r.ok, r.out);
  const yml = read('www/shop/docker-compose.yml');
  assert.ok(yml.includes(`:${PORT}:8080`), 'deploy rewrites the port');

  commit('nobuild');
  clearLog();
  r = deploy(docker);
  assert.ok(!r.ok && r.out.includes('keeps running'), r.out);
  assert.ok(!state().log.some((l: string) => / down | up /.test(l)), `stack left alone: ${state().log}`);

  commit('broken');
  r = deploy(docker);
  assert.ok(!r.ok && r.out.includes('is running again'), r.out);
  assert.equal(state().containers['7server-shop-web-1'].version, 'v1');
  assert.deepEqual(state().images, { '7server-shop-web': imageId('v1') }, 'the extra image tag is removed');
  assert.equal(read('www/shop/docker-compose.yml'), yml, 'the rewritten compose file is back');
  assert.deepEqual(leftovers(), []);
  console.log('rollback compose ok');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
