import { badRequest } from '../../http/errors.js';
import { parseStatusRanges } from './health.js';
import { parseNodeVersion } from './nodeVersion.js';
import { parseWatchPaths } from './pushFilter.js';
import { parseCommand, parseJobs, parseProcesses } from './processes.js';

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

export type DeployEngine = 'docker' | 'nixpacks' | 'native_node' | 'native_php' | 'native_python' | 'native_go' | 'static';
export type ExposureType = 'public' | 'tunnel' | 'none';

/** A worker that runs next to the app. */
export interface AppProcess { name: string; command: string; instances: number }
/** A command that cron starts. */
export interface AppJob { name: string; schedule: string; command: string }

/** Another domain of the app. */
export interface DomainAlias {
  domain: string;
  redirect?: true; // sends visitors to the main domain instead of serving the app
}

export interface DeploySpec {
  appName: string;
  repo: string; // owner/name on GitHub
  branch: string;
  rootDir: string;
  installCmd: string;
  buildCmd: string;
  startCmd: string;
  outputDir?: string; // static sites: the folder Nginx serves, relative to rootDir; found by name when empty
  port: number;
  domain: string; // the main domain
  aliases?: DomainAlias[];
  maxUploadMb?: number; // the Nginx default is 1
  requestTimeout?: number; // seconds
  streaming?: boolean; // pass every piece of a response on at once
  assetCaching?: boolean; // compress text, and let browsers keep files with a hash in their name
  exposure?: ExposureType;
  tunnelName?: string;
  engine: DeployEngine;
  env: Array<{ key: string; value: string }>;
  nodeMajor?: number; // the lowest one the repository asked for when the app was created
  nodeVersion?: string; // "22", "22.11" or "22.11.0", for this app only; the server's when empty
  composeSidecar?: boolean;
  healthCheckPath?: string;
  healthCheckStatus?: string; // e.g. "2xx,404"; default depends on the path
  healthCheck?: 'none'; // no HTTP check: workers that open no port
  startupTimeout?: number; // seconds
  preDeployCmd?: string; // after the build, before the new version starts: migrations
  postDeployCmd?: string;
  processes?: AppProcess[];
  jobs?: AppJob[];
  composeService?: string; // where the commands of a compose app run; found by name when empty
  allowLockfileChanges?: boolean; // install even when the lockfile does not match package.json
  autoSsl?: boolean;
  watchPaths?: string[]; // auto-deploy only when a push changes something in here; empty: always
  commitSha?: string;
  autoDeploy?: boolean;
}

export const ENGINES: DeployEngine[] = ['docker', 'nixpacks', 'native_node', 'native_php', 'native_python', 'native_go', 'static'];
export const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MAX_ALIASES = 20;

function parseAliases(value: unknown, main: string): DomainAlias[] {
  const seen = new Set([main]);
  const aliases = (Array.isArray(value) ? value : []).flatMap((a: any): DomainAlias[] => {
    const domain = str(a?.domain).toLowerCase();
    if (!domain || seen.has(domain)) return [];
    if (!DOMAIN.test(domain)) throw badRequest(`Invalid domain: ${domain.slice(0, 100)}`);
    seen.add(domain);
    return [{ domain, ...(a.redirect === true ? { redirect: true as const } : {}) }];
  });
  if (aliases.length && !main) throw badRequest('Set the main domain before adding other domains');
  if (aliases.length > MAX_ALIASES) throw badRequest(`At most ${MAX_ALIASES} other domains`);
  return aliases;
}

function optionalNumber(value: unknown, min: number, max: number, message: string): number {
  const n = Number(value || 0);
  if (n !== 0 && (!Number.isInteger(n) || n < min || n > max)) throw badRequest(message);
  return n;
}

// Every field ends up in a root shell script, so anything not quoted with sq() must match a strict pattern.
export function parseDeploySpec(body: any): DeploySpec {
  const appName = str(body?.appName);
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(appName)) throw badRequest('Invalid app name (a-z, 0-9, - and _ only)');
  const repo = str(body?.repo);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.includes('..')) throw badRequest('Invalid repository (expected owner/name)');
  const branch = str(body?.branch);
  if (!/^[\w./-]{1,200}$/.test(branch) || branch.startsWith('-') || branch.includes('..')) throw badRequest('Invalid branch name');
  const rootDir = str(body?.rootDir) || '/';
  if (!/^[\w./-]{1,200}$/.test(rootDir) || rootDir.split('/').includes('..')) throw badRequest('Invalid root directory');
  const port = Number(body?.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw badRequest('Invalid port');
  const domain = str(body?.domain).toLowerCase();
  if (domain && !DOMAIN.test(domain)) throw badRequest('Invalid domain');
  const aliases = parseAliases(body?.aliases, domain);
  const maxUploadMb = optionalNumber(body?.maxUploadMb, 1, 10240, 'The upload limit must be 1 to 10240 MB');
  const requestTimeout = optionalNumber(body?.requestTimeout, 1, 86400, 'The request timeout must be 1 to 86400 seconds');
  const engine = ENGINES.includes(body?.engine) ? body.engine : 'native_node';
  const env = (Array.isArray(body?.env) ? body.env : [])
    .map((e: any) => ({ key: str(e?.key), value: typeof e?.value === 'string' ? e.value : '' }))
    .filter((e: { key: string }) => e.key);
  for (const e of env) if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.key)) throw badRequest(`Invalid env key: ${e.key}`);
  // Commands are free text on purpose: callers already hold service.control, which runs arbitrary scripts.
  const exposure: ExposureType = body?.exposure === 'tunnel' ? 'tunnel' : body?.exposure === 'none' ? 'none' : 'public';
  const tunnelName = str(body?.tunnelName);
  const nodeMajor = Number.isInteger(body?.nodeMajor) && body.nodeMajor >= 4 && body.nodeMajor < 100 ? body.nodeMajor : undefined;
  const nodeVersion = parseNodeVersion(body?.nodeVersion);
  let healthCheckPath = str(body?.healthCheckPath);
  if (healthCheckPath) {
    if (!healthCheckPath.startsWith('/')) healthCheckPath = `/${healthCheckPath}`;
    if (/[\s"'`\\<>]/.test(healthCheckPath)) throw badRequest('Invalid health check path');
  }
  const healthCheckStatus = str(body?.healthCheckStatus).toLowerCase().replace(/\s+/g, '');
  if (healthCheckStatus && !parseStatusRanges(healthCheckStatus)) throw badRequest('Invalid expected status (use e.g. 200, 2xx or 200-399, separated by commas)');
  const startupTimeout = optionalNumber(body?.startupTimeout, 10, 900, 'Startup timeout must be 10 to 900 seconds');
  const rawOutput = str(body?.outputDir);
  const outputDir = /^\.?\/*$/.test(rawOutput) ? (rawOutput ? '.' : '') : rawOutput.replace(/^(\.?\/)+|\/+$/g, '');
  if (outputDir && (!/^[\w./@-]{1,200}$/.test(outputDir) || outputDir.split('/').includes('..'))) throw badRequest('Invalid output folder');
  const commitSha = str(body?.commitSha);
  if (commitSha && !/^[0-9a-fA-F]{7,40}$/.test(commitSha)) throw badRequest('Invalid commit SHA');
  const composeService = str(body?.composeService);
  if (composeService && !/^[A-Za-z0-9][\w.-]{0,62}$/.test(composeService)) throw badRequest('Invalid compose service name');
  const preDeployCmd = parseCommand(body?.preDeployCmd, 'The pre-release command');
  const processes = parseProcesses(body?.processes);
  const jobs = parseJobs(body?.jobs);
  const watchPaths = parseWatchPaths(body?.watchPaths);
  return {
    composeSidecar: body?.composeSidecar === true,
    nodeMajor,
    appName,
    repo,
    branch,
    rootDir,
    installCmd: str(body?.installCmd),
    buildCmd: str(body?.buildCmd),
    startCmd: str(body?.startCmd),
    port,
    domain,
    exposure,
    tunnelName,
    engine,
    env,
    ...(nodeVersion ? { nodeVersion } : {}),
    ...(aliases.length ? { aliases } : {}),
    ...(maxUploadMb ? { maxUploadMb } : {}),
    ...(requestTimeout ? { requestTimeout } : {}),
    ...(body?.streaming === true ? { streaming: true } : {}),
    ...(body?.assetCaching === true ? { assetCaching: true } : {}),
    ...(outputDir ? { outputDir } : {}),
    ...(healthCheckPath ? { healthCheckPath } : {}),
    ...(healthCheckStatus ? { healthCheckStatus } : {}),
    ...(body?.healthCheck === 'none' ? { healthCheck: 'none' as const } : {}),
    ...(startupTimeout ? { startupTimeout } : {}),
    ...(preDeployCmd ? { preDeployCmd } : {}),
    ...(processes.length ? { processes } : {}),
    ...(jobs.length ? { jobs } : {}),
    ...(composeService ? { composeService } : {}),
    ...(str(body?.postDeployCmd) ? { postDeployCmd: str(body?.postDeployCmd) } : {}),
    ...(body?.allowLockfileChanges === true ? { allowLockfileChanges: true } : {}),
    ...(body?.autoSsl === true ? { autoSsl: true } : {}),
    ...(watchPaths.length ? { watchPaths } : {}),
    ...(commitSha ? { commitSha } : {}),
    ...(body?.autoDeploy !== undefined ? { autoDeploy: Boolean(body?.autoDeploy) } : {})
  };
}
