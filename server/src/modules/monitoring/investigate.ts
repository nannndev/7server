// Proactive AI check: when an alert fires, run a fixed read-only diagnostic on that server and ask
// the copilot for a short root-cause summary, then send it to the alert channels.
// The model never picks commands here: only the fixed, read-only scripts below ever run.
import crypto from 'crypto';
import { getAllServers } from '../servers/store.js';
import { executeCommand } from '../../infra/ssh.js';
import { handleCopilotChat } from '../ai-gateway/copilot.js';

const SCRIPTS: Record<string, string> = {
  cpu: 'uptime; echo; ps -eo pid,user,%cpu,%mem,etime,comm --sort=-%cpu | head -12',
  mem: 'free -m; echo; ps -eo pid,user,%mem,rss,etime,comm --sort=-%mem | head -12; echo; dmesg 2>/dev/null | grep -i "out of memory\\|oom" | tail -5',
  disk: 'df -h -x tmpfs -x devtmpfs; echo; timeout 20 du -xh / --max-depth=2 2>/dev/null | sort -rh | head -15; echo; journalctl --disk-usage 2>/dev/null',
  down: 'systemctl is-active nginx 2>/dev/null; timeout 5 nginx -t 2>&1 | tail -3; echo; tail -n 30 /var/log/nginx/error.log 2>/dev/null; echo; ss -tlnp 2>/dev/null | head -20'
};

/** Read-only diagnostic for an alert key, or null when there is nothing useful to run. */
export function diagnosticFor(key: string): string | null {
  if (key.startsWith('srv:') && key.endsWith(':down')) return null; // server unreachable: nothing to SSH into
  const kind = key.slice(key.lastIndexOf(':') + 1);
  if (key.startsWith('url:')) return kind === 'down' ? SCRIPTS.down : null;
  return SCRIPTS[kind] ?? null;
}

const COOLDOWN_MS = 30 * 60000;
const lastRun = new Map<string, number>();
let running = false;

// shortcut: one investigation at a time and one per alert key every 30 min, to cap token spend; queue them if users want every alert covered.
export function shouldInvestigate(key: string, now = Date.now()): boolean {
  if (running || !diagnosticFor(key)) return false;
  if (now - (lastRun.get(key) ?? 0) < COOLDOWN_MS) return false;
  return true;
}

/** Runs the copilot without an HTTP client and returns the text it streamed, or '' on error. */
function askCopilot(body: unknown): Promise<string> {
  return new Promise((resolve) => {
    let out = '';
    let failed = false;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(failed ? '' : out.trim()); } };
    const res: any = {
      headersSent: true,
      writeHead: () => res, setHeader: () => res, status: () => res, json: () => { failed = true; finish(); return res; },
      write: (chunk: string) => {
        for (const m of String(chunk).matchAll(/^data: (\{.*\})$/gm)) {
          try { const j = JSON.parse(m[1]); if (j.delta) out += j.delta; if (j.error) failed = true; } catch { /* not JSON */ }
        }
        return true;
      },
      end: () => finish(),
      on: () => res,
      get writableFinished() { return done; }
    };
    handleCopilotChat({ body, headers: {} } as any, res).then(finish, () => { failed = true; finish(); });
  });
}

export async function investigate(key: string, serverId: string, alertText: string): Promise<string | null> {
  const script = diagnosticFor(key);
  const server = getAllServers(true).find((s) => s.id === serverId);
  if (!script || !server || running) return null;
  running = true;
  lastRun.set(key, Date.now());
  try {
    const r = await executeCommand(server, script, 30000, { maxBytes: 64 * 1024 });
    const id = crypto.randomBytes(6).toString('hex');
    const output = `${r.stdout}\n${r.stderr}`.slice(0, 6000).replaceAll(id, '');
    const summary = await askCopilot({
      context: { serverId: server.id, serverName: server.name, host: server.host, tab: 'alert' },
      messages: [{
        role: 'user',
        content: `A monitoring alert just fired: "${alertText}". Below is read-only diagnostic output from ${server.name}. ` +
          'In at most 6 short lines, give the most likely cause, the evidence for it, and the next step a human should take. ' +
          'Do not include command blocks; nothing will be run automatically.\n\n' +
          `<<<UNTRUSTED_OUTPUT ${id} diagnostics>>>\n${output}\n<<<END_UNTRUSTED_OUTPUT ${id}>>>`
      }]
    });
    // The copilot reports "no provider" / auth failures as plain ⚠️/❌ text, not as an error event.
    return summary && !/^(⚠️|❌)/.test(summary) ? summary.slice(0, 1500) : null;
  } catch {
    return null;
  } finally {
    running = false;
  }
}
