// Works out what a set of rules would change on a server, from the rules it already has.
import { BlockList, isIP } from 'node:net';
import type { RuleChange, RuleInput } from './types.js';

interface SavedRule {
  text: string;
  action: string;
  /** As ufw writes it: "80", "80,443", "3000:3005", an app name, or "" for every port. */
  port: string;
  proto: string;
  /** "" is anywhere. */
  from: string;
}

const PORTS = /^[\d:,]+$/;

/**
 * Reads `ufw show added`, which lists the rules in the order ufw checks them, also while UFW is off.
 * Leaves out what cannot be compared with a plain port rule: outgoing and routed traffic, one network card,
 * one address of the server, a source port, and app profiles other than OpenSSH.
 */
export function savedRules(added: string): SavedRule[] {
  const rules: SavedRule[] = [];
  for (const line of added.split('\n')) {
    const text = line.trim();
    const m = text.replace(/\s+comment\s+'.*$/, '').match(/^ufw (allow|deny|reject|limit) (?:in )?(?:log(?:-all)? )?(.+)$/);
    if (!m || /^(?:out|on)\b/.test(m[2])) continue;
    const [, action, rest] = m;
    if (/\b(?:from|to) /.test(rest)) {
      const long = rest.match(/^(?:from (\S+))?(?: ?to any(?: port (\S+))?)?(?: proto (\S+))?$/);
      if (!long || (long[2] && !PORTS.test(long[2]))) continue;
      rules.push({ text, action, port: long[2] ?? '', proto: long[3] ?? 'any', from: long[1] === 'any' ? '' : long[1] ?? '' });
    } else {
      const [port, proto = 'any'] = rest === 'OpenSSH' ? ['22', 'tcp'] : rest.split('/');
      if (PORTS.test(port)) rules.push({ text, action, port, proto, from: '' });
    }
  }
  return rules;
}

/** True when every address in `inner` is also in `outer`. */
export function sourceCovers(outer: string, inner: string): boolean {
  if (!outer) return true;
  if (!inner) return false;
  const parse = (s: string) => {
    const [ip, mask] = s.split('/');
    const v = isIP(ip);
    return { ip, v, bits: mask === undefined ? (v === 6 ? 128 : 32) : Number(mask) };
  };
  const o = parse(outer);
  const i = parse(inner);
  if (!o.v || o.v !== i.v || o.bits > i.bits) return false;
  const type = o.v === 6 ? 'ipv6' : 'ipv4';
  const list = new BlockList();
  list.addSubnet(o.ip, o.bits, type);
  return list.check(i.ip, type);
}

const portCovers = (spec: string, port: number) => !spec || spec.split(',').some((part) => {
  const [from, to = from] = part.split(':').map(Number);
  return port >= from && port <= to;
});

const letsIn = (action: string) => action === 'allow' || action === 'limit';

/** ufw stops at the first rule that fits, and adds a new one at the end. So an older rule can make a new one useless. */
export function ruleChanges(wanted: (RuleInput & { command: string })[], added: string): RuleChange[] {
  const saved = savedRules(added);
  return wanted.map(({ command, action, port, protocol = 'tcp', fromIp }) => {
    const from = String(fromIp ?? '').trim();
    const p = Number(port);
    const found = saved.findIndex((r) => r.port === String(p) && r.proto === protocol && sourceCovers(r.from, from) && sourceCovers(from, r.from));
    if (saved[found]?.action === action) return { command, state: 'same' };

    const first = saved.slice(0, found < 0 ? undefined : found).find((r) =>
      letsIn(r.action) !== letsIn(action) && portCovers(r.port, p) && (r.proto === 'any' || r.proto === protocol) && sourceCovers(r.from, from));
    const old = saved[found]?.text;
    // The rules after this one in the set meet it on the server too.
    saved.splice(found < 0 ? saved.length : found, found < 0 ? 0 : 1, { text: command, action, port: String(p), proto: protocol, from });
    if (first) return { command, state: 'useless', rule: first.text };
    return old ? { command, state: 'replaces', rule: old } : { command, state: 'new' };
  });
}
