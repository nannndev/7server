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
    exposure?: 'public' | 'tunnel' | 'none';
    engine: string;
    env: Array<{ key: string; value: string }>;
    healthCheckPath?: string;
    healthCheckStatus?: string;
    healthCheck?: 'none';
    startupTimeout?: number;
    postDeployCmd?: string;
    allowLockfileChanges?: boolean;
    autoSsl?: boolean;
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
  logSnippet?: string;
  hasConfig?: boolean;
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
