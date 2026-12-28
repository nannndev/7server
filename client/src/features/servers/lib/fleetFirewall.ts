// Firewall rules of several servers: one list of them all, and changing many servers without taking all of them down.
import type { FirewallStatus, UfwRule } from '../api';

export interface FleetRule {
  key: string;
  to: string;
  action: string;
  from: string;
  families: ('IPv4' | 'IPv6')[];
  isSsh: boolean;
  serverIds: string[];
}

const noV6 = (s: string) => s.replace(/\s*\(v6\)/g, '');
const firstPort = (r: UfwRule | FleetRule) => Number(r.to.match(/(\d+)[\d:,]*(?:\/\w+)?(?: on \S+)?$/)?.[1] ?? Infinity);

/** The same rule on several servers is one entry. ufw lists IPv4 and IPv6 apart; here they are one entry too. */
export function groupRules(list: { id: string; status?: FirewallStatus }[]): FleetRule[] {
  const byKey = new Map<string, FleetRule>();
  for (const { id, status } of list) {
    for (const r of status?.rules ?? []) {
      const [to, from] = [noV6(r.to), noV6(r.from)];
      const key = `${to}|${r.action}|${from}`;
      const rule = byKey.get(key) ?? { key, to, action: r.action, from, families: [], isSsh: false, serverIds: [] };
      const family = r.isV6 ? 'IPv6' : 'IPv4';
      if (!rule.families.includes(family)) rule.families.push(family);
      if (!rule.serverIds.includes(id)) rule.serverIds.push(id);
      rule.isSsh ||= r.isSsh;
      byKey.set(key, rule);
    }
  }
  return [...byKey.values()].sort((a, b) => firstPort(a) - firstPort(b) || a.key.localeCompare(b.key));
}

/**
 * Runs `work` for every item, a few at a time. Once `work` answers false, nothing new is started.
 * `firstAlone`: the others wait for the first one, so a harmful change reaches one server and not four.
 * Returns the items that were never started.
 */
export async function inTurns<T>(items: T[], work: (item: T) => Promise<boolean | void>, { atATime = 4, firstAlone = false } = {}): Promise<T[]> {
  const waiting = [...items];
  let go = true;
  const next = async () => { if ((await work(waiting.shift()!)) === false) go = false; };
  if (firstAlone && waiting.length) await next();
  await Promise.all(Array.from({ length: atATime }, async () => { while (go && waiting.length) await next(); }));
  return waiting;
}
