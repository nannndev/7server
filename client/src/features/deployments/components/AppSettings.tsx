import { useEffect, useId, useState, type ReactNode } from 'react';
import { ArrowLeft, KeyRound, RefreshCw, RotateCcw, Save, Settings2, TriangleAlert } from 'lucide-react';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Card } from '@/shared/ui/card';
import { toast } from '@/shared/ui/toast';
import { useT, type MessageKey } from '@/shared/i18n';
import { useCan } from '@/features/auth/AuthContext';
import { fetchGitHubBranches } from '@/features/git/api';
import { updateDeployConfig } from '../api';
import type { SavedDeployConfig } from '../types';
import { ProcessFields } from './ProcessFields';
import { NodeVersionField } from './NodeVersionField';
import { AliasFields, NginxFields } from './DomainFields';
import DnsPreFlightBadge from '@/features/tunnels/components/DnsPreFlightBadge';
import { usesNode } from '../lib/nodeVersion';
import { FIELD_LABELS, isContainer, settingsPatch, toForm, type AppSettingsForm } from '../lib/settings';

const hint = 'text-[11px] text-[var(--muted-foreground)]';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-[var(--border)] pt-4">
      <h4 className="text-xs font-semibold text-[var(--foreground)]">{title}</h4>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{children}</div>
    </section>
  );
}

/** Everything the deploy wizard asked for, for an app that already exists. */
export function AppSettings({
  serverId,
  serverIp,
  config,
  usedPorts,
  busy,
  onBack,
  onSaved,
  onRedeploy,
  onRestart,
  onEditEnv
}: {
  serverId: string;
  serverIp: string;
  config: SavedDeployConfig;
  /** Ports that something else on the server listens on. */
  usedPorts: Set<string>;
  /** A deploy or restart of this app is running. */
  busy: boolean;
  onBack: () => void;
  onSaved: (config: SavedDeployConfig) => void;
  onRedeploy: () => void;
  onRestart: () => void;
  onEditEnv: () => void;
}) {
  const t = useT();
  const canEdit = useCan('service.control');
  const id = useId();
  const { spec, appName } = config;
  const [edits, setEdits] = useState<Partial<AppSettingsForm>>({});
  const [branches, setBranches] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const form = { ...toForm(spec), ...edits };
  const patch = settingsPatch(spec, edits);
  const dirty = Object.keys(patch).length > 0;
  const container = isContainer(spec.engine);
  const isStatic = !container && !form.startCmd.trim();
  const hasProcess = !isStatic;
  const pending = config.pending ?? [];
  const tunnel = spec.exposure === 'tunnel';
  const newDomain = 'domain' in patch && form.domain.trim() !== '';

  useEffect(() => {
    const [owner, repo] = spec.repo.split('/');
    // Only suggestions: without a GitHub connection the branch can still be typed.
    fetchGitHubBranches(owner, repo).then(setBranches).catch(() => {});
  }, [spec.repo]);

  const save = async (redeploy: boolean) => {
    setSaving(true);
    try {
      onSaved(await updateDeployConfig(serverId, appName, { specPatch: patch }));
      setEdits({});
      if (redeploy) onRedeploy();
      else toast.success(t('appSettings.saved'));
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const field = (key: Exclude<keyof AppSettingsForm, 'worker' | 'processes' | 'jobs' | 'aliases' | 'autoSsl' | 'streaming' | 'assetCaching'>, label: MessageKey, extra: { hint?: ReactNode; placeholder?: string; type?: string; list?: string; className?: string; required?: boolean; min?: number; max?: number } = {}) => {
    const { hint: help, ...input } = extra;
    return (
      <div>
        <label htmlFor={`${id}-${key}`} className={`block mb-1 ${hint}`}>{t(label)}</label>
        <Input
          id={`${id}-${key}`}
          type="text"
          value={form[key]}
          onChange={(e) => setEdits((prev) => ({ ...prev, [key]: e.target.value }))}
          autoComplete="off"
          spellCheck={false}
          {...input}
        />
        {help && <p className={`mt-1 ${hint}`}>{help}</p>}
      </div>
    );
  };

  const portTaken = form.port !== String(spec.port) && usedPorts.has(form.port.trim());

  return (
    <Card className="p-5">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty) save(false);
        }}
        className="space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <Button type="button" variant="ghost" size="icon" onClick={onBack} className="h-7 w-7 shrink-0" title={t('appSettings.back')} aria-label={t('appSettings.back')}>
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
                <Settings2 className="w-4 h-4" /> {t('appSettings.title')} · <span className="font-mono sensitive">{appName}</span>
              </h3>
              <p className={`font-mono sensitive ${hint}`}>
                {spec.repo} · {spec.engine}
                {spec.domain ? ` · ${spec.domain}` : ''}
              </p>
              {config.lastDeployAt && (
                <p className={hint}>
                  {t('appSettings.lastDeploy', { time: new Date(config.lastDeployAt).toLocaleString() })}
                  {config.lastCommit ? ` · ${config.lastCommit.slice(0, 7)}` : ''}
                  {config.lastStatus ? ` · ${t(`deploy.status.${config.lastStatus}`)}` : ''}
                </p>
              )}
            </div>
          </div>
          {canEdit && (
            <Button type="button" variant="outline" size="sm" onClick={onEditEnv} className="gap-1.5 h-8">
              <KeyRound className="w-3.5 h-3.5" /> {t('deploy.envEditor')}
            </Button>
          )}
        </div>

        {pending.length > 0 && (
          <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs min-w-0">
              <TriangleAlert className="w-4 h-4 text-amber-500 shrink-0" />
              <div>
                <p className="font-medium text-[var(--foreground)]">{t('appSettings.pending')}</p>
                <p className={hint}>{pending.map((k) => (k in FIELD_LABELS ? t(FIELD_LABELS[k as keyof typeof FIELD_LABELS]) : k)).join(', ')}</p>
              </div>
            </div>
            {canEdit && (
              <div className="flex items-center gap-2">
                {config.envNeeds === 'restart' && (
                  <Button type="button" variant="outline" size="sm" onClick={onRestart} disabled={busy} title={t('appSettings.restartHint')} className="gap-1.5 h-8">
                    <RefreshCw className="w-3.5 h-3.5" /> {t('appSettings.restart')}
                  </Button>
                )}
                <Button type="button" size="sm" onClick={onRedeploy} disabled={busy} title={t('appSettings.redeployHint', { branch: spec.branch })} className="gap-1.5 h-8">
                  <RotateCcw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> {t('deploy.redeploy')}
                </Button>
              </div>
            )}
          </div>
        )}

        <fieldset disabled={!canEdit || saving} className="space-y-4">
          <Section title={t('appSettings.source')}>
            {field('branch', 'appSettings.branch', { list: `${id}-branches`, required: true, hint: config.autoDeploy ? t('appSettings.branchAutoHint') : undefined })}
            <datalist id={`${id}-branches`}>
              {branches.map((b) => <option key={b} value={b} />)}
            </datalist>
            {field('rootDir', 'gitApp.rootDir', { placeholder: '/', hint: t('gitApp.rootDirHint') })}
          </Section>

          <Section title={t('appSettings.build')}>
            {container ? (
              <p className={`sm:col-span-2 ${hint}`}>{t('appSettings.containerHint')}</p>
            ) : (
              <>
                {field('installCmd', 'gitApp.installCmd', { placeholder: 'npm ci' })}
                {field('buildCmd', 'gitApp.buildCmd', { placeholder: 'npm run build' })}
                {field('startCmd', 'gitApp.startCmd', {
                  placeholder: 'npm start',
                  required: spec.engine === 'native_python',
                  hint: spec.engine === 'native_python' ? undefined : t('appSettings.startCmdHint')
                })}
                {(form.nodeVersion || usesNode(spec.engine, [form.installCmd, form.buildCmd, form.startCmd])) && (
                  <NodeVersionField value={form.nodeVersion} onChange={(nodeVersion) => setEdits((prev) => ({ ...prev, nodeVersion }))} />
                )}
                {isStatic && field('outputDir', 'appSettings.outputDir', { placeholder: 'dist', hint: t('appSettings.outputDirHint') })}
              </>
            )}
          </Section>

          <Section title={t('processes.title')}>
            <ProcessFields value={form} onChange={(p) => setEdits((prev) => ({ ...prev, ...p }))} container={container} />
            {field('postDeployCmd', 'deploy.postDeployCmd', { hint: t(container ? 'processes.postDeployHintContainer' : 'processes.postDeployHint') })}
            {spec.engine === 'docker' && field('composeService', 'processes.composeService', { placeholder: 'web', hint: t('processes.composeServiceHint') })}
          </Section>

          <Section title={t('domains.title')}>
            <div className="sm:col-span-2 space-y-3">
              <div>
                {field('domain', 'domains.main', { placeholder: 'example.com', className: 'font-mono sensitive', hint: t('domains.mainHint') })}
                {newDomain && !tunnel && <DnsPreFlightBadge domain={form.domain} serverIp={serverIp} />}
              </div>
              {form.domain.trim() && (
                <>
                  <AliasFields domain={form.domain} value={form.aliases} onChange={(aliases) => setEdits((prev) => ({ ...prev, aliases }))} serverIp={tunnel ? undefined : serverIp} />
                  {!tunnel && (
                    <label className="flex items-start gap-2 text-xs cursor-pointer">
                      <input type="checkbox" checked={form.autoSsl} onChange={(e) => setEdits((prev) => ({ ...prev, autoSsl: e.target.checked }))} className="mt-0.5" />
                      {t('deploy.autoSslLabel')}
                    </label>
                  )}
                </>
              )}
            </div>
            {(form.domain.trim() || isStatic) && <NginxFields value={form} onChange={(p) => setEdits((prev) => ({ ...prev, ...p }))} proxied={!isStatic} />}
          </Section>

          <Section title={t('appSettings.health')}>
            {field('port', 'gitApp.internalPort', {
              type: 'number', min: 1, max: 65535, required: true,
              hint: portTaken ? <span className="text-amber-500">{t('appSettings.portTaken', { port: form.port })}</span> : undefined
            })}
            {!(hasProcess && form.worker) && (
              <>
                {field('healthCheckPath', 'deploy.healthCheckPath', { placeholder: '/' })}
                {field('healthCheckStatus', 'deploy.healthCheckStatus', { placeholder: ['', '/'].includes(form.healthCheckPath.trim()) ? '2xx,3xx,4xx' : '2xx,3xx' })}
                {field('startupTimeout', 'deploy.startupTimeout', { type: 'number', min: 10, max: 900, placeholder: '60' })}
              </>
            )}
            {hasProcess && (
              <label className="sm:col-span-2 flex items-start gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.worker}
                  onChange={(e) => setEdits((prev) => ({ ...prev, worker: e.target.checked }))}
                  className="mt-0.5"
                />
                <span>
                  {t('deploy.noHealthCheck')}
                  <span className={`block ${hint}`}>{t('deploy.noHealthCheckHint')}</span>
                </span>
              </label>
            )}
          </Section>
        </fieldset>

        {canEdit && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] pt-4">
            {dirty && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setEdits({})} disabled={saving} className="h-8">
                {t('appSettings.discard')}
              </Button>
            )}
            <Button type="submit" variant="outline" size="sm" disabled={!dirty || saving} className="gap-1.5 h-8">
              <Save className="w-3.5 h-3.5" /> {t('common.save')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!dirty || saving || busy}
              onClick={(e) => {
                if (e.currentTarget.form!.reportValidity()) save(true);
              }}
              title={t('appSettings.redeployHint', { branch: form.branch })}
              className="gap-1.5 h-8"
            >
              <RotateCcw className="w-3.5 h-3.5" /> {t('appSettings.saveRedeploy')}
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}
