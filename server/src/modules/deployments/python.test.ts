// Run: npx tsx src/modules/deployments/python.test.ts
// A Python app gets its own virtualenv, used for install, build, start and post-deploy. The setup runs with a fake python3.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDeployScript, parseDeploySpec } from './deploy.js';
import { pythonSetup } from './python.js';

const spec = (o: object) => parseDeploySpec({ appName: 'api', repo: 'a/api', branch: 'main', port: 8000, engine: 'native_python', installCmd: 'pip install -r requirements.txt', startCmd: 'uvicorn --port $PORT main:app', ...o });

const script = buildDeployScript(spec({ buildCmd: 'python manage.py collectstatic', postDeployCmd: 'python manage.py migrate' }));
const at = (text: string) => { const i = script.indexOf(text); assert.ok(i >= 0, `missing: ${text}`); return i; };
assert.ok(at('step install') < at('python3 -m venv .venv') && at('python3 -m venv .venv') < at("run_step 'pip install -r requirements.txt'"));
at("run_step '. ./.7server-env.sh || exit 1; python manage.py collectstatic'");
assert.match(script, /run_step .*7server-env\.sh \|\| exit 1; python manage\.py migrate/);
const runner = script.slice(at("cat > .7server-start.sh"));
assert.ok(runner.indexOf('$PWD/.venv/bin:$PATH') < runner.indexOf('exec uvicorn'));
assert.ok(!runner.includes('.output/server/index.mjs'), 'the Node start shortcuts do not apply');
assert.ok(!buildDeployScript(spec({ engine: 'native_node', startCmd: 'npm start' })).includes('.venv/bin'), 'other apps are unchanged');

// Tools are installed only when a command uses them.
assert.ok(!pythonSetup(spec({})).includes('Installing uv'));
assert.ok(pythonSetup(spec({ installCmd: 'uv sync --frozen && uv pip install uvicorn' })).includes('Installing uv...'));
assert.ok(pythonSetup(spec({ installCmd: 'cd x && poetry install' })).includes('Installing poetry...'));
assert.ok(!pythonSetup(spec({ startCmd: 'uvicorn main:app' })).includes('Installing uv'), 'uvicorn is not uv');

if (process.platform !== 'win32') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-python-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.mkdirSync(path.join(dir, 'app'));
  // `python3 -m venv .venv` makes one whose python reports the version in $VER.
  fs.writeFileSync(path.join(dir, 'bin/python3'), `#!/bin/bash
if [ "$1" = -m ]; then
  mkdir -p .venv/bin; echo "version = $VER.3" > .venv/pyvenv.cfg
  printf '#!/bin/bash\\necho "$VER"\\n' > .venv/bin/python; echo "#!$PWD/.venv/bin/python" > .venv/bin/pip; chmod +x .venv/bin/*
elif [ "$1" = -c ]; then exit \${NO_VENV:-0}; else echo "Python $VER.3"; fi
`, { mode: 0o755 });
  // The shared folder of the real script belongs to root.
  const setup = pythonSetup(spec({})).replaceAll('/opt/7server', `${dir}/opt`);
  const run = (env: Record<string, string>) => {
    const r = execFileSync('bash', ['-c', `cd ${dir}/app; { ${setup}\n} 2>&1; echo "PY=$(command -v python)"`], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, ...env } });
    return { created: r.includes('Creating a virtualenv'), python: /PY=(.*)/.exec(r)?.[1], out: r };
  };
  const first = run({ VER: '3.12' });
  assert.ok(first.created, first.out);
  assert.equal(first.python, `${dir}/app/.venv/bin/python`);
  assert.ok(!run({ VER: '3.12' }).created, 'kept on the next deploy');
  assert.ok(run({ VER: '3.13' }).created, 'an OS upgrade needs a new one');
  fs.writeFileSync(path.join(dir, 'app/.venv/bin/pip'), '#!/elsewhere/.venv/bin/python\n', { mode: 0o755 });
  assert.ok(run({ VER: '3.13' }).created, 'one copied from another folder is replaced');
  if (process.getuid?.() !== 0) {
    assert.throws(() => execFileSync('bash', ['-c', `cd ${dir}/app; ${setup}`], { env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, VER: '3.12', NO_VENV: '1' }, stdio: 'pipe' }), (e: any) => /Install python3-venv/.test(String(e.stdout)));
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log('python deploy ok');
