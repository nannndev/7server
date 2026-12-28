// Run: npx tsx src/modules/firewall/service.test.ts
import assert from 'node:assert/strict';
import { blockingSshRules, buildRuleCommand, parseUfwRules, previewRuleChange, ruleCoversPort, sshRules } from './service.js';

// Exact port matching: 2222 is not 22.
for (const [to, port, want] of [
  ['22/tcp', 22, true], ['22', 22, true], ['22/tcp (v6)', 22, true], ['OpenSSH', 22, true], ['OpenSSH (v6)', 22, true],
  ['2222/tcp', 22, false], ['2200/tcp', 22, false], ['22/tcp', 2222, false], ['OpenSSH', 2222, false], ['22/udp', 22, false],
  ['2200:2300/tcp', 2222, true], ['2200:2300/tcp', 22, false], ['22,80,443/tcp', 80, true], ['80,443/tcp', 22, false],
  ['10.0.0.22 80/tcp', 22, false], ['10.0.0.5 22/tcp', 22, true], ['22/tcp on eth0', 22, true], ['Anywhere', 22, true], ['Nginx Full', 80, false]
] as const) assert.equal(ruleCoversPort(to, port), want, `${to} ~ ${port}`);

const raw = `Status: active

     To                         Action      From
     --                         ------      ----
[ 1] 2222/tcp                   ALLOW IN    Anywhere                   # web
[ 2] 22/tcp                     LIMIT IN    Anywhere
[ 3] 80/tcp                     DENY IN     10.0.0.0/8
[10] 22/tcp (v6)                ALLOW IN    Anywhere (v6)
`;
const rules = parseUfwRules(raw, 22);
assert.deepEqual(rules.map((r) => [r.number, r.to, r.action, r.isV6, r.isSsh]), [
  [1, '2222/tcp', 'ALLOW IN', false, false], [2, '22/tcp', 'LIMIT IN', false, true],
  [3, '80/tcp', 'DENY IN', false, false], [10, '22/tcp (v6)', 'ALLOW IN', true, true]
]);
assert.equal(rules[0].comment, 'web');
// The IPv6 rule does not keep an IPv4 connection alive.
assert.deepEqual(sshRules(rules, { host: '203.0.113.5', port: 22 }).map((r) => r.number), [2]);
assert.deepEqual(sshRules(rules, { host: '2001:db8::1', port: 22 }).map((r) => r.number), [10]);

// Outgoing rules, forwarded traffic and rules for an IPv6 address do not let IPv4 connections in.
const others = parseUfwRules(`[ 1] 22/tcp                     ALLOW OUT   Anywhere                   (out)
[ 2] 22                         ALLOW FWD   Anywhere
[ 3] 22/tcp                     ALLOW IN    2001:db8::1
[ 4] 22/tcp                     ALLOW IN    10.0.0.0/8`, 22);
assert.deepEqual(others.map((r) => [r.action, r.from, r.isV6, r.isSsh]), [
  ['ALLOW OUT', 'Anywhere', false, false], ['ALLOW FWD', 'Anywhere', false, false], ['ALLOW IN', '2001:db8::1', true, true], ['ALLOW IN', '10.0.0.0/8', false, true]
]);
assert.deepEqual(sshRules(others, { host: '203.0.113.5', port: 22 }).map((r) => r.number), [4]);

// Input ends up in a root shell.
assert.equal(buildRuleCommand('allow', '8080', 'tcp', '10.0.0.0/8', "it's; $(id)"), "ufw allow proto tcp from 10.0.0.0/8 to any port 8080 comment 'its; $(id)'");
assert.equal(buildRuleCommand('deny', 53, 'any'), 'ufw deny 53');
for (const bad of [['allow; id', 80], ['allow', '80; id'], ['allow', 0], ['allow', 70000], ['allow', 80, 'tcp; id'], ['allow', 80, 'tcp', '1.1.1.1; id'],
  ['allow', 80, 'tcp', '1.1.1.1/33'], ['allow', 80, 'tcp', '1.1.1.1/8/8']]) {
  assert.throws(() => buildRuleCommand(bad[0], bad[1], bad[2] ?? 'tcp', bad[3]), JSON.stringify(bad));
}
// The SSH port is protected even when it arrives as a string.
assert.equal(previewRuleChange({ port: 22 } as any, 'deny', '22').allowed, false);
assert.equal(previewRuleChange({ port: 22 } as any, 'deny', '2222').allowed, true);

assert.deepEqual(blockingSshRules(`Added user rules (see 'ufw status' for running firewall):
ufw allow 22/tcp
ufw deny 22/tcp comment 'x'
ufw deny 2222/tcp
ufw deny out 22/tcp
ufw reject from 10.0.0.1 to any port 22 proto tcp
ufw deny from 10.0.0.9
ufw deny from any
ufw deny from any to any port 22 proto tcp
ufw deny 22/udp`, 22), ["ufw deny 22/tcp comment 'x'", 'ufw deny from any', 'ufw deny from any to any port 22 proto tcp']);
console.log('firewall tests ok');
