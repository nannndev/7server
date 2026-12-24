// The app settings form. Only edited fields are kept and sent, so a setting changed elsewhere meanwhile is not undone.
import type { SavedDeployConfig } from '../types';
import { filledRows, toExtras, type RunExtras } from './processes';

type Spec = SavedDeployConfig['spec'];

export interface AppSettingsForm extends RunExtras {
  branch: string;
  rootDir: string;
  installCmd: string;
  buildCmd: string;
  startCmd: string;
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
  branch: s.branch,
  rootDir: s.rootDir || '/',
  installCmd: s.installCmd,
  buildCmd: s.buildCmd,
  startCmd: s.startCmd,
  outputDir: s.outputDir || '',
  postDeployCmd: s.postDeployCmd || '',
  port: String(s.port),
  worker: s.healthCheck === 'none',
  healthCheckPath: s.healthCheckPath || '/',
  healthCheckStatus: s.healthCheckStatus || '',
  startupTimeout: s.startupTimeout ? String(s.startupTimeout) : ''
});

const trimmed = (v: AppSettingsForm[keyof AppSettingsForm]) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? filledRows<{ name: string; command: string }>(v) : v);

/** The request for the edited fields; empty when nothing really changed. */
export function settingsPatch(spec: Spec, edits: Partial<AppSettingsForm>): Record<string, unknown> {
  const saved = toForm(spec);
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(edits) as (keyof AppSettingsForm)[]) {
    const value = trimmed(edits[key]!);
    if (JSON.stringify(value) === JSON.stringify(saved[key])) continue;
    if (key === 'worker') patch.healthCheck = value ? 'none' : null;
    else if (key === 'port' || key === 'startupTimeout') patch[key] = Number(value);
    else patch[key] = value;
  }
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
  outputDir: 'appSettings.outputDir',
  preDeployCmd: 'processes.release',
  postDeployCmd: 'appSettings.postDeployCmd',
  processes: 'processes.workers',
  jobs: 'processes.jobs',
  composeService: 'processes.composeService',
  port: 'gitApp.internalPort',
  domain: 'appSettings.domain',
  healthCheck: 'appSettings.healthCheck',
  healthCheckPath: 'deploy.healthCheckPath',
  healthCheckStatus: 'deploy.healthCheckStatus',
  startupTimeout: 'appSettings.startupTimeout',
  env: 'appSettings.env'
} as const;
