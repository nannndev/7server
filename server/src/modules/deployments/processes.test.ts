import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { appShellFunctions, buildDeployScript, buildRemoveScript, buildRestartScript, canRestart, composeWorkers, describeChanges, envNeeds, isCronSchedule, parseDeploySpec, pendingChanges } from './deploy.js';

const base = { appName: 'shop', repo: 'acme/web', branch: 'main', port: 3000, engine: 'native_node', startCmd: 'npm start' };
const worker = { name: 'queue', command: 'node worker.js', instances: 2 };
const job = { name: 'cleanup', schedule: '0 3 * * *', command: 'node cleanup.js' };

// --- Validation: names end up in root scripts, file names and container names ---
for (const bad of [
  { processes: [{ ...worker, name: 'a b' }] }, { processes: [{ ...worker, name: '../x' }] }, { processes: [{ ...worker, name: 'x-' }] }, { processes: [{ ...worker, name: 'Queue' }] },
  { processes: [{ ...worker, command: '' }] }, { processes: [{ ...worker, command: 'a\nEOF_7SERVER_WORKER\nrm -rf /' }] }, { processes: [worker, worker] },
  { processes: [{ ...worker, instances: 0 }] }, { processes: [{ ...worker, instances: 11 }] }, { processes: [{ ...worker, instances: 1.5 }] },
  { jobs: [{ ...job, schedule: '' }] }, { jobs: [{ ...job, name: 'a;b' }] }, { jobs: [{ ...job, command: 'a\n* * * * * root id' }] },
  { jobs: [{ ...job, schedule: '* * * * * root id;' }] }, { preDeployCmd: 'a\nb' }, { composeService: '-x' }, { composeService: 'a b' }
]) assert.throws(() => parseDeploySpec({ ...base, ...bad }), JSON.stringify(bad));
const spec = parseDeploySpec({ ...base, preDeployCmd: ' npm run migrate ', processes: [worker, { name: '', command: '' }], jobs: [job] });
assert.deepEqual([spec.preDeployCmd, spec.processes, spec.jobs], ['npm run migrate', [worker], [job]], 'empty rows are dropped');
assert.ok(!('processes' in parseDeploySpec({ ...base, processes: [] })));

for (const ok of ['* * * * *', '*/5 * * * *', '0 0,12 1-15 jan-mar MON-fri', '59 23 31 12 7', '0-30/10 * * * *', '@daily']) assert.ok(isCronSchedule(ok), ok);
for (const no of ['', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', '5-1 * * * *', '*/0 * * * *', '5/10 * * * *', '@reboot', 'a * * * *', '* * * mon *']) assert.ok(!isCronSchedule(no), no);

// --- Settings ---
const plain = parseDeploySpec(base);
assert.deepEqual(pendingChanges(spec, plain).sort(), ['jobs', 'preDeployCmd', 'processes']);
assert.deepEqual(pendingChanges(spec, structuredClone(spec)), []);
assert.match(describeChanges(plain, spec), /processes: empty -> .*worker\.js/);
const php = parseDeploySpec({ ...base, engine: 'native_php', startCmd: '' });
assert.equal(envNeeds(php, ['X']), null);
const phpWorkers = { ...php, processes: [worker] };
assert.ok(envNeeds(phpWorkers, ['X']) === 'restart' && canRestart(phpWorkers) && !canRestart(php), 'its workers read .env when they start');

// --- Every script still parses ---
for (const engine of ['native_node', 'native_php', 'native_python', 'static', 'docker', 'nixpacks']) {
  for (const startCmd of ['npm start', '']) {
    const s = { ...spec, engine, startCmd, postDeployCmd: `echo "it's $HOME"` } as typeof spec;
    execFileSync('bash', ['-n'], { input: buildDeployScript(s) });
    if (canRestart(s)) execFileSync('bash', ['-n'], { input: buildRestartScript(s) });
  }
}
execFileSync('bash', ['-n'], { input: buildRemoveScript('shop') });
// Commands of a container app run inside it, except those written for the server.
const container = (postDeployCmd: string) => buildDeployScript(parseDeploySpec({ ...base, engine: 'docker', postDeployCmd }));
assert.ok(container('php artisan migrate').includes('docker exec "$CONTAINER"'));
assert.ok(!container('docker exec 7server-shop php artisan migrate').includes('docker exec "$CONTAINER"'));

// --- Compose: the app's service is found, and workers are copies of it that nothing sends requests to ---
const config = `name: 7server-shop
services:
  db:
    image: postgres:16
    ports:
      - mode: ingress
        target: 5432
  frontend:
    build:
      context: /srv/f
    ports:
      - mode: ingress
        target: 80
  backend:
    build:
      context: /srv
    command:
      - npm
      - start
    container_name: backend
    depends_on:
      db:
        condition: service_healthy
    environment:
      KEY: |-
        line one

        line $$two
    labels:
      traefik.enable: "true"
    networks:
      default: null
      front:
        aliases:
          - api
    ports:
      - mode: ingress
        target: 3000
    volumes:
      - type: volume
        source: files
        target: /files
networks:
  backend:
    name: x
`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vpshub-compose-'));
try {
  const run = (over: object, entrypoint = '', cfg = config) => {
    const s = parseDeploySpec({ ...base, engine: 'docker', processes: [{ name: 'queue', command: 'node "w".js $HOME', instances: 3 }], ...over });
    return execFileSync('bash', ['-c', `set -eo pipefail
CONTAINER=7server-shop; COMPOSE_FILE=docker-compose.yml; COMPOSE_OVERRIDE_FLAG=""; COMPOSE_ENV_FLAG=""
docker() { case "$*" in *--services) echo "db backend";; *config) printf '%s' "$CFG";; *inspect*) printf '${entrypoint}';; esac; }
${appShellFunctions(s)}
find_app_service || exit 1
${composeWorkers(s)}
echo "flags:$COMPOSE_OVERRIDE_FLAG"; cat .7server-workers.yml`], { cwd: tmp, env: { ...process.env, CFG: cfg }, encoding: 'utf8' });
  };
  const out = run({});
  assert.ok(out.includes('compose service "backend"') && out.includes('flags: -f .7server-workers.yml'), out);
  const yml = out.slice(out.indexOf('services:\n'));
  assert.equal(yml, `services:
  7server-queue:
    depends_on:
      db:
        condition: service_healthy
    environment:
      KEY: |-
        line one

        line $$two
    networks:
      default: {}
      front: {}
    volumes:
      - type: volume
        source: files
        target: /files
    image: 7server-shop-backend
    command: ["sh", "-c", "exec node \\"w\\".js $$HOME"]
    scale: 3
    restart: unless-stopped
    stop_grace_period: 30s
    healthcheck:
      disable: true
`);
  assert.ok(run({ appName: 'shop-frontend' }).includes('service "frontend"'), 'the name of the app decides in a monorepo');
  assert.ok(run({ composeService: 'db' }).includes('image: postgres:16'), 'chosen by the user');
  assert.throws(() => run({ composeService: 'nope' }), /./);
  // Entrypoints: a script that sets things up is kept, a program is replaced, a shell gets the command as it is.
  assert.ok(!run({}, 'docker-entrypoint.sh\\n').includes('entrypoint:'));
  assert.match(run({}, 'node\\n'), /entrypoint: \["sh", "-c"\]\n {4}command: \["exec node/);
  assert.match(run({}, '/bin/bash\\n-l\\n-c\\n'), /\n {4}command: \["exec node/);
  assert.match(run({}, '', config.replace('    depends_on:', '    entrypoint:\n      - node\n    depends_on:')), /entrypoint: \["sh", "-c"\]/);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log('processes ok');
