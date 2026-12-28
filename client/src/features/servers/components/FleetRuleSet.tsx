// Adds the same firewall rules to several servers: choose, see what changes on each one, confirm, result per server.
import React, { useState } from 'react';
import { Ban, CheckCircle2, CircleDashed, Loader2, Plus, Trash2, XCircle } from 'lucide-react';
import type { ServerItem } from '../types';
import { applyRuleSet, planRuleSet, type RuleInput, type RuleSetPlan } from '../api';
import { inTurns } from '../lib/fleetFirewall';
import { useT } from '@/shared/i18n';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { confirmModal } from '@/shared/ui/confirm-dialog';
import { Input } from '@/shared/ui/input';
import { toast } from '@/shared/ui/toast';

const MAX_RULES = 10; // the same as in server/src/modules/firewall/service.ts
const newRule = (port = ''): RuleInput => ({ action: 'allow', port, protocol: 'tcp', fromIp: '' });
const PRESETS = [['HTTP', '80'], ['HTTPS', '443'], ['MySQL', '3306'], ['PostgreSQL', '5432'], ['Redis', '6379']];
const field = 'w-full h-8 rounded-md bg-[var(--background)] border border-[var(--border)] px-2 text-xs';

type Run = { state: 'waiting' | 'working' | 'done' | 'failed' | 'skipped'; error?: string };
type Preview = Record<string, { plan?: RuleSetPlan; error?: string }>;

interface FleetRuleSetProps {
  servers: ServerItem[];
  onClose: () => void;
  onChanged: (serverIds: string[]) => void;
}

export default function FleetRuleSet({ servers, onClose, onChanged }: FleetRuleSetProps) {
  const t = useT();
  const [rules, setRules] = useState<RuleInput[]>([newRule()]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [runs, setRuns] = useState<Record<string, Run> | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);

  // What was shown no longer fits once the rules or the servers change.
  const forget = () => { setPreview(null); setRuns(null); };
  const change = (i: number, part: Partial<RuleInput>) => { setRules((all) => all.map((r, n) => (n === i ? { ...r, ...part } : r))); forget(); };
  const choose = (next: string[]) => { setChosen(next); forget(); };
  const addPreset = (port: string) => {
    setRules((all) => (all.length === 1 && !all[0].port ? [newRule(port)] : [...all, newRule(port)]));
    forget();
  };

  const picked = servers.filter((s) => chosen.includes(s.id));
  const portsOk = rules.every((r) => /^\d+$/.test(String(r.port).trim()) && Number(r.port) >= 1 && Number(r.port) <= 65535);
  const toSend = () => rules.map((r) => ({ ...r, port: String(r.port).trim(), fromIp: r.fromIp?.trim() || undefined }));
  const changesOn = (id: string) => preview?.[id]?.plan?.changes.filter((c) => c.state !== 'same').length ?? 0;
  const ready = picked.filter((s) => changesOn(s.id) > 0);

  const showPreview = async () => {
    setBusy('preview');
    forget();
    const result: Preview = {};
    const sent = toSend();
    await inTurns(picked, async (s) => {
      result[s.id] = await planRuleSet(s.id, sent).then((plan) => ({ plan }), (err) => ({ error: err.message }));
    });
    setPreview(result);
    setBusy(null);
  };

  const apply = async () => {
    const sent = toSend();
    const blocks = sent.some((r) => r.action === 'deny');
    const commands = preview![ready[0].id].plan!.changes.map((c) => c.command);
    if (!(await confirmModal({
      title: t('fleetFw.confirmTitle', { n: ready.length }),
      message: `${commands.join('\n')}\n\n${t('fleetFw.confirmServers', { names: ready.map((s) => s.name).join(', ') })}\n\n${t(blocks ? 'fleetFw.confirmDeny' : 'fleetFw.confirmAllow')}`,
      variant: blocks ? 'danger' : 'warning',
      confirmText: t('fleetFw.apply', { n: ready.length })
    }))) return;

    setBusy('apply');
    const targets = ready.map((s) => s.id);
    const mark = (id: string, run: Run) => setRuns((all) => ({ ...all, [id]: run }));
    setRuns(Object.fromEntries(targets.map((id) => [id, { state: 'waiting' }])));
    let done = 0;
    const left = await inTurns(targets, async (id) => {
      mark(id, { state: 'working' });
      try {
        await applyRuleSet(id, sent);
        mark(id, { state: 'done' });
        done++;
      } catch (err: any) {
        mark(id, { state: 'failed', error: err.message });
        // A deny rule may have cut 7Server off, also when no clear answer came back: do not try it on the next server.
        if (blocks) return false;
      }
    }, { firstAlone: blocks });
    left.forEach((id) => mark(id, { state: 'skipped' }));
    setBusy(null);
    // Also seen by someone who went to another page in the meantime.
    const summary = t('fleetFw.summary', { done, n: targets.length });
    if (done === targets.length) toast.success(summary); else toast.error(summary);
    onChanged(targets);
  };

  return (
    <Card className="p-4 space-y-5" aria-label={t('fleetFw.add')} role="region">
      <fieldset disabled={!!busy} className="space-y-5 min-w-0">
        <section className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h2 className="text-sm font-semibold">{t('fleetFw.stepRules')}</h2>
            <span className="flex flex-wrap gap-1">
              {PRESETS.map(([label, port]) => (
                <Button key={port} type="button" variant="outline" size="sm" className="h-6" disabled={rules.length >= MAX_RULES} onClick={() => addPreset(port)}>{label}</Button>
              ))}
            </span>
          </div>
          {rules.map((r, i) => (
            <div key={i} role="group" aria-label={t('fleetFw.ruleN', { n: i + 1 })} className="grid grid-cols-[1fr_1fr_auto] sm:grid-cols-[10rem_6rem_7.5rem_1fr_auto] gap-2 items-end">
              <label className="text-[11px] text-[var(--muted-foreground)] space-y-1">
                <span>{t('firewall.action')}</span>
                <select value={r.action} onChange={(e) => change(i, { action: e.target.value as RuleInput['action'] })} className={field}>
                  <option value="allow">{t('firewall.actionAllow')}</option>
                  <option value="deny">{t('firewall.actionDeny')}</option>
                </select>
              </label>
              <label className="text-[11px] text-[var(--muted-foreground)] space-y-1">
                <span>{t('firewall.colPort')}</span>
                <Input inputMode="numeric" value={r.port} onChange={(e) => change(i, { port: e.target.value })} placeholder="443" />
              </label>
              <label className="text-[11px] text-[var(--muted-foreground)] space-y-1 row-start-2 sm:row-start-auto">
                <span>{t('firewall.protocol')}</span>
                <select value={r.protocol} onChange={(e) => change(i, { protocol: e.target.value as RuleInput['protocol'] })} className={field}>
                  <option value="tcp">TCP</option>
                  <option value="udp">UDP</option>
                  <option value="any">{t('firewall.protoAny')}</option>
                </select>
              </label>
              <label className="text-[11px] text-[var(--muted-foreground)] space-y-1 row-start-2 sm:row-start-auto col-span-2 sm:col-span-1">
                <span>{t('firewall.fromIp')}</span>
                <Input value={r.fromIp} onChange={(e) => change(i, { fromIp: e.target.value })} placeholder={t('firewall.fromIpPlaceholder')} />
              </label>
              <Button type="button" variant="ghost" size="icon" disabled={rules.length === 1} aria-label={t('fleetFw.removeRule', { n: i + 1 })}
                className="col-start-3 row-start-1 sm:col-start-auto sm:row-start-auto" onClick={() => { setRules((all) => all.filter((_, n) => n !== i)); forget(); }}>
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          ))}
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={rules.length >= MAX_RULES} onClick={() => { setRules((all) => [...all, newRule()]); forget(); }}>
            <Plus className="w-3.5 h-3.5" /> {t('fleetFw.addRule')}
          </Button>
        </section>

        <section className="space-y-2">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold">{t('fleetFw.stepServers')}</h2>
            <Button type="button" variant="ghost" size="sm" onClick={() => choose(chosen.length === servers.length ? [] : servers.map((s) => s.id))}>
              {chosen.length === servers.length ? t('fleetFw.chooseNone') : t('fleetFw.chooseAll')}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {servers.map((s) => (
              <label key={s.id} className={`flex items-center gap-2 px-2.5 h-8 rounded-md border text-xs cursor-pointer has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-zinc-400
                ${chosen.includes(s.id) ? 'border-[var(--foreground)]' : 'border-[var(--border)] text-[var(--muted-foreground)]'}`}>
                <input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => choose(e.target.checked ? [...chosen, s.id] : chosen.filter((id) => id !== s.id))} />
                {s.name}
              </label>
            ))}
          </div>
        </section>
      </fieldset>

      {preview && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t(runs ? 'fleetFw.result' : 'fleetFw.stepPreview')}</h2>
          <ul className="border border-[var(--border)] rounded-lg divide-y divide-[var(--border)] text-xs">
            {picked.map((s) => {
              const { plan, error } = preview[s.id] ?? {};
              const run = runs?.[s.id];
              return (
                <li key={s.id} className="px-3 py-2.5 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{s.name}</span>
                    {run && <RunState run={run} />}
                    {!run && error && <span className="flex items-center gap-1.5 text-red-500"><Ban className="w-3.5 h-3.5" /> {t('fleetFw.leftOut')}</span>}
                  </div>
                  {(run?.error || error) && <p className="text-red-500 break-words">{run?.error || error}</p>}
                  {plan && !plan.enabled && changesOn(s.id) > 0 && <p className="text-[var(--muted-foreground)]">{t('fleetFw.isOff')}</p>}
                  {plan?.changes.map((c, i) => (
                    <p key={i} className="flex flex-wrap gap-x-2">
                      <code className={`font-mono ${c.state === 'same' ? 'text-[var(--muted-foreground)]' : ''}`}>{c.command}</code>
                      <span className={c.state === 'useless' ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--muted-foreground)]'}>
                        {c.state === 'new' ? t('fleetFw.isNew') : c.state === 'same' ? t('fleetFw.isSame') : t(c.state === 'replaces' ? 'fleetFw.isReplaced' : 'fleetFw.isUseless', { rule: c.rule! })}
                      </span>
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <p role="status" className="mr-auto text-xs text-[var(--muted-foreground)]">
          {busy === 'preview' ? t('fleetFw.previewing')
            : busy === 'apply' ? t('fleetFw.applying')
              : preview && !runs && !ready.length ? t('fleetFw.nothing') : ''}
        </p>
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy === 'apply'}>{t('common.close')}</Button>
        {preview && !runs && ready.length > 0
          ? <Button type="button" onClick={apply} disabled={!!busy}>{t('fleetFw.apply', { n: ready.length })}</Button>
          : <Button type="button" onClick={showPreview} disabled={!!busy || !portsOk || !picked.length}>{t('fleetFw.preview')}</Button>}
      </div>
    </Card>
  );
}

function RunState({ run }: { run: Run }) {
  const t = useT();
  const [Icon, color, text] = ({
    waiting: [CircleDashed, 'text-[var(--muted-foreground)]', t('fleetFw.runWaiting')],
    working: [Loader2, 'text-[var(--foreground)]', t('fleetFw.runWorking')],
    done: [CheckCircle2, 'text-emerald-600 dark:text-emerald-400', t('fleetFw.runDone')],
    failed: [XCircle, 'text-red-500', t('fleetFw.runFailed')],
    skipped: [Ban, 'text-amber-600 dark:text-amber-400', t('fleetFw.runSkipped')]
  } as const)[run.state];
  return <span className={`flex items-center gap-1.5 ${color}`}><Icon className={`w-3.5 h-3.5 ${run.state === 'working' ? 'animate-spin' : ''}`} /> {text}</span>;
}
