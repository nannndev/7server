// Runs a script as root on a server whose SSH user may be a normal sudo user.
import { executeCommand } from './ssh.js';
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

export function executeAsRoot(target: ServerCredentials, script: string, timeoutMs?: number): Promise<CommandResult> {
  const pass = target.sudoPassword || (target.authType === 'password' ? target.password : undefined);
  return executeCommand(target, rootCommand(script, !!pass), timeoutMs, pass ? { stdin: `${pass}\n` } : {});
}
