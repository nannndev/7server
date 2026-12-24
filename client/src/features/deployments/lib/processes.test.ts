import assert from 'node:assert/strict';
import { addSuggested, extrasSpec, hasSuggestions, NO_EXTRAS } from './processes';

const queue = { name: 'queue', command: 'php artisan queue:work', instances: 1 };
const suggested = { source: 'laravel' as const, preDeployCmd: 'php artisan migrate --force', processes: [queue], jobs: [{ name: 'scheduler', schedule: '* * * * *', command: 'php artisan schedule:run' }] };

assert.deepEqual(extrasSpec(NO_EXTRAS), {});
assert.deepEqual(extrasSpec({ ...NO_EXTRAS, preDeployCmd: ' x ', processes: [{ ...queue, name: ' queue ' }, { name: ' ', command: '', instances: 1 }] }), { preDeployCmd: 'x', processes: [queue] });

const all = { ...NO_EXTRAS, ...addSuggested(NO_EXTRAS, suggested) };
assert.ok(hasSuggestions(NO_EXTRAS, suggested) && !hasSuggestions(all, suggested), 'the offer goes away once it is used');
// What the user typed wins over the suggestion.
const own = { ...NO_EXTRAS, preDeployCmd: 'my migrate', processes: [{ ...queue, instances: 3 }] };
assert.deepEqual(addSuggested(own, suggested), { preDeployCmd: 'my migrate', processes: own.processes, jobs: suggested.jobs });
console.log('process settings ok');
