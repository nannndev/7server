// Firewall of every server: whether it is on, one list of all rules, and adding rules to several servers.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ListPlus, RefreshCw, Search } from 'lucide-react';
import type { ServerItem } from '@/features/servers/types';
import { fetchFirewall, type FirewallStatus } from '@/features/servers/api';
import { groupRules, inTurns } from '@/features/servers/lib/fleetFirewall';
import FleetRuleSet from '@/features/servers/components/FleetRuleSet';
import { useCan } from '@/features/auth/AuthContext';
import { useT } from '@/shared/i18n';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';

type Reading = { status?: FirewallStatus; error?: string };

interface FirewallPageProps {
  servers: ServerItem[];
  loadingServers: boolean;
  onOpenServer: (s: ServerItem) => void;
}

export default function FirewallPage({ servers, loadingServers, onOpenServer }: FirewallPageProps) {
  const t = useT();
  const canManage = useCan('firewall.manage');
  const [readings, setReadings] = useState<Record<string, Reading>>({});
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');

  const ids = servers.map((s) => s.id).join(); // the list itself is new at every refresh of the metrics
  const load = useCallback(async (only: string[]) => {
    setLoading(true);
    await inTurns(only, async (id) => {
      const reading = await fetchFirewall(id).then((status): Reading => ({ status }), (err): Reading => ({ error: err.message }));
      setReadings((r) => ({ ...r, [id]: reading }));
    });
    setLoading(false);
  }, []);
  useEffect(() => { if (ids) void load(ids.split(',')); }, [ids, load]);

  const rules = useMemo(() => groupRules(servers.map((s) => ({ id: s.id, status: readings[s.id]?.status }))), [servers, readings]);
  const q = query.trim().toLowerCase();
  const nameOf = (id: string) => servers.find((s) => s.id === id)?.name ?? id;
  const shown = rules.filter((r) => !q || [r.to, r.action, r.from, ...r.serverIds.map(nameOf)].some((v) => v.toLowerCase().includes(q)));
  const activeCount = servers.filter((s) => readings[s.id]?.status?.enabled).length;

  const stateBadge = ({ status, error }: Reading) =>
    error ? <Badge variant="destructive">{t('fleetFw.unreadable')}</Badge>
      : !status?.installed ? <Badge variant="secondary">{t('fleetFw.notInstalled')}</Badge>
        : status.enabled ? <Badge variant="success">{t('firewall.statusEnforced')}</Badge>
          : <Badge variant="warning">{t('firewall.statusDisabled')}</Badge>;

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{t('fleetFw.title')}</h1>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">{t('fleetFw.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button variant="ghost" onClick={() => load(ids.split(','))} disabled={loading || !ids} className="gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> {t('common.refresh')}
          </Button>
          {canManage && servers.length > 0 && !adding && (
            <Button onClick={() => setAdding(true)} className="gap-1.5"><ListPlus className="w-3.5 h-3.5" /> {t('fleetFw.add')}</Button>
          )}
        </div>
      </div>

      {adding && <FleetRuleSet servers={servers} onClose={() => setAdding(false)} onChanged={load} />}

      <Card className="overflow-hidden">
        <h2 className="px-4 py-3 text-sm font-semibold border-b border-[var(--border)]">{t('fleetFw.servers')}</h2>
        {servers.length === 0 ? (
          <p className="px-4 py-8 text-center text-xs text-[var(--muted-foreground)]">{loadingServers ? t('common.loading') : t('nav.noServers')}</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {servers.map((s) => {
              const reading = readings[s.id];
              const status = reading?.status;
              return (
                <li key={s.id} className="px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <button onClick={() => onOpenServer(s)} className="font-medium hover:underline underline-offset-4">{s.name}</button>
                  <span className="font-mono text-[11px] text-[var(--muted-foreground)] sensitive">{s.host}</span>
                  <span className="ml-auto flex items-center gap-2">
                    {status?.enabled && <span className="text-[var(--muted-foreground)]">{t('fleetFw.ruleCount', { n: groupRules([{ id: s.id, status }]).length })}</span>}
                    {reading ? stateBadge(reading) : <span role="status" className="text-[var(--muted-foreground)]">{t('fleetFw.reading')}</span>}
                  </span>
                  {reading?.error && <p className="w-full text-[11px] text-red-500 break-words">{reading.error}</p>}
                  {status && !status.sshSafe && <p className="w-full text-[11px] text-amber-600 dark:text-amber-400">{t('fleetFw.sshUnsafe', { port: status.sshPort })}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border)]">
          <div>
            <h2 className="text-sm font-semibold">{t('fleetFw.rules')}</h2>
            <p className="text-[11px] text-[var(--muted-foreground)]">{t('fleetFw.rulesHint')}</p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('fleetFw.search')} aria-label={t('fleetFw.search')} className="pl-9" />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--muted)]/50 text-[var(--muted-foreground)]">
              <tr>
                <th className="px-4 py-2 font-medium">{t('firewall.colPort')}</th>
                <th className="px-4 py-2 font-medium">{t('firewall.colAction')}</th>
                <th className="px-4 py-2 font-medium">{t('firewall.colFrom')}</th>
                <th className="px-4 py-2 font-medium">{t('fleetFw.onServers')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {shown.length === 0 && (
                <tr><td colSpan={4} className="py-8 text-center text-[var(--muted-foreground)]">{loading ? t('firewall.loadingRules') : q ? t('nav.noMatch') : t('firewall.emptyRules')}</td></tr>
              )}
              {shown.map((r) => (
                <tr key={r.key} className="align-top">
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="font-mono font-semibold">{r.to}</span>
                    {r.isSsh && <span className="ml-1.5 text-[11px] text-[var(--muted-foreground)]">SSH</span>}
                    <span className="block text-[10px] text-[var(--muted-foreground)]">{r.families.join(', ')}</span>
                  </td>
                  <td className="px-4 py-2.5"><Badge variant={/^(ALLOW|LIMIT)/.test(r.action) ? 'success' : 'destructive'}>{r.action}</Badge></td>
                  <td className="px-4 py-2.5 font-mono text-[var(--muted-foreground)] whitespace-nowrap">{r.from}</td>
                  <td className="px-4 py-2.5">
                    <span className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                      {r.serverIds.length === activeCount ? t('fleetFw.onAll') : t('fleetFw.onSome', { n: r.serverIds.length, total: activeCount })}
                    </span>
                    <span className="flex flex-wrap gap-1">{r.serverIds.map((id) => <Badge key={id} variant="secondary">{nameOf(id)}</Badge>)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
