import React from 'react';
import { X } from 'lucide-react';
import type { ServerItem } from '@/features/servers';
import type { MonitorSettings } from '@/features/monitoring/api';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { useT } from '@/shared/i18n';

const KINDS = [['cpu', 'CPU'], ['mem', 'RAM'], ['disk', 'Disk']] as const;

/** Limits that differ for single servers. An empty field uses the general limit, shown in grey. */
export default function ServerThresholds({ servers, settings, onChange }: {
  servers: ServerItem[];
  settings: MonitorSettings;
  onChange: (own: MonitorSettings['serverThresholds']) => void;
}) {
  const t = useT();
  const own = settings.serverThresholds;
  const others = servers.filter((s) => !own[s.id]);
  if (!servers.length) return null;
  return (
    <div className="pt-2 border-t border-[var(--border)]/70 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[var(--muted-foreground)]">{t('mon.serverLimits')}</span>
        {others.length > 0 && (
          <select value="" onChange={(e) => onChange({ ...own, [e.target.value]: {} })} aria-label={t('mon.serverLimitsAdd')}
            className="h-7 max-w-44 bg-[var(--background)] border border-[var(--border)] rounded px-1.5 text-[11px]">
            <option value="" disabled>{t('mon.serverLimitsAdd')}</option>
            {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>
      {servers.filter((s) => own[s.id]).map((s) => (
        <div key={s.id} role="group" aria-label={s.name} className="grid grid-cols-[1fr_auto] items-center gap-x-2">
          <span className="truncate" title={s.name}>{s.name}</span>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t('mon.serverLimitsRemove', { name: s.name })}
            onClick={() => onChange(Object.fromEntries(Object.entries(own).filter(([id]) => id !== s.id)))}>
            <X className="w-3.5 h-3.5" />
          </Button>
          <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-1">
            {KINDS.map(([k, label]) => (
              <label key={k} className="flex items-center gap-1 text-[10.5px] text-[var(--muted-foreground)]">
                {label}
                <Input type="number" min={1} max={100} value={own[s.id][k] ?? ''} placeholder={String(settings.thresholds[k])}
                  onChange={(e) => onChange({ ...own, [s.id]: { ...own[s.id], [k]: e.target.value ? Number(e.target.value) : undefined } })}
                  className="h-7 w-14 px-1.5 text-xs text-right font-mono" />
              </label>
            ))}
          </div>
        </div>
      ))}
      <p className="text-[11px] text-[var(--muted-foreground)]">{t('mon.serverLimitsHint')}</p>
    </div>
  );
}
