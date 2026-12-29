import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { ServerItem } from '@/features/servers';
import { saveChannel, type AlertChannel, type ChannelType, type Severity } from '@/features/monitoring/api';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Modal } from '@/shared/ui/modal';
import { useT } from '@/shared/i18n';

const field = 'w-full h-8 rounded-md bg-[var(--background)] border border-[var(--border)] px-2 text-xs';
const mono = 'h-8 text-xs font-mono';
const hint = 'block text-[11px] text-[var(--muted-foreground)]';
const PORTS = { tls: '465', starttls: '587', none: '25' };

const Field = ({ label, note, children }: { label: string; note?: string; children: React.ReactNode }) => (
  <label className="block space-y-1">
    <span>{label}</span>
    {children}
    {note && <span className={hint}>{note}</span>}
  </label>
);

/** Adds a channel, or edits `channel`. Its type stays. Secrets are never shown again; left empty, they stay. */
export default function ChannelForm({ channel, servers, onClose, onSaved }: {
  channel?: AlertChannel;
  servers: ServerItem[];
  onClose: () => void;
  onSaved: (channels: AlertChannel[]) => void;
}) {
  const t = useT();
  const [form, setForm] = useState({
    type: channel?.type ?? 'discord' as ChannelType, name: channel?.name ?? '', enabled: channel?.enabled ?? true,
    minSeverity: channel?.minSeverity ?? 'info' as Severity, servers: channel?.servers ?? null,
    url: '', token: '', chatId: channel?.chatId ?? '',
    host: channel?.host ?? '', port: String(channel?.port ?? PORTS.starttls), security: channel?.security ?? 'starttls' as keyof typeof PORTS,
    username: channel?.username ?? '', password: '', from: channel?.from ?? '', to: channel?.to?.join(', ') ?? ''
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const patch = (p: Partial<typeof form>) => setForm({ ...form, ...p });
  const set = (k: 'name' | 'url' | 'token' | 'chatId' | 'host' | 'port' | 'username' | 'password' | 'from' | 'to') =>
    (e: React.ChangeEvent<HTMLInputElement>) => patch({ [k]: e.target.value });
  const { type } = form;
  const kept = channel?.hasSecret ? t('chan.keepSecret') : undefined;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      onSaved(await saveChannel(form, channel?.id));
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  // '' stands for what belongs to no server.
  const targets = [...servers.map((s) => ({ id: s.id, name: s.name })), { id: '', name: t('chan.noServer') }];
  const pick = (id: string, on: boolean) => patch({ servers: on ? [...form.servers!, id] : form.servers!.filter((x) => x !== id) });

  const title = t(channel ? 'chan.edit' : 'chan.add');
  return (
    <Modal onClose={onClose} className="max-w-lg">
      <form onSubmit={save} role="dialog" aria-label={title}
        className="w-full bg-[var(--card)] text-[var(--foreground)] border border-[var(--border)] rounded-xl p-4 space-y-3 text-xs max-h-[90vh] overflow-auto shadow-2xl">
        <div className="flex items-center">
          <h3 className="text-sm font-semibold flex-1">{title}</h3>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={onClose} aria-label={t('common.close')}>
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <Field label={t('chan.type')}>
            <select value={type} disabled={!!channel} onChange={(e) => patch({ type: e.target.value as ChannelType })} className={field}>
              {(['discord', 'telegram', 'email', 'webhook'] as const).map((k) => <option key={k} value={k}>{t(`chan.type.${k}`)}</option>)}
            </select>
          </Field>
          <Field label={t('chan.name')}>
            <Input value={form.name} maxLength={60} onChange={set('name')} placeholder={t(`chan.type.${type}`)} className="h-8 text-xs" />
          </Field>
        </div>

        {(type === 'discord' || type === 'webhook') && (
          <Field label={t('alerts.webhookUrl')} note={t(type === 'discord' ? 'chan.discordHint' : 'chan.webhookHint')}>
            <Input type="password" autoComplete="off" required={!kept} value={form.url} onChange={set('url')} className={mono}
              placeholder={kept ?? (type === 'discord' ? 'https://discord.com/api/webhooks/…' : 'https://hooks.slack.com/services/…')} />
          </Field>
        )}
        {type === 'telegram' && (
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label={t('alerts.telegramToken')}>
              <Input type="password" autoComplete="off" required={!kept} value={form.token} onChange={set('token')} placeholder={kept ?? '123456:ABC-DEF…'} className={mono} />
            </Field>
            <Field label={t('alerts.telegramChatId')}>
              <Input required value={form.chatId} onChange={set('chatId')} placeholder="-1001234567890" className={mono} />
            </Field>
          </div>
        )}
        {type === 'email' && (
          <>
            <div className="grid grid-cols-[1fr_5rem] sm:grid-cols-[1fr_9rem_5rem] gap-3">
              <div className="col-span-2 sm:col-span-1">
                <Field label={t('chan.host')}>
                  <Input required value={form.host} onChange={set('host')} placeholder="smtp.example.com" className={mono} />
                </Field>
              </div>
              <Field label={t('chan.security')}>
                <select value={form.security} className={field} onChange={(e) => {
                  const security = e.target.value as keyof typeof PORTS;
                  patch({ security, port: form.port === PORTS[form.security] ? PORTS[security] : form.port });
                }}>
                  <option value="starttls">STARTTLS</option>
                  <option value="tls">TLS</option>
                  <option value="none">{t('chan.securityNone')}</option>
                </select>
              </Field>
              <Field label={t('chan.port')}>
                <Input type="number" min={1} max={65535} required value={form.port} onChange={set('port')} className={mono} />
              </Field>
            </div>
            {form.security === 'none' && <p className="text-amber-600 dark:text-amber-400">{t('chan.securityNoneHint')}</p>}
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={t('chan.username')}>
                <Input value={form.username} autoComplete="off" onChange={set('username')} placeholder={t('mon.optional')} className={mono} />
              </Field>
              <Field label={t('chan.password')}>
                <Input type="password" autoComplete="new-password" required={!!form.username && !kept} disabled={!form.username} value={form.password} onChange={set('password')} placeholder={kept} className={mono} />
              </Field>
            </div>
            <p className={hint}>{t('chan.passwordHint')}</p>
            <Field label={t('chan.from')}>
              <Input type="email" required value={form.from} onChange={set('from')} placeholder="7server@example.com" className={mono} />
            </Field>
            <Field label={t('chan.to')} note={t('chan.toHint')}>
              <Input required value={form.to} onChange={set('to')} placeholder="ops@example.com, me@example.com" className={mono} />
            </Field>
          </>
        )}

        <Field label={t('chan.severity')} note={t('chan.severityHint')}>
          <select value={form.minSeverity} onChange={(e) => patch({ minSeverity: e.target.value as Severity })} className={field}>
            {(['info', 'warning', 'critical'] as const).map((k) => <option key={k} value={k}>{t(`chan.severity.${k}`)}</option>)}
          </select>
        </Field>

        <fieldset className="space-y-2">
          <legend className="mb-1">{t('chan.servers')}</legend>
          <div className="flex flex-wrap gap-4">
            {[true, false].map((all) => (
              <label key={String(all)} className="flex items-center gap-1.5">
                <input type="radio" name="servers" checked={(form.servers === null) === all} onChange={() => patch({ servers: all ? null : [] })} />
                {t(all ? 'chan.serversAll' : 'chan.serversSome')}
              </label>
            ))}
          </div>
          {form.servers && (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 max-h-36 overflow-auto rounded-md border border-[var(--border)] p-2.5">
              {targets.map((s) => (
                <label key={s.id} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={form.servers!.includes(s.id)} onChange={(e) => pick(s.id, e.target.checked)} />
                  {s.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={form.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
          {t('chan.enabled')}
        </label>

        {error && <p role="alert" className="text-red-500 break-words">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" size="sm" disabled={saving || form.servers?.length === 0}>{t('common.save')}</Button>
        </div>
      </form>
    </Modal>
  );
}
