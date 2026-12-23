import { useEffect } from 'react';
import { useTaskManager } from '@/shared/tasks/TaskContext';
import { fetchDeployJobs } from '@/features/deployments/api';
import type { DeployJobInfo } from '@/features/deployments/types';
import { fetchBackupJobs } from '@/features/servers/api';
import { useT } from '@/shared/i18n';
import type { ServerJob } from '@/shared/tasks/types';

const POLL_MS = 5000;

const title = (j: DeployJobInfo) => {
  if (j.trigger === 'webhook') return `Auto-deploy ${j.appName} (${j.branch})`;
  return `${j.trigger === 'rollback' ? 'Rollback' : j.trigger === 'redeploy' ? 'Redeploy' : 'Deploy'} ${j.appName}`;
};

/** Shows deploys, backups and restores this page did not start in Background Tasks: pushes, schedules, other users and devices, and those from before a reload. */
export function JobsWatcher() {
  const t = useT();
  const { followJobs } = useTaskManager();
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      try {
        const [deploys, backups] = await Promise.all([fetchDeployJobs(), fetchBackupJobs()]);
        const common = (j: { id: string; serverId: string; serverName?: string; elapsedMs: number; finished: boolean }) => ({
          jobId: j.id, serverId: j.serverId, serverName: j.serverName, startedAt: Date.now() - j.elapsedMs, finished: j.finished
        });
        const jobs: ServerJob[] = [
          ...deploys.map((j) => ({ ...common(j), title: title(j), category: 'git' as const, metadata: { app: j.appName } })),
          ...backups.map((j) => ({
            ...common(j), title: t(j.kind === 'backup' ? 'backup.taskBackup' : 'backup.taskRestore', { name: j.name }),
            category: 'database' as const, jobsPath: 'backups/jobs' as const, metadata: { backup: true }
          }))
        ];
        if (!stopped) followJobs(jobs);
      } catch {
        // 7Server is unreachable right now; the next check tries again.
      } finally {
        busy = false;
      }
    };
    check();
    const timer = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [followJobs, t]);
  return null;
}
