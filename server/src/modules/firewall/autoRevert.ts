// Firewall changes that can lock 7Server out are made on trial: the server itself puts the old rules back
// after a while, unless 7Server proves that it can still log in. So it works even when nobody can reach the server.
import { problem } from '../../http/errors.js';

/** Long enough for two login attempts, short enough for a proxy in front of 7Server (Nginx waits 60 seconds). */
export const TRIAL_SECONDS = 40;

// Where ufw keeps the rules added with its commands. Old versions use /lib.
const RULE_FILES = '/etc/ufw/user.rules /etc/ufw/user6.rules /lib/ufw/user.rules /lib/ufw/user6.rules';

/** Root script: saves the rules, starts the countdown, then makes the change. Prints the folder of the trial. */
export const trialScript = (change: string, seconds = TRIAL_SECONDS) => `T=$(mktemp -d /run/7server-ufw.XXXXXXXX) || exit 1
for f in ${RULE_FILES}; do
  [ ! -f "$f" ] || { mkdir -p "$T/old\${f%/*}" && cp -p "$f" "$T/old$f"; } || { rm -rf "$T"; exit 1; }
done
if ufw status | grep -qi '^status: active'; then touch "$T/was-on"; fi
cat > "$T/undo.sh" <<'UNDO'
T=$1
sleep ${seconds}
# Renaming works for one side only: this script, or 7Server that keeps the change.
mv "$T/trial" "$T/undoing" 2>/dev/null || exit 0
[ -e "$T/was-on" ] || ufw --force disable
ok=1
for f in ${RULE_FILES}; do
  [ ! -f "$T/old$f" ] || cp -p "$T/old$f" "$f" || ok=
done
[ ! -e "$T/was-on" ] || ufw reload || ok=
[ -z "$ok" ] || rm -rf "$T"
UNDO
touch "$T/trial"
# A session of its own, so that it outlives the SSH connection.
setsid sh "$T/undo.sh" "$T" >/dev/null 2>&1 </dev/null &
( ${change} ) || { rc=$?; rm -rf "$T"; exit $rc; }
echo "7SERVER_TRIAL $T"`;

const keepScript = (dir: string) => `if mv ${dir}/trial ${dir}/kept 2>/dev/null; then rm -rf ${dir}; echo 7SERVER_KEPT; fi`;
const undoneScript = (dir: string) => `[ -e ${dir} ] || echo 7SERVER_UNDONE`;

export interface TrialDeps {
  /** Runs a script as root on the server and returns its output. */
  run: (script: string) => Promise<string>;
  /** Logs in on a new connection. An open one says nothing: ufw lets those through whatever the rules are. */
  login: () => Promise<boolean>;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
  seconds?: number;
}

/** Makes the change and keeps it only if 7Server can still log in. Otherwise waits until it is undone, and throws. */
export async function onTrial(change: string, { run, login, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, seconds = TRIAL_SECONDS }: TrialDeps): Promise<void> {
  const out = await run(trialScript(change, seconds));
  const started = now(); // a little after the countdown on the server
  const dir = out.match(/^7SERVER_TRIAL (\/run\/7server-ufw\.\w+)$/m)?.[1];
  if (!dir) throw problem('FIREWALL_EXIT', { exit: out.trim().slice(-200) || '?' });

  let reachable = await login();
  // One lost connection should not undo a good change. A login can take 15 seconds to fail.
  if (!reachable && now() - started < (seconds * 1000) / 2) {
    await sleep(1500);
    reachable = await login();
  }
  if (reachable && (await run(keepScript(dir))).includes('7SERVER_KEPT')) return;

  await sleep(Math.max(0, started + (seconds + 1) * 1000 - now()));
  // Reloading ufw takes a few seconds on a small server.
  const giveUp = started + (seconds + 15) * 1000;
  for (;;) {
    if (await run(undoneScript(dir)).then((o) => o.includes('7SERVER_UNDONE'), () => false)) throw problem('FIREWALL_REVERTED');
    if (now() >= giveUp) throw problem('FIREWALL_NOT_REVERTED');
    await sleep(2000);
  }
}

const busy = new Map<string, Promise<unknown>>();
/** One change at a time per server: undoing one would also remove a rule that was added in the meantime. */
export function oneAtATime<T>(serverId: string, fn: () => Promise<T>): Promise<T> {
  const mine = (busy.get(serverId) ?? Promise.resolve()).then(fn, fn);
  busy.set(serverId, mine);
  const done = () => { if (busy.get(serverId) === mine) busy.delete(serverId); };
  mine.then(done, done);
  return mine;
}
