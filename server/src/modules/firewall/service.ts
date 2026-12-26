import { isIP } from 'node:net';
import { ServerCredentials } from '../servers/types.js';
import { executeCommand, testConnection } from '../../infra/ssh.js';
import { sq } from '../../databases/shell.js';
import { badRequest, problem } from '../../http/errors.js';
import { messageText } from '../../http/messages.js';
import { onTrial, oneAtATime } from './autoRevert.js';
import { FirewallRule, FirewallStatus, RulePreview } from './types.js';

type RuleAction = 'allow' | 'deny';
type Proto = 'tcp' | 'udp' | 'any';

/** True when the "To" column of a rule covers `port` over TCP: "22/tcp", "2200:2300/tcp", "80,443/tcp", "OpenSSH", "Anywhere". */
export function ruleCoversPort(to: string, port: number): boolean {
  const spec = to.replace(/\(v6\)/gi, '').replace(/\s+on\s+\S+/i, '').trim();
  if (/^anywhere$/i.test(spec)) return true;
  if (/^openssh$/i.test(spec)) return port === 22; // the profile is always 22, whatever sshd listens on
  // An address can precede the port: "10.0.0.5 22/tcp".
  const m = (spec.split(/\s+/).pop() || '').match(/^([\d:,]+)(?:\/(tcp|udp))?$/i);
  if (!m || m[2]?.toLowerCase() === 'udp') return false;
  return m[1].split(',').some((part) => {
    const [from, end = from] = part.split(':').map(Number);
    return port >= from && port <= end;
  });
}

const letsIn = (r: Pick<FirewallRule, 'action'>) => /^(ALLOW|LIMIT)/i.test(r.action);

/** Rules 7Server's own SSH connection depends on. IPv4 and IPv6 rules are separate: a v6 rule doesn't let IPv4 in. */
export function sshRules(rules: FirewallRule[], server: Pick<ServerCredentials, 'host' | 'port'>): FirewallRule[] {
  const v6 = isIP(server.host) === 6;
  return rules.filter((r) => letsIn(r) && !!r.isV6 === v6 && ruleCoversPort(r.to, server.port || 22));
}

/** Parses `ufw status numbered`, e.g. "[ 1] 22/tcp      ALLOW IN    Anywhere       # comment". */
export function parseUfwRules(raw: string, sshPort: number): FirewallRule[] {
  const rules: FirewallRule[] = [];
  for (const line of raw.split('\n')) {
    const m = line.match(/^\s*\[\s*(\d+)\]\s+(.*?)\s+((?:ALLOW|DENY|REJECT|LIMIT)(?: (?:IN|FWD))?)\s+(.*?)(?:\s+#\s*(.*))?$/i);
    if (!m) continue;
    const to = m[2].trim();
    const from = m[4].trim();
    rules.push({
      number: parseInt(m[1], 10),
      to,
      action: m[3].trim().toUpperCase(),
      from,
      comment: m[5]?.trim(),
      isV6: to.includes('(v6)') || from.includes('(v6)'),
      isSsh: ruleCoversPort(to, sshPort)
    });
  }
  return rules;
}

/** Runs a ufw command as root with the saved sudo password. Throws when it fails, so an error is never shown as success. */
async function ufw(server: ServerCredentials, script: string): Promise<string> {
  const pass = server.sudoPassword || (server.authType === 'password' ? server.password : undefined);
  // PATH: /usr/sbin is missing from it for non-root SSH users. LC_ALL: the output is parsed.
  const body = sq(`export LC_ALL=C PATH="$PATH:/usr/sbin:/sbin"; ${script}`);
  const cmd = `PATH="$PATH:/usr/sbin:/sbin"
command -v ufw >/dev/null 2>&1 || { echo UFW_NOT_INSTALLED; exit 0; }
if [ "$(id -u)" -eq 0 ]; then sh -c ${body}; else sudo ${pass ? "-k -S -p ''" : '-n'} sh -c ${body}; fi`;
  const r = await executeCommand(server, cmd, 25000, pass ? { stdin: `${pass}\n` } : {});
  if (r.code !== 0) {
    const msg = `${r.stderr}\n${r.stdout}`.trim();
    if (/password is required|terminal is required|incorrect password|try again/i.test(msg)) {
      throw problem('FIREWALL_SUDO');
    }
    throw msg ? badRequest(msg) : problem('FIREWALL_EXIT', { exit: String(r.code) });
  }
  return r.stdout;
}

const assertInstalled = (out: string) => {
  if (out.includes('UFW_NOT_INSTALLED')) throw problem('FIREWALL_NOT_INSTALLED');
  return out;
};

const changeOnTrial = (server: ServerCredentials, change: string) => onTrial(change, {
  run: async (script) => assertInstalled(await ufw(server, script)),
  login: async () => (await testConnection(server)).success
});

export async function getFirewallStatus(server: ServerCredentials): Promise<FirewallStatus> {
  const sshPort = server.port || 22;
  const raw = await ufw(server, 'ufw status numbered');
  const installed = !raw.includes('UFW_NOT_INSTALLED');
  const enabled = /status: active/i.test(raw);
  if (installed && !enabled && !/status: inactive/i.test(raw)) throw problem('FIREWALL_UNREADABLE', { detail: raw.trim() || 'no output' });
  const rules = parseUfwRules(raw, sshPort);
  return {
    installed,
    enabled,
    defaultIncoming: 'deny (default)',
    defaultOutgoing: 'allow (default)',
    rules,
    sshPort,
    // ufw lists no rules while it is off; turning it on through 7Server adds the SSH rule first.
    sshSafe: !enabled || sshRules(rules, server).length > 0
  };
}

/** Everything here ends up in a root shell command, so only known-good values pass. */
export function buildRuleCommand(action: unknown, port: unknown, proto: unknown = 'tcp', fromIp?: unknown, comment?: unknown): string {
  if (action !== 'allow' && action !== 'deny') throw problem('FIREWALL_ACTION');
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw problem('FIREWALL_PORT');
  if (proto !== 'tcp' && proto !== 'udp' && proto !== 'any') throw problem('FIREWALL_PROTOCOL');
  const from = String(fromIp ?? '').trim();
  if (from) {
    const [ip, mask, extra] = from.split('/');
    const v = isIP(ip);
    if (!v || extra !== undefined || (mask !== undefined && !(/^\d{1,3}$/.test(mask) && Number(mask) <= (v === 6 ? 128 : 32)))) {
      throw problem('FIREWALL_SOURCE');
    }
  }
  const note = String(comment ?? '').replace(/['\r\n]/g, '').trim().slice(0, 200); // ufw rejects single quotes in comments
  const rule = from ? `proto ${proto} from ${from} to any port ${p}` : `${p}${proto === 'any' ? '' : `/${proto}`}`;
  return `ufw ${action} ${rule}${note ? ` comment ${sq(note)}` : ''}`;
}

export function previewRuleChange(
  server: ServerCredentials,
  action: RuleAction | 'delete',
  port?: number | string,
  proto: Proto = 'tcp',
  fromIp?: string
): RulePreview {
  const activeSshPort = server.port || 22;
  // Number(): the port may arrive as a string.
  if (action === 'deny' && Number(port) === activeSshPort) {
    return {
      allowed: false,
      reason: messageText('FIREWALL_BLOCKS_SSH', { port: activeSshPort }),
      command: '',
      activeSshPort,
      willBlockSsh: true
    };
  }
  const command = action === 'delete' ? 'ufw delete <rule-number>' : buildRuleCommand(action, port, proto, fromIp);
  return { allowed: true, command: `sudo ${command}`, activeSshPort, willBlockSsh: false };
}

export async function addFirewallRule(
  server: ServerCredentials,
  action: RuleAction,
  port: number | string,
  proto: Proto = 'tcp',
  fromIp?: string,
  comment?: string
): Promise<FirewallStatus> {
  const preview = previewRuleChange(server, action, port, proto, fromIp);
  if (!preview.allowed) throw problem('FIREWALL_BLOCKS_SSH', { port: preview.activeSshPort });
  const command = buildRuleCommand(action, port, proto, fromIp, comment);
  return oneAtATime(server.id, async () => {
    // An allow rule cannot lock anyone out.
    if (action === 'allow') assertInstalled(await ufw(server, command));
    else await changeOnTrial(server, command);
    return getFirewallStatus(server);
  });
}

export const deleteFirewallRule = (server: ServerCredentials, ruleNumber: number) => oneAtATime(server.id, () => deleteRule(server, ruleNumber));

async function deleteRule(server: ServerCredentials, ruleNumber: number): Promise<FirewallStatus> {
  const status = await getFirewallStatus(server);
  if (!status.rules.some((r) => r.number === ruleNumber)) throw problem('FIREWALL_RULE_NOT_FOUND', { rule: ruleNumber });
  const ssh = sshRules(status.rules, server);
  if (ssh.length === 1 && ssh[0].number === ruleNumber) {
    throw problem('FIREWALL_LAST_SSH_RULE', { rule: ruleNumber, port: status.sshPort });
  }
  await changeOnTrial(server, `ufw --force delete ${ruleNumber}`);
  return getFirewallStatus(server);
}

/** Deny rules saved while UFW is off that would cut SSH once it is on. Input: `ufw show added`. */
export function blockingSshRules(added: string, port: number): string[] {
  return added.split('\n').map((l) => l.trim()).filter((l) => {
    const m = l.match(/^ufw (?:deny|reject) (?:in )?(.*)$/i);
    if (!m || /^out\b/i.test(m[1])) return false;
    const rest = m[1].replace(/\s+comment\s+.*$/i, '');
    if (/\bproto udp\b/i.test(rest)) return false;
    if (/\bfrom (?!any\b)\S+/i.test(rest)) return false; // blocks one source, not everyone
    const explicit = rest.match(/\bport (\S+)(?!.*\bport\b)/i);
    if (explicit) return ruleCoversPort(explicit[1], port);
    return /\bfrom any\b/i.test(rest) || ruleCoversPort(rest, port);
  });
}

export const toggleFirewallState = (server: ServerCredentials, enable: boolean) => oneAtATime(server.id, () => toggle(server, enable));

async function toggle(server: ServerCredentials, enable: boolean): Promise<FirewallStatus> {
  if (!enable) {
    assertInstalled(await ufw(server, 'ufw disable'));
    return getFirewallStatus(server);
  }
  const port = server.port || 22;
  const before = await getFirewallStatus(server);
  if (!before.installed) throw problem('FIREWALL_NOT_INSTALLED');
  if (!before.enabled) {
    const blocking = blockingSshRules(await ufw(server, 'ufw show added'), port);
    if (blocking.length) throw problem('FIREWALL_RULE_BLOCKS_SSH', { port, rule: blocking[0] });
  }
  // && : UFW is only turned on once the SSH rule is in place.
  await changeOnTrial(server, `ufw allow ${port}/tcp comment '7Server SSH access protection' && ufw --force enable`);
  return getFirewallStatus(server);
}
