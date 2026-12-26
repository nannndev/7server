export type DeployEngine = 'docker' | 'nixpacks' | 'native_node' | 'native_php' | 'native_python' | 'native_go' | 'static';

export interface WebAppInfo {
  name: string;
  path: string;
  type: string;
  domain?: string;
  size?: string;
  modified?: string;
  gitBranch?: string;
  gitCommit?: string;
  ports?: string;
}

export interface NginxSiteInfo {
  name: string;
  enabled: boolean;
  domains: string[];
  rootPath: string;
  proxyPort: string;
  ssl: boolean;
  configPath: string;
}

export interface ListeningPortInfo {
  proto: string;
  localAddress: string;
  port: string;
  process: string;
  pid: string;
}

/** A worker that runs next to the app. */
export interface AppProcess {
  name: string;
  command: string;
  instances: number;
}

/** A command that cron starts. */
export interface AppJob {
  name: string;
  schedule: string;
  command: string;
}

/** Another domain of an app. */
export interface DomainAlias {
  domain: string;
  /** Sends visitors to the main domain instead of serving the app. */
  redirect?: true;
}

export interface SavedDeployConfig {
  id: string;
  serverId: string;
  appName: string;
  spec: {
    appName: string;
    repo: string;
    branch: string;
    rootDir: string;
    installCmd: string;
    buildCmd: string;
    startCmd: string;
    outputDir?: string;
    port: number;
    domain: string;
    aliases?: DomainAlias[];
    maxUploadMb?: number;
    requestTimeout?: number;
    streaming?: boolean;
    assetCaching?: boolean;
    exposure?: 'public' | 'tunnel' | 'none';
    engine: string;
    nodeVersion?: string;
    env: Array<{ key: string; value: string }>;
    healthCheckPath?: string;
    healthCheckStatus?: string;
    healthCheck?: 'none';
    startupTimeout?: number;
    preDeployCmd?: string;
    postDeployCmd?: string;
    processes?: AppProcess[];
    jobs?: AppJob[];
    composeService?: string;
    allowLockfileChanges?: boolean;
    autoSsl?: boolean;
    watchPaths?: string[];
  };
  autoDeploy: boolean;
  lastDeployAt?: string;
  lastCommit?: string;
  lastStatus?: 'success' | 'failed';
  updatedAt: string;
  /** Settings that are saved but not live yet. */
  pending?: string[];
  /** What makes the pending env variables live. */
  envNeeds?: 'restart' | 'redeploy' | null;
}

/** A call of the app's webhook and what came of it. */
export interface WebhookDelivery {
  at: string;
  result: 'deploy' | 'ignored' | 'rejected';
  reason?: string;
  event?: string;
  branch?: string;
  commit?: string;
  message?: string;
  sender?: string;
}

export interface AppWebhook {
  autoDeploy: boolean;
  webhookSecret: string;
  allowLockfileChanges: boolean;
  repo: string;
  rootDir: string;
  watchPaths: string[];
  githubConnected: boolean;
  /** The webhook 7Server set up on GitHub; null when there is none or it was added by hand. */
  hook: { repo: string; url: string } | null;
  deliveries: WebhookDelivery[];
  notify: DeployNotify;
  hasAlertChannel: boolean;
  /** Show the result on the commit on GitHub. */
  commitStatus: boolean;
}

export type DeployNotify = 'failures' | 'all' | 'off';

export interface DeployHistoryRecord {
  id: string;
  serverId: string;
  appName: string;
  branch: string;
  commit?: string;
  trigger: 'manual' | 'redeploy' | 'rollback' | 'webhook';
  triggeredBy?: string;
  status: 'queued' | 'running' | 'success' | 'failed' | 'skipped';
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  /** First line of the commit message. */
  message?: string;
  stages?: Array<{ id: string; ms: number }>;
  hasConfig?: boolean;
  hasLog?: boolean;
}

/** A deploy that is running on the server, or ended recently. */
export interface DeployJobInfo {
  id: string;
  serverId: string;
  serverName?: string;
  appName: string;
  branch: string;
  trigger: DeployHistoryRecord['trigger'];
  triggeredBy?: string;
  finished: boolean;
  elapsedMs: number;
}
