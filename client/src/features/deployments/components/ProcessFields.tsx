import { useId, type ReactNode } from 'react';
import { Plus, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { useT, type MessageKey } from '@/shared/i18n';
import type { SuggestedProcesses } from '@/features/git/types';
import { addSuggested, hasSuggestions, type RunExtras } from '../lib/processes';

const hint = 'text-[11px] text-[var(--muted-foreground)]';
const mono = 'h-8 text-xs font-mono';

/** What runs next to the app: the pre-release command, workers and scheduled jobs. Used by the wizard and by App Settings. */
export function ProcessFields({
  value,
  onChange,
  suggested,
  container
}: {
  value: RunExtras;
  onChange: (patch: Partial<RunExtras>) => void;
  suggested?: SuggestedProcesses;
  container: boolean;
}) {
  const t = useT();
  const id = useId();
  const { preDeployCmd, processes, jobs } = value;

  const setRow = <T,>(rows: T[], i: number, patch: Partial<T>) => rows.map((r, n) => (n === i ? { ...r, ...patch } : r));
  const head = (title: MessageKey, help: MessageKey, add: MessageKey, onAdd: () => void) => (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-xs text-[var(--foreground)]">{t(title)}</p>
        <p className={hint}>{t(help)}</p>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onAdd} className="gap-1.5 h-7 shrink-0">
        <Plus className="w-3.5 h-3.5" /> {t(add)}
      </Button>
    </div>
  );
  const remove = (name: string, onClick: () => void): ReactNode => (
    <Button type="button" variant="ghost" size="icon" onClick={onClick} className="h-8 w-8 shrink-0" title={t('common.delete')} aria-label={`${t('common.delete')} ${name}`}>
      <Trash2 className="w-3.5 h-3.5" />
    </Button>
  );

  return (
    <div className="sm:col-span-2 space-y-4">
      {suggested && hasSuggestions(value, suggested) && (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--muted)]/40 p-3 flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0 text-xs">
            <Sparkles className="w-4 h-4 shrink-0 text-[var(--muted-foreground)]" />
            <div className="min-w-0">
              <p>{t(suggested.source === 'procfile' ? 'processes.suggestProcfile' : 'processes.suggestLaravel')}</p>
              <ul className={`font-mono break-all ${hint}`}>
                {suggested.preDeployCmd && <li>{t('processes.release')}: {suggested.preDeployCmd}</li>}
                {suggested.processes.map((p) => <li key={p.name}>{p.name}: {p.command}</li>)}
                {suggested.jobs.map((j) => <li key={j.name}>{j.schedule} {j.command}</li>)}
              </ul>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => onChange(addSuggested(value, suggested))} className="h-7">
            {t('processes.suggestAdd')}
          </Button>
        </div>
      )}

      <div>
        <label htmlFor={`${id}-release`} className={`block mb-1 ${hint}`}>{t('processes.release')}</label>
        <Input id={`${id}-release`} type="text" value={preDeployCmd} onChange={(e) => onChange({ preDeployCmd: e.target.value })} placeholder="npx prisma migrate deploy" autoComplete="off" spellCheck={false} className={mono} />
        <p className={`mt-1 ${hint}`}>{t(container ? 'processes.releaseHintContainer' : 'processes.releaseHint')}</p>
      </div>

      <div className="space-y-2">
        {head('processes.workers', 'processes.workersHint', 'processes.addWorker', () => onChange({ processes: [...processes, { name: '', command: '', instances: 1 }] }))}
        {processes.map((p, i) => {
          const set = (patch: Partial<typeof p>) => onChange({ processes: setRow(processes, i, patch) });
          return (
            <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <Input type="text" value={p.name} onChange={(e) => set({ name: e.target.value })} placeholder="queue" aria-label={t('processes.name')} title={t('processes.nameRule')} pattern="[a-z0-9]([a-z0-9\-]*[a-z0-9])?" maxLength={30} required={!!p.command.trim()} className={`${mono} w-full sm:w-32`} />
              <Input type="text" value={p.command} onChange={(e) => set({ command: e.target.value })} placeholder="node worker.js" aria-label={t('processes.command')} required={!!p.name.trim()} spellCheck={false} className={`${mono} flex-1 min-w-40`} />
              <Input type="number" min={1} max={10} required value={p.instances || ''} onChange={(e) => set({ instances: Number(e.target.value) })} aria-label={t('processes.instances')} title={t('processes.instances')} className={`${mono} w-16`} />
              {remove(p.name, () => onChange({ processes: processes.filter((_, n) => n !== i) }))}
            </div>
          );
        })}
      </div>

      <div className="space-y-2">
        {head('processes.jobs', 'processes.jobsHint', 'processes.addJob', () => onChange({ jobs: [...jobs, { name: '', schedule: '0 3 * * *', command: '' }] }))}
        {jobs.map((j, i) => {
          const set = (patch: Partial<typeof j>) => onChange({ jobs: setRow(jobs, i, patch) });
          return (
            <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <Input type="text" value={j.name} onChange={(e) => set({ name: e.target.value })} placeholder="cleanup" aria-label={t('processes.name')} title={t('processes.nameRule')} pattern="[a-z0-9]([a-z0-9\-]*[a-z0-9])?" maxLength={30} required={!!j.command.trim()} className={`${mono} w-full sm:w-32`} />
              <Input type="text" value={j.schedule} onChange={(e) => set({ schedule: e.target.value })} placeholder="0 3 * * *" aria-label={t('processes.schedule')} title={t('processes.scheduleHint')} required={!!j.command.trim()} spellCheck={false} className={`${mono} w-32`} />
              <Input type="text" value={j.command} onChange={(e) => set({ command: e.target.value })} placeholder="node cleanup.js" aria-label={t('processes.command')} required={!!j.name.trim()} spellCheck={false} className={`${mono} flex-1 min-w-32`} />
              {remove(j.name, () => onChange({ jobs: jobs.filter((_, n) => n !== i) }))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
