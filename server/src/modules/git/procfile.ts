// Suggests what an app should run next to its web process, from its Procfile or because it is a Laravel app.
import type { SuggestedProcesses } from './types.js';

/** "web: gunicorn app" lines, as Heroku and others define them. */
export function readProcfile(text: string | null): Map<string, string> {
  const entries = new Map<string, string>();
  for (const line of (text ?? '').split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_-]+):\s*(\S.*?)\s*$/.exec(line);
    if (m) entries.set(m[1].toLowerCase().replace(/_/g, '-').replace(/^-+|-+$/g, '').slice(0, 30), m[2]);
  }
  entries.delete('');
  return entries;
}

function composerRequire(composerJson: string | null): Record<string, string> {
  try { return JSON.parse(composerJson ?? '{}').require ?? {}; } catch { return {}; }
}
export const isLaravel = (composerJson: string | null) => !!composerRequire(composerJson)['laravel/framework'];

export function suggestProcesses(procfile: string | null, composerJson: string | null): SuggestedProcesses | undefined {
  const entries = readProcfile(procfile);
  const release = entries.get('release');
  const processes = [...entries].filter(([name]) => name !== 'web' && name !== 'release').map(([name, command]) => ({ name, command, instances: 1 }));
  if (release || processes.length) return { source: 'procfile', preDeployCmd: release, processes, jobs: [] };

  if (!isLaravel(composerJson)) return undefined;
  return {
    source: 'laravel',
    preDeployCmd: 'php artisan migrate --force',
    processes: [composerRequire(composerJson)['laravel/horizon']
      ? { name: 'horizon', command: 'php artisan horizon', instances: 1 }
      : { name: 'queue', command: 'php artisan queue:work --tries=3 --max-time=3600', instances: 1 }],
    jobs: [{ name: 'scheduler', schedule: '* * * * *', command: 'php artisan schedule:run' }]
  };
}
