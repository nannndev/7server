import React, { useState } from 'react';
import { X } from 'lucide-react';
import { saveUptimeMonitor, type UptimeMonitor, type UptimeResult } from '@/features/monitoring/api';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Modal } from '@/shared/ui/modal';
import { useT } from '@/shared/i18n';

/** Adds a monitor, or edits `monitor`. The address of an existing one stays: its history belongs to it. */
export default function UptimeMonitorForm({ monitor, defaultInterval, onClose, onSaved }: {
  monitor?: UptimeMonitor;
  defaultInterval: number;
  onClose: () => void;
  onSaved: (rows: UptimeResult[]) => void;
}) {
  const t = useT();
  const [form, setForm] = useState({
    type: monitor?.type ?? 'http', target: monitor?.target.replace(/^tcp:\/\//, '') ?? '', name: monitor?.name ?? '',
    expectedStatus: monitor?.expectedStatus ?? '', keyword: monitor?.keyword ?? '',
    timeoutSec: String(monitor?.timeoutSec ?? ''), intervalMin: String(monitor?.intervalMin ?? '')
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const tcp = form.type === 'tcp';

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(await saveUptimeMonitor(form, !monitor));
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  const title = monitor ? t('mon.editMonitor') : t('mon.addMonitor');
  return (
    <Modal onClose={onClose} className="max-w-md">
      <form onSubmit={save} role="dialog" aria-label={title}
        className="w-full bg-[var(--card)] text-[var(--foreground)] border border-[var(--border)] rounded-xl p-4 space-y-3 text-xs max-h-[90vh] overflow-auto shadow-2xl">
        <div className="flex items-center">
          <h3 className="text-sm font-semibold flex-1">{title}</h3>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={onClose} aria-label={t('common.close')}>
            <X className="w-4 h-4" />
          </Button>
        </div>
        {!monitor && (
          <fieldset className="flex gap-4">
            <legend className="mb-1">{t('mon.monitorType')}</legend>
            {(['http', 'tcp'] as const).map((k) => (
              <label key={k} className="flex items-center gap-1.5">
                <input type="radio" name="type" checked={form.type === k} onChange={() => setForm({ ...form, type: k })} />
                {t(k === 'http' ? 'mon.typeHttp' : 'mon.typeTcp')}
              </label>
            ))}
          </fieldset>
        )}
        <label className="block space-y-1">
          <span>{t(tcp ? 'mon.hostPort' : 'mon.url')}</span>
          <Input key={form.type} type={tcp ? 'text' : 'url'} required disabled={!!monitor} value={form.target} onChange={set('target')}
            placeholder={tcp ? 'db.example.com:5432' : 'https://example.com/health'} className="h-8 text-xs font-mono" />
        </label>
        <label className="block space-y-1">
          <span>{t('mon.monitorName')}</span>
          <Input value={form.name} maxLength={80} onChange={set('name')} placeholder={t('mon.optional')} className="h-8 text-xs" />
        </label>
        {!tcp && (
          <>
            <label className="block space-y-1">
              <span>{t('mon.expectedStatus')}</span>
              <Input value={form.expectedStatus} onChange={set('expectedStatus')} placeholder={t('mon.expectedStatusDefault')} className="h-8 text-xs font-mono" />
              <span className="block text-[11px] text-[var(--muted-foreground)]">{t('mon.expectedStatusHint')}</span>
            </label>
            <label className="block space-y-1">
              <span>{t('mon.keyword')}</span>
              <Input value={form.keyword} maxLength={200} onChange={set('keyword')} placeholder={t('mon.optional')} className="h-8 text-xs" />
              <span className="block text-[11px] text-[var(--muted-foreground)]">{t('mon.keywordHint')}</span>
            </label>
          </>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span>{t('mon.monitorInterval')}</span>
            <Input type="number" min={1} max={1440} value={form.intervalMin} onChange={set('intervalMin')} placeholder={String(defaultInterval)} className="h-8 text-xs font-mono" />
          </label>
          <label className="block space-y-1">
            <span>{t('mon.monitorTimeout')}</span>
            <Input type="number" min={1} max={60} value={form.timeoutSec} onChange={set('timeoutSec')} placeholder="10" className="h-8 text-xs font-mono" />
          </label>
        </div>
        {error && <p role="alert" className="text-red-500">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" size="sm" disabled={saving}>{saving ? t('mon.checking') : t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  );
}
