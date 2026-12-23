import { useEffect, useId, useState } from 'react';
import { Check, CheckCircle2, Copy, ExternalLink, Eye, EyeOff, KeyRound, RefreshCw, Webhook, X } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { toast } from '@/shared/ui/toast';
import { useT } from '@/shared/i18n';
import { useCan } from '@/features/auth/AuthContext';
import { fetchAppWebhook, setupAutoDeploy, updateDeployConfig } from '../api';
import { splitPaths, suggestedOrigin, suggestedPaths } from '../lib/autoDeploy';
import type { AppWebhook, DeployNotify, WebhookDelivery } from '../types';

const hint = 'text-[11px] text-[var(--muted-foreground)] leading-relaxed';
const box = 'p-3 rounded-xl border border-[var(--border)] bg-[var(--background)]/50';
const RESULT_COLOR: Record<WebhookDelivery['result'], string> = {
  deploy: 'text-emerald-500',
  ignored: 'text-[var(--muted-foreground)]',
  rejected: 'text-rose-500'
};

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={t('common.copy')}
      onClick={() => {
        navigator.clipboard?.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
      className="h-8 px-2.5 shrink-0"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
    </Button>
  );
}

export function AutoDeployModal({
  serverId,
  appName,
  onClose,
  onChanged
}: {
  serverId: string;
  appName: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const t = useT();
  const id = useId();
  const canSetUp = useCan('server.manage');
  const [data, setData] = useState<AppWebhook | null>(null);
  const [error, setError] = useState('');
  const [origin, setOrigin] = useState(() => suggestedOrigin(window.location.origin));
  const [paths, setPaths] = useState<string | null>(null); // null: not edited
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const fresh = await fetchAppWebhook(serverId, appName);
    setData(fresh);
    return fresh;
  };

  useEffect(() => {
    load()
      .then((d) => { if (d.hook) setOrigin(new URL(d.hook.url).origin); })
      .catch((e) => setError(e.message));
  }, [serverId, appName]);

  /** Runs a change and shows the state the server has afterwards, also when it failed halfway. */
  const run = async (change: () => Promise<{ warning?: string }>, done: string) => {
    setBusy(true);
    try {
      const { warning } = await change();
      if (warning) toast.error(warning);
      else toast.success(done);
      return true;
    } catch (e: any) {
      toast.error(e.message);
      return false;
    } finally {
      await load().catch(() => {});
      onChanged?.();
      setBusy(false);
    }
  };
  const update = (patch: Parameters<typeof updateDeployConfig>[2], done = t('mon.saved')) => run(() => updateDeployConfig(serverId, appName, patch), done);

  const webhookUrl = `${origin.trim().replace(/\/+$/, '') || window.location.origin}/api/webhooks/deploy/${encodeURIComponent(serverId)}/${encodeURIComponent(appName)}`;
  const hook = data?.hook?.repo === data?.repo ? data?.hook : null;
  const pathText = paths ?? data?.watchPaths.join('\n') ?? '';
  const suggested = data ? suggestedPaths(data.rootDir) : [];

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="bg-[var(--card)] border border-[var(--border)] rounded-xl w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-sky-400" />
            <h3 id={`${id}-title`} className="text-sm font-semibold text-[var(--foreground)]">
              {t('deploy.webhook')} · <span className="font-mono">{appName}</span>
            </h3>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label={t('common.close')} className="h-7 w-7">
            <X className="w-4 h-4" />
          </Button>
        </div>

        <div className="p-5 space-y-4 text-xs overflow-y-auto">
          {!data ? (
            <div className="py-6 text-center text-[var(--muted-foreground)]">{error || t('common.loading')}</div>
          ) : (
            <>
              <label className={`flex items-center justify-between gap-3 cursor-pointer ${box}`}>
                <span>
                  <span className="font-medium text-[var(--foreground)]">{t('deploy.autoDeploy')}</span>
                  {data.autoDeploy && hook && <span className={`block ${hint}`}>{t('deploy.autoDeployOffHint')}</span>}
                  {data.autoDeploy && !hook && <span className={`block ${hint}`}>{t('deploy.noManagedHook')}</span>}
                </span>
                <input
                  type="checkbox"
                  checked={data.autoDeploy}
                  disabled={busy}
                  onChange={(e) => update({ autoDeploy: e.target.checked })}
                  className="rounded border-[var(--border)]"
                />
              </label>

              <div className={`space-y-2 ${box}`}>
                {hook ? (
                  <p className="flex items-center gap-1.5 text-[var(--foreground)]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span className="min-w-0 break-words">{t('deploy.hookInstalled', { repo: hook.repo })}</span>
                    <a href={`https://github.com/${hook.repo}/settings/hooks`} target="_blank" rel="noreferrer" aria-label="GitHub" className="ml-auto text-sky-500">
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </p>
                ) : (
                  <p className={hint}>
                    {!data.githubConnected ? t('deploy.hookNeedsGithub') : !canSetUp ? t('deploy.hookNeedsAdmin') : t('deploy.hookSetupHint', { repo: data.repo })}
                  </p>
                )}
                {canSetUp && data.githubConnected && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      run(() => setupAutoDeploy(serverId, appName, origin), t('deploy.hookDone'));
                    }}
                    className="space-y-1"
                  >
                    <label htmlFor={`${id}-origin`} className={`block ${hint}`}>{t('deploy.publicUrl')}</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        id={`${id}-origin`}
                        type="url"
                        required
                        value={origin}
                        onChange={(e) => setOrigin(e.target.value)}
                        placeholder="https://panel.example.com"
                        className="h-8 text-xs font-mono"
                      />
                      <Button type="submit" size="sm" variant={hook ? 'outline' : 'default'} disabled={busy} className="h-8 gap-1.5 shrink-0">
                        {busy && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                        {t(hook ? 'deploy.hookRepeat' : 'deploy.hookSetup')}
                      </Button>
                    </div>
                    <p className={hint}>{t('deploy.publicUrlHint')}</p>
                  </form>
                )}
              </div>

              <div className={`space-y-1.5 ${box}`}>
                <label htmlFor={`${id}-paths`} className="font-medium text-[var(--foreground)]">{t('deploy.watchPaths')}</label>
                <textarea
                  id={`${id}-paths`}
                  rows={3}
                  value={pathText}
                  onChange={(e) => setPaths(e.target.value)}
                  placeholder={suggested.length ? `${suggested[0]}\npackages/shared` : 'backend\npackages/shared'}
                  spellCheck={false}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] font-mono text-[11px] text-[var(--foreground)]"
                />
                <p className={hint}>{t('deploy.watchPathsHint')}</p>
                <div className="flex items-center gap-2">
                  {paths !== null && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={async () => { if (await update({ specPatch: { watchPaths: splitPaths(paths) } })) setPaths(null); }}
                      className="h-7"
                    >
                      {t('common.save')}
                    </Button>
                  )}
                  {!pathText.trim() && suggested.length > 0 && (
                    <button type="button" onClick={() => setPaths(suggested.join('\n'))} className="text-[11px] text-sky-500 hover:underline cursor-pointer">
                      {t('deploy.watchPathsSuggest', { path: suggested[0] })}
                    </button>
                  )}
                </div>
              </div>

              <label className={`flex items-center justify-between gap-3 cursor-pointer ${box}`}>
                <span>
                  <span className="font-medium text-[var(--foreground)]">{t('deploy.allowLockfileChanges')}</span>
                  <span className={`block ${hint}`}>{t('deploy.allowLockfileChangesHint')}</span>
                </span>
                <input
                  type="checkbox"
                  checked={data.allowLockfileChanges}
                  disabled={busy}
                  onChange={(e) => update({ specPatch: { allowLockfileChanges: e.target.checked } })}
                  className="rounded border-[var(--border)]"
                />
              </label>

              <div className={`space-y-3 ${box}`}>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <label htmlFor={`${id}-notify`} className="font-medium text-[var(--foreground)]">{t('deploy.notify')}</label>
                    <p id={`${id}-notify-hint`} className={hint}>{t(data.hasAlertChannel ? 'deploy.notifyHint' : 'deploy.notifyNoChannel')}</p>
                  </div>
                  <select
                    id={`${id}-notify`}
                    aria-describedby={`${id}-notify-hint`}
                    value={data.notify}
                    disabled={busy}
                    onChange={(e) => update({ notify: e.target.value as DeployNotify })}
                    className="h-8 px-2 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--background)] text-[var(--foreground)]"
                  >
                    {(['failures', 'all', 'off'] as const).map((v) => <option key={v} value={v}>{t(`deploy.notify.${v}`)}</option>)}
                  </select>
                </div>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span>
                    <span className="font-medium text-[var(--foreground)]">{t('deploy.commitStatus')}</span>
                    <span className={`block ${hint}`}>{t(data.githubConnected ? 'deploy.commitStatusHint' : 'deploy.commitStatusNoGithub')}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={data.commitStatus}
                    disabled={busy || !data.githubConnected}
                    onChange={(e) => update({ commitStatus: e.target.checked })}
                    className="rounded border-[var(--border)]"
                  />
                </label>
              </div>

              <section className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-medium text-[var(--foreground)]">{t('deploy.deliveries')}</h4>
                  <button type="button" onClick={() => load().catch((e) => toast.error(e.message))} aria-label={t('common.refresh')} className="text-[var(--muted-foreground)] cursor-pointer">
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
                {data.deliveries.length === 0 ? (
                  <p className={hint}>{t('deploy.noDeliveries')}</p>
                ) : (
                  <ul className="max-h-48 overflow-y-auto rounded-lg border border-[var(--border)] divide-y divide-[var(--border)]">
                    {data.deliveries.map((d, i) => (
                      <li key={`${d.at}-${i}`} className="px-2.5 py-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className={`font-medium ${RESULT_COLOR[d.result]}`}>{t(`deploy.delivery.${d.result}`)}</span>
                          <time dateTime={d.at} className={`shrink-0 ${hint}`}>{new Date(d.at).toLocaleString()}</time>
                        </div>
                        {(d.commit || d.message) && (
                          <p className={`truncate ${hint}`}>
                            <span className="font-mono">{[d.branch, d.commit?.slice(0, 7)].filter(Boolean).join(' @ ')}</span> {d.message}
                          </p>
                        )}
                        {d.reason && <p className="text-[11px] text-[var(--foreground)] break-words">{d.reason}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <details>
                <summary className="cursor-pointer font-medium text-[var(--foreground)]">{t('deploy.manualHook')}</summary>
                <div className="space-y-3 pt-3">
                  <p className={hint}>{t('deploy.webhookHint')}</p>
                  <div className="space-y-1">
                    <span className={hint}>Payload URL</span>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] font-mono text-[11px] truncate select-all">{webhookUrl}</code>
                      <CopyButton text={webhookUrl} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className={`flex items-center gap-1 ${hint}`}><KeyRound className="w-3 h-3" /> Webhook Secret</span>
                      <button type="button" disabled={busy} onClick={() => update({ regenerateWebhook: true }, t('deploy.secretRegenerated'))} className="text-[11px] text-amber-500 hover:underline cursor-pointer">
                        {t('deploy.regenerateSecret')}
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] font-mono text-[11px] truncate select-all">
                        {revealed ? data.webhookSecret : '•'.repeat(32)}
                      </code>
                      <Button variant="outline" size="sm" onClick={() => setRevealed((v) => !v)} aria-label={t(revealed ? 'common.hide' : 'common.show')} className="h-8 px-2.5 shrink-0">
                        {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </Button>
                      <CopyButton text={data.webhookSecret} />
                    </div>
                  </div>
                </div>
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
