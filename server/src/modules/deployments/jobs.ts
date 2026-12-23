// Deploys that are running now or ended recently, with their live log. The history outlives a restart, this list doesn't.
import { Job, JobList } from '../../infra/jobs.js';
import { DeploySkipped } from './queue.js';
import type { DeployHistoryRecord } from './store.js';

export type DeployJob = Job<DeployHistoryRecord>;

const deploys = new JobList<DeployHistoryRecord>('Deploy failed', (err) => err instanceof DeploySkipped);

export const startDeployJob = <T extends { ok: boolean; exitCode?: number; durationMs?: number; sudoRequired?: boolean }>(
  record: DeployHistoryRecord,
  serverName: string | undefined,
  run: (job: DeployJob) => Promise<T>
) => deploys.start(record, serverName, run, (r) => ({ ok: r.ok, exitCode: r.exitCode, durationMs: r.durationMs, sudoRequired: r.sudoRequired }));

export const listDeployJobs = (allowed: (serverId: string) => boolean) =>
  deploys.list(allowed).map((j) => {
    const { appName, branch, trigger, triggeredBy } = j.record;
    return { ...j.state(), appName, branch, trigger, triggeredBy };
  });

export const getDeployJob = (serverId: string, id: string) => deploys.get(serverId, id);
