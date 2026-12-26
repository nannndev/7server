// Real git deployment: validates the wizard's spec and builds one bash script run via executeSoftwareScript.
import { sq } from '../../databases/shell.js';
import { DeploySpec } from './types.js';
import { buildInstallBlock, buildCompileBlock } from './buildBlocks.js';
import { config } from '../../config.js';
import { diskFunctions, ensureSwap, usesDocker } from './disk.js';
import { dockerRun, keepOpenSearchPassword } from './docker.js';
import { pm2Run, pm2Setup } from './pm2.js';
import { checkOutput, isProxied, nginxSite, wantsSsl } from './nginx.js';
import { rollbackFunctions } from './rollback.js';
import { jsToolsSetup, usesJsTools } from './jsInstall.js';
import { nodeRangeCheck, nodeSetup, pruneNodeVersions } from './nodeVersion.js';
import { isPython, pythonSetup, withPythonEnv } from './python.js';
import { cronCheck, hasWorkers, installJobs, pm2Workers, postDeploy, release } from './processes.js';
import { healthCheck } from './health.js';
import { formatDotenvValue, readEnvFunctions } from './dotenv.js';
import { workDirOf } from './settings.js';

// Re-export all sub-modules for clean backward compatibility
export * from './types.js';
export * from './buildBlocks.js';
export * from './docker.js';
export * from './dotenv.js';
export * from './pm2.js';
export * from './nginx.js';
export * from './remove.js';
export * from './processes.js';
export * from './settings.js';

/** The checkout is a shallow clone of one branch, so a rollback or a push to another branch has to fetch its commit. */
function checkoutCommit(sha: string, repo: string, appDir: string, auth: string, created: boolean): string {
  const git = `git -C ${sq(appDir)}`;
  const found = `${git} rev-parse -q --verify ${sq(`${sha}^{commit}`)} >/dev/null`;
  // GitHub only serves a commit by its full SHA. Older history records hold a short one: look that up in all branches.
  const fetch = sha.length === 40
    ? `git ${auth}-C ${sq(appDir)} fetch --depth=1 origin ${sq(sha)} || true`
    : `echo "Looking up commit ${sha} in the full history"
    unshallow=""; if [ "$(${git} rev-parse --is-shallow-repository)" = true ]; then unshallow=--unshallow; fi
    git ${auth}-C ${sq(appDir)} fetch $unshallow origin '+refs/heads/*:refs/remotes/origin/*' || true`;
  return `if ! ${found}; then
    ${fetch}
  fi
  ${found} || { echo "Commit ${sha} could not be fetched from ${repo}. It may have been removed by a force push, or the server cannot reach GitHub."; ${created ? `rm -rf ${sq(appDir)}; ` : ''}exit 1; }
  ${git} checkout -f ${sq(sha)}`;
}

/** Bash for a site that Nginx serves itself: stops the process or container an earlier version ran as, and checks the port. */
const staticTakeover = (s: DeploySpec) => `${hasWorkers(s) ? `${pm2Setup}\npm2_own_home\npm2_drop_root_daemon\n` : ''}TOOK_OVER=""
for f in "$SNAP"/pm2.* "$SNAP/container"; do [ ! -e "$f" ] || TOOK_OVER=1; done
if [ -n "$TOOK_OVER" ]; then
  echo "${s.appName} no longer has a start command: stopping its old process"
  take_down_previous
  sleep 1
fi
if ${hasWorkers(s) ? 'true' : 'ls "$SNAP"/worker.* >/dev/null 2>&1'}; then
  mark_swapped
  stop_workers
  TOOK_OVER=1
fi
if ! grep -qsE "$PORT_RE" $SITE_FILES; then
  # Sites with a domain can share a port inside Nginx.
  holder=$(ss -ltnpH 2>/dev/null | awk '$4 ~ /:${s.port}$/'${s.domain ? ' | grep -v nginx' : ''} | head -n 1 || true)
  if [ -n "$holder" ]; then echo "Port ${s.port} is already used by another app. Pick a free Internal Port."; exit 1; fi
fi`;

/** Variables a deploy adds to .env unless the user set them. */
export function runtimeDefaults(s: DeploySpec): Array<{ key: string; value: string }> {
  const isDocker = usesDocker(s);
  return [
    ...(isDocker ? [] : ['PORT', 'NITRO_PORT', 'NUXT_PORT'].map((key) => ({ key, value: String(s.port) }))),
    ...['HOST', 'NITRO_HOST', 'NUXT_HOST', 'HOSTNAME'].map((key) => ({ key, value: '0.0.0.0' }))
  ];
}

/** The token as git sends it. Also a secret to hide in logs. */
export const gitAuth = (token: string) => Buffer.from(`x-access-token:${token}`).toString('base64');

/** Lines starting with "@@STAGE <id>" let the UI move its pipeline stages; the rest is plain build output. */
export function buildDeployScript(s: DeploySpec, token?: string): string {
  const appDir = `/var/www/${s.appName}`;
  const workDir = workDirOf(s);
  const url = `https://github.com/${s.repo}.git`;
  // Header instead of a token-in-URL: nothing ends up in .git/config. shortcut: the header is briefly visible in ps on the VPS; use a git credential helper if that matters.
  const auth = token ? `-c http.extraHeader=${sq(`Authorization: Basic ${gitAuth(token)}`)} ` : '';
  const site = `7server-${s.appName}`;
  const isDocker = usesDocker(s);
  const envKeys = new Set(s.env.map((e) => e.key.toUpperCase()));
  const defaultRuntimeEnv = runtimeDefaults(s).filter((e) => !envKeys.has(e.key));
  const allEnv = new Map([...s.env, ...defaultRuntimeEnv].map((e) => [e.key, e.value]));
  const envNames = new Set(allEnv.keys());
  const envLines = [...allEnv].map(([k, v]) => `printf '%s=%s\\n' ${sq(k)} ${sq(formatDotenvValue(v, envNames))}`).join('\n');

  return `set -eo pipefail
export PATH="$PATH:/usr/local/bin:/usr/local/go/bin:$HOME/.bun/bin:$HOME/.local/bin"
${isDocker ? `export SERVER_PORT=${s.port}` : `export PORT=${s.port} NITRO_PORT=${s.port} NUXT_PORT=${s.port} SERVER_PORT=${s.port}`}
export HOST=0.0.0.0 NITRO_HOST=0.0.0.0 NUXT_HOST=0.0.0.0 HOSTNAME=0.0.0.0 ADDRESS=0.0.0.0 BIND_ADDR=0.0.0.0
# Non-interactive build: CI makes nuxt/next/vite/husky skip prompts (Nuxt asks about telemetry otherwise and waits forever).
export NO_COLOR=1 FORCE_COLOR=0 CI=1 NUXT_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1 npm_config_yes=true
export NODE_OPTIONS="\${NODE_OPTIONS:---max-old-space-size=2048}"
TARGET_USER="\${SUDO_USER:-$(logname 2>/dev/null || id -un)}"
TARGET_GROUP=$(id -gn "$TARGET_USER" 2>/dev/null || echo "$TARGET_USER")
step() { echo "@@STAGE $1"; }
# True when something accepts connections on 127.0.0.1:<port>, including holders ss can't see (Windows host under WSL).
port_probe() { (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null; }
# Any unexpected failure under set -e names the command instead of exiting silently.
trap 'echo "Deploy script stopped at line $LINENO: $BASH_COMMAND" >&2' ERR

${readEnvFunctions}

DEPLOY_SUCCESS=0
CHANGING=0
${diskFunctions(s)}
${rollbackFunctions(s, appDir, site)}
${pruneNodeVersions}

# Stops whatever this deploy started.
remove_failed() {
  ${isDocker
    ? `if [ -d ${sq(appDir)} ]; then
      for cf in $(find ${sq(appDir)} -maxdepth 3 \\( -name 'docker-compose*.yml' -o -name 'docker-compose*.yaml' -o -name 'compose*.yml' -o -name 'compose*.yaml' \\) 2>/dev/null); do
        for cn in $( (grep -E '^[[:space:]]*container_name:' "$cf" 2>/dev/null || true) | awk '{gsub(/[\\x22\\x27]/, ""); print $NF}'); do
          docker rm -f "$cn" >/dev/null 2>&1 || true
        done
        cp_proj=$( (grep -E '^name:' "$cf" 2>/dev/null || true) | head -n 1 | awk '{gsub(/[\\x22\\x27]/, ""); print $NF}')
        [ -n "$cp_proj" ] && docker compose -p "$cp_proj" -f "$cf" down --remove-orphans >/dev/null 2>&1 || true
        docker compose -p ${sq(`7server-${s.appName}`)} -f "$cf" down --remove-orphans >/dev/null 2>&1 || true
        docker compose -f "$cf" down --remove-orphans >/dev/null 2>&1 || true
      done
    fi
    docker ps -a --filter "label=com.docker.compose.project=7server-${s.appName}" -q | xargs -r docker rm -f >/dev/null 2>&1 || true
    docker ps -a --filter "name=^/7server-${s.appName}\$" -q | xargs -r docker rm -f >/dev/null 2>&1 || true
    { echo "$CONTAINER"; docker_workers; } | xargs docker rm -f >/dev/null 2>&1 || true`
    : 'pm2_delete_workers\n  pm2_delete_app'}
  return 0
}

cleanup_on_failure() {
  local rc=$1
  [ "$DEPLOY_SUCCESS" = "1" ] && return 0
  # Bringing the old version back must finish even if the connection drops or the deploy is cancelled.
  trap - ERR
  # ":" and not "": ignored signals are inherited, and an app started here would then ignore SIGTERM.
  trap : HUP INT TERM PIPE
  set +e
  echo "=== DEPLOYMENT FAILED (exit code $rc) ===" >&2
${isDocker && s.preDeployCmd ? '  docker rm -f "$CONTAINER.release" >/dev/null 2>&1\n' : ''}  # A copy of the live version can be left from an interrupted deploy, so nothing is cleaned up here.
  if [ "$CHANGING" = "0" ]; then echo "The deploy stopped before it changed the app." >&2; return 0; fi
  if [ "$SWAPPED" = "1" ]; then
    echo "Tearing down broken process / containers for ${s.appName}..." >&2
    remove_failed
  fi
  if [ "$HAS_PREV" = "1" ]; then
    local ok=1
    echo "Restoring the previous version ($(cut -c1-7 "$SNAP/commit"))..." >&2
    restore_files || ok=0
    restore_images || ok=0
    if [ "$SWAPPED" = "1" ]; then restore_running || ok=0; restore_nginx; fi
    if [ "$ok" = "1" ] && [ "$SWAPPED" = "1" ]; then
      echo "The previous version is running again." >&2
    elif [ "$ok" = "1" ]; then
      echo "The previous version was not stopped and keeps running." >&2
    else
      echo "Warning: the previous version could not be fully restored. Check the app, then redeploy a working commit." >&2
    fi
    if [ "$ok" = "1" ]; then drop_previous; fi
  else
    # Also covers a live version that could not be saved completely: start what is known of it.
    if [ "$SWAPPED" = "1" ]; then restore_running; restore_nginx; fi
    rm -rf "\${SNAP:?}"
    clean_docker
    echo "Files preserved in ${appDir} for log inspection and fast retry." >&2
  fi
  rm -f ${sq(appDir)}/.7server-deploying 2>/dev/null
}
# 7Server runs one deploy per app at a time, but a cancelled or timed-out script can still be busy here.
# A file with a PID instead of flock: PM2's daemon would inherit an flock and hold it forever.
mkdir -p /var/www
LOCK=${sq(`/var/www/.7server-lock-${s.appName}`)}
# Linked into place so the file is never seen without its PID.
echo $$ > "$LOCK.$$"
until ln "$LOCK.$$" "$LOCK" 2>/dev/null; do
  holder_pid=$(cat "$LOCK" 2>/dev/null || true)
  if [ -n "$holder_pid" ] && [ -d "/proc/$holder_pid" ] && tr '\\0' ' ' < "/proc/$holder_pid/cmdline" 2>/dev/null | grep -q bash; then
    if [ "$SECONDS" -gt 600 ]; then echo "Another deploy of ${s.appName} is still running on this server (PID $holder_pid). Try again later."; rm -f "$LOCK.$$"; exit 1; fi
    [ -n "\${waited:-}" ] || echo "Waiting for the previous deploy of ${s.appName} to finish on the server..."
    waited=1
    sleep 2
  else
    rm -f "$LOCK"
  fi
done
rm -f "$LOCK.$$"
# A cancel can send TERM more than once; a second "exit" would cut off the restore that the first one started.
trap 'trap : HUP INT TERM; [ -n "$EXITING" ] || exit 143' HUP INT TERM
# Cancelling closes the output. Without this the next log line would kill the script before it can restore anything.
trap : PIPE
# The exit code is read first: any command, even an assignment, resets it.
trap 'failed_rc=$?; EXITING=1; cleanup_on_failure "$failed_rc"; rm -f "$LOCK"' EXIT
# Runs a long step with a heartbeat so a silent npm ci / build doesn't look hung, and shows free RAM while it waits.
run_step() {
  ( while sleep 30; do echo "  ... still running ($(free -m | awk '/^Mem:/{print $7}') MB RAM free, $(free -m | awk '/^Swap:/{print $3"/"$2}') MB swap used)"; done ) 2>/dev/null &
  hb=$!
  set +e; bash -c "$1" </dev/null; rc=$?; set -e
  pkill -P $hb 2>/dev/null || true; kill $hb 2>/dev/null || true; wait $hb 2>/dev/null || true
  if [ $rc -ne 0 ]; then
    dmesg 2>/dev/null | tail -n 20 | grep -qiE 'out of memory|oom-kill|killed process' && echo "The kernel killed the process: out of memory. Add swap (Software > Swap) or use a bigger server, then redeploy."
    trap : HUP INT TERM
    exit $rc
  fi
}
need_disk ${config.deployMinFreeMb}
${ensureSwap()}
${cronCheck(s)}
command -v git >/dev/null 2>&1 || { echo "git is not installed on this server (install it from Software)"; exit 1; }

CHANGING=1
save_previous || echo "Warning: could not save the live version. If this deploy fails it may not come back on its own."

step clone
mkdir -p /var/www
if [ -d ${sq(appDir)}/.git ]; then
  echo "Updating existing checkout in ${appDir}"
  ${s.commitSha
    ? checkoutCommit(s.commitSha, s.repo, appDir, auth, false)
    : `git ${auth}-C ${sq(appDir)} fetch --depth=1 origin ${sq(s.branch)}
  git -C ${sq(appDir)} reset --hard FETCH_HEAD`}
else
  if [ -e ${sq(appDir)} ]; then echo "${appDir} exists and is not a git checkout; refusing to overwrite it"; exit 1; fi
  ${s.commitSha
    ? `git init -q ${sq(appDir)}
  git -C ${sq(appDir)} remote add origin ${sq(url)}
  ${checkoutCommit(s.commitSha, s.repo, appDir, auth, true)}`
    : `git ${auth}clone --depth=1 --branch ${sq(s.branch)} ${sq(url)} ${sq(appDir)}`}
fi
echo "Commit: $(git -C ${sq(appDir)} rev-parse HEAD)"
echo "Message: $(git -C ${sq(appDir)} log -1 --format=%s)"
touch ${sq(appDir)}/.7server-deploying 2>/dev/null || true

step env
[ -d ${sq(workDir)} ] || { echo "Root directory ${s.rootDir} not found in repository"; exit 1; }
cd ${sq(workDir)}
export PATH="$PWD/node_modules/.bin:${sq(appDir)}/node_modules/.bin:$PATH"
${isDocker ? `${keepOpenSearchPassword}\n` : ''}( umask 022; {
${envLines}
} > .env )
# Variables only .env.example has keep their example value.
if [ -f .env.example ]; then
  _7s_read_env .env
  own=" \${_7S_KEYS[*]} "
  _7s_read_env .env.example || echo "Warning: the rest of .env.example is skipped"
  for k in "\${_7S_KEYS[@]}"; do
    [[ $own == *" $k "* ]] || printf '%s\\n' "\${_7S_RAW[$k]}" >> .env
  done
fi
_7s_read_env .env || exit 1
chmod 644 .env 2>/dev/null || true
chown -R "$TARGET_USER:$TARGET_GROUP" ${sq(appDir)} 2>/dev/null || true
chmod -R u+rwX,go+rX ${sq(appDir)} 2>/dev/null || true
echo "${s.env.length} user variable(s) + runtime config written to .env"

step install
${s.composeSidecar && !isDocker ? `if command -v docker >/dev/null 2>&1; then
  echo "Starting compose services the app depends on"
  docker compose up -d
else
  echo "Warning: this repo has a compose file (database/cache) but Docker is not installed"
fi
` : ''}${isDocker ? '' : `rm -f .7server-path.sh\n${nodeSetup(s)}\n`}${s.nodeMajor && !s.nodeVersion && !isDocker ? `if command -v node >/dev/null 2>&1; then
  have=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$have" -lt ${s.nodeMajor} ]; then echo "This app needs Node ${s.nodeMajor}+, server has $(node -v). Choose Node.js ${s.nodeMajor} in the settings of this app, then deploy again."; exit 1; fi
fi
` : ''}${isPython(s) ? `${pythonSetup(s)}\n` : ''}${usesJsTools(s) ? `${jsToolsSetup(s, appDir)}\n` : ''}${isDocker ? '' : `${nodeRangeCheck(s)}\n`}${s.installCmd && !isDocker ? buildInstallBlock(s) : 'echo "No install step"'}

step build
# Installing used some of the space, so less has to be left.
need_disk ${Math.ceil(config.deployMinFreeMb / 2)}
${s.buildCmd && !isDocker ? buildCompileBlock(s, appDir) : 'echo "No build step"'}
${isProxied(s) ? '' : `${checkOutput(s, workDir)}\n`}${release(s)}
step process
${isDocker ? dockerRun(s, appDir) : s.startCmd ? pm2Run(s, appDir) : `${staticTakeover(s)}
${s.domain ? 'echo "No start command: serving static files with Nginx"' : `command -v nginx >/dev/null 2>&1 || { echo "No start command and no domain: this static site needs Nginx (install it from Software) to be served on port ${s.port}"; exit 1; }
echo "No start command: serving static files with Nginx on port ${s.port}"`}`}
${isDocker ? '' : pm2Workers(s)}${postDeploy(s, `cd ${sq(workDir)} && ${withPythonEnv(s, s.postDeployCmd ?? '')}`)}
step health
mark_swapped
${nginxSite(s, workDir)}
${healthCheck(s, site)}
check_workers
${s.domain ? '' : `echo "No domain set: the app is served directly on port ${s.port} (not through Nginx). Add a domain to get Nginx + SSL."`}
${wantsSsl(s) ? 'site_ssl\n' : ''}${installJobs(s, workDir)}
DEPLOY_SUCCESS=1
drop_previous
prune_node_versions || true
${!isDocker && (s.startCmd || hasWorkers(s)) ? 'pm2_boot || true\n' : ''}${isProxied(s) ? '' : '# Otherwise PM2 starts the old process again after a reboot.\nif [ -n "$TOOK_OVER" ] && has pm2; then for u in $(pm2_users); do pm2_as "$u" save --force >/dev/null 2>&1 || true; done; fi\n'}rm -f ${sq(appDir)}/.7server-deploying 2>/dev/null || true
echo "Deployment finished"
`;
}
