export type GitProvider = 'github' | 'gitlab' | 'bitbucket';

export interface GitIntegration {
  id: string;
  provider: GitProvider;
  account_id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  scopes: string[];
  access_token: string; // encrypted
  refresh_token?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SafeGitIntegration {
  id: string;
  provider: GitProvider;
  account_id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  scopes: string[];
  has_token: boolean;
  created_at: string;
  updated_at: string;
}

export interface GitOAuthConfig {
  githubClientId?: string;
  githubClientSecret?: string;
}

export interface NormalizedRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  html_url: string;
  clone_url: string;
  default_branch: string;
  updated_at: string;
  language: string | null;
  description: string | null;
  owner?: {
    login: string;
    avatar_url?: string;
    type?: string;
  };
}

export type DetectedEngine = 'docker' | 'nixpacks' | 'native_node' | 'native_php' | 'native_python' | 'native_go' | 'static';

export interface SuggestedConfig {
  root_dir: string;
  install_command: string;
  build_command: string;
  start_command: string;
  internal_port: number;
}

export type StackLanguage = 'php' | 'node' | 'go' | 'python' | 'java' | 'rust' | 'generic';

export interface CompatibilityIssue {
  severity: 'error' | 'warning' | 'info';
  category: 'runtime_mismatch' | 'missing_dependency' | 'network_binding' | 'build_configuration' | 'volume_shadowing';
  /** For the translation: error.<code>, error.<code>_TITLE and error.<code>_FIX. */
  code: string;
  vars?: Record<string, string | number>;
  title: string;
  message: string;
  suggested_fix?: string;
  auto_fixable?: boolean;
  file?: string;
}

export interface RuntimeVersionInfo {
  language: StackLanguage;
  required_version?: string;
  provided_version?: string;
  source_file?: string;
  dockerfile_image?: string;
}

export interface CompatibilityReport {
  is_compatible: boolean;
  score: 'ok' | 'warning' | 'incompatible';
  runtime?: RuntimeVersionInfo;
  issues: CompatibilityIssue[];
  recommendations: string[];
}

export interface SuggestedProcesses {
  source: 'procfile' | 'laravel';
  preDeployCmd?: string;
  processes: Array<{ name: string; command: string; instances: number }>;
  jobs: Array<{ name: string; schedule: string; command: string }>;
}

export interface InspectResult {
  detected_engine: DetectedEngine;
  framework: string;
  build_preset: string;
  suggested_config: SuggestedConfig;
  available_directories?: string[];
  /** Directories in the repository that contain a deployable project manifest (package.json, Dockerfile, composer.json, etc.) */
  project_roots?: string[];
  /** Environment variables parsed from .env.example / .env.sample in this directory */
  suggested_env?: Array<{ key: string; value: string }>;
  /** What usually runs next to the web process. Only offered, never added on its own. */
  suggested_processes?: SuggestedProcesses;
  /** Lowest Node major the repo declares (engines.node, .nvmrc, .node-version), if any */
  node_version?: number;
  /** The same as written in the repo: the text of .nvmrc or .node-version, and engines.node of package.json. */
  node_request?: { file?: string; range?: string };
  /** Repo has a compose file that only provides services (db, cache) for the app; deploy starts it first. */
  compose_sidecar?: boolean;
  /** Pre-flight universal stack compatibility report (version mismatch, host binding, builder checks) */
  compatibility?: CompatibilityReport;
}

