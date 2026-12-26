// One server: header + output banner + the active tab. Each tab is its own component in pages/server/.
import React, { useEffect, useState } from 'react';
import { Terminal as TermIcon, Settings, RefreshCw, Check, Copy, FolderOpen, Pencil, X, KeyRound } from 'lucide-react';
import type { ServerItem, ServerMetrics } from '@/features/servers/types';
import { fetchServerMetrics, updateServer, type HistoryPoint } from '@/features/servers/api';
import { apiFetch, serverError } from '@/shared/api/client';
import type { Thresholds } from '@/features/monitoring/api';
import { Button } from '@/shared/ui/button';
import { toast } from '@/shared/ui/toast';
import { SudoPasswordModal } from '@/features/servers/components/SudoPasswordModal';
import { SERVER_SECTIONS, sectionLabel } from '@/app/serverNav';
import type { ServerTab } from '@/app/router';
import { LazyOverlay, LazyPage, lazyPart } from '@/app/lazyPart';
import { ServerPageProvider, type LogsTarget, type ServerPageCtx } from './server/context';
import OverviewTab from './server/OverviewTab';
import { useT } from '@/shared/i18n';
import { confirmModal } from '@/shared/ui/confirm-dialog';

const FileManagerModal = lazyPart(() => import('@/features/files/components/FileManagerModal'));
const LogsModal = lazyPart(() => import('@/features/logs/components/LogsModal'));

const TABS: Record<ServerTab, React.ComponentType> = {
  overview: OverviewTab,
  topology: lazyPart(() => import('./server/TopologyTab')),
  templates: lazyPart(() => import('./server/TemplatesTab')),
  webapps: lazyPart(() => import('./server/AppsTab')),
  pm2: lazyPart(() => import('./server/Pm2Tab')),
  docker: lazyPart(() => import('./server/DockerTab')),
  databases: lazyPart(() => import('./server/DatabasesTab')),
  cron: lazyPart(() => import('./server/CronTab')),
  services: lazyPart(() => import('./server/ServicesTab')),
  nginx: lazyPart(() => import('./server/NginxTab')),
  ssl: lazyPart(() => import('./server/SslTab')),
  ports: lazyPart(() => import('./server/PortsTab')),
  security: lazyPart(() => import('./server/SecurityTab')),
  backups: lazyPart(() => import('./server/BackupTab')),
  audit: lazyPart(() => import('./server/AuditTab')),
  terminal: lazyPart(() => import('./server/TerminalTab'))
};

interface ServerPageProps {
  server: ServerItem;
  tab: ServerTab;
  onTabChange: (t: ServerTab) => void;
  history?: HistoryPoint[];
  thresholds?: Thresholds;
  onEdit: (server: ServerItem) => void;
  onMetricsUpdated: (id: string, metrics: ServerMetrics) => void;
  onServerUpdated?: () => void;
}

export default function ServerPage({ server, tab, onTabChange, history = [], thresholds, onEdit, onMetricsUpdated, onServerUpdated }: ServerPageProps) {
  const [refreshing, setRefreshing] = useState(false);
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [quickActionRunning, setQuickActionRunning] = useState<string | null>(null);
  const [quickActionOutput, setQuickActionOutput] = useState<string | null>(null);
  const [filesModal, setFilesModal] = useState<{ path?: string; file?: string } | null>(null);
  const [logsModal, setLogsModal] = useState<LogsTarget | null>(null);
  const [terminalCmd, setTerminalCmd] = useState<string | undefined>(undefined);

  // Quick inline rename
  const [isEditingName, setIsEditingName] = useState(false);
  const [serverNameInput, setServerNameInput] = useState(server.name);
  const [savingName, setSavingName] = useState(false);
  const [sudoModalOpen, setSudoModalOpen] = useState(false);

  const handleSudoConfirm = async (password: string) => {
    try {
      await updateServer(server.id, { sudoPassword: password });
      toast.success(`Sudo password saved & encrypted for ${server.name}`);
      setSudoModalOpen(false);
      onServerUpdated?.();
    } catch (err: any) {
      toast.error(err.message || 'Failed to save sudo password');
    }
  };

  useEffect(() => {
    setServerNameInput(server.name);
  }, [server.name]);

  const handleSaveName = async () => {
    const trimmed = serverNameInput.trim();
    if (!trimmed || trimmed === server.name) {
      setIsEditingName(false);
      setServerNameInput(server.name);
      return;
    }
    setSavingName(true);
    try {
      await updateServer(server.id, { name: trimmed });
      toast.success(t('server.nameUpdated'));
      setIsEditingName(false);
      onServerUpdated?.();
    } catch (err: any) {
      toast.error(err.message || 'Failed to update server name');
    } finally {
      setSavingName(false);
    }
  };

  const refreshMetrics = async () => {
    setRefreshing(true);
    try {
      onMetricsUpdated(server.id, await fetchServerMetrics(server.id));
    } catch (e) {
      console.error(e);
    } finally {
      setRefreshing(false);
    }
  };

  const runQuickAction = async (label: string, cmd: string, opts?: { sudo?: boolean }) => {
    if (label === 'Reboot Server') {
      const ok = await confirmModal({
        title: 'Reboot Server',
        message: t('server.rebootConfirm'),
        variant: 'danger',
        confirmText: 'Reboot Sekarang'
      });
      if (!ok) return;
    }
    setQuickActionRunning(label);
    setQuickActionOutput(null);
    try {
      const res = await apiFetch(`/api/servers/${server.id}/exec`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd, sudo: opts?.sudo })
      });
      const data = await res.json();
      setQuickActionOutput(data.data?.stdout || data.data?.stderr || serverError(data, t('server.commandDone')));
      setTimeout(refreshMetrics, 1200);
    } catch (err: any) {
      setQuickActionOutput(`Error: ${err.message}`);
    } finally {
      setQuickActionRunning(null);
    }
  };

  const ctx: ServerPageCtx = {
    server,
    history,
    thresholds,
    activeTab: tab,
    setActiveTab: onTabChange,
    onMetricsUpdated,
    runQuickAction,
    quickActionRunning,
    setQuickActionOutput,
    openFiles: (path, file) => setFilesModal({ path, file }),
    openLogs: setLogsModal,
    openTerminal: (cmd) => { setTerminalCmd(cmd); onTabChange('terminal'); },
    terminalCmd,
    clearTerminalCmd: () => setTerminalCmd(undefined),
    refreshMetrics
  };

  const Tab = TABS[tab];
  const Icon = SERVER_SECTIONS.find((x) => x.id === tab)?.icon;
  const ssh = `ssh ${server.username}@${server.host} -p ${server.port || 22}`;

  return (
    <ServerPageProvider value={ctx}>
      <div className="space-y-6">
        {/* Server Identity Header */}
        <div className="p-4 bg-[var(--card)] border border-[var(--border)] rounded-xl shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${server.status === 'online' ? 'bg-emerald-500' : 'bg-red-500'}`} />
              
              {isEditingName ? (
                <form
                  onSubmit={(e) => { e.preventDefault(); handleSaveName(); }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={serverNameInput}
                    onChange={(e) => setServerNameInput(e.target.value)}
                    autoFocus
                    disabled={savingName}
                    className="h-8 px-2.5 text-base font-bold rounded-lg bg-[var(--background)] border border-primary text-[var(--foreground)] outline-none"
                    placeholder="Nama server..."
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={savingName}
                    className="h-8 px-2.5 bg-emerald-600 hover:bg-emerald-500 text-white gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{t('common.save')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => { setIsEditingName(false); setServerNameInput(server.name); }}
                    className="h-8 px-2"
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                </form>
              ) : (
                <div className="flex items-center gap-2 group">
                  <h2 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--foreground)] truncate">
                    {server.name}
                  </h2>
                  <button
                    onClick={() => { setIsEditingName(true); setServerNameInput(server.name); }}
                    className="p-1 rounded-md hover:bg-[var(--muted)] text-[var(--muted-foreground)] hover:text-primary transition"
                    title={t('server.renameServer')}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {server.tags && server.tags.length > 0 && (
                <div className="flex items-center gap-1 ml-1">
                  {server.tags.map((tg) => (
                    <span key={tg} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--muted)] text-[var(--muted-foreground)] border border-[var(--border)]">
                      #{tg}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs text-[var(--muted-foreground)] font-mono">
              <span className="sensitive">{server.username}@{server.host}:{server.port || 22}</span>
              <button
                onClick={() => { navigator.clipboard.writeText(ssh); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
                className="hover:text-[var(--foreground)] transition p-0.5"
                aria-label={t('server.copySsh')}
                title={t('server.copySsh')}
              >
                {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              </button>
              <span className="text-[var(--border)]">•</span>
              <span className="capitalize">{server.status}</span>
              {server.username !== 'root' && (
                <>
                  <span className="text-[var(--border)]">•</span>
                  <button
                    type="button"
                    onClick={() => setSudoModalOpen(true)}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans font-medium transition cursor-pointer border ${
                      server.hasSudoPassword
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/20'
                        : 'bg-amber-500/10 text-amber-400 border-amber-500/20 hover:bg-amber-500/20 animate-pulse'
                    }`}
                    title={
                      server.hasSudoPassword
                        ? 'Sudo password is encrypted & saved. Click to update.'
                        : 'Sudo password not configured. Click to save.'
                    }
                  >
                    <KeyRound className="w-2.5 h-2.5" />
                    <span>{server.hasSudoPassword ? 'Sudo: Saved' : 'Sudo: Not Set'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button variant="ghost" size="sm" onClick={refreshMetrics} disabled={refreshing} className="gap-1.5 h-8 text-xs" title={t('server.refreshMetrics')}>
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{t('common.refresh')}</span>
            </Button>
            <Button variant="outline" size="sm" onClick={() => setFilesModal({ path: '/var/www' })} className="gap-1.5 h-8 text-xs">
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{t('common.files')}</span>
            </Button>
            {tab !== 'terminal' && (
              <Button variant="outline" size="sm" onClick={() => onTabChange('terminal')} className="gap-1.5 h-8 text-xs">
                <TermIcon className="w-3.5 h-3.5" />
                <span>{t('common.terminal')}</span>
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => onEdit(server)} className="gap-1.5 h-8 text-xs" title={t('server.editServer')}>
              <Settings className="w-3.5 h-3.5" />
              <span>{t('server.editServer')}</span>
            </Button>
          </div>
        </div>

        {/* Section Heading */}
        <div className="flex items-center justify-between pt-1">
          <h1 key={tab} className="fade-in text-lg font-semibold tracking-tight text-[var(--foreground)] flex items-center gap-2">
            {Icon && <Icon className="w-4 h-4 text-[var(--muted-foreground)]" />}
            {t(sectionLabel(tab))}
          </h1>
        </div>

        <div key={tab} className="page-enter space-y-6">
          {quickActionOutput && (
            <div className="p-3 bg-[var(--card)] border border-[var(--border)] rounded-lg text-xs font-mono text-[var(--foreground)] relative shadow-sm">
              <button
                onClick={() => setQuickActionOutput(null)}
                className="absolute right-2.5 top-2.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                aria-label={t('server.closeOutput')}
              >
                ✕
              </button>
              <span className="text-[var(--muted-foreground)] block mb-1 font-sans font-semibold">
                {t('server.output', { label: quickActionRunning || t('server.outputDone') })}
              </span>
              <pre className="whitespace-pre-wrap max-h-48 overflow-y-auto bg-[var(--background)] p-2.5 rounded border border-[var(--border)]">
                {quickActionOutput}
              </pre>
            </div>
          )}
          <LazyPage key={tab}><Tab /></LazyPage>
        </div>

        {filesModal && (
          <LazyOverlay onClose={() => setFilesModal(null)}>
            <FileManagerModal server={server} initialPath={filesModal.path} initialFile={filesModal.file} onClose={() => setFilesModal(null)} />
          </LazyOverlay>
        )}
        {logsModal && (
          <LazyOverlay onClose={() => setLogsModal(null)}>
            <LogsModal serverId={server.id} type={logsModal.type} name={logsModal.name} onClose={() => setLogsModal(null)} />
          </LazyOverlay>
        )}

        <SudoPasswordModal
          isOpen={sudoModalOpen}
          onClose={() => setSudoModalOpen(false)}
          onConfirm={handleSudoConfirm}
          serverName={server.name}
          username={server.username}
          hasExistingPassword={server.hasSudoPassword}
          reason={`Provide sudo password for '${server.username}' on ${server.name} so 7Server can run 1-click packages, service controls, and Docker automated pipelines without prompt.`}
        />
      </div>
    </ServerPageProvider>
  );
}
