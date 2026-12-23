import { useEffect } from 'react';
import { useTaskManager } from '@/shared/tasks/TaskContext';
import { fetchDeployJobs } from '@/features/deployments/api';
import type { DeployJobInfo } from '@/features/deployments/types';

const POLL_MS = 5000;

const title = (j: DeployJobInfo) => {
  if (j.trigger === 'webhook') return `Auto-deploy ${j.appName} (${j.branch})`;
  return `${j.trigger === 'rollback' ? 'Rollback' : j.trigger === 'redeploy' ? 'Redeploy' : 'Deploy'} ${j.appName}`;
};

/** Shows deploys this page did not start in Background Tasks: pushes, other users and devices, and those from before a reload. */
export function DeployJobsWatcher() {
  const { followJobs } = useTaskManager();
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState === 'hidden') return;
      busy = true;
      try {
        const jobs = await fetchDeployJobs();
        if (!stopped) {
          followJobs(jobs.map((j) => ({
            jobId: j.id, serverId: j.serverId, serverName: j.serverName, title: title(j), category: 'git',
            startedAt: Date.now() - j.elapsedMs, finished: j.finished
          })));
        }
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
  }, [followJobs]);
  return null;
}
