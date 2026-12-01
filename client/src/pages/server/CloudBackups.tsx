// "Cloud (S3)" sub-tab of Backups: manage S3 destinations and browse this server's archives in them.
import React, { useEffect, useState } from 'react';
import { Cloud, Download, RotateCcw, Trash2, Plus, RefreshCw, Plug, X } from 'lucide-react';
import { Card } from '@/shared/ui/card';
import { Button } from '@/shared/ui/button';
import { Input } from '@/shared/ui/input';
import { Modal } from '@/shared/ui/modal';
import { toast } from '@/shared/ui/toast';
import { confirmModal } from '@/shared/ui/confirm-dialog';
import { useCan } from '@/features/auth/AuthContext';
import { useT } from '@/shared/i18n';
import {
  fetchS3Archives,
  pullFromS3,
  deleteS3Archive,
  downloadS3Archive,
  saveBackupDestination,
  deleteBackupDestination,
  testBackupDestination,
  type BackupDestination,
  type S3Archive
} from '@/features/servers/api';

const fmt = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : b < 1073741824 ? `${(b / 1048576).toFixed(1)} MB` : `${(b / 1073741824).toFixed(2)} GB`);

export default function CloudBackups({ serverId, destinations, onDestinationsChanged, onPulled }: {
  serverId: string;
  destinations: BackupDestination[];
  onDestinationsChanged: () => void;
  /** Called after an archive was copied back to the server, so the local list refreshes. */
  onPulled: () => void;
}) {
  const t = useT();
  const isAdmin = useCan('server.manage');
  const [destId, setDestId] = useState(destinations[0]?.id || '');
  const [archives, setArchives] = useState<S3Archive[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<(Partial<BackupDestination> & { secretKey?: string }) | null>(null);

  useEffect(() => {
    if (!destinations.some((d) => d.id === destId)) setDestId(destinations[0]?.id || '');
  }, [destinations]);

  const load = async () => {
    if (!destId) return setArchives(null);
    setLoading(true);
    try {
      setArchives(await fetchS3Archives(serverId, destId));
    } catch (e: any) {
      toast.error(e.message);
      setArchives([]);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, [destId, serverId]);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusyKey(key);
    try {
      await fn();
      toast.success(ok);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusyKey(null);
    }
  };

  const saveDest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    await run('dest', async () => {
      const saved = await saveBackupDestination(editing);
      await testBackupDestination(saved.id);
      setEditing(null);
      setDestId(saved.id);
      onDestinationsChanged();
    }, t('backup.s3Connected'));
  };

  if (!destinations.length) {
    return (
      <Card className="p-10 text-center space-y-3">
        <Cloud className="w-8 h-8 text-[var(--muted-foreground)] mx-auto opacity-50" />
        <p className="text-xs text-[var(--muted-foreground)] max-w-md mx-auto">{t('backup.s3Empty')}</p>
        {isAdmin ? (
          <Button size="sm" onClick={() => setEditing({ region: 'auto' })} className="text-xs gap-1.5 font-semibold">
            <Plus className="w-3.5 h-3.5" /> {t('backup.s3Add')}
          </Button>
        ) : (
          <p className="text-[11px] text-[var(--muted-foreground)]">{t('backup.s3AdminOnly')}</p>
        )}
        {editing && <DestinationModal value={editing} onChange={setEditing} onSubmit={saveDest} busy={busyKey === 'dest'} />}
      </Card>
    );
  }

  const dest = destinations.find((d) => d.id === destId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={destId} onChange={(e) => setDestId(e.target.value)} aria-label={t('backup.s3Destination')}
          className="h-8 px-2 rounded-lg bg-[var(--background)] border border-[var(--border)] text-xs">
          {destinations.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.bucket}</option>)}
        </select>
        <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={load} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> {t('common.refresh')}
        </Button>
        {isAdmin && dest && (
          <>
            <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" disabled={busyKey === 'test'}
              onClick={() => run('test', () => testBackupDestination(dest.id), t('backup.s3Connected'))}>
              <Plug className="w-3.5 h-3.5" /> {t('backup.s3Test')}
            </Button>
            <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setEditing({ ...dest })}>{t('backup.s3Edit')}</Button>
            <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setEditing({ region: 'auto' })}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {t('backup.s3Add')}
            </Button>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-[var(--muted-foreground)] hover:text-red-400" title={t('backup.s3Remove')} aria-label={t('backup.s3Remove')}
              onClick={async () => {
                if (!(await confirmModal({ title: t('backup.s3Remove'), message: t('backup.s3RemoveConfirm', { name: dest.name }), variant: 'danger', confirmText: t('backup.s3Remove') }))) return;
                await run('dest', async () => { await deleteBackupDestination(dest.id); onDestinationsChanged(); }, t('backup.s3Removed'));
              }}>
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </>
        )}
      </div>

      {archives === null || (loading && !archives.length) ? (
        <p className="text-xs text-[var(--muted-foreground)] py-8 text-center">{t('backup.s3Loading')}</p>
      ) : archives.length === 0 ? (
        <Card className="p-10 text-center text-xs text-[var(--muted-foreground)]">{t('backup.s3NoArchives')}</Card>
      ) : (
        <div className="space-y-2">
          {archives.map((a) => {
            const name = a.key.split('/').pop() || a.key;
            return (
              <Card key={a.key} className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold truncate">{name}</div>
                  <div className="text-[11px] text-[var(--muted-foreground)] font-mono">
                    {a.lastModified ? new Date(a.lastModified).toLocaleString() : '–'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-xs px-2 py-1 rounded bg-[var(--muted)] border border-[var(--border)]">{fmt(a.size)}</span>
                  <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => downloadS3Archive(serverId, destId, a.key)}>
                    <Download className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{t('backup.download')}</span>
                  </Button>
                  <Button variant="outline" size="sm" disabled={busyKey === a.key}
                    className="h-8 text-xs gap-1.5 text-amber-400 border-amber-500/20 hover:bg-amber-500/10"
                    title={t('backup.s3PullHint')}
                    onClick={() => run(a.key, async () => { await pullFromS3(serverId, destId, a.key); onPulled(); }, t('backup.s3Pulled'))}>
                    <RotateCcw className="w-3.5 h-3.5" /> {busyKey === a.key ? t('backup.s3Pulling') : t('backup.s3Pull')}
                  </Button>
                  <Button variant="ghost" size="icon" className="h-8 w-8 text-[var(--muted-foreground)] hover:text-red-400" title={t('backup.delete')} aria-label={t('backup.delete')}
                    onClick={async () => {
                      if (!(await confirmModal({ title: t('backup.delete'), message: t('backup.confirmDelete', { file: name }), variant: 'danger', confirmText: t('backup.delete') }))) return;
                      await run(a.key, async () => { await deleteS3Archive(serverId, destId, a.key); await load(); }, t('backup.deleteSuccess'));
                    }}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {editing && <DestinationModal value={editing} onChange={setEditing} onSubmit={saveDest} busy={busyKey === 'dest'} />}
    </div>
  );
}

function DestinationModal({ value, onChange, onSubmit, busy }: {
  value: Partial<BackupDestination> & { secretKey?: string };
  onChange: (v: (Partial<BackupDestination> & { secretKey?: string }) | null) => void;
  onSubmit: (e: React.FormEvent) => void;
  busy: boolean;
}) {
  const t = useT();
  const field = (k: 'name' | 'endpoint' | 'region' | 'bucket' | 'prefix' | 'accessKey' | 'secretKey', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="space-y-1 block">
      <span className="text-xs font-medium">{label}</span>
      <Input value={(value as any)[k] || ''} onChange={(e) => onChange({ ...value, [k]: e.target.value })} className="text-xs font-mono" {...props} />
    </label>
  );
  return (
    <Modal isOpen onClose={() => onChange(null)} className="max-w-lg">
      <Card className="w-full p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-2"><Cloud className="w-4 h-4" /> {value.id ? t('backup.s3Edit') : t('backup.s3Add')}</h3>
          <button onClick={() => onChange(null)} aria-label={t('common.cancel')} className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"><X className="w-4 h-4" /></button>
        </div>
        <form onSubmit={onSubmit} className="space-y-3 text-left">
          {field('name', t('backup.s3Name'), { required: true, placeholder: 'Cloudflare R2' })}
          {field('endpoint', t('backup.s3Endpoint'), { placeholder: 'https://<account>.r2.cloudflarestorage.com', type: 'url' })}
          <p className="text-[10px] text-[var(--muted-foreground)] -mt-2">{t('backup.s3EndpointHint')}</p>
          <div className="grid grid-cols-2 gap-3">
            {field('bucket', t('backup.s3Bucket'), { required: true, placeholder: 'my-backups' })}
            {field('region', t('backup.s3Region'), { placeholder: 'auto' })}
          </div>
          {field('prefix', t('backup.s3Prefix'), { placeholder: '7server' })}
          {field('accessKey', t('backup.s3AccessKey'), { required: true, autoComplete: 'off' })}
          {field('secretKey', t('backup.s3SecretKey'), { type: 'password', autoComplete: 'new-password', required: !value.id, placeholder: value.id ? t('backup.s3SecretKeep') : '' })}
          <div className="pt-2 flex justify-end gap-2 border-t border-[var(--border)]">
            <Button type="button" variant="ghost" size="sm" className="text-xs" onClick={() => onChange(null)}>{t('common.cancel')}</Button>
            <Button type="submit" size="sm" disabled={busy} className="text-xs font-semibold">{busy ? t('backup.s3Testing') : t('backup.s3SaveTest')}</Button>
          </div>
        </form>
      </Card>
    </Modal>
  );
}
