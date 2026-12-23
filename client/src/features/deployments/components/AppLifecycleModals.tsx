import { useEffect, useMemo, useState } from 'react';
import { Download, History, RefreshCw, RotateCcw, Save, ScrollText, X } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { toast } from '@/shared/ui/toast';
import { useT } from '@/shared/i18n';
import {
  fetchAppEnv,
  fetchAppLogs,
  fetchDeployHistory,
  fetchDeployLog,
  saveAppEnv
} from '../api';
import { matchingLines } from '../lib/log';
import type { DeployHistoryRecord } from '../types';

const seconds = (ms: number) => (ms < 59_500 ? `${Math.round(ms / 1000)}s` : `${Math.floor(Math.round(ms / 1000) / 60)}m ${Math.round(ms / 1000) % 60}s`);

/** The full log of one deploy, with search and download. */
function DeployLog({ serverId, rec }: { serverId: string; rec: DeployHistoryRecord }) {
  const t = useT();
  const [log, setLog] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let current = true;
    fetchDeployLog(serverId, rec.appName, rec.id)
      .then((text) => current && setLog(text))
      .catch((e) => current && setError(e.message));
    return () => { current = false; };
  }, [serverId, rec.appName, rec.id]);

  const found = useMemo(() => (log === null || !query.trim() ? null : matchingLines(log, query)), [log, query]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([log!], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rec.appName}-${rec.startedAt.slice(0, 19).replace(/:/g, '-')}.log`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (log === null) return <p role="status" className="text-[11px] text-[var(--muted-foreground)]">{error || t('common.loading')}</p>;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('deploy.searchLog')}
          aria-label={t('deploy.searchLog')}
          className="flex-1 min-w-0 h-7 px-2 rounded-lg border border-[var(--border)] bg-[var(--background)] text-[11px] text-[var(--foreground)]"
        />
        {found && <span role="status" className="text-[11px] text-[var(--muted-foreground)]">{t('deploy.logMatches', { count: found.length })}</span>}
        <Button variant="outline" size="sm" onClick={download} className="h-7 px-2 text-[10.5px] gap-1">
          <Download className="w-3 h-3" />
          {t('deploy.downloadLog')}
        </Button>
      </div>
      <pre tabIndex={0} className="p-2.5 rounded-lg bg-zinc-950 text-zinc-200 font-mono text-[10.5px] max-h-80 overflow-auto whitespace-pre-wrap break-words">
        {found ? found.map((l) => `${String(l.line).padStart(5)}  ${l.text}`).join('\n') : log}
      </pre>
    </div>
  );
}

export function DeployHistoryModal({
  serverId,
  appName,
  autoDeploy,
  onClose,
  onRollback
}: {
  serverId: string;
  appName: string;
  autoDeploy: boolean;
  onClose: () => void;
  onRollback: (rec: DeployHistoryRecord, options: { restoreConfig: boolean; pauseAutoDeploy: boolean }) => void;
}) {
  const t = useT();
  const [items, setItems] = useState<DeployHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [rollbackId, setRollbackId] = useState<string | null>(null);
  const [restoreConfig, setRestoreConfig] = useState(false);
  const [pauseAutoDeploy, setPauseAutoDeploy] = useState(true);

  const load = () => {
    setLoading(true);
    fetchDeployHistory(serverId, appName)
      .then(setItems)
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [serverId, appName]);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {t('deploy.history')} · <span className="font-mono">{appName}</span>
            </h3>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" onClick={load} className="h-7 w-7" title={t('common.refresh')}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </Button>
            <Button variant="ghost" size="icon" onClick={onClose} className="h-7 w-7">
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>

        <div className="max-h-[70vh] overflow-y-auto p-4 space-y-2.5">
          {loading && items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">Loading...</div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">{t('deploy.noHistory')}</div>
          ) : (
            items.map((rec) => (
              <div key={rec.id} className="rounded-xl border border-[var(--border)] bg-[var(--background)]/50 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                      rec.status === 'success'
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : rec.status === 'failed'
                        ? 'bg-red-500/15 text-red-500'
                        : rec.status === 'queued' || rec.status === 'skipped'
                        ? 'bg-[var(--muted)] text-[var(--muted-foreground)]'
                        : 'bg-sky-500/15 text-sky-400'
                    }`}>
                      {t(`deploy.status.${rec.status}`)}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--foreground)]">{rec.branch}</span>
                    {rec.commit && (
                      <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--muted)] text-[var(--foreground)]">
                        {rec.commit.slice(0, 7)}
                      </span>
                    )}
                    <span className="text-[10.5px] text-[var(--muted-foreground)] uppercase font-mono">
                      {rec.trigger}{rec.triggeredBy ? ` · ${rec.triggeredBy}` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10.5px] font-mono text-[var(--muted-foreground)]">
                      {new Date(rec.startedAt).toLocaleString()}
                      {rec.durationMs != null ? ` (${seconds(rec.durationMs)})` : ''}
                    </span>
                    {rec.commit && rec.status === 'success' && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setRestoreConfig(false);
                          setPauseAutoDeploy(true);
                          setRollbackId(rollbackId === rec.id ? null : rec.id);
                        }}
                        className="h-6 px-2 text-[10.5px] gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {t('deploy.rollback')}
                      </Button>
                    )}
                    {rec.hasLog && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setExpandedId(expandedId === rec.id ? null : rec.id)}
                        className="h-6 px-2 text-[10.5px]"
                      >
                        {t(expandedId === rec.id ? 'deploy.hideLog' : 'deploy.viewLog')}
                      </Button>
                    )}
                  </div>
                </div>
                {rec.message && <p className="truncate text-[11px] text-[var(--foreground)]" title={rec.message}>{rec.message}</p>}
                {!!rec.stages?.length && (
                  <p className="text-[10.5px] font-mono text-[var(--muted-foreground)]">
                    {rec.stages.map((s) => `${s.id} ${seconds(s.ms)}`).join(' · ')}
                  </p>
                )}
                {rollbackId === rec.id && (
                  <div className="rounded-lg border border-[var(--border)] p-3 space-y-2.5">
                    {rec.hasConfig ? (
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input type="checkbox" checked={restoreConfig} onChange={(e) => setRestoreConfig(e.target.checked)} className="mt-0.5" />
                        <span>
                          {t('deploy.rollbackConfig')}
                          <span className="block text-[11px] text-[var(--muted-foreground)]">{t('deploy.rollbackConfigHint')}</span>
                        </span>
                      </label>
                    ) : (
                      <p className="text-[11px] text-[var(--muted-foreground)]">{t('deploy.rollbackNoConfig')}</p>
                    )}
                    {autoDeploy && (
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input type="checkbox" checked={pauseAutoDeploy} onChange={(e) => setPauseAutoDeploy(e.target.checked)} className="mt-0.5" />
                        <span>
                          {t('deploy.rollbackPause')}
                          <span className="block text-[11px] text-[var(--muted-foreground)]">{t('deploy.rollbackPauseHint')}</span>
                        </span>
                      </label>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setRollbackId(null)} className="h-7 px-2.5 text-xs">
                        {t('common.cancel')}
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          onClose();
                          onRollback(rec, { restoreConfig, pauseAutoDeploy: autoDeploy && pauseAutoDeploy });
                        }}
                        className="h-7 px-2.5 text-xs gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {t('deploy.rollbackTo', { commit: rec.commit!.slice(0, 7) })}
                      </Button>
                    </div>
                  </div>
                )}
                {expandedId === rec.id && rec.hasLog && <DeployLog serverId={serverId} rec={rec} />}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function AppLogsModal({
  serverId,
  appName,
  onClose
}: {
  serverId: string;
  appName: string;
  onClose: () => void;
}) {
  const t = useT();
  const [logs, setLogs] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    fetchAppLogs(serverId, appName)
      .then((d) => setLogs(d.logs || '(no logs yet)'))
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [serverId, appName]);

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl w-full max-w-3xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ScrollText className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {t('deploy.liveLogs')} · <span className="font-mono">{appName}</span>
            </h3>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={load} className="h-7 gap-1 text-xs">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t('common.refresh')}</span>
            </Button>
            <Button variant="ghost" size="icon" onClick={onClose} className="h-7 w-7">
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>
        <div className="p-4">
          <pre className="p-3.5 rounded-xl bg-zinc-950 border border-[var(--border)] text-zinc-100 font-mono text-[11px] leading-relaxed h-[60vh] overflow-auto whitespace-pre-wrap break-words">
            {loading && !logs ? 'Fetching logs...' : logs}
          </pre>
        </div>
      </div>
    </div>
  );
}

export function AppEnvModal({
  serverId,
  appName,
  onClose,
  onSaved,
  onRestart,
  onRedeploy
}: {
  serverId: string;
  appName: string;
  onClose: () => void;
  onSaved: () => void;
  onRestart: () => void;
  onRedeploy: () => void;
}) {
  const t = useT();
  const [content, setContent] = useState('');
  const [filePath, setFilePath] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** Saved, but the running app still has the old values. */
  const [needs, setNeeds] = useState<'restart' | 'redeploy' | null>(null);

  useEffect(() => {
    fetchAppEnv(serverId, appName)
      .then((d) => {
        setContent(d.content || '');
        setFilePath(d.path);
      })
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, [serverId, appName]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const saved = await saveAppEnv(serverId, appName, content);
      onSaved();
      if (saved.needs) {
        setNeeds(saved.needs);
      } else {
        toast.success(t('appSettings.envSaved'));
        onClose();
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[var(--card)] border border-[var(--border)] rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[var(--foreground)]">
              {t('deploy.envEditor')} · <span className="font-mono">{appName}</span>
            </h3>
            {filePath && <p className="text-[10.5px] font-mono text-[var(--muted-foreground)]">{filePath}</p>}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} className="h-7 w-7">
            <X className="w-4 h-4" />
          </Button>
        </div>
        <div className="p-4 space-y-3">
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--muted-foreground)]">Loading .env...</div>
          ) : needs ? (
            <div role="status" className="space-y-4 text-xs">
              <div>
                <p className="font-medium text-[var(--foreground)]">{t('appSettings.envSaved')}</p>
                <p className="mt-1 text-[var(--muted-foreground)]">{t(needs === 'restart' ? 'appSettings.envNeedsRestart' : 'appSettings.envNeedsRedeploy')}</p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={onClose}>{t('appSettings.later')}</Button>
                <Button variant={needs === 'restart' ? 'outline' : 'default'} size="sm" onClick={() => { onClose(); onRedeploy(); }} className="gap-1.5">
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t('deploy.redeploy')}</span>
                </Button>
                {needs === 'restart' && (
                  <Button size="sm" onClick={() => { onClose(); onRestart(); }} className="gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t('appSettings.restart')}</span>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              <textarea
                rows={14}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                spellCheck={false}
                placeholder="NODE_ENV=production&#10;PORT=3000"
                className="w-full rounded-xl bg-zinc-950 border border-[var(--border)] p-3 text-xs font-mono text-zinc-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
                <Button size="sm" onClick={handleSave} disabled={saving} className="btn-metal gap-1.5">
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : t('common.save')}</span>
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
