// Run: npx tsx src/features/monitoring/lib/alerts.test.ts
import assert from 'node:assert/strict';
import { newMetricAlerts, plainAlert } from './alerts';

const alert = (key: string, acknowledged = false) => ({ key, since: 0, message: '', acknowledged });
const cpu = alert('srv:1:cpu'), down = alert('srv:1:down'), site = alert('url:a.com:down');

// Alerts from before the page was opened are not repeated.
let r = newMetricAlerts([cpu, down], null);
assert.deepEqual(r.fresh, []);
r = newMetricAlerts([cpu, down, site, alert('srv:2:disk'), alert('srv:2:mem', true)], r.seen);
assert.deepEqual(r.fresh.map((a) => a.key), ['srv:2:disk']);
// Over and back again: shown again.
r = newMetricAlerts([], r.seen);
assert.deepEqual(newMetricAlerts([cpu], r.seen).fresh, [cpu]);

assert.equal(plainAlert('**my\\_app**: CPU at 95%'), 'my_app: CPU at 95%');
console.log('alerts ok');
