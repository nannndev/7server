import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Mail, MessageSquare, Pencil, Plus, Send, Trash2, Webhook } from 'lucide-react';
import type { ServerItem } from '@/features/servers';
import { fetchChannels, removeChannel, testChannel, type AlertChannel } from '@/features/monitoring/api';
import ChannelForm from '@/features/monitoring/components/ChannelForm';
import { serverError } from '@/shared/api/client';
import { Button } from '@/shared/ui/button';
import { confirmModal } from '@/shared/ui/confirm-dialog';
import { toast } from '@/shared/ui/toast';
import { useT } from '@/shared/i18n';

const ICONS = { discord: MessageSquare, telegram: Send, webhook: Webhook, email: Mail };

/** Where alerts are sent, with the result of the last message of each channel. */
export default function AlertChannels({ servers, ago }: { servers: ServerItem[]; ago: (ts: number) => string }) {
  const t = useT();
  const [channels, setChannels] = useState<AlertChannel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<AlertChannel | 'new' | null>(null);
  const [testing, setTesting] = useState<string | null>(null);

  const load = () => fetchChannels().then((c) => { setChannels(c); setError(null); }, (e) => setError(e.message));
  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, []);

  const test = async (c: AlertChannel) => {
    setTesting(c.id);
    try {
      setChannels(await testChannel(c.id));
      toast.success(t('chan.testSent', { name: c.name }));
    } catch (e: any) {
      toast.error(e.message);
      await load();
    }
    setTesting(null);
  };

  const remove = async (c: AlertChannel) => {
    if (!(await confirmModal({ title: t('chan.remove'), message: t('chan.removeConfirm', { name: c.name }), variant: 'danger' }))) return;
    try { setChannels(await removeChannel(c.id)); } catch (e: any) { toast.error(e.message); }
  };

  // '…' is a server that was added after this page was loaded.
  const serverNames = (ids: string[]) => ids.length === 0 ? t('chan.serversGone')
    : ids.map((id) => (id ? servers.find((s) => s.id === id)?.name ?? '…' : t('chan.noServer'))).join(', ');

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--background)]/30 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-sm">{t('chan.title')}</h3>
        <Button variant="outline" size="sm" className="h-7 gap-1 text-[11px]" onClick={() => setForm('new')}>
          <Plus className="w-3.5 h-3.5" /> {t('chan.add')}
        </Button>
      </div>
      {error && <p role="alert" className="text-red-500">{error}</p>}
      {channels?.length === 0 && <p className="text-[var(--muted-foreground)]">{t('chan.empty')}</p>}
      {!!channels?.length && (
        <ul className="divide-y divide-[var(--border)]">
          {channels.map((c) => {
            const Icon = ICONS[c.type];
            const detail = c.type === 'email' ? c.to?.join(', ') : c.type === 'telegram' ? c.chatId : c.urlHost;
            return (
              <li key={c.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                <div className="flex items-start gap-2">
                  <Icon className="w-4 h-4 mt-0.5 shrink-0 text-[var(--muted-foreground)]" />
                  <div className={`flex-1 min-w-0 ${c.enabled ? '' : 'opacity-60'}`}>
                    <p className="font-medium break-words">
                      {c.name}
                      {!c.enabled && <span className="ml-2 font-normal text-[var(--muted-foreground)]">{t('chan.off')}</span>}
                    </p>
                    <p className="text-[11px] text-[var(--muted-foreground)] break-words">{t(`chan.type.${c.type}`)}{detail && `: ${detail}`}</p>
                    <p className="text-[11px] text-[var(--muted-foreground)] break-words">
                      {t(`chan.severity.${c.minSeverity}`)}. {c.servers ? serverNames(c.servers) : t('chan.serversAll')}
                    </p>
                  </div>
                  <div className="flex shrink-0">
                    <Button variant="outline" size="sm" className="h-7 text-[11px]" disabled={testing !== null} onClick={() => test(c)} aria-label={t('chan.testNamed', { name: c.name })}>
                      {testing === c.id ? t('chan.testing') : t('alerts.test')}
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 ml-1" onClick={() => setForm(c)} aria-label={t('chan.editNamed', { name: c.name })} title={t('common.edit')}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-red-500 hover:text-red-500" onClick={() => remove(c)} aria-label={t('chan.removeNamed', { name: c.name })} title={t('common.delete')}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
                <LastDelivery channel={c} ago={ago} />
              </li>
            );
          })}
        </ul>
      )}
      {form && (
        <ChannelForm channel={form === 'new' ? undefined : form} servers={servers} onClose={() => setForm(null)}
          onSaved={(next) => { setChannels(next); setForm(null); }} />
      )}
    </section>
  );
}

function LastDelivery({ channel: { delivery: d, waiting }, ago }: { channel: AlertChannel; ago: (ts: number) => string }) {
  const t = useT();
  const [Icon, color, text] = !d ? [Clock, 'text-[var(--muted-foreground)]', t('chan.neverSent')] as const
    : d.ok ? [CheckCircle2, 'text-emerald-600 dark:text-emerald-400', t('chan.delivered', { ago: ago(d.at) })] as const
      : [AlertTriangle, 'text-red-500', t('chan.failed', { ago: ago(d.at), error: serverError(d, '') })] as const;
  return (
    <div className="pl-6 text-[11px] space-y-0.5">
      <p className={`flex items-start gap-1.5 ${color}`}><Icon className="w-3.5 h-3.5 shrink-0" /> <span className="min-w-0 break-words">{text}</span></p>
      {waiting > 0 && <p className="pl-5 text-amber-600 dark:text-amber-400">{t('chan.waiting', { n: waiting })}</p>}
    </div>
  );
}
