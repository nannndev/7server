import assert from 'node:assert/strict';
import { isTimeZone, nextRun, parseCron } from './cron.js';

const next = (expr: string, after: string, zone = 'UTC') => nextRun(expr, new Date(after), zone)?.toISOString().replace(':00.000Z', 'Z') ?? null;
const due = (expr: string, at: string) => nextRun(expr, new Date(Date.parse(at) - 1), 'UTC')?.getTime() === Date.parse(at);

assert.ok(due('0 2 * * *', '2026-12-01T02:00:00Z') && !due('0 2 * * *', '2026-12-01T02:01:00Z'));
assert.ok(due('*/15 * * * *', '2026-12-01T05:45:00Z') && !due('*/15 * * * *', '2026-12-01T05:46:00Z'));
for (const sunday of ['0', '7', 'sun', '5-7']) assert.ok(due(`30 3 * * ${sunday}`, '2026-12-06T03:30:00Z'), sunday);
assert.ok(due('0 4 1-7 * 1-5', '2026-12-03T04:00:00Z') && due('0 4 1-7 * 1-5', '2026-12-08T04:00:00Z'), 'one of the two days is enough');
assert.ok(due('0 0 1,15 * *', '2026-12-15T00:00:00Z') && due('10/20 * * * *', '2026-12-15T00:50:00Z') && due('0 0 1 JAN *', '2027-01-01T00:00:00Z'));
assert.equal(next('0 2 * * *', '2026-12-01T02:00:00Z'), '2026-12-02T02:00Z', 'after, not at');
assert.equal(next('@weekly', '2026-12-01T00:00:00Z'), '2026-12-06T00:00Z');
assert.equal(next('@daily', '2026-12-31T12:00:00Z'), '2027-01-01T00:00Z');
assert.equal(next('0 0 29 2 *', '2096-03-01T00:00:00Z'), '2104-02-29T00:00Z');
assert.equal(next('0 0 30 2 *', '2026-12-01T00:00:00Z'), null);
for (const bad of ['', 'manual', '0 2 * *', '0 2 * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', '5-1 * * * *', '*/0 * * * *', '1,,2 * * * *', '@reboot', '@fortnightly', '-1 * * * *', '1.5 * * * *']) {
  assert.equal(parseCron(bad), null, bad);
}

// Time zones: the day of the week is the one there.
assert.equal(next('0 2 * * *', '2026-12-01T00:00:00Z', 'Asia/Jakarta'), '2026-12-01T19:00Z');
assert.equal(next('0 3 * * 0', '2026-12-01T00:00:00Z', 'Asia/Jakarta'), '2026-12-05T20:00Z');
assert.equal(next('30 5 * * *', '2026-12-01T00:00:00Z', 'Asia/Kolkata'), '2026-12-02T00:00Z');
assert.ok(isTimeZone('Asia/Jakarta') && isTimeZone('UTC') && !isTimeZone('Asia/Nowhere') && !isTimeZone('x; y'));

// Clocks go forward: 02:30 does not exist in Berlin on 2027-03-28 and is due an hour later, once.
assert.equal(next('30 2 * * *', '2027-03-27T12:00:00Z', 'Europe/Berlin'), '2027-03-28T01:30Z');
assert.equal(next('30 2 * * *', '2027-03-28T01:30:00Z', 'Europe/Berlin'), '2027-03-29T00:30Z');
assert.equal(next('30 1 * * *', '2027-03-27T12:00:00Z', 'Europe/Berlin'), '2027-03-28T00:30Z');
assert.equal(next('0 4 * * *', '2027-03-27T12:00:00Z', 'Europe/Berlin'), '2027-03-28T02:00Z');
// Clocks go back: 02:30 comes twice on 2026-10-25 and is due the first time only.
assert.equal(next('30 2 * * *', '2026-10-24T12:00:00Z', 'Europe/Berlin'), '2026-10-25T00:30Z');
assert.equal(next('30 2 * * *', '2026-10-25T00:30:00Z', 'Europe/Berlin'), '2026-10-26T01:30Z');
assert.equal(next('0 4 * * *', '2026-10-24T12:00:00Z', 'Europe/Berlin'), '2026-10-25T03:00Z');
// Behind UTC, and a zone that changes at midnight.
assert.equal(next('0 2 * * *', '2026-12-01T00:00:00Z', 'America/New_York'), '2026-12-01T07:00Z');
assert.equal(next('0 0 * * *', '2027-04-22T12:00:00Z', 'Africa/Cairo'), '2027-04-22T22:00Z');

// Always moves on, also through a clock change.
for (const [expr, zone] of [['*/10 * * * *', 'Europe/Berlin'], ['5 */3 * * *', 'America/New_York'], ['0 0 * * *', 'Africa/Cairo']]) {
  let t = new Date('2026-10-20T00:00:00Z');
  for (let i = 0; i < 1500; i++) { const n = nextRun(expr, t, zone)!; assert.ok(n > t && +n - +t <= 27 * 3600_000, `${expr} ${t.toISOString()}`); t = n; }
}
console.log('cron ok');
