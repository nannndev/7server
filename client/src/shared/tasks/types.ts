export type TaskCategory = 'docker' | 'software' | 'git' | 'database' | 'system' | 'services' | 'nginx';
export type TaskStatus = 'running' | 'success' | 'failed';

export interface BackgroundTask {
  id: string;
  serverId?: string;
  serverName?: string;
  title: string;
  category: TaskCategory;
  status: TaskStatus;
  startedAt: number;
  finishedAt?: number;
  durationSec: number;
  /** The job on the server; it doesn't stop with this page. */
  jobId?: string;
  logs: string[];
  /** "@@STAGE <id>" markers seen in the output, in order (never trimmed) */
  stages?: string[];
  error?: string;
  metadata?: Record<string, any>;
}

export interface StartTaskParams {
  id?: string;
  serverId?: string;
  serverName?: string;
  title: string;
  category: TaskCategory;
  initialLog?: string;
  metadata?: Record<string, any>;
  startedAt?: number;
}

/** Where the API keeps a kind of job, under /servers/:id. */
export type JobsPath = 'deploys' | 'backups/jobs';

export interface StreamTaskParams {
  id?: string;
  serverId: string;
  serverName?: string;
  title: string;
  category: TaskCategory;
  url: string;
  /** The URL starts a job on the server: it goes on when this page leaves, and is cancelled by its id. */
  isJob?: boolean;
  jobsPath?: JobsPath;
  body?: any;
  metadata?: Record<string, any>;
  onDone?: (res: any) => void;
  onError?: (err: any) => void;
}

/** A deploy, backup or restore on the server that this page may not have started. */
export interface ServerJob {
  jobId: string;
  serverId: string;
  serverName?: string;
  title: string;
  category: TaskCategory;
  jobsPath?: JobsPath;
  metadata?: Record<string, any>;
  startedAt: number;
  finished: boolean;
}

