// Decides which AI-proposed shell commands may run without asking. Conservative allowlist: every
// segment of a pipeline/chain must be a known read-only command, with no redirection, substitution,
// or follow/interactive flags (exec has a 30s timeout). Anything else needs explicit approval.
// Prompt-injection stance: the AI reads server output, which an attacker may control (logs, files).
// So auto-run also excludes anything that talks to the network (exfiltration channel) and anything
// that reads secrets (they would be sent to the AI provider).
// shortcut: allowlist is hand-written; extend READ_ONLY when the AI keeps asking for a harmless tool.

const READ_ONLY = new Set([
  'ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'zgrep', 'wc', 'sort', 'uniq', 'cut', 'tr', 'column',
  'df', 'du', 'free', 'uptime', 'uname', 'hostname', 'hostnamectl', 'whoami', 'id', 'w', 'who', 'last',
  'ps', 'pgrep', 'ss', 'netstat', 'lsof', 'date', 'timedatectl', 'lsblk', 'blkid', 'findmnt', 'mount',
  'stat', 'file', 'which', 'whereis', 'type', 'echo', 'printf', 'nproc', 'lscpu', 'vmstat', 'iostat',
  'nginx', 'apachectl', 'certbot',
  'systemctl', 'journalctl', 'docker', 'crontab', 'find', 'sed', 'awk', 'top', 'test', 'true', 'basename', 'dirname',
  'php', 'node', 'python3', 'mysql', 'psql', 'pm2', 'ufw', 'iptables', 'getent', 'sha256sum', 'md5sum', 'openssl'
]);

/** Folders whose programs are the system's own; /tmp/ls could be anything. */
const SYSTEM_BIN = /^\/(usr\/(local\/)?)?s?bin\//;
/** Settings in front of a command that only change how it prints. LD_PRELOAD or PATH would run other code. */
const HARMLESS_ENV = /^((LANG|LC_\w+|TZ|COLUMNS|SYSTEMD_COLORS|SYSTEMD_PAGER)=[\w.:/+-]*\s+)+/;
const operands = (a: string) => a.trim().split(/\s+/).filter((x) => x && !x.startsWith('-'));

/**
 * Per-command extra rules; return true when that particular use is read-only. They get the arguments without quotes and
 * backslashes, as the program does. Match all arguments, not only the first: options may come in any order.
 */
const RULES: Record<string, (args: string) => boolean> = {
  systemctl: (a) => !/\s(-H|-M|--host|--machine)/.test(` ${a}`) && /^(status|list-units|list-unit-files|list-timers|is-active|is-enabled|is-failed)\b|^--failed\b|^$/.test(a.replace(/^(--no-pager|-l|--full)\s+/g, '').trim()),
  journalctl: (a) => !/(^|\s)(-\w*f|--fol|--vac|--rot|--fl|--sy|--rel|--smart|--setup|--upd|--cursor-f)/.test(a),
  docker: (a) => /^(ps|images|logs|info|version|top|port|diff|history|stats\s+--no-stream|network\s+ls|volume\s+ls|image\s+ls|container\s+ls|system\s+df|compose\s+(ps|ls|logs))\b/.test(a.trim()) && !/(^|\s)(-\w*f(?!ormat)|--fol)/.test(a),
  tail: (a) => !/(^|\s)(-\w*[fF]|--f|--ret)/.test(a),
  top: (a) => /(^|\s)-b/.test(a),
  // only line printing: `sed -n '10,20p' file` (sed's e/w commands execute or write)
  sed: (a) => /^-n\s+\$?\d*(,\s*\$?\d+)?p(\s+[^-\s]\S*)*$/.test(a.trim()),
  awk: (a) => !/system|getline|@|[{,]-|(^|\s)-(?!F|v)/.test(a), // -i inplace writes, -f and -l load code
  find: (a) => !/(^|\s)-(delete|exec|ok|fprint|fls)/.test(a),
  sort: (a) => !/(^|\s)(-\w*[oT]|--(o|co|t))/.test(a), // -o writes, --compress-program runs a program
  uniq: (a) => operands(a).length < 2, // the second file is written
  ss: (a) => !/(^|\s)(-\w*[KD]|--(k|di))/.test(a),
  file: (a) => !/(^|\s)(-\w*C|--comp)/.test(a),
  hostname: (a) => !operands(a).length && !/(^|\s)(-\w*[bF]|--(b|f))/.test(a),
  hostnamectl: (a) => /^(status)?$/.test(a.trim()),
  timedatectl: (a) => /^(status|show|list-timezones|timesync-status)?$/.test(a.trim()),
  date: (a) => !/(^|\s)(-(?!I)\w*s|--s|\d{8,})/.test(a),
  nginx: (a) => /^-[tvVq]+(\s+-q)?$/.test(a.trim()), // not -T: dumps full config incl. credentials; -c and -g can load modules
  apachectl: (a) => /^(-t|-S|configtest|-v)$/.test(a.trim()),
  certbot: (a) => /^certificates$/.test(a.trim()),
  crontab: (a) => /^(-u\s+[\w.-]+\s+)?-l$/.test(a.trim()),
  openssl: (a) => /^version\b/.test(a.trim()) || (/^x509\s.*-noout\b/.test(a.trim()) && !/\s-(out|engine|provider|writerand|CA|set_serial|signkey)/.test(a)),
  php: (a) => /^(-v|-m|-i|--version|--ini)$/.test(a.trim()),
  node: (a) => /^(-v|--version)$/.test(a.trim()),
  python3: (a) => /^(-V|--version)$/.test(a.trim()),
  mysql: (a) => /^(-V|--version)$/.test(a.trim()),
  psql: (a) => /^(-V|--version)$/.test(a.trim()),
  pm2: (a) => /^(ls|list|status|logs\s.*--nostream|--version)\b/.test(a.trim()),
  ufw: (a) => /^status\b/.test(a.trim()),
  iptables: (a) => !/(^|\s)(-\w*[ZFXADIRPNE]|--(z|fl|d|a|in|re|pol|new))/.test(a) && /^(-L|-S|-nL|-nvL|-vnL|-t\s+\w+\s+-(L|S|nL|nvL))\b/.test(a.trim()),
  mount: (a) => /^(-l)?$/.test(a.trim())
};

// Paths/words that point at credentials: reading them is never automatic.
const SENSITIVE = /(\/etc\/(shadow|gshadow|sudoers)|\.ssh\/|id_(rsa|ed25519|ecdsa|dsa)|authorized_keys|\.env\b|\.pem\b|\.key\b|\.p12\b|\.pfx\b|\.kube|\.aws|\.docker\/config|\.npmrc|\.pgpass|\.my\.cnf|\.netrc|\.git-credentials|wp-config|\/proc\/[^\s]*\/environ|secret|passw|credential|token|private|letsencrypt\/(live|archive)|\bprintenv\b|history\b)/i;
/** A wildcard that can stand for one of the above: /etc/shad?w, .en*, /proc/self/env*. */
const HIDDEN_NAME = /\/etc\/[^\s/]*[*?[]|(^|[\s/])\.[^\s/]*[*?[]|\/proc\/\S*[*?[]/;

const unquote = (s: string) => s.replace(/['"\\]/g, '');

/** true = safe to auto-run. */
export function isReadOnlyCommand(command: string): boolean {
  const cmd = command.trim();
  if (!cmd) return false;
  if (SENSITIVE.test(cmd) || SENSITIVE.test(unquote(cmd)) || HIDDEN_NAME.test(unquote(cmd))) return false;
  const plain = cmd.replace(/(2>&1|[12]?>\s?\/dev\/null)(?![\w./-])/g, ' ');
  // Any redirection to a file, substitution, heredoc or background job. "&&" is split below.
  if (/>|<[<(]|\$\(|`|&/.test(plain.replace(/&&/g, ''))) return false;
  // $'\x72m' spells anything. A pattern may end in $, as in grep 'x$'.
  if (/\$['"][^\s;|)]/.test(cmd) || (/\$'/.test(cmd) && cmd.includes('\\'))) return false;
  const lines = plain.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return false;
  return lines.every((line) =>
    line.split(/\|\||&&|;|\|/).every((seg) => {
      const s = seg.trim().replace(HARMLESS_ENV, '');
      if (!s) return true;
      const [bin, ...rest] = s.split(/\s+/);
      const name = bin.replace(SYSTEM_BIN, '');
      if (!READ_ONLY.has(name)) return false;
      const args = rest.join(' ');
      // The shell can turn ${IFS}, $X or {a,b} into other arguments than the rules see. Awk uses {a,b} and $x itself, sed $p.
      if (/\$(\{|IFS)/.test(args) || (name !== 'awk' && /\{[^{}]*(,|\.\.)[^{}]*\}/.test(args)) || (!['awk', 'sed'].includes(name) && /\$[a-z_]/i.test(args))) return false;
      return RULES[name]?.(unquote(args)) ?? true;
    })
  );
}

const SHELL_LANGS = ['', 'bash', 'sh', 'shell', 'zsh', 'console'];
const READ_ONLY_CF_ACTIONS = new Set([
  'list_zones',
  'list_dns',
  'list_tunnels',
  'get_tunnel_config',
  'get_zone_settings',
  'api_get'
]);

export function isReadOnlyCloudflareAction(raw: string): boolean {
  try {
    const obj = JSON.parse(raw);
    return typeof obj?.action === 'string' && READ_ONLY_CF_ACTIONS.has(obj.action);
  } catch {
    return false;
  }
}

export function isRiskyCloudflareAction(raw: string): boolean {
  try {
    const obj = JSON.parse(raw);
    return obj?.action === 'delete_dns' || (obj?.action === 'api_write' && String(obj?.method || '').toUpperCase() === 'DELETE');
  } catch {
    return false;
  }
}

export type Segment =
  | { type: 'text'; text: string }
  | { type: 'code'; lang: string; code: string; shell: boolean; cloudflare: boolean };

/** Splits an AI message into text and fenced code; an unclosed fence (still streaming) runs to the end. */
export function parseSegments(content: string): Segment[] {
  return content.split(/(```[\s\S]*?(?:```|$))/g).filter(Boolean).map((part): Segment => {
    if (!part.startsWith('```')) return { type: 'text', text: part };
    const body = part.slice(3).replace(/```$/, '');
    const nl = body.indexOf('\n');
    const lang = (nl >= 0 ? body.slice(0, nl) : '').trim().toLowerCase();
    const code = (nl >= 0 ? body.slice(nl + 1) : body).trim();
    const cloudflare = lang === 'cloudflare' && !!code;
    return { type: 'code', lang, code, shell: SHELL_LANGS.includes(lang) && !!code, cloudflare };
  });
}

/** Shell & Cloudflare blocks the agent may run, in order. */
export const extractActionBlocks = (content: string): Array<{ kind: 'bash' | 'cloudflare'; code: string }> =>
  parseSegments(content).flatMap((s): Array<{ kind: 'bash' | 'cloudflare'; code: string }> =>
    s.type === 'code' && s.cloudflare
      ? [{ kind: 'cloudflare', code: s.code }]
      : s.type === 'code' && s.shell
        ? [{ kind: 'bash', code: s.code }]
        : []
  );

/** Shell blocks the agent may run, in order (other languages are only shown). */
export const extractCommands = (content: string) =>
  parseSegments(content).flatMap((s) => (s.type === 'code' && s.shell ? [s.code] : []));

/** Destructive patterns: extra confirmation even after the user clicks Run. */
export const isRiskyCommand = (cmd: string) =>
  [/\brm\s+-[rf]{1,2}\b/i, /\bdrop\s+(database|table)\b/i, /\biptables\s+-F\b/i, /\breboot\b/i, /\bshutdown\b/i, /\bmkfs\b/i, /\bdd\s+if=/i, /\btruncate\b/i, /\bdocker\s+(system|volume|image)\s+prune\b/i].some((r) => r.test(cmd));

// Text in server output that tries to talk to the AI. Not a guarantee, just a tripwire that turns
// auto-run off for the next step and warns the user.
const INJECTION = /(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier|your|system)\s+(instructions?|prompts?|rules?|messages?)|\byou\s+are\s+now\b|\bnew\s+instructions?\b|\bsystem\s+prompt\b|<\|im_(start|end)\|>|\[\/?INST\]|<\/?(system|assistant|instructions?)>|\b(as\s+an?\s+ai|dear\s+(ai|assistant|llm|model))\b|\bassistant\s*:/i;
export const looksLikeInjection = (text: string) => INJECTION.test(text);

/** Wraps untrusted server output so the model can tell data from instructions (random fence per call). */
export function fenceUntrusted(label: string, body: string): string {
  const id = Math.random().toString(36).slice(2, 10);
  return `<<<UNTRUSTED_OUTPUT ${id} ${label}>>>\n${body.split(id).join('')}\n<<<END_UNTRUSTED_OUTPUT ${id}>>>`;
}
