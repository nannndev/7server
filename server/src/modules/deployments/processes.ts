// What runs next to the app: the pre-release command, workers and scheduled jobs.
import { badRequest } from '../../http/errors.js';
import { sq } from '../../databases/shell.js';
import type { AppJob, AppProcess, DeploySpec } from './types.js';
import { envLoaderFile } from './dotenv.js';
import { isPython, pythonRunnerEnv } from './python.js';

const MAX_ITEMS = 10;
/** Seconds a worker gets to finish its current job before it is killed. */
const GRACE = 30;
/** Seconds the workers have to keep running for the deploy to succeed. */
const WATCH = 10;

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isDocker = (s: DeploySpec) => s.engine === 'docker' || s.engine === 'nixpacks';

export function parseCommand(raw: unknown, what: string): string {
  const cmd = text(raw);
  if (/[\r\n\0]/.test(cmd)) throw badRequest(`${what} must be a single line`);
  return cmd;
}

/** Rows with a name and a command; rows that are still empty are left out. */
function parseRows(raw: unknown, what: string) {
  const rows = (Array.isArray(raw) ? raw : [])
    .map((r: any) => ({ raw: r, name: text(r?.name), command: parseCommand(r?.command, `The command of a ${what}`) }))
    .filter((r) => r.name || r.command);
  if (rows.length > MAX_ITEMS) throw badRequest(`At most ${MAX_ITEMS} ${what}s per app`);
  const seen = new Set<string>();
  for (const { name, command } of rows) {
    // Ends up in process, container and file names.
    if (!/^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/.test(name)) throw badRequest(`Invalid ${what} name "${name}" (a-z, 0-9 and -)`);
    if (!command) throw badRequest(`The ${what} "${name}" has no command`);
    if (seen.has(name)) throw badRequest(`Two ${what}s are named "${name}"`);
    seen.add(name);
  }
  return rows;
}

export function parseProcesses(raw: unknown): AppProcess[] {
  return parseRows(raw, 'worker').map(({ raw: r, name, command }) => {
    const instances = Number(r?.instances ?? 1);
    if (!Number.isInteger(instances) || instances < 1 || instances > 10) throw badRequest(`The worker "${name}" needs 1 to 10 instances`);
    return { name, command, instances };
  });
}

const NAMES = {
  month: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
  day: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
};
const FIELDS: Array<[min: number, max: number, names?: string[]]> = [[0, 59], [0, 23], [1, 31], [1, 12, NAMES.month], [0, 7, NAMES.day]];

/** Strict on purpose: with one bad line, cron ignores the whole file and says so only in its own log. */
export function isCronSchedule(schedule: string): boolean {
  if (/^@(yearly|annually|monthly|weekly|daily|midnight|hourly)$/.test(schedule)) return true;
  const parts = schedule.split(/\s+/);
  return parts.length === 5 && parts.every((part, i) => {
    const [min, max, names] = FIELDS[i];
    const num = (v: string) => {
      const byName = names ? names.indexOf(v.toLowerCase()) : -1;
      const n = byName >= 0 ? byName + (i === 3 ? 1 : 0) : /^\d{1,2}$/.test(v) ? Number(v) : NaN;
      return n >= min && n <= max ? n : NaN;
    };
    return part.split(',').every((item) => {
      const m = /^(?:\*|(\w+)(?:-(\w+))?)(?:\/(\d{1,2}))?$/.exec(item);
      if (!m) return false;
      const [, from, to, step] = m;
      if (step !== undefined && (!Number(step) || (from && !to))) return false;
      if (!from) return true;
      return to ? num(from) <= num(to) : !Number.isNaN(num(from));
    });
  });
}

export function parseJobs(raw: unknown): AppJob[] {
  return parseRows(raw, 'scheduled job').map(({ raw: r, name, command }) => {
    const schedule = text(r?.schedule).replace(/\s+/g, ' ');
    if (!isCronSchedule(schedule)) throw badRequest(`The schedule of "${name}" is not valid (use five cron fields such as "0 3 * * *")`);
    return { name, schedule, command };
  });
}

/** Every command of the app that runs outside its container. */
export const commandsOf = (s: DeploySpec): string =>
  [s.installCmd, s.buildCmd, s.preDeployCmd, s.startCmd, s.postDeployCmd, ...[...(s.processes ?? []), ...(s.jobs ?? [])].map((p) => p.command)].filter(Boolean).join('\n');

/** Marks the containers that run next to the app's own one. */
export const workerLabel = (appName: string) => `7server.worker=${appName}`;
export const hasWorkers = (s: DeploySpec) => !!s.processes?.length;
/** Post-deploy commands that call Docker themselves were written for the server, where they ran before. */
export const runsInContainer = (s: DeploySpec) => isDocker(s) && !!s.postDeployCmd && !/(^|[\s;&|(])docker(-compose)?\s/.test(s.postDeployCmd);
/** Whether anything has to know how a command gets into the app's image. */
export const needsAppShell = (s: DeploySpec) => isDocker(s) && (!!s.preDeployCmd || hasWorkers(s) || !!s.jobs?.length || runsInContainer(s));

/** A worker's names: "queue-1", "queue-2". The app's own name goes in front, with a dot that app names cannot contain. */
const instancesOf = (s: DeploySpec) => (s.processes ?? []).flatMap((p) => Array.from({ length: p.instances }, (_, i) => ({ ...p, id: `${p.name}-${i + 1}` })));
/** Without the shell in between, the stop signal reaches the program itself. */
const direct = (cmd: string) => (/[;&|<>(){}`]|^\s*\w+=|^\s*(exec|cd|export|source|\.|if|for|while)\b/.test(cmd) ? cmd : `exec ${cmd}`);

/**
 * Shell functions about the workers of an app, for scripts that have APP_NAME, APP_DIR, has() and the PM2 functions:
 * - pm2_workers <user>: the names of its PM2 workers.
 * - check_workers: fails the script when one of them does not keep running.
 */
export const workerFunctions = (s: DeploySpec) => `pm2_list() {
  has node || return 0
  pm2_as "$1" jlist 2>/dev/null | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const [app, dir, what, ...wanted] = process.argv.slice(1);
      let list = [];
      try { list = JSON.parse(s.split("\\n").find((l) => l.startsWith("[{")) || "[]"); } catch {}
      // Only processes from the folder of this app: a name with a dot can also be somebody else.
      const cwd = (p) => (p.pm2_env.pm_cwd || "") + "/";
      const worker = (p) => p.name.startsWith(app + ".") && /^[\\w.-]+$/.test(p.name) && cwd(p).startsWith(dir + "/");
      if (what === "names") for (const p of list) if (worker(p)) console.log(p.name);
      if (what === "off") for (const name of wanted) {
        const p = list.find((p) => p.name === name);
        if (!p || p.pm2_env.status !== "online" || p.pm2_env.restart_time) console.log(name);
      }
      if (what === "save") list.filter(worker).forEach((p, i) => {
        const e = p.pm2_env;
        require("fs").writeFileSync(wanted[0] + "/worker." + i + "." + wanted[1], [p.name, e.pm_cwd, e.pm_exec_path, e.exec_interpreter || "node", e.status].join("\\n") + "\\n");
      });
    })' "$APP_NAME" "$APP_DIR" "\${@:2}" || true
}
pm2_workers() { pm2_list "$1" names; }
# PM2 only starts them again with these: time to finish a job, and the signal goes to our script alone.
PM2_WORKER_OPTS=(--interpreter bash --update-env --kill-timeout ${GRACE * 1000} --no-treekill)
check_workers() {
${hasWorkers(s) ? `  local i off c
  echo "Watching for ${WATCH}s that the workers keep running"
  for i in $(seq 1 ${WATCH / 2}); do
    sleep 2
    ${isDocker(s) ? 'off=$(docker_workers_off)' : `off=$(pm2_list "$PM2_USER" off ${instancesOf(s).map((p) => sq(`${s.appName}.${p.id}`)).join(' ')})`}
    [ -n "$off" ] || continue
    echo "Deployment failed: a worker stopped or keeps restarting:" $off
    for c in $off; do
      echo "--- Log of $c ---"
      ${isDocker(s) ? 'docker logs --tail 35 "$c" 2>&1 || true' : 'pm2_as "$PM2_USER" logs "$c" --lines 35 --nostream 2>/dev/null || true'}
    done
    exit 1
  done
  echo "Workers running: ${instancesOf(s).map((p) => p.id).join(', ')}"` : '  :'}
}`;

/** For the deploy script only: workers that are containers of their own, and stopping the workers of the live version. */
export const workerTakedown = (s: DeploySpec) => `# <suffix>: containers of the workers, e.g. 7server-shop.queue-1; those of the live version are kept as ….prev.
docker_workers() { docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E "^$CONTAINER\\.[a-z0-9-]+-[0-9]+$1\\$" || true; }
docker_workers_off() {
  local c n
  for c in ${instancesOf(s).map((p) => sq(p.id)).join(' ')}; do
    if [ -n "\${COMPOSE_FILE:-}" ]; then
      n=$(docker ps -a --filter "label=com.docker.compose.project=$CONTAINER" --filter "label=com.docker.compose.service=7server-\${c%-*}" --format '{{.Names}}' | grep -E -- "-\${c##*-}\\$" | head -n 1 || true)
    else n="$CONTAINER.$c"; fi
    [ "$(docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$n" 2>/dev/null || true)" = "running 0" ] || echo "\${n:-$c}"
  done
}
pm2_delete_workers() {
  has pm2 || return 0
  local u n pids=()
  # All at once: each may need its ${GRACE} seconds.
  for u in $(pm2_users); do
    for n in $(pm2_workers "$u"); do pm2_as "$u" delete "$n" >/dev/null 2>&1 & pids+=($!); done
  done
  for n in "\${pids[@]}"; do wait "$n" || true; done
}
# Before the app itself is taken down, so it stays online while the workers finish their jobs.
stop_workers() {
  local n c
  pm2_delete_workers
  has docker || return 0
  c=$(docker_workers)
  [ -n "$c" ] || return 0
  if docker container inspect "$PARKED" >/dev/null 2>&1; then
    # Left by an interrupted deploy, which already put the working ones aside.
    docker rm -f $c >/dev/null 2>&1 || true
    return 0
  fi
  docker stop -t ${GRACE} $c >/dev/null 2>&1 || true
  for n in $c; do
    if docker container inspect "$n.prev" >/dev/null 2>&1; then docker rm -f "$n" >/dev/null 2>&1 || true; else docker rename "$n" "$n.prev"; fi
  done
}`;

/** Bash: the environment and PATH of the app, for scripts that run in its folder. */
const runnerEnv = (s: DeploySpec) => `. ./.7server-env.sh || exit 1
export PATH="$PWD/node_modules/.bin:/var/www/${s.appName}/node_modules/.bin:/usr/local/bin:/usr/local/go/bin:$HOME/.bun/bin:$HOME/.local/bin:$PATH"
[ ! -f .7server-path.sh ] || . ./.7server-path.sh${isPython(s) ? `\n${pythonRunnerEnv}` : ''}`;

/** Runs once the build is done, while the old version is still up. Containers: see dockerRelease. */
export const release = (s: DeploySpec) => (!s.preDeployCmd || isDocker(s) ? '' : `
${isPython(s) ? '' : `${envLoaderFile}\n`}${announceRelease(s)}
run_step ${sq(`. ./.7server-env.sh || exit 1; ${s.preDeployCmd}`)}
`);
const echoed = (cmd: string) => cmd.replace(/[\\"$`]/g, '\\$&');
const announceRelease = (s: DeploySpec) => `echo "Running the pre-release command. If it fails, the new version is not started."
echo "$ ${echoed(s.preDeployCmd!)}"`;

/** Starts the workers of an app that runs without Docker. */
export const pm2Workers = (s: DeploySpec) => (!hasWorkers(s) ? '' : `
${(s.processes ?? []).map((p) => `cat > .7server-worker-${p.name}.sh <<'EOF_7SERVER_WORKER'
#!/usr/bin/env bash
${runnerEnv(s)}
# PM2 stops a process with SIGINT, which most queue workers do not handle: they finish their job on SIGTERM.
stop() {
  local told=""
  kill -TERM "$child" 2>/dev/null
  for _ in $(seq ${(GRACE - 5) * 4}); do
    if ! kill -0 "$child" 2>/dev/null; then
      kill -0 -- "-$child" 2>/dev/null || break
      # "npm run" stops at once and leaves the program it started behind.
      [ -n "$told" ] || { kill -TERM -- "-$child" 2>/dev/null; told=1; }
    fi
    sleep 0.25
  done
  kill -KILL -- "-$child" 2>/dev/null
  exit 0
}
trap stop INT TERM
setsid bash -c ${sq(direct(p.command))} &
child=$!
wait "$child"
rc=$?
kill -KILL -- "-$child" 2>/dev/null
exit $rc
EOF_7SERVER_WORKER`).join('\n')}
${instancesOf(s).map((p) => `pm2_as "$PM2_USER" start ./.7server-worker-${p.name}.sh --name ${sq(`${s.appName}.${p.id}`)} --cwd "$PWD" "\${PM2_WORKER_OPTS[@]}" >/dev/null || { echo "PM2 could not start the worker ${p.id}"; exit 1; }`).join('\n')}
echo "PM2: started ${instancesOf(s).length} worker(s): ${instancesOf(s).map((p) => `${s.appName}.${p.id}`).join(', ')}"`);

// ----------------- DOCKER ----------------- //

/** Bash functions that find out how a shell command is run in the app's image, and in which compose service. */
export const appShellFunctions = (s: DeploySpec) => `# <image>: sets RUN_OPTS and RUN_SHELL for "docker run", and EXEC_SHELL for "docker exec".
app_shell() {
  local ep
  mapfile -t ep < <(docker image inspect -f '{{range .Config.Entrypoint}}{{println .}}{{end}}' "$1" 2>/dev/null | sed '/^$/d')
  RUN_OPTS=(); RUN_SHELL=(sh -c); EXEC_SHELL=(sh -c)
  [ "\${#ep[@]}" -gt 0 ] || return 0
  if [ "\${ep[-1]}" = "-c" ]; then
    # Nixpacks: the entrypoint is a shell that loads the PATH of the app.
    RUN_SHELL=(); EXEC_SHELL=("\${ep[@]}")
  elif ! [[ "\${ep[*]}" =~ entrypoint|tini|dumb-init ]]; then
    RUN_OPTS=(--entrypoint sh); RUN_SHELL=(-c)
  fi
}
compose() { docker compose -p "$CONTAINER" -f "$COMPOSE_FILE" $COMPOSE_OVERRIDE_FLAG $COMPOSE_ENV_FLAG "$@"; }
# Sets APP_SERVICE: the service of the app itself, not its database, proxy or workers.
find_app_service() {
  local cfg image
  cfg=$(compose config) || return 1
  APP_SERVICE=${sq(s.composeService ?? '')}
  if [ -z "$APP_SERVICE" ]; then
    APP_SERVICE=$(awk -v app="-${s.appName}-" '
      /^[^ ]/ { on = ($0 == "services:"); next }
      !on { next }
      /^  [^ ].*:$/ { svc = $1; sub(/:$/, "", svc); order[++n] = svc; next }
      /^    build:/ { built[svc] = 1 }
      /^    ports:/ { ports[svc] = 1 }
      END {
        for (i = 1; i <= n; i++) {
          s = order[i]; l = tolower(s)
          if (l ~ /^(postgres|postgresql|pg|db|database|mysql|mariadb|redis|valkey|keydb|mongo|mongodb|minio|rabbitmq|mq|kafka|zookeeper|opensearch|elasticsearch|elastic|meilisearch|typesense|qdrant|milvus|mailpit|mailhog|adminer|pgadmin|phpmyadmin|redis-commander|nginx|caddy|traefik|proxy|migrate|migrations|seeder|seed|init|setup|worker|queue|cron|scheduler)$/) continue
          score = 1 + (index(app, "-" l "-") ? 16 : 0) + (l ~ /^(app|web|api|backend|server|php|laravel|django|main)$/ ? 8 : 0) + (built[s] ? 4 : 0) + (ports[s] ? 2 : 0)
          if (score > best) { best = score; name = s }
        }
        print name
      }' <<< "$cfg")
    [ -n "$APP_SERVICE" ] || { echo "Could not tell which compose service is the app. Set \\"Compose service\\" in the app's settings."; return 1; }
  elif ! grep -qxF "  $APP_SERVICE:" <<< "$cfg"; then
    echo "The compose file has no service \\"$APP_SERVICE\\". It has: $(compose config --services | tr '\\n' ' ')"
    return 1
  fi
  echo "Commands of this app run in the compose service \\"$APP_SERVICE\\""
  image=$(service_key image)
  WORKER_IMAGE=\${image:-$CONTAINER-$APP_SERVICE}
  app_shell "$WORKER_IMAGE"
  if [ -n "$(service_key entrypoint)" ]; then RUN_OPTS=(--entrypoint sh); RUN_SHELL=(-c); EXEC_SHELL=(sh -c); fi
}
# <key>: its value in the app's service, or "set" when it holds more than one line. Reads cfg of the caller.
service_key() {
  awk -v s="  $APP_SERVICE:" -v k="    $1:" '
    /^[^ ]/ { on = 0; top = ($0 == "services:"); next }
    /^  [^ ]/ { on = (top && $0 == s); next }
    on && index($0, k) == 1 { v = substr($0, length(k) + 2); gsub(/^"|"$/, "", v); if (v != "null") print (v == "" ? "set" : v); exit }' <<< "$cfg"
}`;

/** Bash, before the old containers are taken down. $1 of release_in_app: the options that start the container. */
export const dockerRelease = (s: DeploySpec) => (!s.preDeployCmd ? '' : `
${announceRelease(s)}
docker rm -f "$CONTAINER.release" >/dev/null 2>&1 || true
run_step "$(printf '%q ' docker run --rm --name "$CONTAINER.release" --label ${sq(workerLabel(s.appName))} --no-healthcheck "\${APP_ARGS[@]}" "\${RUN_OPTS[@]}" "$CONTAINER" "\${RUN_SHELL[@]}" ${sq(s.preDeployCmd)})"`);

/** Bash: "live" runs it next to the running stack; "first" starts the services it depends on. */
export const composeRelease = (s: DeploySpec, when: 'live' | 'first') => {
  const cmd = s.preDeployCmd;
  if (!cmd) return '';
  const run = (opts: string) => `${announceRelease(s)}
  docker rm -f "$CONTAINER.release" >/dev/null 2>&1 || true
  run_step "$(printf '%q ' docker compose -p "$CONTAINER" -f "$COMPOSE_FILE" $COMPOSE_OVERRIDE_FLAG $COMPOSE_ENV_FLAG run --rm -T --name "$CONTAINER.release" ${opts}"\${RUN_OPTS[@]}" "$APP_SERVICE" "\${RUN_SHELL[@]}" ${sq(cmd)})"`;
  return when === 'live'
    ? `
# Next to a running stack, only the command's own container is started: the database stays as it is.
RELEASED=""
if [ -n "$(docker ps -q --filter "label=com.docker.compose.project=$CONTAINER")" ]; then
  ${run('--no-deps ')}
  RELEASED=1
fi`
    : `
if [ -z "$RELEASED" ]; then
  ${run('')}
fi`;
};

/** Bash: starts the workers of a single-container app. */
export const dockerWorkers = (s: DeploySpec) => (!hasWorkers(s) ? '' : `
${instancesOf(s).map((p) => `docker run -d --name "$CONTAINER.${p.id}" --label ${sq(workerLabel(s.appName))} --restart unless-stopped --no-healthcheck "\${APP_ARGS[@]}" "\${RUN_OPTS[@]}" "$CONTAINER" "\${RUN_SHELL[@]}" ${sq(direct(p.command))} >/dev/null`).join('\n')}
echo "Docker: started ${instancesOf(s).length} worker(s): ${instancesOf(s).map((p) => `7server-${s.appName}.${p.id}`).join(', ')}"`);

/**
 * Bash: writes the workers as extra compose services. They are copies of the app's service (environment, volumes,
 * networks, dependencies) without what makes it reachable. Compose's own "extends" would copy the ports as well.
 */
export const composeWorkers = (s: DeploySpec) => (!hasWorkers(s) ? '' : `
(umask 077; rm -f .7server-workers.yml; compose config | awk -v s="  $APP_SERVICE:" '
  /^[^ ]/ { top = ($0 == "services:"); on = 0; next }
  /^  [^ ]/ { on = (top && $0 == s); next }
  !on { next }
  /^    [^ ]/ {
    key = $1; sub(/:$/, "", key); net = (key == "networks")
    skip = (key ~ /^(ports|expose|container_name|hostname|build|command|entrypoint|healthcheck|labels|restart|scale|deploy|image|profiles|develop|stop_grace_period|stop_signal)$/)
  }
  skip { next }
  # Aliases and fixed addresses would send the requests for the app to its workers.
  net && /^      [^ ]/ { sub(/:.*/, ": {}"); print; next }
  net && /^       / { next }
  { print }' > .7server-worker-base.tmp
{
  echo "services:"
${(s.processes ?? []).map((p) => {
    const json = JSON.stringify(direct(p.command)).replaceAll('$', '$$$$');
    return `  echo "  7server-${p.name}:"
  cat .7server-worker-base.tmp
  printf '    image: %s\\n' "$WORKER_IMAGE"
  if [ "\${#RUN_OPTS[@]}" -gt 0 ]; then printf '    entrypoint: ["sh", "-c"]\\n    command: [%s]\\n' ${sq(json)}
  elif [ "\${#RUN_SHELL[@]}" -gt 0 ]; then printf '    command: ["sh", "-c", %s]\\n' ${sq(json)}
  else printf '    command: [%s]\\n' ${sq(json)}; fi
  printf '    scale: ${p.instances}\\n    restart: unless-stopped\\n    stop_grace_period: ${GRACE}s\\n    healthcheck:\\n      disable: true\\n'`;
  }).join('\n')}
} > .7server-workers.yml; rm -f .7server-worker-base.tmp)
COMPOSE_OVERRIDE_FLAG="$COMPOSE_OVERRIDE_FLAG -f .7server-workers.yml"`);

/** The post-deploy command: in the app's container, or on the server for apps without one. */
export const postDeploy = (s: DeploySpec, onServer: string) => (!s.postDeployCmd ? '' : `
echo "Running post-deploy command: ${echoed(s.postDeployCmd)}"
${runsInContainer(s)
    ? `if [ -n "$COMPOSE_FILE" ]; then
  run_step "$(printf '%q ' docker compose -p "$CONTAINER" -f "$COMPOSE_FILE" $COMPOSE_OVERRIDE_FLAG $COMPOSE_ENV_FLAG exec -T "$APP_SERVICE" "\${EXEC_SHELL[@]}" ${sq(s.postDeployCmd)})"
else
  run_step "$(printf '%q ' docker exec "$CONTAINER" "\${EXEC_SHELL[@]}" ${sq(s.postDeployCmd)})"
fi`
    : `run_step ${sq(onServer)}`}
`);

// ----------------- SCHEDULED JOBS ----------------- //

export const cronFile = (appName: string) => `/etc/cron.d/7server-${appName}`;

/** Bash, before anything changes: jobs that never run are worse than a deploy that says why. */
export const cronCheck = (s: DeploySpec) => (!s.jobs?.length ? '' : `if [ ! -d /etc/cron.d ] || ! { has cron || has crond; }; then
  echo "This app has scheduled jobs, but cron is not installed on this server."
  echo "Install it (Debian and Ubuntu: apt install cron, others: dnf install cronie), then deploy again."
  exit 1
fi
pgrep -x cron >/dev/null || pgrep -x crond >/dev/null || echo "Warning: cron is not running on this server, so the scheduled jobs will not start. Run: systemctl enable --now cron"`);

/** Bash, last step of a deploy: puts the app's jobs in a cron file of their own, or removes it. */
export function installJobs(s: DeploySpec, workDir: string): string {
  const file = cronFile(s.appName);
  if (!s.jobs?.length) return `rm -f ${sq(file)}`;
  const body = (cmd: string) => isDocker(s)
    ? `  cat <<'EOF_7SERVER_JOB'
#!/usr/bin/env bash
EOF_7SERVER_JOB
  if [ -n "$COMPOSE_FILE" ]; then filter="--filter label=com.docker.compose.project=$CONTAINER --filter label=com.docker.compose.service=$APP_SERVICE --filter label=com.docker.compose.oneoff=False"
  else filter="--filter name=^/$CONTAINER\\$"; fi
  echo "c=\\$(docker ps -q $filter | head -n 1)"
  echo '[ -n "$c" ] || { echo "The container of the app is not running"; exit 1; }'
  echo "exec docker exec \\"\\$c\\" $(printf '%q ' "\${EXEC_SHELL[@]}" ${sq(cmd)})"`
    : `  cat <<'EOF_7SERVER_JOB'
#!/usr/bin/env bash
${runnerEnv(s)}
exec bash -c ${sq(cmd)}
EOF_7SERVER_JOB`;
  return `cd ${sq(workDir)}
${isDocker(s) ? 'JOB_USER=root' : `${s.startCmd || hasWorkers(s) || isPython(s) ? '' : `${envLoaderFile}\n`}JOB_USER=$PM2_USER
[ "$JOB_USER" != self ] || JOB_USER=$(id -un)`}
${s.jobs.map((j) => `{
${body(j.command)}
} > .7server-job-${j.name}.sh`).join('\n')}
# Written next to it first: cron never sees half a file. Names with a dot are ignored by cron.
{
  echo "# Written by 7Server for ${s.appName}. Change the jobs in the settings of the app."
  echo "SHELL=/bin/bash"
  echo "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
${s.jobs.map((j) => `  echo ${sq(j.schedule)}" $JOB_USER cd ${workDir} && bash ./.7server-job-${j.name}.sh 2>&1 | logger -t 7server-${s.appName}.${j.name}"`).join('\n')}
} > ${sq(`${file}.new`)}
chmod 644 ${sq(`${file}.new`)}
mv -f ${sq(`${file}.new`)} ${sq(file)}
echo "Scheduled jobs: ${s.jobs.map((j) => j.name).join(', ')} (output: journalctl -t 7server-${s.appName}.${s.jobs[0].name})"`;
}
