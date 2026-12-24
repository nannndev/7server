// What changed in an app's settings since its last successful deploy, and what it takes to make that live.
import { sq } from '../../databases/shell.js';
import { healthCheck } from './health.js';
import { pm2Functions } from './pm2Users.js';
import { isProxied } from './nginx.js';
import { hasWorkers, workerFunctions } from './processes.js';
import type { DeploySpec } from './types.js';

type Env = DeploySpec['env'];

const isDocker = (s: DeploySpec) => s.engine === 'docker' || s.engine === 'nixpacks';

export function workDirOf(s: Pick<DeploySpec, 'appName' | 'rootDir'>): string {
  const sub = s.rootDir.replace(/^\/+|\/+$/g, '');
  return `/var/www/${s.appName}${sub ? `/${sub}` : ''}`;
}

/** Names of the variables that were added, changed or removed. */
export function changedEnvKeys(before: Env, after: Env): { added: string[]; changed: string[]; removed: string[] } {
  const a = new Map(before.map((e) => [e.key, e.value]));
  const b = new Map(after.map((e) => [e.key, e.value]));
  return {
    added: [...b.keys()].filter((k) => !a.has(k)),
    changed: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)),
    removed: [...a.keys()].filter((k) => !b.has(k))
  };
}

// allowLockfileChanges and tunnelName only matter during the next deploy, watchPaths for the next push: the running app is the same with or without them.
const NOT_LIVE = new Set(['appName', 'commitSha', 'autoDeploy', 'watchPaths', 'allowLockfileChanges', 'tunnelName', 'env']);
const DEFAULTS: Record<string, unknown> = { exposure: 'public', healthCheckPath: '/' };
const asText = (v: unknown) => (v === undefined || v === false ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const effective = (s: DeploySpec, key: string) => {
  const v = (s as any)[key];
  return v === DEFAULTS[key] ? '' : asText(v);
};

/** The settings that differ from what is live. */
export function pendingChanges(spec: DeploySpec, live: DeploySpec | undefined): string[] {
  if (!live) return [];
  const keys = [...new Set([...Object.keys(spec), ...Object.keys(live)])].filter((k) => !NOT_LIVE.has(k) && effective(spec, k) !== effective(live, k));
  const env = changedEnvKeys(live.env, spec.env);
  if (env.added.length + env.changed.length + env.removed.length) keys.push('env');
  return keys;
}

// Bundlers replace these names by their value during the build. Nuxt's NUXT_PUBLIC_ is read at runtime.
const BUILD_TIME = /^(VITE|NEXT_PUBLIC|REACT_APP|VUE_APP|GATSBY|PUBLIC|NG_APP|EXPO_PUBLIC)_/;
const CACHES_ENV = /\bartisan\s+(config:cache|optimize)(?![:\w])/; // Laravel no longer reads .env after this

/** What makes these changed variables live. Null: nothing is needed. */
export function envNeeds(s: DeploySpec, keys: string[]): 'restart' | 'redeploy' | null {
  if (!keys.length) return null;
  // A container keeps the environment it was created with, also when it is restarted.
  if (isDocker(s)) return 'redeploy';
  const commands = [s.installCmd, s.buildCmd, s.preDeployCmd || '', s.postDeployCmd || ''].join('\n');
  if (CACHES_ENV.test(commands)) return 'redeploy';
  // Files served by Nginx: PHP reads .env on every request, the rest got its values in the build.
  if (!s.startCmd) return s.engine !== 'native_php' && s.buildCmd ? 'redeploy' : hasWorkers(s) ? 'restart' : null;
  const inBuild = !!s.buildCmd && (/\bgenerate\b/.test(s.buildCmd) || keys.some((k) => BUILD_TIME.test(k)));
  if (inBuild || keys.some((k) => new RegExp(`\\$\\{?${k}\\b`).test(commands))) return 'redeploy';
  return 'restart';
}

const quote = (v: string) => (v ? JSON.stringify(v.length > 200 ? `${v.slice(0, 200)}…` : v) : 'empty');

/** For the audit log: old and new settings, but only the names of env variables. */
export function describeChanges(before: DeploySpec, after: DeploySpec): string {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])] as Array<keyof DeploySpec>;
  const text = (s: DeploySpec, k: keyof DeploySpec) => asText(s[k]);
  const parts = keys
    .filter((k) => !['env', 'appName', 'commitSha', 'autoDeploy'].includes(k) && text(before, k) !== text(after, k))
    .map((k) => `${k}: ${quote(text(before, k))} -> ${quote(text(after, k))}`);
  const env = changedEnvKeys(before.env, after.env);
  const names = [...env.added.map((k) => `+${k}`), ...env.changed.map((k) => `~${k}`), ...env.removed.map((k) => `-${k}`)];
  if (names.length) parts.push(`env: ${names.join(' ')}`);
  return parts.join('; ');
}

export const canRestart = (s: DeploySpec) => (!!s.startCmd || hasWorkers(s)) && !isDocker(s);

/** Restarts a PM2 app so it reads .env again, and checks that it comes back. `s` is what is live, not what is saved. */
export function buildRestartScript(s: DeploySpec): string {
  return `set -eo pipefail
export PATH="$PATH:/usr/local/bin:/usr/local/go/bin:$HOME/.bun/bin:$HOME/.local/bin"
APP_NAME=${sq(s.appName)}
APP_DIR=${sq(`/var/www/${s.appName}`)}
has() { command -v "$1" >/dev/null 2>&1; }
port_probe() { (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null; }
# The site was set up by the deploy and stays as it is.
site_remap() { :; }
${pm2Functions}
${workerFunctions(s)}
holder=$(cat ${sq(`/var/www/.7server-lock-${s.appName}`)} 2>/dev/null || true)
if [ -n "$holder" ] && tr '\\0' ' ' 2>/dev/null < "/proc/$holder/cmdline" | grep -q bash; then
  echo "A deploy of ${s.appName} is running on this server. Restart it when that is finished."
  exit 1
fi
has pm2 || { echo "pm2 not found: deploy ${s.appName} again to set it up."; exit 1; }
cd ${sq(workDirOf(s))}
# A quote that is not closed would stop the app from starting: say so while the old process still runs.
if [ -f .7server-env.sh ]; then ( . ./.7server-env.sh ) || { echo "The app was not restarted."; exit 1; }; fi
pm2_own_home
restarted=""
for u in $(pm2_users); do
  for n in ${s.startCmd ? '"$APP_NAME" ' : ''}$(pm2_workers "$u"); do
    if pm2_as "$u" restart "$n" >/dev/null 2>&1; then
      # The health check of a worker counts restarts from here.
      pm2_as "$u" reset "$n" >/dev/null 2>&1 || true
      restarted=1
    fi
  done
done
pm2_own_home
[ -n "$restarted" ] || { echo "PM2 has no process named ${s.appName}. Deploy it again to start it."; exit 1; }
echo "PM2: ${s.appName} restarted"
${healthCheck(s, `7server-${s.appName}`).replaceAll('Deployment failed:', 'Restart failed:')}
check_workers
echo "${s.appName} runs with the new .env"
`;
}

/** Changing the port moves a PORT variable along, which would otherwise keep the old number in .env. */
export function movePort(before: DeploySpec, after: DeploySpec): DeploySpec {
  if (before.port === after.port || isDocker(after) || !isProxied(after)) return after;
  const names = new Set(['PORT', 'NITRO_PORT', 'NUXT_PORT']);
  return { ...after, env: after.env.map((e) => (names.has(e.key) && e.value === String(before.port) ? { ...e, value: String(after.port) } : e)) };
}
