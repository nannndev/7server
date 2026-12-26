// The app settings form. Only edited fields are kept and sent, so a setting changed elsewhere meanwhile is not undone.
import type { SavedDeployConfig } from '../types';
import { cleanDomain, filledAliases, toWeb, type WebSettings } from './domains';
import { filledRows, toExtras, type RunExtras } from './processes';

type Spec = SavedDeployConfig['spec'];

export interface AppSettingsForm extends RunExtras, WebSettings {
  domain: string;
  autoSsl: boolean;
  branch: string;
  rootDir: string;
  installCmd: string;
  buildCmd: string;
  startCmd: string;
  nodeVersion: string;
  outputDir: string;
  postDeployCmd: string;
  port: string;
  worker: boolean; // no HTTP check
  healthCheckPath: string;
  healthCheckStatus: string;
  startupTimeout: string;
}

export const toForm = (s: Spec): AppSettingsForm => ({
  ...toExtras(s),
  ...toWeb(s),
  domain: s.domain,
  // Only saved when it is on. Without a domain there was nothing to choose yet: suggest it.
  autoSsl: !s.domain || s.autoSsl === true,
  branch: s.branch,
  rootDir: s.rootDir || '/',
  installCmd: s.installCmd,
  buildCmd: s.buildCmd,
  startCmd: s.startCmd,
  nodeVersion: s.nodeVersion || '',
  outputDir: s.outputDir || '',
  postDeployCmd: s.postDeployCmd || '',
  port: String(s.port),
  worker: s.healthCheck === 'none',
  healthCheckPath: s.healthCheckPath || '/',
  healthCheckStatus: s.healthCheckStatus || '',
  startupTimeout: s.startupTimeout ? String(s.startupTimeout) : ''
});

function normalized(form: Partial<AppSettingsForm>, key: keyof AppSettingsForm) {
  if (key === 'domain') return cleanDomain(form.domain!);
  if (key === 'aliases') return filledAliases(form.aliases!);
  if (key === 'processes' || key === 'jobs') return filledRows<{ name: string; command: string }>(form[key]!);
  const v = form[key]!;
  return typeof v === 'string' ? v.trim() : v;
}
const NUMBERS: Array<keyof AppSettingsForm> = ['port', 'startupTimeout', 'maxUploadMb', 'requestTimeout'];

/** The request for the edited fields; empty when nothing really changed. */
export function settingsPatch(spec: Spec, edits: Partial<AppSettingsForm>): Record<string, unknown> {
  const saved = toForm(spec);
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(edits) as (keyof AppSettingsForm)[]) {
    const value = normalized(edits, key);
    if (JSON.stringify(value) === JSON.stringify(saved[key])) continue;
    if (key === 'worker') patch.healthCheck = value ? 'none' : null;
    else if (NUMBERS.includes(key)) patch[key] = Number(value);
    else patch[key] = value;
  }
  // The other domains need a main one, and an app that had no domain was not reachable from outside.
  if (patch.domain === '' && spec.aliases?.length) patch.aliases = [];
  if (patch.domain && spec.exposure === 'none') patch.exposure = 'public';
  if (patch.domain && !spec.domain) patch.autoSsl ??= true;
  return patch;
}

export const isContainer = (engine: string) => engine === 'docker' || engine === 'nixpacks';

/** Setting name -> text key, for the list of changes that are not live yet. */
export const FIELD_LABELS = {
  repo: 'appSettings.repo',
  branch: 'appSettings.branch',
  rootDir: 'gitApp.rootDir',
  installCmd: 'gitApp.installCmd',
  buildCmd: 'gitApp.buildCmd',
  startCmd: 'gitApp.startCmd',
  nodeVersion: 'nodeVersion.label',
  outputDir: 'appSettings.outputDir',
  preDeployCmd: 'processes.release',
  postDeployCmd: 'appSettings.postDeployCmd',
  processes: 'processes.workers',
  jobs: 'processes.jobs',
  composeService: 'processes.composeService',
  port: 'gitApp.internalPort',
  domain: 'appSettings.domain',
  aliases: 'domains.others',
  exposure: 'domains.exposure',
  autoSsl: 'domains.https',
  maxUploadMb: 'domains.maxUpload',
  requestTimeout: 'domains.timeout',
  streaming: 'domains.streaming',
  assetCaching: 'domains.assetCaching',
  healthCheck: 'appSettings.healthCheck',
  healthCheckPath: 'deploy.healthCheckPath',
  healthCheckStatus: 'deploy.healthCheckStatus',
  startupTimeout: 'appSettings.startupTimeout',
  env: 'appSettings.env'
} as const;
