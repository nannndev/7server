import assert from 'node:assert/strict';
import { readProcfile, suggestProcesses } from './procfile.js';
import { parseJobs, parseProcesses } from '../deployments/processes.js';

const procfile = '# comment\r\nweb: gunicorn shop.wsgi --bind 0.0.0.0:$PORT\r\nrelease: python manage.py migrate\nhigh_priority:  celery -A shop worker -Q high  \nnot a line\nempty:\n';
assert.equal(readProcfile(procfile).get('web'), 'gunicorn shop.wsgi --bind 0.0.0.0:$PORT');
assert.deepEqual(suggestProcesses(procfile, null), {
  source: 'procfile', preDeployCmd: 'python manage.py migrate', jobs: [],
  processes: [{ name: 'high-priority', command: 'celery -A shop worker -Q high', instances: 1 }]
});
const laravel = (extra = {}) => JSON.stringify({ require: { 'laravel/framework': '^12.0', ...extra } });
const s = suggestProcesses('web: vendor/bin/heroku-php-nginx public/', laravel())!;
assert.equal(s.source, 'laravel', 'a Procfile with only a web process has nothing to add');
assert.equal(suggestProcesses(null, laravel({ 'laravel/horizon': '^5' }))!.processes[0].name, 'horizon');
for (const none of [null, '{"require":{}}', '{broken']) assert.equal(suggestProcesses(null, none), undefined);
// Whatever is suggested has to be accepted by the deploy.
for (const x of [s, suggestProcesses(procfile, null)!]) { parseProcesses(x.processes); parseJobs(x.jobs); }
console.log('procfile ok');
