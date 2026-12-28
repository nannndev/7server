import assert from 'node:assert/strict';
import { groupRules, inTurns } from './fleetFirewall';

const rule = (to: string, action = 'ALLOW IN', from = 'Anywhere', isV6 = false) => ({ number: 1, to, action, from, isV6, isSsh: to.startsWith('22/') });
const status = (...rules: ReturnType<typeof rule>[]) => ({ installed: true, enabled: true, defaultIncoming: '', defaultOutgoing: '', sshPort: 22, sshSafe: true, rules });
const rules = groupRules([
  { id: 'a', status: status(rule('443/tcp'), rule('22/tcp'), rule('443/tcp (v6)', 'ALLOW IN', 'Anywhere (v6)', true), rule('Nginx Full')) },
  { id: 'b', status: status(rule('22/tcp'), rule('443/tcp', 'DENY IN'), rule('10.0.0.5 99'), rule('80 on eth0')) },
  { id: 'offline' }
]);
assert.deepEqual(rules.map((r) => [r.to, r.action, r.families.join('+'), r.serverIds.join()]), [
  ['22/tcp', 'ALLOW IN', 'IPv4', 'a,b'], ['80 on eth0', 'ALLOW IN', 'IPv4', 'b'], ['10.0.0.5 99', 'ALLOW IN', 'IPv4', 'b'],
  ['443/tcp', 'ALLOW IN', 'IPv4+IPv6', 'a'], ['443/tcp', 'DENY IN', 'IPv4', 'b'], ['Nginx Full', 'ALLOW IN', 'IPv4', 'a']
]);
assert.equal(rules[0].isSsh, true);

const log: string[] = [];
let running = 0;
let most = 0;
const work = (stopAt?: number) => async (n: number) => {
  log.push(`+${n}`);
  most = Math.max(most, ++running);
  await new Promise((r) => setTimeout(r, 5));
  running--;
  log.push(`-${n}`);
  return n !== stopAt;
};
assert.deepEqual(await inTurns([1, 2, 3, 4, 5, 6], work(), { atATime: 3 }), []);
assert.equal(most, 3);
assert.equal(log.length, 12);

// The first server alone; when it goes wrong, the others are left as they are.
log.length = 0;
assert.deepEqual(await inTurns([1, 2, 3], work(1), { firstAlone: true }), [2, 3]);
assert.deepEqual(log, ['+1', '-1']);
log.length = 0;
assert.deepEqual(await inTurns([1, 2, 3], work(), { firstAlone: true }), []);
assert.deepEqual(log.slice(0, 4), ['+1', '-1', '+2', '+3']);
// What already started is finished, nothing new begins.
assert.deepEqual(await inTurns([1, 2, 3, 4], work(1), { atATime: 2 }), [3, 4]);
assert.deepEqual(await inTurns([], work(), { firstAlone: true }), []);
console.log('fleet firewall ok');
