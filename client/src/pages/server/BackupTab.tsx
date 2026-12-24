import React, { useState, useEffect, useMemo } from 'react';
import {
  Archive,
  Database,
  FolderArchive,
  Download,
  RotateCcw,
  Trash2,
  Plus,
  RefreshCw,
  Search,
  Calendar,
  HardDrive,
  Clock,
  Pencil,
  Play,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  X,
  Terminal,
  ShieldCheck,
  Layers,
  FileText,
  Cloud
} from 'lucide-react';
import { Card } from '@/shared/ui/card';
import { Button } from '@/shared/ui/button';
import { Badge } from '@/shared/ui/badge';
import { Input } from '@/shared/ui/input';
import { Skeleton } from '@/shared/ui/skeleton';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';
import { confirmModal } from '@/shared/ui/confirm-dialog';
import { useServerPage } from './context';
import {
  fetchBackups,
  backupRunUrl,
  backupRestoreUrl,
  deleteBackupFile,
  downloadBackupFile,
  fetchBackupProfiles,
  saveBackupProfile,
  deleteBackupProfile,
  type BackupItem,
  type BackupProfile,
  type BackupJobResult,
  type CreateBackupRequest,
  type RestoreBackupRequest,
  type BackupDbEngine,
  type BackupDestination,
  fetchBackupDestinations
} from '@/features/servers/api';
import CloudBackups from './CloudBackups';
import { swr } from '@/shared/lib/cache';
import { useT } from '@/shared/i18n';
import { useTaskManager } from '@/shared/tasks/TaskContext';

/** Minutes; the same default as the server. */
const DEFAULT_TIMEOUT = 240;

/** Schedules with a name of their own in the form; anything else is typed in. */
const PRESETS = ['0 2 * * *', '0 3 * * 0', '0 */6 * * *', 'manual'];
const MY_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
// Not in TypeScript's ES2021 library, nor in browsers from before 2022.
const ZONES: string[] = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];

const SELECT = 'w-full h-8 px-2 rounded-lg bg-[var(--background)] border border-[var(--border)] text-xs text-[var(--foreground)] outline-none';

/** The clock of the schedule's own time zone, which may not be the one of this browser. */
const inZone = (iso: string, timeZone: string) => new Date(iso).toLocaleString(undefined, { timeZone, dateStyle: 'medium', timeStyle: 'short' });

export default function BackupTab() {
  const t = useT();
  const { server } = useServerPage();
  const { tasks, runStreamTask, viewTaskLogs } = useTaskManager();

  const [activeSubTab, setActiveSubTab] = useState<'archives' | 'profiles' | 'cloud'>('archives');
  const [destinations, setDestinations] = useState<BackupDestination[]>([]);
  const [formDestId, setFormDestId] = useState('');
  const loadDestinations = () => fetchBackupDestinations().then(setDestinations).catch(() => setDestinations([]));
  const [backups, setBackups] = useState<BackupItem[] | null>(null);
  const [profiles, setProfiles] = useState<BackupProfile[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Create Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [modalMode, setModalMode] = useState<'instant' | 'profile'>('instant');
  const [formType, setFormType] = useState<'database' | 'files'>('database');
  const [formEngine, setFormEngine] = useState<BackupDbEngine>('mysql');
  const [formDbName, setFormDbName] = useState('');
  const [formSourcePath, setFormSourcePath] = useState('/var/www');
  const [formProfileName, setFormProfileName] = useState('');
  const [formSchedule, setFormSchedule] = useState('0 2 * * *');
  const [customSchedule, setCustomSchedule] = useState(false);
  const [formZone, setFormZone] = useState(MY_ZONE);
  const [formOnMissed, setFormOnMissed] = useState<'run' | 'notify'>('run');
  const [editId, setEditId] = useState<string | null>(null);
  const [formRetention, setFormRetention] = useState(7);
  const [formTimeout, setFormTimeout] = useState(DEFAULT_TIMEOUT);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Restore Modal
  const [restoreItem, setRestoreItem] = useState<BackupItem | null>(null);
  const [restoreTargetDb, setRestoreTargetDb] = useState('');
  const [restoreTargetDir, setRestoreTargetDir] = useState('');

  const loadData = async (force = false) => {
    setError(null);
    try {
      await Promise.all([
        swr(`backups:${server.id}`, () => fetchBackups(server.id), setBackups, setLoading, force),
        swr(`backup-profiles:${server.id}`, () => fetchBackupProfiles(server.id), setProfiles, () => {}, force)
      ]);
    } catch (err: any) {
      setError(err.message || t('backup.errLoad'));
    }
  };

  useEffect(() => {
    loadData();
    loadDestinations();
  }, [server.id]);

  // Also for backups this page didn't start: schedules, other users, and those from before a reload.
  const ended = tasks.filter((x) => x.serverId === server.id && x.metadata?.backup && x.status !== 'running').length;
  useEffect(() => {
    if (ended) loadData(true);
  }, [ended]);

  const totalBytes = useMemo(() => {
    if (!backups) return 0;
    return backups.reduce((acc, b) => acc + (b.sizeBytes || 0), 0);
  }, [backups]);

  const formatTotalSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
  };

  const filteredBackups = useMemo(() => {
    if (!backups) return [];
    const q = searchQuery.toLowerCase().trim();
    if (!q) return backups;
    return backups.filter(
      (b) =>
        b.filename.toLowerCase().includes(q) ||
        b.filepath.toLowerCase().includes(q) ||
        (b.engine && b.engine.toLowerCase().includes(q))
    );
  }, [backups, searchQuery]);

  const handleOpenCreateModal = (mode: 'instant' | 'profile', p?: BackupProfile) => {
    setModalMode(mode);
    setEditId(p?.id ?? null);
    setFormType(p?.type ?? 'database');
    setFormEngine(p?.engine && p.engine !== 'unknown' ? p.engine : 'mysql');
    setFormDbName(p?.type === 'database' && p.target !== 'all' ? p.target : '');
    setFormSourcePath(p?.type === 'files' ? p.target : '/var/www');
    setFormProfileName(p?.name ?? (mode === 'profile' ? t('backup.defaultProfileName') : ''));
    const schedule = p ? p.schedule || 'manual' : '0 2 * * *';
    setFormSchedule(schedule);
    setCustomSchedule(!PRESETS.includes(schedule));
    setFormZone(p?.timezone ?? MY_ZONE);
    setFormOnMissed(p?.onMissed ?? 'run');
    setFormRetention(p?.retentionCount ?? 7);
    setFormDestId(p?.destination === 's3' ? p.destinationId ?? '' : '');
    setFormTimeout(p?.timeoutMinutes ?? DEFAULT_TIMEOUT);
    setShowCreateModal(true);
  };

  const handleSaveOrRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      if (modalMode === 'instant') {
        setShowCreateModal(false);
        startBackup(formType === 'database' ? [formEngine, formDbName.trim()].filter(Boolean).join(' ') : formSourcePath.trim(), {
          type: formType,
          engine: formType === 'database' ? formEngine : undefined,
          database: formType === 'database' ? formDbName.trim() : undefined,
          sourcePath: formType === 'files' ? formSourcePath.trim() : undefined,
          retentionCount: formRetention,
          destinationId: formDestId || undefined,
          timeoutMinutes: formTimeout
        });
      } else {
        // Create scheduled profile
        await saveBackupProfile(server.id, {
          ...(editId ? { id: editId } : {}),
          timezone: formZone,
          onMissed: formOnMissed,
          name: formProfileName.trim() || t('backup.customProfileName'),
          type: formType,
          target: formType === 'database' ? formDbName.trim() || 'all' : formSourcePath.trim(),
          engine: formType === 'database' ? formEngine : undefined,
          schedule: formSchedule.trim(),
          retentionCount: formRetention,
          destination: formDestId ? 's3' : 'local',
          destinationId: formDestId || undefined,
          timeoutMinutes: formTimeout
        });

        setShowCreateModal(false);
        toast.success(t(editId ? 'backup.profileSaved' : 'backup.profileCreated'));
        loadData(true);
        setActiveSubTab('profiles');
      }
    } catch (err: any) {
      toast.error(err.message || t('backup.opFailed'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const runJob = (title: string, url: string, body: unknown, onDone?: (result: BackupJobResult) => void) => {
    const id = `backup_${Date.now()}`;
    runStreamTask({
      id, title, url, body, serverId: server.id, serverName: server.name, category: 'database',
      isJob: true, jobsPath: 'backups/jobs', metadata: { backup: true },
      onDone: (res) => onDone?.(res.result ?? {})
    });
    viewTaskLogs(id); // its log, with the cancel button
  };

  const startBackup = (name: string, req: CreateBackupRequest) =>
    runJob(t('backup.taskBackup', { name }), backupRunUrl(server.id), req, reportS3);

  const handleTriggerProfile = (profile: BackupProfile) =>
    startBackup(profile.name, {
      name: profile.name,
      type: profile.type,
      engine: profile.engine,
      database: profile.type === 'database' && profile.target !== 'all' ? profile.target : undefined,
      sourcePath: profile.type === 'files' ? profile.target : undefined,
      retentionCount: profile.retentionCount,
      destinationId: profile.destination === 's3' ? profile.destinationId : undefined,
      timeoutMinutes: profile.timeoutMinutes
    });

  // The local archive is fine even when the off-site copy failed, so this is a separate warning.
  const reportS3 = (res: BackupJobResult) => {
    if (res.s3 && 'error' in res.s3) toast.error(t('backup.s3UploadFailed', { error: res.s3.error }));
    else if (res.s3) toast.success(t('backup.s3Uploaded'));
  };

  const handleDeleteProfile = async (profile: BackupProfile) => {
    const ok = await confirmModal({
      title: t('backup.deleteProfileTitle'),
      message: t('backup.deleteProfileConfirm', { name: profile.name }),
      variant: 'danger',
      confirmText: t('backup.deleteProfile')
    });
    if (!ok) return;

    try {
      await deleteBackupProfile(server.id, profile.id);
      toast.success(t('backup.profileDeleted'));
      loadData(true);
    } catch (err: any) {
      toast.error(err.message || t('backup.errDeleteProfile'));
    }
  };

  const handleConfirmRestore = (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreItem) return;
    setRestoreItem(null);
    runJob(t('backup.taskRestore', { name: restoreItem.filename }), backupRestoreUrl(server.id), {
      filepath: restoreItem.filepath,
      type: restoreItem.type as 'database' | 'files', // Restore button only exists for these two
      targetDatabase: restoreTargetDb.trim() || undefined,
      targetDir: restoreTargetDir.trim() || undefined,
      timeoutMinutes: formTimeout
    } satisfies RestoreBackupRequest);
  };

  const handleDeleteFile = async (item: BackupItem) => {
    const ok = await confirmModal({
      title: t('backup.delete'),
      message: t('backup.confirmDelete', { file: item.filename }),
      variant: 'danger',
      confirmText: t('backup.delete')
    });
    if (!ok) return;

    try {
      await deleteBackupFile(server.id, item.filepath);
      toast.success(t('backup.deleteSuccess'));
      loadData(true);
    } catch (err: any) {
      toast.error(err.message || t('backup.errDeleteFile'));
    }
  };

  const getEngineBadge = (item: BackupItem) => {
    if (item.type === 'files') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono bg-purple-500/10 text-purple-400 border border-purple-500/20 font-semibold">
          <FolderArchive className="w-3 h-3" />
          {t('backup.tarArchive')}
        </span>
      );
    }

    const eng = item.engine || 'mysql';
    const colorMap: Record<string, string> = {
      mysql: 'bg-sky-500/10 text-sky-400 border-sky-500/20',
      postgres: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
      mongodb: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
      redis: 'bg-rose-500/10 text-rose-400 border-rose-500/20',
      sqlite: 'bg-amber-500/10 text-amber-400 border-amber-500/20'
    };

    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono border font-semibold ${
          colorMap[eng] || 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
        }`}
      >
        <Database className="w-3 h-3" />
        {eng.toUpperCase()}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <Card className="p-6 bg-gradient-to-r from-[var(--card)] via-[var(--card)] to-[var(--primary)]/5 border-[var(--border)] relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[var(--primary)]/10 text-[var(--primary)]">
                <Archive className="w-5 h-5 text-emerald-400" />
              </span>
              <h2 className="text-lg font-semibold text-[var(--foreground)]">{t('backup.title')}</h2>
            </div>
            <p className="text-xs text-[var(--muted-foreground)] max-w-2xl leading-relaxed">
              {t('backup.subtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="hidden sm:flex items-center gap-2 text-xs font-mono mr-2">
              <span className="px-2.5 py-1 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {t('backup.totalBackups', {
                  count: backups?.length || 0,
                  size: formatTotalSize(totalBytes)
                })}
              </span>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => loadData(true)}
              disabled={loading}
              className="gap-1.5 h-8 text-xs font-medium"
              title={t('common.refresh')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t('common.refresh')}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => handleOpenCreateModal('profile')}
              className="gap-1.5 h-8 text-xs font-medium"
            >
              <Clock className="w-3.5 h-3.5 text-sky-400" />
              <span>{t('backup.newProfile')}</span>
            </Button>

            <Button
              size="sm"
              onClick={() => handleOpenCreateModal('instant')}
              className="gap-1.5 h-8 text-xs font-semibold bg-[var(--primary)] text-[var(--primary-foreground)] shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('backup.backupNow')}</span>
            </Button>
          </div>
        </div>
      </Card>

      {/* Error state */}
      {error && (
        <div className="p-4 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-400 flex items-center justify-between">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => loadData(true)} className="h-6 text-[10px]">
            {t('common.retry')}
          </Button>
        </div>
      )}

      {/* Sub-tab Switcher */}
      <div className="flex items-center gap-2 border-b border-[var(--border)] pb-2">
        <button
          onClick={() => setActiveSubTab('archives')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-2 ${
            activeSubTab === 'archives'
              ? 'bg-[var(--primary)]/10 text-[var(--primary)] font-semibold border border-[var(--primary)]/20'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          <span>{t('backup.tabArchives', { count: backups?.length || 0 })}</span>
        </button>

        <button
          onClick={() => setActiveSubTab('profiles')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-2 ${
            activeSubTab === 'profiles'
              ? 'bg-[var(--primary)]/10 text-[var(--primary)] font-semibold border border-[var(--primary)]/20'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>{t('backup.tabProfiles', { count: profiles?.length || 0 })}</span>
        </button>

        <button
          onClick={() => setActiveSubTab('cloud')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-2 ${
            activeSubTab === 'cloud'
              ? 'bg-[var(--primary)]/10 text-[var(--primary)] font-semibold border border-[var(--primary)]/20'
              : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
          }`}
        >
          <Cloud className="w-3.5 h-3.5" />
          <span>{t('backup.tabCloud')}</span>
        </button>
      </div>

      {activeSubTab === 'cloud' && (
        <CloudBackups
          serverId={server.id}
          destinations={destinations}
          onDestinationsChanged={loadDestinations}
          onPulled={() => loadData(true)}
        />
      )}

      {/* Archives View */}
      {activeSubTab === 'archives' && (
        <div className="space-y-4">
          {/* Search bar */}
          {backups && backups.length > 0 && (
            <div className="flex items-center justify-between gap-3">
              <div className="relative w-full sm:w-80">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)]" />
                <Input
                  type="text"
                  placeholder={t('backup.searchPlaceholder')}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 pl-8 text-xs bg-[var(--card)]"
                />
              </div>
            </div>
          )}

          {!backups && !error ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <Skeleton key={i} className="h-20 rounded-xl" />
              ))}
            </div>
          ) : backups && filteredBackups.length === 0 ? (
            <Card className="p-12 text-center space-y-3">
              <Archive className="w-8 h-8 text-[var(--muted-foreground)] mx-auto opacity-50" />
              <p className="text-xs text-[var(--muted-foreground)]">{t('backup.emptyArchives')}</p>
              <Button size="sm" onClick={() => handleOpenCreateModal('instant')} className="text-xs gap-1.5 font-semibold">
                <Plus className="w-3.5 h-3.5" />
                <span>{t('backup.backupNow')}</span>
              </Button>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {filteredBackups.map((item) => (
                <Card
                  key={item.id}
                  className="p-4 bg-[var(--card)] border-[var(--border)] hover:border-[var(--muted-foreground)]/30 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      {getEngineBadge(item)}

                      <span className="font-mono text-xs font-semibold text-[var(--foreground)] truncate">
                        {item.filename}
                      </span>

                      {item.source && (
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded border bg-zinc-900 text-zinc-400 border-zinc-800">
                          {item.source}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-[var(--muted-foreground)] font-mono">
                      <span className="truncate max-w-md" title={item.filepath}>
                        {item.filepath}
                      </span>
                      <span>·</span>
                      <span className="flex items-center gap-1 shrink-0">
                        <Calendar className="w-3 h-3 opacity-60" />
                        {new Date(item.createdAt).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0 self-end md:self-center">
                    <span className="font-mono text-xs font-semibold px-2.5 py-1 rounded bg-[var(--muted)] text-[var(--foreground)] border border-[var(--border)]">
                      {item.sizeFormatted}
                    </span>

                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => downloadBackupFile(server.id, item.filepath, item.filename)}
                      className="h-8 text-xs gap-1.5"
                      title={t('backup.download')}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t('backup.download')}</span>
                    </Button>

                    {/* the server can only restore database and file archives */}
                    {(item.type === 'database' || item.type === 'files') && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRestoreItem(item);
                        setFormTimeout(DEFAULT_TIMEOUT);
                        setRestoreTargetDb('');
                        setRestoreTargetDir('');
                      }}
                      className="h-8 text-xs gap-1.5 text-amber-400 hover:text-amber-300 border-amber-500/20 hover:bg-amber-500/10"
                      title={t('backup.restore')}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t('backup.restore')}</span>
                    </Button>
                    )}

                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDeleteFile(item)}
                      className="h-8 w-8 text-[var(--muted-foreground)] hover:text-red-400"
                      title={t('backup.delete')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Profiles View */}
      {activeSubTab === 'profiles' && (
        <div className="space-y-4">
          {!profiles && !error ? (
            <div className="space-y-3">
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} className="h-24 rounded-xl" />
              ))}
            </div>
          ) : profiles && profiles.length === 0 ? (
            <Card className="p-12 text-center space-y-3">
              <Clock className="w-8 h-8 text-[var(--muted-foreground)] mx-auto opacity-50" />
              <p className="text-xs text-[var(--muted-foreground)]">{t('backup.emptyProfiles')}</p>
              <Button size="sm" onClick={() => handleOpenCreateModal('profile')} className="text-xs gap-1.5 font-semibold">
                <Plus className="w-3.5 h-3.5" />
                <span>{t('backup.newProfile')}</span>
              </Button>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {profiles?.map((p) => (
                <Card
                  key={p.id}
                  className="p-5 space-y-3.5 bg-[var(--card)] border-[var(--border)] shadow-sm flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {p.type === 'database' ? (
                          <Database className="w-4 h-4 text-sky-400" />
                        ) : (
                          <FolderArchive className="w-4 h-4 text-[var(--foreground)]" />
                        )}
                        <h4 className="text-sm font-semibold text-[var(--foreground)] truncate">{p.name}</h4>
                      </div>

                      <Badge variant="outline" className="text-[10px] font-mono px-2 py-0">
                        {t('backup.keep', { n: p.retentionCount })}
                      </Badge>
                    </div>

                    <div className="space-y-1 text-xs font-mono text-[var(--muted-foreground)] bg-zinc-950 p-2.5 rounded-lg border border-zinc-800">
                      <div>
                        <span className="text-zinc-500">{t('backup.target')}</span> {p.target}
                      </div>
                      <div>
                        <span className="text-zinc-500">Cron:</span> {p.schedule === 'manual' || !p.schedule ? t('backup.schedManual') : `${p.schedule} (${p.timezone})`}
                      </div>
                      {p.nextRunAt && (
                        <div>
                          <span className="text-zinc-500">{t('backup.nextRun')}</span> {inZone(p.nextRunAt, p.timezone)}
                        </div>
                      )}
                      {p.lastMissedAt && !(p.lastRunAt && p.lastRunAt > p.lastMissedAt) && (
                        <div className="text-amber-400">
                          <span>{t('backup.missed')}</span> {inZone(p.lastMissedAt, p.timezone)}
                        </div>
                      )}
                      {p.destination === 's3' && (
                        <div>
                          <span className="text-zinc-500">S3:</span> {destinations.find((d) => d.id === p.destinationId)?.name || t('backup.s3Missing')}
                        </div>
                      )}
                      {p.lastRunAt && (
                        <div className={p.lastStatus === 'failed' ? 'text-red-400' : ''}>
                          <span className="text-zinc-500">{t('backup.lastRun')}</span> {inZone(p.lastRunAt, p.timezone)} · {p.lastStatus}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)]">
                    <div className="text-[11px] text-[var(--muted-foreground)] font-mono flex items-center gap-1.5 whitespace-nowrap">
                      <span className={`w-2 h-2 shrink-0 rounded-full ${p.nextRunAt ? 'bg-emerald-400' : p.scheduleValid ? 'bg-zinc-500' : 'bg-red-400'}`} />
                      {p.nextRunAt ? t('backup.activeProfile') : p.scheduleValid ? t('backup.noNextRun') : <span className="text-red-400">{t('backup.invalidSchedule')}</span>}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleTriggerProfile(p)}
                        className="h-7 text-xs gap-1 text-[var(--primary)]"
                        title={t('backup.runNow')}
                      >
                        <Play className="w-3 h-3 text-emerald-400" />
                        <span>{t('backup.runNow')}</span>
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => handleOpenCreateModal('profile', p)}
                        title={t('backup.editProfile')}
                        aria-label={`${t('backup.editProfile')} ${p.name}`}
                        className="h-7 w-7 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        title={t('backup.deleteProfile')}
                        aria-label={`${t('backup.deleteProfile')} ${p.name}`}
                        onClick={() => handleDeleteProfile(p)}
                        className="h-7 w-7 text-[var(--muted-foreground)] hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Create / New Profile Modal */}
      {showCreateModal && (
        <Modal isOpen={showCreateModal} onClose={() => setShowCreateModal(false)} className="max-w-lg">
          <Card className="w-full p-5 space-y-4 bg-[var(--card)] border-[var(--border)] shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
                <Archive className="w-4 h-4 text-[var(--primary)]" />
                {modalMode === 'instant' ? t('backup.modalTitleCreate') : t(editId ? 'backup.editProfile' : 'backup.newProfile')}
              </h3>
              <button
                onClick={() => setShowCreateModal(false)}
                className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOrRun} className="space-y-4">
              {modalMode === 'profile' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--foreground)]">
                    {t('backup.labelProfileName')}
                  </label>
                  <Input
                    type="text"
                    value={formProfileName}
                    onChange={(e) => setFormProfileName(e.target.value)}
                    placeholder={t('backup.profileNamePlaceholder')}
                    className="text-xs"
                    required
                  />
                </div>
              )}

              {/* Target Type Selector */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--foreground)]">
                  {t('backup.labelType')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormType('database')}
                    className={`p-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
                      formType === 'database'
                        ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)] font-semibold'
                        : 'border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <Database className="w-4 h-4 text-sky-400" />
                    <span>{t('backup.typeDatabase')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormType('files')}
                    className={`p-2.5 rounded-xl border text-xs font-medium flex items-center gap-2 transition ${
                      formType === 'files'
                        ? 'border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--foreground)] font-semibold'
                        : 'border-[var(--border)] text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <FolderArchive className="w-4 h-4 text-[var(--foreground)]" />
                    <span>{t('backup.typeFiles')}</span>
                  </button>
                </div>
              </div>

              {/* If Database Type */}
              {formType === 'database' ? (
                <>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--foreground)]">
                      {t('backup.labelDbEngine')}
                    </label>
                    <select
                      value={formEngine}
                      onChange={(e) => setFormEngine(e.target.value as BackupDbEngine)}
                      className="w-full h-8 px-2 rounded-lg bg-[var(--background)] border border-[var(--border)] text-xs text-[var(--foreground)] outline-none"
                    >
                      <option value="mysql">MySQL / MariaDB</option>
                      <option value="postgres">PostgreSQL</option>
                      <option value="mongodb">MongoDB</option>
                      <option value="redis">Redis (RDB)</option>
                      <option value="sqlite">SQLite</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--foreground)]">
                      {t('backup.labelDbName')}
                    </label>
                    <Input
                      type="text"
                      value={formDbName}
                      onChange={(e) => setFormDbName(e.target.value)}
                      placeholder={t('backup.dbNamePlaceholder')}
                      className="font-mono text-xs"
                    />
                  </div>
                </>
              ) : (
                /* If Files Type */
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--foreground)]">
                    {t('backup.labelSourcePath')}
                  </label>
                  <Input
                    type="text"
                    value={formSourcePath}
                    onChange={(e) => setFormSourcePath(e.target.value)}
                    placeholder="/var/www/my-app"
                    className="font-mono text-xs"
                    required
                  />
                  <span className="text-[10px] text-[var(--muted-foreground)]">
                    {t('backup.excludesHint')}
                  </span>
                </div>
              )}

              {/* Retention Policy */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--foreground)]">
                  {t('backup.labelRetention')}
                </label>
                <Input
                  type="number"
                  min={1}
                  max={99}
                  value={formRetention}
                  onChange={(e) => setFormRetention(parseInt(e.target.value, 10) || 7)}
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--foreground)]" htmlFor="backup-limit">{t('backup.labelTimeout')}</label>
                <Input
                  id="backup-limit"
                  type="number"
                  min={1}
                  max={1440}
                  required
                  value={formTimeout || ''}
                  onChange={(e) => setFormTimeout(parseInt(e.target.value, 10) || 0)}
                  className="font-mono text-xs"
                />
                <span className="text-[10px] text-[var(--muted-foreground)]">{t('backup.timeoutHint')}</span>
              </div>

              {destinations.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--foreground)]">{t('backup.labelOffsite')}</label>
                  <select
                    value={formDestId}
                    onChange={(e) => setFormDestId(e.target.value)}
                    className="w-full h-8 px-2 rounded-lg bg-[var(--background)] border border-[var(--border)] text-xs text-[var(--foreground)] outline-none"
                  >
                    <option value="">{t('backup.offsiteNone')}</option>
                    {destinations.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.bucket}</option>)}
                  </select>
                </div>
              )}

              {/* If Profile Mode: Schedule */}
              {modalMode === 'profile' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[var(--foreground)]" htmlFor="backup-schedule">
                    {t('backup.labelSchedule')}
                  </label>
                  <select
                    id="backup-schedule"
                    value={customSchedule ? 'custom' : formSchedule}
                    onChange={(e) => {
                      const custom = e.target.value === 'custom';
                      setCustomSchedule(custom);
                      if (!custom) setFormSchedule(e.target.value);
                      else if (formSchedule === 'manual') setFormSchedule('0 2 * * *');
                    }}
                    className="w-full h-8 px-2 rounded-lg bg-[var(--background)] border border-[var(--border)] text-xs text-[var(--foreground)] outline-none"
                  >
                    <option value="0 2 * * *">{t('backup.schedDaily')}</option>
                    <option value="0 3 * * 0">{t('backup.schedWeekly')}</option>
                    <option value="0 */6 * * *">{t('backup.sched6h')}</option>
                    <option value="custom">{t('backup.schedCustom')}</option>
                    <option value="manual">{t('backup.schedManual')}</option>
                  </select>
                  {customSchedule && (
                    <>
                      <Input
                        type="text"
                        value={formSchedule}
                        onChange={(e) => setFormSchedule(e.target.value)}
                        placeholder="0 2 * * *"
                        aria-label={t('backup.schedCustom')}
                        required
                        spellCheck={false}
                        className="font-mono text-xs"
                      />
                      <span className="text-[10px] text-[var(--muted-foreground)]">{t('backup.schedHint')}</span>
                    </>
                  )}
                </div>
              )}

              {modalMode === 'profile' && formSchedule !== 'manual' && (
                <>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--foreground)]" htmlFor="backup-zone">{t('backup.labelZone')}</label>
                    <select id="backup-zone" value={formZone} onChange={(e) => setFormZone(e.target.value)} className={SELECT}>
                      {[...new Set([formZone, MY_ZONE, 'UTC', ...ZONES])].map((z) => <option key={z} value={z}>{z}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[var(--foreground)]" htmlFor="backup-missed">{t('backup.labelMissed')}</label>
                    <select id="backup-missed" value={formOnMissed} onChange={(e) => setFormOnMissed(e.target.value as 'run' | 'notify')} className={SELECT}>
                      <option value="run">{t('backup.missedRun')}</option>
                      <option value="notify">{t('backup.missedNotify')}</option>
                    </select>
                    <span className="text-[10px] text-[var(--muted-foreground)]">{t('backup.missedHint')}</span>
                  </div>
                </>
              )}

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--border)]">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowCreateModal(false)}
                  className="text-xs"
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmitting}
                  className="text-xs font-semibold bg-[var(--primary)] text-[var(--primary-foreground)]"
                >
                  {isSubmitting
                    ? t('backup.creating')
                    : modalMode === 'instant'
                    ? t('backup.backupNow')
                    : t('common.save')}
                </Button>
              </div>
            </form>
          </Card>
        </Modal>
      )}

      {/* Restore Confirmation Modal */}
      {restoreItem && (
        <Modal isOpen={!!restoreItem} onClose={() => setRestoreItem(null)} className="max-w-md">
          <Card className="w-full p-5 space-y-4 bg-[var(--card)] border-[var(--border)] shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-rose-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                {t('backup.restoreWarningTitle')}
              </h3>
              <button
                onClick={() => setRestoreItem(null)}
                className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 rounded-xl border border-rose-500/20 bg-rose-500/10 text-xs text-rose-300 leading-relaxed">
              {t('backup.restoreWarningBody', { file: restoreItem.filename })}
            </div>

            <form onSubmit={handleConfirmRestore} className="space-y-3">
              <div className="space-y-1 text-xs font-mono text-[var(--muted-foreground)] bg-zinc-950 p-2.5 rounded-lg border border-zinc-800">
                <div>
                  <span className="text-zinc-500">{t('backup.file')}</span> {restoreItem.filename}
                </div>
                <div>
                  <span className="text-zinc-500">{t('backup.size')}</span> {restoreItem.sizeFormatted}
                </div>
              </div>

              {restoreItem.type === 'database' ? (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[var(--foreground)]">
                    {t('backup.restoreTargetDb')}
                  </label>
                  <Input
                    type="text"
                    value={restoreTargetDb}
                    onChange={(e) => setRestoreTargetDb(e.target.value)}
                    placeholder={t('backup.targetDbPlaceholder')}
                    className="font-mono text-xs"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-[var(--foreground)]">
                    {t('backup.restoreTargetDir')}
                  </label>
                  <Input
                    type="text"
                    value={restoreTargetDir}
                    onChange={(e) => setRestoreTargetDir(e.target.value)}
                    placeholder="/"
                    className="font-mono text-xs"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--foreground)]" htmlFor="backup-limit">{t('backup.labelTimeout')}</label>
                <Input
                  id="backup-limit"
                  type="number"
                  min={1}
                  max={1440}
                  required
                  value={formTimeout || ''}
                  onChange={(e) => setFormTimeout(parseInt(e.target.value, 10) || 0)}
                  className="font-mono text-xs"
                />
                <span className="text-[10px] text-[var(--muted-foreground)]">{t('backup.timeoutHint')}</span>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[var(--border)]">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setRestoreItem(null)}
                  className="text-xs"
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white"
                >
                  {t('backup.restore')}
                </Button>
              </div>
            </form>
          </Card>
        </Modal>
      )}

    </div>
  );
}

