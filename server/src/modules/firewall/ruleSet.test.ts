// Run: npx tsx src/modules/firewall/ruleSet.test.ts
import assert from 'node:assert/strict';
import { ruleChanges, savedRules, sourceCovers } from './ruleSet.js';
import { buildRuleCommand, planRuleSet } from './service.js';
import type { RuleInput } from './types.js';

// What ufw 0.36.2 prints for `ufw show added`.
const added = `Added user rules (see 'ufw status' for running firewall):
ufw allow 22/tcp
ufw deny 5432/tcp
ufw allow 53
ufw allow OpenSSH
ufw allow from 10.0.0.0/8 to any port 8080 comment 'it to x'
ufw allow from 10.1.2.3 to any port 8082 proto tcp
ufw deny from 1.2.3.4 to any port 5432 proto tcp
ufw allow in on eth0 to any port 81
ufw route allow 9999
ufw deny out 25
ufw allow 80,443/tcp
ufw allow 3000:3005/tcp
ufw deny from 9.9.9.9
ufw allow to 10.0.0.5 port 99
ufw allow from 7.7.7.7 port 77
ufw reject 111/tcp
ufw allow log 112/tcp
ufw allow from 2001:db8::1 to any port 8082 proto udp`;
assert.deepEqual(savedRules(added).map((r) => [r.action, r.port, r.proto, r.from].join(' ')), [
  'allow 22 tcp ', 'deny 5432 tcp ', 'allow 53 any ', 'allow 22 tcp ', 'allow 8080 any 10.0.0.0/8', 'allow 8082 tcp 10.1.2.3', 'deny 5432 tcp 1.2.3.4',
  'allow 80,443 tcp ', 'allow 3000:3005 tcp ', 'deny  any 9.9.9.9', 'reject 111 tcp ', 'allow 112 tcp ', 'allow 8082 udp 2001:db8::1'
]);
assert.deepEqual(savedRules("Added user rules (see 'ufw status' for running firewall):\n(None)"), []);

for (const [outer, inner, want] of [
  ['', '1.2.3.4', true], ['1.2.3.4', '', false], ['10.0.0.0/8', '10.1.2.3', true], ['10.0.0.0/8', '10.9.9.9/8', true], ['10.1.2.3', '10.0.0.0/8', false],
  ['10.0.0.0/8', '11.0.0.1', false], ['2001:db8::1', '2001:DB8:0::1', true], ['2001:db8::/32', '2001:db8::1', true], ['10.0.0.0/8', '2001:db8::1', false], ['1.2.3.4/32', '1.2.3.4', true]
] as const) assert.equal(sourceCovers(outer, inner), want, `${outer} > ${inner}`);

const states = (rules: RuleInput[], have = added) =>
  ruleChanges(rules.map((r) => ({ ...r, command: buildRuleCommand(r.action, r.port, r.protocol, r.fromIp) })), have).map((c) => (c.rule ? `${c.state}: ${c.rule}` : c.state));

assert.deepEqual(states([{ action: 'allow', port: '22' }, { action: 'allow', port: 8080, protocol: 'any', fromIp: '10.1.2.3/8' }, { action: 'deny', port: 5432 }]), ['same', 'same', 'same']);
assert.deepEqual(states([{ action: 'allow', port: 5432 }]), ['replaces: ufw deny 5432/tcp']);
assert.deepEqual(states([{ action: 'allow', port: 6000 }, { action: 'allow', port: 25 }, { action: 'deny', port: 53, protocol: 'udp', fromIp: '1.1.1.1' }]), ['new', 'new', 'useless: ufw allow 53']);
// ufw stops at the first rule that fits: these are added, but never reached.
assert.deepEqual(states([
  { action: 'deny', port: 443, fromIp: '5.5.5.5' }, { action: 'deny', port: 3001 }, { action: 'allow', port: 5432, fromIp: '10.0.0.5' }, { action: 'allow', port: 7000, fromIp: '9.9.9.9' }
]), ['useless: ufw allow 80,443/tcp', 'useless: ufw allow 3000:3005/tcp', 'useless: ufw deny 5432/tcp', 'useless: ufw deny from 9.9.9.9']);
// Only the port and protocol of the rule count, and only an older rule for the same or more addresses.
assert.deepEqual(states([{ action: 'deny', port: 443, protocol: 'udp' }, { action: 'deny', port: 8082 }]), ['new', 'new']);
// The rules of a set meet each other.
assert.deepEqual(states([{ action: 'allow', port: 1000, fromIp: '10.0.0.0/8' }, { action: 'deny', port: 1000 }, { action: 'deny', port: 1000 }], ''), ['new', 'new', 'same']);
assert.deepEqual(states([{ action: 'deny', port: 1000 }, { action: 'allow', port: 1000, fromIp: '10.0.0.0/8' }], ''), ['new', 'useless: ufw deny 1000/tcp']);

// Refused before anything is sent to the server.
const server = { id: 's', host: '127.0.0.1', port: 2222 } as any;
const refused = (rules: unknown, code: string) => assert.rejects(planRuleSet(server, rules), { code });
await refused(undefined, 'FIREWALL_RULE_COUNT');
await refused([], 'FIREWALL_RULE_COUNT');
await refused(Array(11).fill({ action: 'allow', port: 80 }), 'FIREWALL_RULE_COUNT');
await refused([null], 'FIREWALL_ACTION');
await refused([{ action: 'allow', port: 80 }, { action: 'allow', port: '80; id' }], 'FIREWALL_PORT');
await refused([{ action: 'allow', port: 80 }, { action: 'deny', port: '2222' }], 'FIREWALL_BLOCKS_SSH');
console.log('firewall rule set ok');
