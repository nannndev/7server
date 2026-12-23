// Runs a script as root on a server whose SSH user may be a normal sudo user.
import crypto from 'node:crypto';
import { executeCommand, executeCommandStream } from './ssh.js';
import { sq } from '../databases/shell.js';
import type { CommandResult, ServerCredentials } from '../modules/servers/types.js';

/**
 * Root runs the script directly, others go through sudo (saved password, or passwordless). Without either it still
 * runs as the SSH user, which is enough when that user owns the files, and a failure says how to give it sudo.
 * HOME stays the SSH user's, so client logins such as ~/.my.cnf keep working.
 */
export function rootCommand(script: string, hasPassword: boolean): string {
  // -k: always read the password line, so it can never reach the script's own stdin.
  const viaSudo = hasPassword
    ? `else sudo -k -S -p '' env HOME="$HOME" bash -c "$SCRIPT"`
    : `elif sudo -n true 2>/dev/null; then sudo -n env HOME="$HOME" bash -c "$SCRIPT"
else bash -c "$SCRIPT" || { CODE=$?; echo "This ran without sudo. If it needs root, save the password in Edit server → Sudo password." >&2; exit $CODE; }`;
  return `SCRIPT=${sq(script)}
if [ "$(id -u)" -eq 0 ]; then bash -c "$SCRIPT"
${viaSudo}
fi`;
}

const sudoPass = (target: ServerCredentials) => target.sudoPassword || (target.authType === 'password' ? target.password : undefined);

export function executeAsRoot(target: ServerCredentials, script: string, timeoutMs?: number): Promise<CommandResult> {
  const pass = sudoPass(target);
  return executeCommand(target, rootCommand(script, !!pass), timeoutMs, pass ? { stdin: `${pass}\n` } : {});
}

/** The command line of a tagged script holds this, so it can be found and stopped. */
export const tagScript = (script: string, id: string) => `# 7server-run:${id}\n${script}\nexit $?`;

/**
 * Stops a tagged script with everything it started, then waits until it has cleaned up. Children go first: bash only
 * runs its traps once the command it waits for has ended. Children that ignore the signal are killed after 10 seconds, so
 * the script can still clean up; the script itself only after 20.
 */
export const stopTagged = (id: string) => `command -v pgrep >/dev/null || exit 1
tree() { local p; for p in "$@"; do tree $(pgrep -P "$p"); echo "$p"; done; }
# [n]: this script must not find itself.
SCRIPT=" $(pgrep -f '7server-ru[n]:${id}' | tr '\\n' ' ')"
ALL=$(tree $SCRIPT)
[ -n "$ALL" ] || exit 0
kill -TERM $ALL 2>/dev/null
for i in $(seq 1 50); do
  ALIVE=; for p in $ALL; do ! kill -0 "$p" 2>/dev/null || ALIVE="$ALIVE $p"; done
  [ -n "$ALIVE" ] || exit 0
  for p in $ALIVE; do
    case "$SCRIPT" in *" $p "*) [ "$i" -ge 40 ] ;; *) [ "$i" -ge 20 ] ;; esac && kill -KILL "$p" 2>/dev/null
  done
  sleep 0.5
done
exit 1`;

/**
 * Like executeAsRoot, for long scripts: live output, and a timeout or cancel also ends the script on the server.
 * Closing the SSH connection alone would leave it running there.
 */
export async function streamAsRoot(
  target: ServerCredentials,
  script: string,
  { onChunk = () => {}, timeoutMs, signal }: { onChunk?: (chunk: string) => void; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<CommandResult> {
  const id = crypto.randomBytes(8).toString('hex');
  const pass = sudoPass(target);
  let res: CommandResult;
  try {
    res = await executeCommandStream(target, rootCommand(tagScript(script, id), !!pass), onChunk, timeoutMs, { ...(pass ? { stdin: `${pass}\n` } : {}), signal });
  } catch (err: any) {
    if (err?.name !== 'AbortError' && err?.name !== 'TimeoutError') throw err;
    const stopped = await executeAsRoot(target, stopTagged(id), 40_000).then((r) => r.code === 0, () => false);
    if (!stopped) err.message += '. It could not be stopped on the server and may still be running there.';
    throw err;
  }
  if (res.lost) throw new Error('The SSH connection was lost before the script finished. It may still be running on the server.');
  return res;
}
