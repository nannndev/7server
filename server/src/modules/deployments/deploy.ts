// Real git deployment: validates the wizard's spec and builds one bash script run via executeSoftwareScript.
import { sq } from '../../databases/shell.js';
import { DeploySpec } from './types.js';
import { buildInstallBlock, buildCompileBlock } from './buildBlocks.js';
import { dockerRun } from './docker.js';
import { pm2Run } from './pm2.js';
import { nginxSite } from './nginx.js';
import { rollbackFunctions } from './rollback.js';
import { healthCheck } from './health.js';

// Re-export all sub-modules for clean backward compatibility
export * from './types.js';
export * from './buildBlocks.js';
export * from './docker.js';
export * from './pm2.js';
export * from './nginx.js';
export * from './remove.js';

export function formatDotenvValue(val: string): string {
  if (val === '') return '';
  const trimmed = val.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return val;
  }
  if (/[\s#"'\\]/.test(val) || val.includes('\n')) {
    const escaped = val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return val;
}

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

/** Lines starting with "@@STAGE <id>" let the UI move its pipeline stages; the rest is plain build output. */
export function buildDeployScript(s: DeploySpec, token?: string): string {
  const appDir = `/var/www/${s.appName}`;
  const workDir = s.rootDir === '/' ? appDir : `${appDir}/${s.rootDir.replace(/^\/+|\/+$/g, '')}`;
  const url = `https://github.com/${s.repo}.git`;
  // Header instead of a token-in-URL: nothing ends up in .git/config. shortcut: the header is briefly visible in ps on the VPS; use a git credential helper if that matters.
  const auth = token ? `-c http.extraHeader=${sq(`Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`)} ` : '';
  const site = `7server-${s.appName}`;
  const isDocker = s.engine === 'docker' || s.engine === 'nixpacks';
  const envKeys = new Set(s.env.map((e) => e.key.toUpperCase()));
  const defaultRuntimeEnv: Array<{ key: string; value: string }> = [];
  if (!isDocker) {
    if (!envKeys.has('PORT')) defaultRuntimeEnv.push({ key: 'PORT', value: String(s.port) });
    if (!envKeys.has('NITRO_PORT')) defaultRuntimeEnv.push({ key: 'NITRO_PORT', value: String(s.port) });
    if (!envKeys.has('NUXT_PORT')) defaultRuntimeEnv.push({ key: 'NUXT_PORT', value: String(s.port) });
  }
  if (!envKeys.has('HOST')) defaultRuntimeEnv.push({ key: 'HOST', value: '0.0.0.0' });
  if (!envKeys.has('NITRO_HOST')) defaultRuntimeEnv.push({ key: 'NITRO_HOST', value: '0.0.0.0' });
  if (!envKeys.has('NUXT_HOST')) defaultRuntimeEnv.push({ key: 'NUXT_HOST', value: '0.0.0.0' });
  if (!envKeys.has('HOSTNAME')) defaultRuntimeEnv.push({ key: 'HOSTNAME', value: '0.0.0.0' });
  const allEnv = [...s.env, ...defaultRuntimeEnv];
  const envLines = allEnv.map((e) => `printf '%s=%s\\n' ${sq(e.key)} ${sq(formatDotenvValue(e.value))}`).join('\n');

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

DEPLOY_SUCCESS=0
${rollbackFunctions(s, appDir, site)}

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
    docker rm -f ${sq(`7server-${s.appName}`)} >/dev/null 2>&1 || true`
    : 'pm2_delete_app'}
  return 0
}

cleanup_on_failure() {
  local rc=$?
  [ "$DEPLOY_SUCCESS" = "1" ] && return 0
  # Bringing the old version back must finish even if the connection drops or the deploy is cancelled.
  trap - ERR
  # ":" and not "": ignored signals are inherited, and an app started here would then ignore SIGTERM.
  trap : HUP INT TERM PIPE
  set +e
  echo "=== DEPLOYMENT FAILED (exit code $rc) ===" >&2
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
trap 'EXITING=1; cleanup_on_failure; rm -f "$LOCK"' EXIT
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
# npm/Nuxt/Next builds need ~1.5-2GB; without swap a small VPS thrashes instead of failing, which looks like a hang.
mem=$(free -m | awk '/^Mem:/{print $2}'); swp=$(free -m | awk '/^Swap:/{print $2}')
if [ "$swp" -eq 0 ] && [ "$mem" -lt 3000 ]; then
  echo "Low memory: \${mem}MB RAM and no swap. Creating a 2GB swap file so the build doesn't run out of memory."
  if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048; chmod 600 /swapfile; mkswap /swapfile >/dev/null; fi
  swapon /swapfile 2>/dev/null || true
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
command -v git >/dev/null 2>&1 || { echo "git is not installed on this server (install it from Software)"; exit 1; }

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
touch ${sq(appDir)}/.7server-deploying 2>/dev/null || true

step env
[ -d ${sq(workDir)} ] || { echo "Root directory ${s.rootDir} not found in repository"; exit 1; }
cd ${sq(workDir)}
export PATH="$PWD/node_modules/.bin:${sq(appDir)}/node_modules/.bin:$PATH"
( umask 022
{
  if [ -f .env.example ]; then
    grep -E '^[A-Za-z_][A-Za-z0-9_]*=' .env.example 2>/dev/null || true
  fi
${envLines || ':'}
} | tr -d '\\r' | awk -F= '/^[A-Za-z_][A-Za-z0-9_]*=/{k=$1; lines[k]=$0; if(!(k in seen)){order[++n]=k; seen[k]=1}} END{for(i=1;i<=n;i++) print lines[order[i]]}' > .env )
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
` : ''}${s.nodeMajor && !isDocker ? `if command -v node >/dev/null 2>&1; then
  have=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$have" -lt ${s.nodeMajor} ]; then echo "This app needs Node ${s.nodeMajor}+, server has $(node -v). Upgrade Node in Software, then retry."; exit 1; fi
fi
` : ''}${s.installCmd && !isDocker ? buildInstallBlock(s, appDir) : 'echo "No install step"'}

step build
${s.buildCmd && !isDocker ? buildCompileBlock(s, appDir) : 'echo "No build step"'}

step process
${isDocker ? dockerRun(s, appDir) : s.startCmd ? pm2Run(s, appDir) : s.domain ? 'echo "No start command: serving static files with Nginx"' : `command -v nginx >/dev/null 2>&1 || { echo "No start command and no domain: this static site needs Nginx (install it from Software) to be served on port ${s.port}"; exit 1; }
if ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE ':${s.port}$' && [ ! -f /etc/nginx/sites-available/${site} ]; then echo "Port ${s.port} is already used by another app. Pick a free Internal Port."; exit 1; fi
echo "No start command: serving static files with Nginx on port ${s.port}"`}
${s.postDeployCmd ? `
echo "Running post-deploy command: ${s.postDeployCmd.replace(/"/g, '\\"')}"
run_step ${sq(`cd ${sq(workDir)} && ${s.postDeployCmd}`)}
` : ''}
step health
mark_swapped
${nginxSite(s, site, workDir)}
${healthCheck(s, site)}
${s.domain ? '' : `echo "No domain set: the app is served directly on port ${s.port} (not through Nginx). Add a domain to get Nginx + SSL."`}
${s.autoSsl && s.domain && s.exposure !== 'none' ? `if command -v certbot >/dev/null 2>&1; then
  echo "Issuing Let's Encrypt SSL certificate for ${s.domain}..."
  certbot --nginx -d ${sq(s.domain)} --non-interactive --agree-tos --register-unsafely-without-email --redirect || echo "Warning: Auto-SSL failed (ensure DNS A/AAAA record points to this server)"
else
  echo "Warning: certbot is not installed; skipping Auto-SSL (install certbot from Software)"
fi
` : ''}DEPLOY_SUCCESS=1
drop_previous
rm -f ${sq(appDir)}/.7server-deploying 2>/dev/null || true
echo "Deployment finished"
`;
}
