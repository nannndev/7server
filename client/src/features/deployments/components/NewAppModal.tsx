import React, { useState, useEffect, useRef } from 'react';
import { FolderGit2, ArrowLeft, Check, Lock, Globe, RefreshCw, Cpu, Settings2, Plus, Trash2, Server, Play, ShieldCheck, ChevronDown, ChevronRight, Layers, HardDrive, Folder, Sparkles, Radio, Zap, AlertTriangle, AlertCircle, CheckCircle2, Info, Wrench } from 'lucide-react';
import { Card } from '@/shared/ui/card';
import { Button } from '@/shared/ui/button';
import { Badge } from '@/shared/ui/badge';
import { Input } from '@/shared/ui/input';
import { Skeleton } from '@/shared/ui/skeleton';
import { BrandIcon } from '@/shared/ui/brand-icon';
import { toast } from '@/shared/ui/toast';
import { serverText, useT } from '@/shared/i18n';
import type { ServerItem } from '@/features/servers/types';
import type { NormalizedRepo, InspectResult, DetectedEngine } from '@/features/git/types';
import type { WebAppInfo } from '@/features/deployments/types';
import { fetchGitHubBranches, inspectGitHubRepo } from '@/features/git/api';
import { useTaskManager } from '@/shared/tasks/TaskContext';
import { updateServer, fetchSoftware } from '@/features/servers/api';
import { MARKETPLACE_CATALOG, generateBatchToolsScript } from '@/features/servers/lib/templates';
import { suggestNodeVersion, usesNode } from '@/features/deployments/lib/nodeVersion';
import { NodeVersionField } from './NodeVersionField';
import { requiredSoftware, planInstall, freePort, needsStartCmd } from '@/features/deployments/lib/requirements';
import { fetchAppWebhook, fetchListeningPorts } from '@/features/deployments/api';
import { splitPaths, suggestedOrigin, suggestedPaths } from '@/features/deployments/lib/autoDeploy';
import { useCan } from '@/features/auth/AuthContext';
import { SudoPasswordModal } from '@/features/servers/components/SudoPasswordModal';
import { RepoPicker, useRepoPicker } from './RepoPicker';
import { DeployProgress, type PipelineStage } from './DeployProgress';
import DnsPreFlightBadge from '@/features/tunnels/components/DnsPreFlightBadge';
import { fetchCloudflareTunnelStatus } from '@/features/tunnels/api';
import type { CloudflareTunnelStatus } from '@/features/tunnels/types';
import { isPrivateOrTailscaleIp } from '../lib/requirements';
import { parseDotenv } from '../lib/dotenv';
import { isContainer } from '../lib/settings';
import { extrasSpec, NO_EXTRAS, toExtras, type RunExtras } from '../lib/processes';
import { ProcessFields } from './ProcessFields';
import { AliasFields, NginxFields } from './DomainFields';
import { NEW_WEB, toWeb, webSpec, type WebSettings } from '../lib/domains';

interface NewAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  server: ServerItem;
  onAppCreated?: (newApp: WebAppInfo) => void;
  onOpenIntegrations?: () => void;
}

type WizardStep = 'repo' | 'config' | 'deploying';

interface HealthSettings {
  path: string;
  status: string; // empty = default for the path
  timeout: string; // empty = default
  worker: boolean; // no HTTP check
}
const DEFAULT_HEALTH: HealthSettings = { path: '/', status: '', timeout: '', worker: false };
const healthSpec = (h: HealthSettings) => ({
  healthCheckPath: h.path.trim() || '/',
  ...(h.status.trim() ? { healthCheckStatus: h.status.trim() } : {}),
  ...(h.timeout ? { startupTimeout: Number(h.timeout) } : {}),
  ...(h.worker ? { healthCheck: 'none' as const } : {})
});

const FRAMEWORK_PRESETS: Array<{
  framework: string;
  engine: DetectedEngine;
  preset: string;
  install: string;
  build: string;
  start: string;
  port: number;
}> = [
  {
    framework: 'Next.js',
    engine: 'native_node',
    preset: 'Next.js SSR / App Router',
    install: 'npm ci',
    build: 'npm run build',
    start: 'npm start',
    port: 3000
  },
  {
    framework: 'Nuxt',
    engine: 'native_node',
    preset: 'Nuxt 3 (Nitro SSR / Hybrid)',
    install: 'npm ci',
    build: 'npm run build',
    start: 'node .output/server/index.mjs',
    port: 3000
  },
  {
    framework: 'Node.js',
    engine: 'native_node',
    preset: 'Node.js API Server',
    install: 'npm ci',
    build: 'npm run build',
    start: 'npm start',
    port: 3001
  },
  {
    framework: 'Vite',
    engine: 'static',
    preset: 'Frontend SPA (Vite / Static)',
    install: 'npm ci',
    build: 'npm run build',
    start: '',
    port: 3000
  },
  {
    framework: 'Laravel',
    engine: 'native_php',
    preset: 'Laravel PHP-FPM + Nginx',
    install: 'composer install --no-dev --optimize-autoloader',
    build: 'php artisan config:cache && php artisan route:cache',
    start: '',
    port: 8000
  },
  {
    framework: 'Docker',
    engine: 'docker',
    preset: 'Docker Container',
    install: '',
    build: 'docker build -t app .',
    start: 'docker run -d -p $PORT:$PORT app',
    port: 3000
  },
  {
    framework: 'Python',
    engine: 'native_python',
    preset: 'Python / FastAPI / Gunicorn',
    install: 'pip install -r requirements.txt',
    build: '',
    start: 'uvicorn main:app --host 0.0.0.0 --port $PORT',
    port: 8000
  },
  {
    framework: 'Go',
    engine: 'native_go',
    preset: 'Go Binary Service',
    install: 'go mod download',
    build: 'go build -o app .',
    start: './app',
    port: 8080
  }
];

function FrameworkInspectSkeleton() {
  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--muted)]/40 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Skeleton className="w-10 h-10 rounded-xl" />
          <div className="space-y-2">
            <Skeleton className="w-44 h-4 rounded" />
            <Skeleton className="w-28 h-3 rounded" />
          </div>
        </div>
        <Skeleton className="w-20 h-6 rounded-md" />
      </div>
      <div className="flex gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <Skeleton key={n} className="w-24 h-7 rounded-md" />
        ))}
      </div>
    </div>
  );
}

export default function NewAppModal({
  isOpen,
  onClose,
  server,
  onAppCreated,
  onOpenIntegrations
}: NewAppModalProps) {
  const t = useT();
  const [step, setStep] = useState<WizardStep>('repo');
  const picker = useRepoPicker();
  const { integrations, setSelectedOwner, setSelectedLanguage, loadReposList } = picker;

  // Selected Repo & Branch
  const [selectedRepo, setSelectedRepo] = useState<NormalizedRepo | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<string>('main');
  const [loadingBranches, setLoadingBranches] = useState(false);

  // Inspection & Config
  const [inspectResult, setInspectResult] = useState<InspectResult | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [overrideBuild, setOverrideBuild] = useState(true);

  // App form config
  const [appName, setAppName] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [exposureMode, setExposureMode] = useState<'public' | 'tunnel' | 'none'>('public');
  const [tunnelStatus, setTunnelStatus] = useState<CloudflareTunnelStatus | null>(null);
  const [rootDir, setRootDir] = useState('/');
  const [availableDirs, setAvailableDirs] = useState<string[]>(['/']);
  const [showDirDropdown, setShowDirDropdown] = useState(false);
  const [dirSearch, setDirSearch] = useState('');
  const rootDirContainerRef = useRef<HTMLDivElement>(null);
  const [installCmd, setInstallCmd] = useState('');
  const [buildCmd, setBuildCmd] = useState('');
  const [startCmd, setStartCmd] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [nodeVersion, setNodeVersion] = useState<string | null>(null); // null: what the repository asks for
  const [health, setHealth] = useState<HealthSettings>(DEFAULT_HEALTH);
  const [postDeployCmd, setPostDeployCmd] = useState('');
  const [extras, setExtras] = useState<RunExtras>(NO_EXTRAS);
  const [web, setWeb] = useState<WebSettings>(NEW_WEB);
  const [allowLockfileChanges, setAllowLockfileChanges] = useState(false);
  const canSetUpHook = useCan('server.manage');
  const [autoDeploy, setAutoDeploy] = useState(false);
  const [autoDeployOrigin, setAutoDeployOrigin] = useState(() => suggestedOrigin(window.location.origin));
  const [watchPaths, setWatchPaths] = useState<string | null>(null); // null: the app's own folder
  const [autoSsl, setAutoSsl] = useState(true);
  const [internalPort, setInternalPort] = useState<number>(3000);
  const [envVars, setEnvVars] = useState<Array<{ key: string; value: string }>>([
    { key: 'NODE_ENV', value: 'production' }
  ]);
  const [showBulkEnv, setShowBulkEnv] = useState(false);
  const [bulkEnvText, setBulkEnvText] = useState('');

  // Monorepo Multi-Deploy Stack state
  const [isStackMode, setIsStackMode] = useState(false);
  const [stackServices, setStackServices] = useState<Array<{
    id: string;
    rootDir: string;
    appName: string;
    framework: string;
    detectedEngine: DetectedEngine;
    installCmd: string;
    buildCmd: string;
    startCmd: string;
    outputDir?: string;
    nodeVersion?: string | null;
    internalPort: number;
    customDomain: string;
    envVars: Array<{ key: string; value: string }>;
    health?: HealthSettings;
    extras?: RunExtras;
    web?: WebSettings;
    selected: boolean;
    inspecting?: boolean;
    inspectResult?: InspectResult;
    stageDefs?: PipelineStage[];
    taskId?: string;
    status: 'waiting' | 'running' | 'completed' | 'failed';
  }>>([]);
  const [activeStackServiceId, setActiveStackServiceId] = useState<string>('');
  const [stackContinueOnError, setStackContinueOnError] = useState<boolean>(false);

  // Deployment runs as a background task; this view only reads its streamed log.
  const { tasks, runStreamTask } = useTaskManager();
  const [deployTaskId, setDeployTaskId] = useState<string | null>(null);
  const [stageDefs, setStageDefs] = useState<PipelineStage[]>([]);
  const [sudoModalOpen, setSudoModalOpen] = useState(false);
  const [installedIds, setInstalledIds] = useState<Map<string, string | null> | null>(null);
  const [checkingSoftware, setCheckingSoftware] = useState(false);
  // TCP ports already listening on the server; suggested ports skip these so a new app doesn't land on another app's port.
  const [usedPorts, setUsedPorts] = useState<number[]>([]);
  const usedPortsRef = useRef<number[]>([]);
  const refreshListeningPorts = () => {
    Promise.all([
      fetchListeningPorts(server.id).catch(() => ({ ports: [], probed: [] })),
      fetchCloudflareTunnelStatus(server.id).catch(() => null)
    ]).then(([portRes, tunnelRes]) => {
      const activePorts = (portRes.ports || [])
        .filter((p) => p.proto.startsWith('tcp'))
        .map((p) => Number(p.port))
        .filter(Boolean);
      const probedPorts = portRes.probed ?? [];
      const tunnelPorts = (tunnelRes?.routes ?? [])
        .map((r) => {
          const m = r.service.match(/:(\d{2,5})/);
          return m ? Number(m[1]) : 0;
        })
        .filter((prt) => prt > 0 && prt !== 80 && prt !== 443);

      // Include active listening sockets, probed WSL host sockets, and ports registered in Cloudflare tunnels
      const used = [...new Set([...activePorts, ...probedPorts, ...tunnelPorts])];
      usedPortsRef.current = used;
      setUsedPorts(used);
      setInternalPort((cur) => freePort(cur, used));
    });
  };
  const suggestPort = (p: number) => setInternalPort(freePort(p, usedPortsRef.current));
  const deployTask = tasks.find((tk) => tk.id === deployTaskId);
  // Load Integrations & Repos on open
  useEffect(() => {
    if (!isOpen) return;
    refreshListeningPorts();
    // Coming back to the tab while a deploy still runs: reopen its live view instead of a fresh wizard.
    const running = tasks.find((tk) => tk.serverId === server.id && tk.metadata?.kind === 'deploy' && tk.status === 'running');
    if (running) {
      const m = running.metadata!;
      setSelectedRepo(m.repo);
      setInspectResult(m.inspect);
      setAppName(m.body.appName);
      setSelectedBranch(m.body.branch);
      setRootDir(m.body.rootDir);
      setInstallCmd(m.body.installCmd);
      setBuildCmd(m.body.buildCmd);
      setStartCmd(m.body.startCmd);
      setOutputDir(m.body.outputDir || '');
      setNodeVersion(m.body.nodeVersion || '');
      setInternalPort(m.body.port);
      setCustomDomain(m.body.domain);
      setEnvVars(m.body.env);
      setHealth({
        path: m.body.healthCheckPath || '/',
        status: m.body.healthCheckStatus || '',
        timeout: m.body.startupTimeout ? String(m.body.startupTimeout) : '',
        worker: m.body.healthCheck === 'none'
      });
      setExtras(toExtras(m.body));
      setWeb(toWeb(m.body));
      setAllowLockfileChanges(m.body.allowLockfileChanges === true);
      setStageDefs(m.stageDefs);
      setDeployTaskId(running.id);
      setStep('deploying');
      return;
    }
    setStep('repo');
    setSelectedRepo(null);
    setSelectedOwner('all');
    setSelectedLanguage('all');
    setInspectResult(null);
    setHealth(DEFAULT_HEALTH); // "no health check" must not carry over to the next app
    setAllowLockfileChanges(false);
    setNodeVersion(null);
    setAutoDeploy(false);
    setWatchPaths(null);
    setDeployTaskId(null);
    loadReposList();
  }, [isOpen]);

  // Scan once per config visit so the user sees what the deploy still needs on this server.
  const scanSoftware = () => {
    setCheckingSoftware(true);
    fetchSoftware(server.id)
      .then((items) => setInstalledIds(new Map(items.filter((i) => i.installed).map((i) => [i.id, i.version]))))
      .catch(() => setInstalledIds(null)) // unknown: don't block the deploy
      .finally(() => setCheckingSoftware(false));
  };
  useEffect(() => {
    if (step !== 'config') return;
    scanSoftware();
    refreshListeningPorts();
    fetchCloudflareTunnelStatus(server.id)
      .then((status) => {
        setTunnelStatus(status);
        if (status?.installed && status.active && isPrivateOrTailscaleIp(server.host)) {
          setExposureMode('tunnel');
        }
      })
      .catch(() => {});
  }, [step, server.id]);

  const required = requiredSoftware({ composeSidecar: inspectResult?.compose_sidecar, engine: inspectResult?.detected_engine, installCmd, buildCmd, startCmd, domain: customDomain,
    otherCmds: [extras.preDeployCmd, ...extras.processes.map((p) => p.command), ...extras.jobs.map((j) => j.command)], hasWorkers: extras.processes.some((p) => p.command.trim()) });
  const serverNode = installedIds?.get('node');
  /** The Node.js version an app gets; empty for the server's own, and for apps that do not use it. */
  const nodeFor = (engine: string | undefined, commands: string[], chosen: string | null | undefined, inspected: InspectResult | null | undefined) =>
    usesNode(engine, commands) ? (chosen ?? suggestNodeVersion(inspected?.node_request, serverNode)).trim() : '';
  const appNode = nodeFor(inspectResult?.detected_engine, [installCmd, buildCmd, startCmd], nodeVersion, inspectResult);
  // With a version of its own, the app does not need another one on the server.
  const nodeMajor = inspectResult?.detected_engine === 'docker' || appNode ? undefined : inspectResult?.node_version;
  const plan = installedIds ? planInstall(required, installedIds, nodeMajor) : { missing: [] as string[], versions: {}, nodeTooOld: false };
  const missing = plan.missing;

  const updateAppNameForDir = (repo: NormalizedRepo, dir: string) => {
    const baseName = repo.name.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const cleanSub = dir.replace(/^\/+|\/+$/g, '').split('/').pop()?.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || '';
    setAppName(cleanSub ? `${baseName}-${cleanSub}`.slice(0, 62) : baseName);
  };

  // Inspect a specific repo & branch & directory
  const runRepoInspection = async (repo: NormalizedRepo, branchName: string, subDir = '/', autoFollowMonorepo = false) => {
    setInspecting(true);
    try {
      const [owner, repoName] = repo.full_name.split('/');
      let result = await inspectGitHubRepo({
        owner,
        repo: repoName,
        branch: branchName,
        subDir
      });

      // If inspecting '/' of a monorepo where root has no framework (Static Web) and sub-projects exist, auto-inspect the first sub-project
      const subRoots = (result.project_roots || []).filter((r) => r !== '/');
      if (autoFollowMonorepo && subDir === '/' && result.framework === 'Static Web' && subRoots.length > 0) {
        const firstSub = subRoots[0];
        updateAppNameForDir(repo, firstSub);
        result = await inspectGitHubRepo({
          owner,
          repo: repoName,
          branch: branchName,
          subDir: firstSub
        });
      }

      setInspectResult(result);
      if (result.available_directories && result.available_directories.length > 0) {
        setAvailableDirs(result.available_directories);
      }
      setRootDir(result.suggested_config.root_dir);
      setInstallCmd(result.suggested_config.install_command);
      setBuildCmd(result.suggested_config.build_command);
      setStartCmd(result.suggested_config.start_command);
      setOutputDir('');
      setNodeVersion(null);
      suggestPort(result.suggested_config.internal_port);
      if (result.suggested_env && result.suggested_env.length > 0) {
        setEnvVars(result.suggested_env);
      }
    } catch (err: any) {
      toast.error(err.message || t('gitApp.detectFrameworkError'));
    } finally {
      setInspecting(false);
    }
  };

  const handleSelectRootDir = async (selectedDir: string) => {
    setRootDir(selectedDir);
    setShowDirDropdown(false);
    if (selectedRepo) {
      updateAppNameForDir(selectedRepo, selectedDir);
      await runRepoInspection(selectedRepo, selectedBranch, selectedDir);
    }
  };

  // Initialize Monorepo Multi-Deploy Stack
  const initStackMode = async (roots: string[]) => {
    setIsStackMode(true);
    if (!roots || roots.length === 0) return;

    const baseName = selectedRepo ? selectedRepo.name.toLowerCase().replace(/[^a-z0-9-_]/g, '-') : 'app';
    const allocatedPorts = [...usedPortsRef.current];

    const initialSvcs = roots.map((dir, idx) => {
      const cleanSub = dir.replace(/^\/+|\/+$/g, '').split('/').pop()?.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || `svc-${idx}`;
      const isFront = cleanSub.includes('front') || cleanSub.includes('web') || cleanSub.includes('client') || cleanSub.includes('landing');
      const defaultP = isFront ? 3000 : 8000;
      const freeP = freePort(defaultP, allocatedPorts);
      allocatedPorts.push(freeP);

      return {
        id: dir,
        rootDir: dir,
        appName: `${baseName}-${cleanSub}`.slice(0, 62),
        framework: isFront ? 'Frontend (SPA)' : 'Node.js',
        detectedEngine: 'native_node' as DetectedEngine,
        installCmd: 'npm ci',
        buildCmd: 'npm run build',
        startCmd: isFront ? '' : 'npm start',
        internalPort: freeP,
        customDomain: '',
        envVars: [{ key: 'NODE_ENV', value: 'production' }],
        selected: true,
        inspecting: true,
        stageDefs: [],
        status: 'waiting' as const
      };
    });

    setStackServices(initialSvcs);
    setActiveStackServiceId(initialSvcs[0]?.id || '');

    if (selectedRepo) {
      const [owner, repoName] = selectedRepo.full_name.split('/');
      for (const dir of roots) {
        try {
          const res = await inspectGitHubRepo({
            owner,
            repo: repoName,
            branch: selectedBranch,
            subDir: dir
          });
          setStackServices((prev) =>
            prev.map((s) => {
              if (s.id !== dir) return s;
              const port = freePort(res.suggested_config.internal_port, allocatedPorts);
              allocatedPorts.push(port);
              return {
                ...s,
                framework: res.framework,
                detectedEngine: res.detected_engine,
                installCmd: res.suggested_config.install_command,
                buildCmd: res.suggested_config.build_command,
                startCmd: res.suggested_config.start_command,
                internalPort: port,
                envVars: res.suggested_env && res.suggested_env.length > 0 ? res.suggested_env : s.envVars,
                inspectResult: res,
                inspecting: false
              };
            })
          );
        } catch {
          setStackServices((prev) => prev.map((s) => (s.id === dir ? { ...s, inspecting: false } : s)));
        }
      }
    }
  };

  const activeStackSvc = isStackMode ? stackServices.find((s) => s.id === activeStackServiceId) || stackServices[0] : undefined;

  const updateActiveStackSvc = (patch: Partial<typeof stackServices[0]>) => {
    if (!activeStackSvc) return;
    setStackServices((prev) =>
      prev.map((s) => (s.id === activeStackSvc.id ? { ...s, ...patch } : s))
    );
  };

  const activeHealth = activeStackSvc ? activeStackSvc.health ?? DEFAULT_HEALTH : health;
  const updateHealth = (patch: Partial<HealthSettings>) => {
    if (isStackMode) updateActiveStackSvc({ health: { ...activeHealth, ...patch } });
    else setHealth({ ...health, ...patch });
  };
  const activeExtras = activeStackSvc ? activeStackSvc.extras ?? NO_EXTRAS : extras;
  const updateExtras = (patch: Partial<RunExtras>) => {
    if (isStackMode) updateActiveStackSvc({ extras: { ...activeExtras, ...patch } });
    else setExtras({ ...extras, ...patch });
  };
  const activeWeb = activeStackSvc ? activeStackSvc.web ?? NEW_WEB : web;
  const updateWeb = (patch: Partial<WebSettings>) => {
    if (isStackMode) updateActiveStackSvc({ web: { ...activeWeb, ...patch } });
    else setWeb({ ...web, ...patch });
  };
  const activeDomain = activeStackSvc ? activeStackSvc.customDomain : customDomain;
  const activeEngine = activeStackSvc ? activeStackSvc.detectedEngine : inspectResult?.detected_engine;
  // Static and PHP sites are served by Nginx: without a process, HTTP is the only thing to check.
  const canSkipHealthCheck = activeStackSvc
    ? !!activeStackSvc.startCmd || activeStackSvc.detectedEngine === 'docker'
    : !!startCmd || inspectResult?.detected_engine === 'docker';

  // Close directory dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (rootDirContainerRef.current && !rootDirContainerRef.current.contains(e.target as Node)) {
        setShowDirDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Handle selecting a repo -> jumps directly to unified 2-column Config & Architecture studio!
  const handleSelectRepo = async (repo: NormalizedRepo) => {
    setSelectedRepo(repo);
    setIsStackMode(false);
    setExtras(NO_EXTRAS);
    setWeb(NEW_WEB);
    setWatchPaths(null);
    setStackServices([]);
    setActiveStackServiceId('');
    const cleanName = repo.name.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    setAppName(cleanName);
    const defaultBr = repo.default_branch || 'main';
    setSelectedBranch(defaultBr);
    setStep('config');

    // Fetch branches & inspect concurrently
    setLoadingBranches(true);
    const [owner, repoName] = repo.full_name.split('/');
    fetchGitHubBranches(owner, repoName)
      .then((branchList) => {
        setBranches(branchList);
        if (branchList.length > 0 && !branchList.includes(defaultBr)) {
          setSelectedBranch(branchList[0]);
        }
      })
      .catch((err: any) => {
        toast.error(err.message || t('gitApp.loadBranchError'));
      })
      .finally(() => {
        setLoadingBranches(false);
      });

    await runRepoInspection(repo, defaultBr, '/', true);
  };

  const handleBranchChange = async (newBranch: string) => {
    setSelectedBranch(newBranch);
    if (selectedRepo) {
      await runRepoInspection(selectedRepo, newBranch, rootDir);
    }
  };

  const applyFrameworkPreset = (p: (typeof FRAMEWORK_PRESETS)[number]) => {
    if (isStackMode && activeStackSvc) {
      updateActiveStackSvc({
        framework: p.framework,
        detectedEngine: p.engine,
        installCmd: p.install,
        buildCmd: p.build,
        startCmd: p.start,
        internalPort: freePort(p.port, usedPortsRef.current)
      });
      return;
    }
    setInspectResult({
      detected_engine: p.engine,
      framework: p.framework,
      build_preset: p.preset,
      suggested_config: {
        root_dir: rootDir || '/',
        install_command: p.install,
        build_command: p.build,
        start_command: p.start,
        internal_port: p.port
      }
    });
    setInstallCmd(p.install);
    setBuildCmd(p.build);
    setStartCmd(p.start);
    setOutputDir('');
    suggestPort(p.port);
  };

  const currentEnvVars = isStackMode && activeStackSvc ? activeStackSvc.envVars : envVars;

  const handleAddEnv = () => {
    const next = [...currentEnvVars, { key: '', value: '' }];
    if (isStackMode && activeStackSvc) {
      updateActiveStackSvc({ envVars: next });
    } else {
      setEnvVars(next);
    }
  };

  const handleRemoveEnv = (index: number) => {
    const next = currentEnvVars.filter((_, i) => i !== index);
    if (isStackMode && activeStackSvc) {
      updateActiveStackSvc({ envVars: next });
    } else {
      setEnvVars(next);
    }
  };

  const handleEnvChange = (index: number, field: 'key' | 'value', val: string) => {
    const next = [...currentEnvVars];
    next[index][field] = val;
    if (isStackMode && activeStackSvc) {
      updateActiveStackSvc({ envVars: next });
    } else {
      setEnvVars(next);
    }
  };

  const handleParseBulkEnv = () => {
    let parsed: Array<{ key: string; value: string }>;
    try {
      parsed = parseDotenv(bulkEnvText);
    } catch (e: any) {
      toast.error(e.message);
      return;
    }

    if (parsed.length > 0) {
      if (isStackMode && activeStackSvc) {
        updateActiveStackSvc({ envVars: parsed });
      } else {
        setEnvVars(parsed);
      }
      setShowBulkEnv(false);
      toast.success(t('gitApp.envImportSuccess', { count: parsed.length }));
    } else {
      toast.error(t('gitApp.envImportError'));
    }
  };

  const autoDeploySpec = (dir: string) => {
    if (!autoDeploy || !canSetUpHook) return {};
    // In a stack every app watches its own folder.
    return { autoDeployOrigin: autoDeployOrigin.trim(), watchPaths: isStackMode || watchPaths === null ? suggestedPaths(dir) : splitPaths(watchPaths) };
  };

  /** The app is live either way; the reason is in the deploy log. */
  const checkAutoDeploy = (name: string) => {
    if (!autoDeploy || !canSetUpHook) return;
    fetchAppWebhook(server.id, name)
      .then((w) => { if (!w.hook) toast.error(t('deploy.hookFailed', { app: name })); })
      .catch(() => {});
  };

  // body + stageDefs live in the task metadata, so retry and tab-switch resume don't depend on form state.
  const runDeploy = async (body: Record<string, any>, defs: PipelineStage[], sudoPassword?: string) => {
    const taskId = `deploy_${body.appName}_${Date.now()}`;
    setStageDefs(defs);
    setDeployTaskId(taskId);
    const fw = inspectResult?.framework || 'Node.js';
    await runStreamTask({
      id: taskId,
      serverId: server.id,
      serverName: server.name,
      title: `Deploy ${body.repo} → ${body.appName}`,
      category: 'git',
      url: `/api/servers/${server.id}/webapps/deploy?stream=1`,
      isJob: true,
      body: { ...body, sudoPassword },
      metadata: { kind: 'deploy', body, stageDefs: defs, repo: selectedRepo, inspect: inspectResult },
      onDone: () => {
        if (body.autoDeployOrigin) checkAutoDeploy(body.appName);
        onAppCreated?.({
          name: body.appName,
          type: fw,
          domain: body.domain || '',
          ports: String(body.port),
          gitBranch: body.branch,
          path: `/var/www/${body.appName}`,
          modified: t('gitApp.justNow')
        });
      },
      onError: (err: any) => {
        if (err.sudoRequired) setSudoModalOpen(true);
      }
    });
  };

  const retryDeploy = (sudoPassword?: string) => {
    if (isStackMode) {
      const selected = stackServices.filter((s) => s.selected);
      runStackDeploy(selected, sudoPassword);
      return;
    }
    const m = deployTask?.metadata;
    if (m) runDeploy(m.body, m.stageDefs, sudoPassword);
  };

  const runStackDeploy = async (selected: typeof stackServices, sudoPassword?: string) => {
    const toInstall = MARKETPLACE_CATALOG.filter((tool) => missing.includes(tool.id));

    for (let i = 0; i < selected.length; i++) {
      const svc = selected[i];
      setStackServices((prev) =>
        prev.map((s) => (s.id === svc.id ? { ...s, status: 'running' } : s))
      );

      const defs: PipelineStage[] = [
        ...(toInstall.length && i === 0
          ? [{ id: 'deps', label: 'Install Server Software', sub: toInstall.map((tool) => tool.name).join(', '), brand: 'linux', status: 'waiting' as const }]
          : []),
        { id: 'clone', label: 'Clone Git Repository', sub: `${selectedRepo?.full_name} @ ${selectedBranch}`, brand: 'git', status: 'waiting' },
        { id: 'env', label: 'Inject Environment (.env)', sub: `${svc.envVars.filter((e) => e.key).length} variables (0600)`, brand: 'linux', status: 'waiting' },
        { id: 'install', label: 'Install Dependencies', sub: svc.installCmd || '—', brand: svc.installCmd.includes('composer') ? 'composer' : svc.installCmd.includes('pip') ? 'python' : 'npm', status: 'waiting' },
        { id: 'build', label: 'Compile & Build Artifact', sub: svc.buildCmd || '—', brand: svc.framework, status: 'waiting' },
        { id: 'process', label: 'Process Manager & Port', sub: `${svc.detectedEngine === 'docker' ? 'Docker' : 'PM2'} :${svc.internalPort}`, brand: svc.detectedEngine === 'docker' ? 'docker' : 'pm2', status: 'waiting' },
        { id: 'health', label: 'Reverse Proxy & Health Check', sub: svc.customDomain || `http://127.0.0.1:${svc.internalPort}`, brand: 'nginx', status: 'waiting' }
      ];

      const taskId = `deploy_${svc.appName}_${Date.now()}`;
      setStackServices((prev) =>
        prev.map((s) => (s.id === svc.id ? { ...s, taskId, stageDefs: defs } : s))
      );

      let stepFailed = false;
      await runStreamTask({
        id: taskId,
        serverId: server.id,
        serverName: server.name,
        title: `Deploy ${selectedRepo?.full_name} (${svc.rootDir}) → ${svc.appName}`,
        category: 'git',
        url: `/api/servers/${server.id}/webapps/deploy?stream=1`,
        isJob: true,
        body: {
          appName: svc.appName,
          repo: selectedRepo?.full_name,
          branch: selectedBranch,
          rootDir: svc.rootDir,
          installCmd: svc.installCmd,
          buildCmd: svc.buildCmd,
          startCmd: svc.startCmd,
          outputDir: svc.outputDir,
          nodeVersion: nodeFor(svc.detectedEngine, [svc.installCmd, svc.buildCmd, svc.startCmd], svc.nodeVersion, svc.inspectResult),
          port: svc.internalPort,
          domain: exposureMode === 'none' ? '' : svc.customDomain,
          exposure: exposureMode,
          autoSsl: exposureMode === 'public' && !!svc.customDomain && autoSsl,
          ...healthSpec(svc.health ?? DEFAULT_HEALTH),
          ...extrasSpec(svc.extras ?? NO_EXTRAS),
          ...webSpec(svc.web ?? NEW_WEB, exposureMode === 'none' ? '' : svc.customDomain),
          ...(postDeployCmd.trim() ? { postDeployCmd: postDeployCmd.trim() } : {}),
          ...(allowLockfileChanges ? { allowLockfileChanges } : {}),
          ...autoDeploySpec(svc.rootDir),
          tunnelName: tunnelStatus?.tunnelName || tunnelStatus?.tunnelId,
          engine: svc.detectedEngine,
          env: svc.envVars.filter((e) => e.key.trim()),
          composeSidecar: !!svc.inspectResult?.compose_sidecar,
          preScript: toInstall.length && i === 0 ? `echo "@@STAGE deps"\n${generateBatchToolsScript(toInstall, plan.versions)}` : undefined,
          sudoPassword
        },
        metadata: { kind: 'deploy', body: svc, stageDefs: defs, repo: selectedRepo, inspect: svc.inspectResult },
        onDone: () => {
          setStackServices((prev) =>
            prev.map((s) => (s.id === svc.id ? { ...s, status: 'completed' } : s))
          );
          checkAutoDeploy(svc.appName);
          onAppCreated?.({
            name: svc.appName,
            type: svc.framework,
            domain: svc.customDomain || '',
            ports: String(svc.internalPort),
            gitBranch: selectedBranch,
            path: `/var/www/${svc.appName}`,
            modified: t('gitApp.justNow')
          });
        },
        onError: (err: any) => {
          stepFailed = true;
          setStackServices((prev) =>
            prev.map((s) => (s.id === svc.id ? { ...s, status: 'failed' } : s))
          );
          if (err.sudoRequired) setSudoModalOpen(true);
        }
      });

      if (stepFailed && !stackContinueOnError) {
        break;
      }
    }
  };

  const retrySingleStackService = async (serviceId: string) => {
    const svc = stackServices.find((s) => s.id === serviceId);
    if (!svc) return;
    runStackDeploy([svc]);
  };

  const continueRemainingStack = async () => {
    const remaining = stackServices.filter((s) => s.selected && s.status !== 'completed');
    if (remaining.length === 0) {
      toast.info('All services in the stack are already live!');
      return;
    }
    runStackDeploy(remaining);
  };

  const handleStartDeploy = () => {
    if (autoDeploy && canSetUpHook && !autoDeployOrigin.trim()) {
      toast.error(t('deploy.publicUrlRequired'));
      setOverrideBuild(true);
      return;
    }
    if (isStackMode) {
      const selected = stackServices.filter((s) => s.selected);
      if (selected.length === 0) {
        toast.error('Please select at least one package to deploy in the stack.');
        return;
      }
      for (const s of selected) {
        if (!s.appName.trim()) {
          toast.error(`App name is required for package ${s.rootDir}`);
          return;
        }
        if (needsStartCmd(s.detectedEngine, s.startCmd)) {
          toast.error(`${s.appName}: ${t('gitApp.startCmdRequired')}`);
          setOverrideBuild(true); // the field is locked otherwise
          return;
        }
      }
      setStep('deploying');
      runStackDeploy(selected);
      return;
    }
    if (!appName.trim()) {
      toast.error(t('gitApp.nameRequired'));
      return;
    }
    if (needsStartCmd(inspectResult?.detected_engine, startCmd)) {
      toast.error(t('gitApp.startCmdRequired'));
      setOverrideBuild(true); // the field is locked otherwise
      return;
    }
    const fw = inspectResult?.framework || 'Node.js';
    const toInstall = MARKETPLACE_CATALOG.filter((tool) => missing.includes(tool.id)); // catalog order = dependency order (node before pm2)
    const defs: PipelineStage[] = [
      ...(toInstall.length
        ? [{ id: 'deps', label: 'Install Server Software', sub: toInstall.map((tool) => tool.name).join(', '), brand: 'linux', status: 'waiting' as const }]
        : []),
      { id: 'clone', label: 'Clone Git Repository', sub: `${selectedRepo?.full_name} @ ${selectedBranch}`, brand: 'git', status: 'waiting' },
      { id: 'env', label: 'Inject Environment (.env)', sub: `${envVars.filter((e) => e.key).length} variables (0600)`, brand: 'linux', status: 'waiting' },
      { id: 'install', label: 'Install Dependencies', sub: installCmd || '—', brand: installCmd.includes('composer') ? 'composer' : installCmd.includes('pip') ? 'python' : 'npm', status: 'waiting' },
      { id: 'build', label: 'Compile & Build Artifact', sub: buildCmd || '—', brand: fw, status: 'waiting' },
      { id: 'process', label: 'Process Manager & Port', sub: `${inspectResult?.detected_engine === 'docker' ? 'Docker' : 'PM2'} :${internalPort}`, brand: inspectResult?.detected_engine === 'docker' ? 'docker' : 'pm2', status: 'waiting' },
      { id: 'health', label: 'Reverse Proxy & Health Check', sub: customDomain || `http://127.0.0.1:${internalPort}`, brand: 'nginx', status: 'waiting' }
    ];
    const body = {
      appName, repo: selectedRepo?.full_name, branch: selectedBranch, rootDir,
      installCmd, buildCmd, startCmd, outputDir, nodeVersion: appNode, port: internalPort,
      domain: exposureMode === 'none' ? '' : customDomain,
      exposure: exposureMode,
      autoSsl: exposureMode === 'public' && !!customDomain && autoSsl,
      ...healthSpec(health),
      ...extrasSpec(extras),
      ...webSpec(web, exposureMode === 'none' ? '' : customDomain),
      ...(postDeployCmd.trim() ? { postDeployCmd: postDeployCmd.trim() } : {}),
      ...(allowLockfileChanges ? { allowLockfileChanges } : {}),
      ...autoDeploySpec(rootDir),
      tunnelName: tunnelStatus?.tunnelName || tunnelStatus?.tunnelId,
      engine: inspectResult?.detected_engine, env: envVars.filter((e) => e.key.trim()), nodeMajor,
      composeSidecar: !!inspectResult?.compose_sidecar,
      preScript: toInstall.length ? `echo "@@STAGE deps"\n${generateBatchToolsScript(toInstall, plan.versions)}` : undefined
    };
    setStep('deploying');
    runDeploy(body, defs);
  };

  const handleSudoConfirm = async (password: string, remember: boolean) => {
    setSudoModalOpen(false);
    if (remember) await updateServer(server.id, { sudoPassword: password }).catch(() => {});
    retryDeploy(password);
  };

  const handleAskAiPreflight = () => {
    const currentCompat = isStackMode && activeStackSvc ? activeStackSvc.inspectResult?.compatibility : inspectResult?.compatibility;
    const compatExtra = currentCompat && currentCompat.issues.length > 0
      ? `\n\nPre-Flight Compatibility Engine findings:\n` + currentCompat.issues.map((i) => `- [${i.severity.toUpperCase()}] ${i.title}: ${i.message} (Suggested fix: ${i.suggested_fix || 'N/A'})`).join('\n')
      : '';

    const prompt = isStackMode
      ? `Please run a Pre-Flight Architecture Review for the monorepo stack "${selectedRepo?.full_name}" branch "${selectedBranch}".
Selected packages:
${stackServices.filter((s) => s.selected).map((s) => `- ${s.rootDir} -> app: ${s.appName}, port: ${s.internalPort}, framework: ${s.framework}, env vars: ${s.envVars.filter((e) => e.key).length}`).join('\n')}${compatExtra}

Check for potential port collisions, inter-service dependencies, or important environment variables that might be missing before I start deploying on server ${server.name} (${server.host}).`
      : `Please run a Pre-Flight Architecture Review for the app "${appName}" (repo: ${selectedRepo?.full_name}, branch: ${selectedBranch}).
Detected framework: ${activeFramework}, Root Directory: ${rootDir}, Port: ${internalPort}.${compatExtra}
Check whether any port configuration, Docker compose settings, or environment variables need adjusting before deploying on server ${server.name} (${server.host}).`;

    window.dispatchEvent(
      new CustomEvent('7server-copilot-ask', {
        detail: { prompt }
      })
    );
  };

  if (!isOpen) return null;

  const ghAccount = integrations.find((i) => i.provider === 'github');
  const activeFramework = inspectResult?.framework || selectedRepo?.language || 'Node.js';

  return (
    <div className="space-y-5 fade-in">
      {/* ================= TOP WORKSPACE HEADER BAR ================= */}
      <Card className="p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <Button
              variant="outline"
              size="sm"
              onClick={onClose}
              className="gap-1.5 h-8 text-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t('gitApp.backToApps')}</span>
            </Button>

            <div className="h-5 w-[1px] bg-[var(--border)] hidden sm:block" />

            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[var(--muted)] border border-[var(--border)] flex items-center justify-center text-[var(--foreground)]">
                <BrandIcon name="github" className="w-4 h-4" fallback={<FolderGit2 className="w-4 h-4" />} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold tracking-tight text-[var(--foreground)]">
                    {t('gitApp.deployTitle')}
                  </h2>
                  <Badge variant="secondary" className="text-[10px] gap-1 font-mono">
                    <BrandIcon name={server.metrics?.os || 'linux'} className="w-3 h-3" fallback={<Server className="w-3 h-3" />} />
                    <span>{server.name}</span>
                    <span className="opacity-60 sensitive">({server.host})</span>
                  </Badge>
                </div>
                <p className="text-[11px] text-[var(--muted-foreground)]">
                  {t('integrations.subtitle')}
                </p>
              </div>
            </div>
          </div>

          {/* Stepper & Connected Account */}
          <div className="flex items-center gap-3 flex-wrap justify-between lg:justify-end">
            {ghAccount && (
              <button
                type="button"
                onClick={onOpenIntegrations}
                className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--muted)]/60 border border-[var(--border)] hover:border-[var(--primary)]/40 transition text-xs"
                title={t('gitApp.orOAuth')}
              >
                <img src={ghAccount.avatar_url} alt={ghAccount.username} className="w-4 h-4 rounded-full" />
                <span className="font-mono text-[11px] text-[var(--foreground)]">@{ghAccount.username}</span>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              </button>
            )}

            {/* Step Indicator Pills */}
            <div className="flex items-center gap-1.5 bg-[var(--muted)]/50 p-1 rounded-lg border border-[var(--border)] text-xs">
              {[
                { key: 'repo', num: 1, label: t('gitApp.step1') },
                { key: 'config', num: 2, label: t('gitApp.step3') },
                { key: 'deploying', num: 3, label: t('gitApp.step4') }
              ].map((s, idx) => {
                const isCurrent = step === s.key;
                const isPassed =
                  (s.key === 'repo' && step !== 'repo') ||
                  (s.key === 'config' && step === 'deploying');

                return (
                  <React.Fragment key={s.key}>
                    {idx > 0 && <ChevronRight className="w-3 h-3 text-[var(--muted-foreground)] opacity-50" />}
                    <button
                      type="button"
                      disabled={!isPassed && !isCurrent}
                      onClick={() => {
                        if (s.key === 'repo' && step === 'config') setStep('repo');
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] transition ${
                        isCurrent
                          ? 'bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold shadow-xs'
                          : isPassed
                          ? 'text-emerald-500 font-medium hover:bg-[var(--card)] cursor-pointer'
                          : 'text-[var(--muted-foreground)] opacity-60 cursor-default'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${
                          isCurrent
                            ? 'bg-[var(--primary-foreground)] text-[var(--primary)] font-bold'
                            : isPassed
                            ? 'bg-emerald-500/20 text-emerald-400 font-bold'
                            : 'bg-[var(--card)] text-[var(--muted-foreground)] border border-[var(--border)]'
                        }`}
                      >
                        {isPassed ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : s.num}
                      </span>
                      <span>{s.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </Card>

      {/* ================= STEP 1: FULL-WIDTH REPOSITORY EXPLORER ================= */}
      {step === 'repo' && (
        <RepoPicker picker={picker} onSelectRepo={handleSelectRepo} onOpenIntegrations={onOpenIntegrations} />
      )}

      {/* ================= STEP 2: 2-COLUMN CONFIGURATION & ARCHITECTURE STUDIO ================= */}
      {step === 'config' && selectedRepo && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN (8 COLS): CONFIGURATION CARDS */}
          <div className="lg:col-span-8 space-y-4">
            {/* Card 1: Repository, Branch & Root Directory */}
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-3">
                  {selectedRepo.owner?.avatar_url ? (
                    <img
                      src={selectedRepo.owner.avatar_url}
                      alt={selectedRepo.owner.login}
                      className="w-9 h-9 rounded-lg border border-[var(--border)]"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-lg bg-[var(--muted)] border border-[var(--border)] flex items-center justify-center">
                      <BrandIcon name="github" className="w-5 h-5" />
                    </div>
                  )}
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[var(--muted-foreground)] font-semibold">
                      {t('gitApp.selectedRepo')}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold font-mono text-[var(--foreground)]">
                        {selectedRepo.full_name}
                      </span>
                      <Badge variant={selectedRepo.private ? 'secondary' : 'outline'} className="text-[9px]">
                        {selectedRepo.private ? 'Private' : 'Public'}
                      </Badge>
                    </div>
                  </div>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setStep('repo')}
                  className="h-7 text-xs gap-1"
                >
                  <ArrowLeft className="w-3 h-3" />
                  {t('gitApp.changeRepo')}
                </Button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--foreground)] mb-1.5">
                    {t('gitApp.chooseBranch')}
                  </label>
                  {loadingBranches ? (
                    <Skeleton className="h-9 w-full rounded-md" />
                  ) : (
                    <select
                      value={selectedBranch}
                      onChange={(e) => handleBranchChange(e.target.value)}
                      className="w-full h-9 rounded-md border border-[var(--border)] bg-[var(--background)] px-3 text-xs font-mono text-[var(--foreground)] focus:outline-none focus:ring-1 focus:ring-zinc-400"
                    >
                      {branches.map((b) => (
                        <option key={b} value={b}>
                          {b} {b === selectedRepo.default_branch ? t('gitApp.defaultBranchBadge') : ''}
                        </option>
                      ))}
                    </select>
                  )}
                  <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
                    {t('gitApp.branchHint')}
                  </p>
                </div>

                <div className="relative" ref={rootDirContainerRef}>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-[var(--foreground)]">
                      {t('gitApp.rootDir')}
                    </label>
                    {availableDirs.length > 1 && (
                      <span className="text-[10px] text-[var(--primary)] font-mono">
                        {availableDirs.length} {t('gitApp.dirsFound')}
                      </span>
                    )}
                  </div>

                  <div className="relative">
                    <div className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] pointer-events-none">
                      <Folder className="w-3.5 h-3.5" />
                    </div>
                    <Input
                      type="text"
                      value={rootDir}
                      onFocus={() => setShowDirDropdown(true)}
                      onChange={(e) => {
                        setRootDir(e.target.value);
                        setDirSearch(e.target.value);
                        setShowDirDropdown(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleSelectRootDir(rootDir);
                        }
                      }}
                      placeholder="/"
                      className="pl-8 pr-8 h-9 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowDirDropdown(!showDirDropdown)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--muted-foreground)] hover:text-[var(--foreground)] p-0.5"
                    >
                      <ChevronDown className={`w-3.5 h-3.5 transition ${showDirDropdown ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {/* Autocomplete Dropdown Menu */}
                  {showDirDropdown && availableDirs.length > 0 && (
                    <div className="absolute left-0 right-0 mt-1 max-h-52 overflow-y-auto z-30 bg-[var(--card)] border border-[var(--border)] rounded-lg shadow-2xl py-1 text-xs">
                      {availableDirs
                        .filter((d) => !dirSearch.trim() || d.toLowerCase().includes(dirSearch.toLowerCase().trim()))
                        .map((dir) => {
                          const isCurrent = rootDir === dir;
                          return (
                            <button
                              key={dir}
                              type="button"
                              onClick={() => handleSelectRootDir(dir)}
                              className={`w-full px-3 py-1.5 text-left font-mono flex items-center justify-between transition ${
                                isCurrent
                                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                                  : 'text-[var(--foreground)] hover:bg-[var(--muted)]'
                              }`}
                            >
                              <div className="flex items-center gap-2 truncate">
                                <Folder className={`w-3 h-3 shrink-0 ${isCurrent ? 'text-current' : 'text-amber-500'}`} />
                                <span className="truncate">{dir}</span>
                                {dir === '/' && (
                                  <span className={`text-[10px] ${isCurrent ? 'opacity-80' : 'text-[var(--muted-foreground)]'}`}>
                                    (root)
                                  </span>
                                )}
                              </div>
                              {isCurrent && <Check className="w-3 h-3 shrink-0" />}
                            </button>
                          );
                        })}
                      {availableDirs.filter((d) => !dirSearch.trim() || d.toLowerCase().includes(dirSearch.toLowerCase().trim())).length === 0 && (
                        <div className="px-3 py-2 text-[11px] text-[var(--muted-foreground)] italic">
                          {t('gitApp.noMatchingDirs')}
                        </div>
                      )}
                    </div>
                  )}

                  <p className="text-[10px] text-[var(--muted-foreground)] mt-1">
                    {t('gitApp.rootDirHint')}
                  </p>
                </div>
              </div>

              {/* Monorepo Project Roots Quick-Selector / Stack Composer (Full Width & Compact) */}
              {inspectResult?.project_roots && inspectResult.project_roots.filter((r) => r !== '/').length > 0 && (
                <div className="pt-3 border-t border-[var(--border)] space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2">
                      <div className="w-6 h-6 rounded-md bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center shrink-0">
                        <Layers className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <span className="text-xs font-bold text-[var(--foreground)] block">
                          Monorepo Detected
                        </span>
                        <span className="text-[10px] text-[var(--muted-foreground)]">
                          {inspectResult.project_roots.filter((r) => r !== '/').length} packages ditemukan di repositori ini
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 bg-[var(--muted)]/80 p-0.5 rounded-lg border border-[var(--border)] text-xs">
                      <button
                        type="button"
                        onClick={() => setIsStackMode(false)}
                        className={`px-3 py-1 rounded-md transition text-xs ${
                          !isStackMode
                            ? 'bg-[var(--card)] text-[var(--foreground)] shadow-xs font-semibold'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        Single App
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!isStackMode) {
                            initStackMode(inspectResult.project_roots!.filter((r) => r !== '/'));
                          }
                        }}
                        className={`px-3 py-1 rounded-md transition flex items-center gap-1.5 text-xs ${
                          isStackMode
                            ? 'bg-[var(--primary)] text-[var(--primary-foreground)] shadow-xs font-semibold'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        <Zap className="w-3 h-3 fill-current" />
                        <span>Deploy Stack</span>
                      </button>
                    </div>
                  </div>

                  {!isStackMode ? (
                    <div className="bg-[var(--muted)]/30 rounded-xl p-3 border border-[var(--border)]/60">
                      <div className="text-[11px] text-[var(--muted-foreground)] mb-2">
                        Pilih salah satu package untuk di-deploy sebagai Single App:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {inspectResult.project_roots.map((pkgDir) => {
                          const active = rootDir === pkgDir;
                          return (
                            <button
                              key={pkgDir}
                              type="button"
                              onClick={() => handleSelectRootDir(pkgDir)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition flex items-center gap-1.5 ${
                                active
                                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent font-semibold shadow-xs'
                                  : 'bg-[var(--card)] text-[var(--foreground)] border-[var(--border)] hover:border-[var(--primary)]/50'
                              }`}
                            >
                              <Folder className="w-3.5 h-3.5 opacity-75" />
                              <span>{pkgDir}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="bg-[var(--muted)]/20 rounded-xl p-3.5 border border-[var(--border)]/70 space-y-3">
                      <div className="flex items-center justify-between text-xs text-[var(--muted-foreground)] flex-wrap gap-2">
                        <span className="font-medium text-[var(--foreground)] text-[11px]">
                          Packages to include in this deployment stack:
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setStackServices((prev) => prev.map((s) => ({ ...s, selected: true })))}
                            className="text-[11px] text-[var(--primary)] hover:underline font-medium"
                          >
                            Select All
                          </button>
                          <span className="text-[var(--border)]">•</span>
                          <button
                            type="button"
                            onClick={() => setStackServices((prev) => prev.map((s) => ({ ...s, selected: false })))}
                            className="text-[11px] text-[var(--muted-foreground)] hover:underline font-medium"
                          >
                            Deselect All
                          </button>
                        </div>
                      </div>

                      {/* Full width responsive grid - never truncated */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {stackServices.map((svc) => (
                          <div
                            key={svc.id}
                            onClick={() => {
                              setStackServices((prev) =>
                                prev.map((s) => (s.id === svc.id ? { ...s, selected: !s.selected } : s))
                              );
                            }}
                            className={`p-2.5 rounded-lg border text-xs flex items-center justify-between transition cursor-pointer select-none gap-2 ${
                              svc.selected
                                ? 'border-[var(--primary)]/70 bg-[var(--card)] text-[var(--foreground)] shadow-xs'
                                : 'border-[var(--border)] bg-[var(--muted)]/10 text-[var(--muted-foreground)] opacity-50 hover:opacity-80'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <input
                                type="checkbox"
                                checked={svc.selected}
                                readOnly
                                className="rounded accent-[var(--primary)] pointer-events-none"
                              />
                              <BrandIcon name={svc.framework} className="w-4 h-4 shrink-0" />
                              <div className="min-w-0">
                                <div className="font-mono font-semibold text-xs truncate" title={svc.rootDir}>
                                  {svc.rootDir}
                                </div>
                                <div className="text-[10px] text-[var(--muted-foreground)] truncate" title={svc.appName}>
                                  {svc.appName}
                                </div>
                              </div>
                            </div>
                            <Badge variant="secondary" className="text-[10px] font-mono shrink-0 font-semibold">
                              :{svc.internalPort}
                            </Badge>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center gap-2 pt-0.5">
                        <label className="flex items-center gap-2 text-xs text-[var(--muted-foreground)] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={stackContinueOnError}
                            onChange={(e) => setStackContinueOnError(e.target.checked)}
                            className="rounded accent-[var(--primary)]"
                          />
                          <span>{t('gitApp.continueOnError')}</span>
                        </label>
                      </div>

                      {/* Tabs to select active service for the forms below */}
                      {stackServices.filter((s) => s.selected).length > 0 && (
                        <div className="pt-2.5 border-t border-[var(--border)]/60 flex items-center gap-2 overflow-x-auto pb-0.5">
                          <span className="text-[10px] uppercase font-bold tracking-wider text-[var(--muted-foreground)] shrink-0">
                            Configure:
                          </span>
                          {stackServices.filter((s) => s.selected).map((svc) => {
                            const isActive = activeStackServiceId === svc.id;
                            const svcCompat = svc.inspectResult?.compatibility;
                            return (
                              <button
                                key={svc.id}
                                type="button"
                                onClick={() => setActiveStackServiceId(svc.id)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-mono flex items-center gap-2 transition border shrink-0 ${
                                  isActive
                                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent font-semibold shadow-xs'
                                    : 'bg-[var(--card)] text-[var(--foreground)] border-[var(--border)] hover:bg-[var(--muted)]'
                                }`}
                              >
                                <BrandIcon name={svc.framework} className="w-3.5 h-3.5" />
                                <span className="font-semibold">{svc.rootDir}</span>
                                {svcCompat && svcCompat.score === 'incompatible' && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shadow-xs" title="Incompatible base image" />
                                )}
                                {svcCompat && svcCompat.score === 'warning' && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shadow-xs" title="Compatibility warning" />
                                )}
                                {svcCompat && svcCompat.score === 'ok' && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-xs" title="Validated" />
                                )}
                                <span className="text-[10px] opacity-75">(:{svc.internalPort})</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </Card>

            {/* Card 2: Framework Detection & Runtime Presets */}
            {(() => {
              const displayFramework = isStackMode && activeStackSvc ? activeStackSvc.framework : (inspectResult?.framework || '');
              const displayEngine = isStackMode && activeStackSvc ? activeStackSvc.detectedEngine : (inspectResult?.detected_engine || '');
              const displayPreset = isStackMode && activeStackSvc
                ? (activeStackSvc.detectedEngine === 'docker' ? 'docker-compose' : activeStackSvc.buildCmd || activeStackSvc.framework)
                : (inspectResult?.build_preset || '');
              const hasInspection = isStackMode ? Boolean(activeStackSvc) : Boolean(inspectResult);

              return (
                <Card className="p-5 space-y-4">
                  {inspecting ? (
                    <FrameworkInspectSkeleton />
                  ) : (
                    <>
                      {hasInspection && (
                        <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--muted)]/40 metal flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-[var(--card)] border border-[var(--border)] flex items-center justify-center text-[var(--foreground)] shrink-0">
                              <BrandIcon
                                name={displayFramework}
                                className="w-5 h-5"
                                fallback={<Cpu className="w-5 h-5" />}
                              />
                            </div>
                            <div>
                              <div className="text-sm font-bold text-[var(--foreground)] flex items-center gap-2">
                                <span>{t('gitApp.detected', { framework: displayFramework })}</span>
                                {isStackMode && activeStackSvc && (
                                  <Badge variant="outline" className="text-[10px] font-mono border-[var(--border)]">
                                    {activeStackSvc.rootDir}
                                  </Badge>
                                )}
                              </div>
                              <div className="text-xs text-[var(--muted-foreground)]">
                                {t('gitApp.enginePreset')} <span className="font-mono text-[var(--foreground)]">{displayPreset}</span>
                              </div>
                            </div>
                          </div>

                          <Badge variant="secondary" className="text-[10px] uppercase font-mono self-start sm:self-center">
                            {displayEngine}
                          </Badge>
                        </div>
                      )}

                      {/* Pre-Flight Universal Stack Compatibility Section */}
                      {(() => {
                        const activeCompat = isStackMode && activeStackSvc ? activeStackSvc.inspectResult?.compatibility : inspectResult?.compatibility;
                        if (!activeCompat) return null;

                        if (activeCompat.score === 'ok') {
                          return (
                            <div className="p-3.5 rounded-xl border border-emerald-500/25 bg-emerald-500/5 flex items-start justify-between gap-3">
                              <div className="flex items-start gap-2.5">
                                <div className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center shrink-0 mt-0.5">
                                  <CheckCircle2 className="w-4 h-4" />
                                </div>
                                <div>
                                  <div className="text-xs font-semibold text-emerald-400 flex items-center gap-2">
                                    <span>Stack Compatibility: 100% Validated</span>
                                    {activeCompat.runtime?.language && (
                                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-mono font-bold">
                                        {activeCompat.runtime.language.toUpperCase()}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-[var(--muted-foreground)] mt-0.5 leading-relaxed">
                                    {activeCompat.runtime?.provided_version
                                      ? `Base image (${activeCompat.runtime.dockerfile_image || activeCompat.runtime.provided_version}) sesuai dengan dependensi repositori (${activeCompat.runtime.required_version || 'standard'}).`
                                      : 'Runtime dan konfigurasi repositori siap dijalankan di 7Server tanpa konflik versi.'}
                                  </p>
                                </div>
                              </div>
                              <Badge variant="outline" className="text-[10px] text-emerald-400 border-emerald-500/30 font-mono shrink-0">
                                Ready
                              </Badge>
                            </div>
                          );
                        }

                        return (
                          <div
                            className={`p-4 rounded-xl border space-y-3 ${
                              activeCompat.score === 'incompatible'
                                ? 'border-rose-500/30 bg-rose-500/5'
                                : 'border-amber-500/30 bg-amber-500/5'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2.5">
                                <div
                                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                    activeCompat.score === 'incompatible'
                                      ? 'bg-rose-500/10 text-rose-400'
                                      : 'bg-amber-500/10 text-amber-400'
                                  }`}
                                >
                                  {activeCompat.score === 'incompatible' ? (
                                    <AlertCircle className="w-4 h-4" />
                                  ) : (
                                    <AlertTriangle className="w-4 h-4" />
                                  )}
                                </div>
                                <div>
                                  <div
                                    className={`text-xs font-bold ${
                                      activeCompat.score === 'incompatible' ? 'text-rose-400' : 'text-amber-400'
                                    }`}
                                  >
                                    {activeCompat.score === 'incompatible'
                                      ? 'Potensi Inkompatibilitas Terdeteksi'
                                      : 'Catatan Kompatibilitas Pre-Flight'}
                                  </div>
                                  <div className="text-[10px] text-[var(--muted-foreground)]">
                                    {activeCompat.issues.length} catatan terdeteksi sebelum proses deploy
                                  </div>
                                </div>
                              </div>

                              <Badge
                                variant="outline"
                                className={`text-[10px] uppercase font-mono ${
                                  activeCompat.score === 'incompatible'
                                    ? 'border-rose-500/40 text-rose-400 bg-rose-500/10'
                                    : 'border-amber-500/40 text-amber-400 bg-amber-500/10'
                                }`}
                              >
                                {activeCompat.score === 'incompatible' ? 'Version Mismatch' : 'Notice'}
                              </Badge>
                            </div>

                            <div className="space-y-2 pt-1">
                              {activeCompat.issues.map((issue, idx) => (
                                <div
                                  key={idx}
                                  className="p-3 rounded-lg bg-[var(--card)] border border-[var(--border)] space-y-1.5 text-xs shadow-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-[var(--foreground)] flex items-center gap-1.5">
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full ${
                                          issue.severity === 'error'
                                            ? 'bg-rose-500'
                                            : issue.severity === 'warning'
                                            ? 'bg-amber-500'
                                            : 'bg-blue-500'
                                        }`}
                                      />
                                      {serverText(issue.title, `${issue.code}_TITLE`)}
                                    </span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--muted)] text-[var(--muted-foreground)] font-mono">
                                      {issue.category.replace('_', ' ')}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[var(--muted-foreground)] leading-relaxed">
                                    {serverText(issue.message, issue.code, issue.vars)}
                                  </p>
                                  {issue.suggested_fix && (
                                    <div className="mt-1.5 p-2 rounded-md bg-[var(--muted)]/60 border border-[var(--border)] flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-1.5 text-[11px] font-mono text-[var(--foreground)] overflow-x-auto">
                                        <Wrench className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
                                        <span>{serverText(issue.suggested_fix, `${issue.code}_FIX`, issue.vars)}</span>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Preset Quick Switcher */}
                      <div className="space-y-2">
                        <span className="block text-[11px] font-medium text-[var(--muted-foreground)]">
                          {t('gitApp.presetSwitch')}
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {FRAMEWORK_PRESETS.map((p) => {
                            const isSelected = displayFramework.toLowerCase().includes(p.framework.toLowerCase());
                            return (
                              <button
                                key={p.framework}
                                type="button"
                                onClick={() => applyFrameworkPreset(p)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition border flex items-center gap-1.5 ${
                                  isSelected
                                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent shadow-xs'
                                    : 'bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] border-[var(--border)]'
                                }`}
                              >
                                <BrandIcon
                                  name={p.framework}
                                  mono={isSelected}
                                  className="w-3.5 h-3.5"
                                  fallback={<Cpu className="w-3.5 h-3.5" />}
                                />
                                <span>{p.framework}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}
                </Card>
              );
            })()}

            {/* Card 3: Identity, Domain & Build Settings */}
            <Card className="p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-2">
                  <Settings2 className="w-4 h-4 text-[var(--muted-foreground)]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--foreground)]">
                    {t('gitApp.buildSettings')}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setOverrideBuild(!overrideBuild)}
                  className={`text-[11px] font-medium px-2.5 py-0.5 rounded-md transition ${
                    overrideBuild
                      ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                      : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)] border border-[var(--border)]'
                  }`}
                >
                  {overrideBuild ? t('gitApp.customActive') : t('gitApp.modifySettings')}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[var(--foreground)] mb-1">
                    {t('gitApp.appName')}
                  </label>
                  <Input
                    type="text"
                    value={isStackMode && activeStackSvc ? activeStackSvc.appName : appName}
                    onChange={(e) => {
                      const val = e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
                      if (isStackMode) updateActiveStackSvc({ appName: val });
                      else setAppName(val);
                    }}
                    className="h-9 text-xs font-mono"
                    placeholder="e.g. my-app"
                    required
                  />
                  <p className="text-[10px] text-[var(--muted-foreground)] mt-1 flex items-center gap-1">
                    <HardDrive className="w-3 h-3" />
                    <span>{t('gitApp.serverPath')}</span>
                    <span className="font-mono text-[var(--foreground)]">/var/www/{(isStackMode && activeStackSvc ? activeStackSvc.appName : appName) || 'my-app'}</span>
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[var(--foreground)]">
                      {t('gitApp.domain')}
                    </label>
                    <div className="flex items-center gap-1 p-0.5 bg-[var(--muted)]/60 rounded text-[10px]">
                      <button
                        type="button"
                        onClick={() => setExposureMode('public')}
                        className={`px-2 py-0.5 rounded transition ${
                          exposureMode === 'public'
                            ? 'bg-[var(--card)] text-[var(--foreground)] font-semibold shadow-xs'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                        title="Standard Public IP with Nginx & Let's Encrypt SSL"
                      >
                        Public Nginx
                      </button>
                      <button
                        type="button"
                        onClick={() => setExposureMode('tunnel')}
                        className={`px-2 py-0.5 rounded transition flex items-center gap-1 ${
                          exposureMode === 'tunnel'
                            ? 'bg-amber-500/20 text-amber-300 font-semibold shadow-xs'
                            : 'text-[var(--muted-foreground)] hover:text-amber-400'
                        }`}
                        title="Cloudflare Tunnel (for local servers, WSL, or private NAT/Tailscale)"
                      >
                        <Radio className="w-2.5 h-2.5" />
                        CF Tunnel
                      </button>
                      <button
                        type="button"
                        onClick={() => setExposureMode('none')}
                        className={`px-2 py-0.5 rounded transition ${
                          exposureMode === 'none'
                            ? 'bg-[var(--card)] text-[var(--foreground)] font-semibold shadow-xs'
                            : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                        }`}
                        title="Internal port only"
                      >
                        Port Only
                      </button>
                    </div>
                  </div>

                  {exposureMode !== 'none' ? (
                    <>
                      <Input
                        type="text"
                        value={isStackMode && activeStackSvc ? activeStackSvc.customDomain : customDomain}
                        onChange={(e) => {
                          const val = e.target.value.toLowerCase().trim();
                          if (isStackMode) updateActiveStackSvc({ customDomain: val });
                          else setCustomDomain(val);
                        }}
                        className="h-9 text-xs font-mono"
                        placeholder={exposureMode === 'tunnel' ? "e.g. mainwarewolf.supraairways.space" : "e.g. app.domainanda.com"}
                      />

                      {exposureMode === 'public' && (
                        <>
                          <DnsPreFlightBadge
                            domain={isStackMode && activeStackSvc ? activeStackSvc.customDomain : customDomain}
                            serverIp={server.host}
                          />
                        </>
                      )}
                      {activeDomain && (
                        <div className="mt-2">
                          <AliasFields domain={activeDomain} value={activeWeb.aliases} onChange={(aliases) => updateWeb({ aliases })} serverIp={exposureMode === 'public' ? server.host : undefined} />
                        </div>
                      )}
                      {exposureMode === 'public' && (
                        <>
                          <label className="mt-1.5 inline-flex items-center gap-2 text-[11px] text-[var(--foreground)] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={autoSsl}
                              onChange={(e) => setAutoSsl(e.target.checked)}
                              className="rounded border-[var(--border)]"
                            />
                            <span>{t('deploy.autoSslLabel')}</span>
                          </label>
                          <p className="text-[10px] text-[var(--muted-foreground)] mt-1 flex items-center gap-1.5">
                            <BrandIcon name="nginx" className="w-3 h-3" />
                            <span>{t('gitApp.domainHint')}</span>
                          </p>
                        </>
                      )}

                      {exposureMode === 'tunnel' && (
                        <div className="mt-1.5 p-2 rounded bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-300 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold flex items-center gap-1">
                              <Radio className="w-3 h-3 text-amber-400" />
                              Tunnel: {tunnelStatus?.tunnelName || tunnelStatus?.tunnelId || 'Auto-detecting...'}
                            </span>
                            {tunnelStatus?.active ? (
                              <Badge variant="success" className="text-[9px] py-0">● Active</Badge>
                            ) : (
                              <Badge variant="secondary" className="text-[9px] py-0">Checking...</Badge>
                            )}
                          </div>
                          <p className="text-[10px] text-amber-200/70 leading-relaxed">
                            Automatically appends route to <code>config.yml</code> and executes <code>cloudflared tunnel route dns</code> without exposing firewall ports.
                          </p>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="text-[11px] text-[var(--muted-foreground)] italic py-1">
                      No public domain. Served internally on port <code>{isStackMode && activeStackSvc ? activeStackSvc.internalPort : internalPort}</code>.
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--border)]/60">
                <div>
                  <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] mb-1">
                    <BrandIcon name="npm" className="w-3 h-3" />
                    <span>{t('gitApp.installCmd')}</span>
                  </label>
                  <Input
                    type="text"
                    value={isStackMode && activeStackSvc ? activeStackSvc.installCmd : installCmd}
                    onChange={(e) => {
                      if (isStackMode) updateActiveStackSvc({ installCmd: e.target.value });
                      else setInstallCmd(e.target.value);
                    }}
                    disabled={!overrideBuild}
                    className="h-8 text-xs font-mono disabled:opacity-75"
                    placeholder="e.g. npm ci"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] mb-1">
                    <Layers className="w-3 h-3" />
                    <span>{t('gitApp.buildCmd')}</span>
                  </label>
                  <Input
                    type="text"
                    value={isStackMode && activeStackSvc ? activeStackSvc.buildCmd : buildCmd}
                    onChange={(e) => {
                      if (isStackMode) updateActiveStackSvc({ buildCmd: e.target.value });
                      else setBuildCmd(e.target.value);
                    }}
                    disabled={!overrideBuild}
                    className="h-8 text-xs font-mono disabled:opacity-75"
                    placeholder="e.g. npm run build"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] mb-1">
                    <BrandIcon name="pm2" className="w-3 h-3" />
                    <span>{t('gitApp.startCmd')}</span>
                  </label>
                  <Input
                    type="text"
                    value={isStackMode && activeStackSvc ? activeStackSvc.startCmd : startCmd}
                    onChange={(e) => {
                      if (isStackMode) updateActiveStackSvc({ startCmd: e.target.value });
                      else setStartCmd(e.target.value);
                    }}
                    disabled={!overrideBuild}
                    className="h-8 text-xs font-mono disabled:opacity-75"
                    placeholder="e.g. npm start"
                  />
                </div>

                {(activeStackSvc
                  ? usesNode(activeStackSvc.detectedEngine, [activeStackSvc.installCmd, activeStackSvc.buildCmd, activeStackSvc.startCmd])
                  : usesNode(inspectResult?.detected_engine, [installCmd, buildCmd, startCmd])) && (
                  <NodeVersionField
                    value={(activeStackSvc ? activeStackSvc.nodeVersion : nodeVersion) ?? suggestNodeVersion((activeStackSvc ? activeStackSvc.inspectResult : inspectResult)?.node_request, serverNode)}
                    onChange={(v) => {
                      if (activeStackSvc) updateActiveStackSvc({ nodeVersion: v });
                      else setNodeVersion(v);
                    }}
                    serverVersion={serverNode}
                    range={(activeStackSvc ? activeStackSvc.inspectResult : inspectResult)?.node_request?.range}
                    className="h-8 text-xs font-mono"
                  />
                )}

                {!isContainer((activeStackSvc ? activeStackSvc.detectedEngine : inspectResult?.detected_engine) ?? '') && !(activeStackSvc ? activeStackSvc.startCmd : startCmd).trim() && (
                  <div>
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)] mb-1">
                      <Folder className="w-3 h-3" />
                      <span>{t('appSettings.outputDir')}</span>
                    </label>
                    <Input
                      type="text"
                      value={activeStackSvc ? activeStackSvc.outputDir ?? '' : outputDir}
                      onChange={(e) => {
                        if (isStackMode) updateActiveStackSvc({ outputDir: e.target.value });
                        else setOutputDir(e.target.value);
                      }}
                      className="h-8 text-xs font-mono"
                      placeholder="dist"
                    />
                    <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">{t('appSettings.outputDirHint')}</p>
                  </div>
                )}

                {/\b(npm|pnpm|yarn|bun)\b/.test(activeStackSvc ? activeStackSvc.installCmd : installCmd) && (
                  <label className="sm:col-span-2 flex items-start gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowLockfileChanges}
                      onChange={(e) => setAllowLockfileChanges(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      {t('deploy.allowLockfileChanges')}
                      <span className="block text-[11px] text-[var(--muted-foreground)]">{t('deploy.allowLockfileChangesHint')}</span>
                    </span>
                  </label>
                )}

                {canSetUpHook && (
                  <div className="sm:col-span-2 space-y-2">
                    <label className="flex items-start gap-2 text-xs cursor-pointer">
                      <input type="checkbox" checked={autoDeploy} onChange={(e) => setAutoDeploy(e.target.checked)} className="mt-0.5" />
                      <span>
                        {t('deploy.wizardAutoDeploy')}
                        <span className="block text-[11px] text-[var(--muted-foreground)]">{t('deploy.wizardAutoDeployHint')}</span>
                      </span>
                    </label>
                    {autoDeploy && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pl-5">
                        <div>
                          <label htmlFor="wizard-origin" className="block text-[11px] text-[var(--muted-foreground)] mb-1">{t('deploy.publicUrl')}</label>
                          <Input id="wizard-origin" type="url" value={autoDeployOrigin} onChange={(e) => setAutoDeployOrigin(e.target.value)} placeholder="https://panel.example.com" className="h-8 text-xs font-mono" />
                          <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">{t('deploy.publicUrlHint')}</p>
                        </div>
                        {isStackMode ? (
                          <p className="text-[11px] text-[var(--muted-foreground)] sm:pt-5">{t('deploy.watchPathsStack')}</p>
                        ) : (
                          <div>
                            <label htmlFor="wizard-paths" className="block text-[11px] text-[var(--muted-foreground)] mb-1">{t('deploy.watchPaths')}</label>
                            <Input id="wizard-paths" type="text" value={watchPaths ?? suggestedPaths(rootDir).join(', ')} onChange={(e) => setWatchPaths(e.target.value)} placeholder="backend, packages/shared" className="h-8 text-xs font-mono" />
                            <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">{t('deploy.watchPathsHint')}</p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {canSkipHealthCheck && (
                  <label className="sm:col-span-2 flex items-start gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeHealth.worker}
                      onChange={(e) => updateHealth({ worker: e.target.checked })}
                      className="mt-0.5"
                    />
                    <span>
                      {t('deploy.noHealthCheck')}
                      <span className="block text-[11px] text-[var(--muted-foreground)]">{t('deploy.noHealthCheckHint')}</span>
                    </span>
                  </label>
                )}
                {!(canSkipHealthCheck && activeHealth.worker) && (
                  <>
                    <div>
                      <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                        {t('deploy.healthCheckPath')}
                      </label>
                      <Input
                        type="text"
                        value={activeHealth.path}
                        onChange={(e) => updateHealth({ path: e.target.value })}
                        placeholder="/ or /api/health"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                        {t('deploy.healthCheckStatus')}
                      </label>
                      <Input
                        type="text"
                        value={activeHealth.status}
                        onChange={(e) => updateHealth({ status: e.target.value })}
                        placeholder={['', '/'].includes(activeHealth.path.trim()) ? '2xx,3xx,4xx' : '2xx,3xx'}
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                        {t('deploy.startupTimeout')}
                      </label>
                      <Input
                        type="number"
                        min={10}
                        max={900}
                        value={activeHealth.timeout}
                        onChange={(e) => updateHealth({ timeout: e.target.value })}
                        placeholder="60"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-[11px] text-[var(--muted-foreground)] mb-1">
                    {t('deploy.postDeployCmd')}
                  </label>
                  <Input
                    type="text"
                    value={postDeployCmd}
                    onChange={(e) => setPostDeployCmd(e.target.value)}
                    className="h-8 text-xs font-mono"
                  />
                  <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">{t(isContainer(activeEngine ?? '') ? 'processes.postDeployHintContainer' : 'processes.postDeployHint')}</p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--muted-foreground)]">
                      <Globe className="w-3 h-3" />
                      <span>{t('gitApp.internalPort')}</span>
                    </label>
                    {(usedPorts.includes(isStackMode && activeStackSvc ? activeStackSvc.internalPort : internalPort) || (isStackMode && activeStackSvc ? activeStackSvc.internalPort : internalPort) === 80 || (isStackMode && activeStackSvc ? activeStackSvc.internalPort : internalPort) === 443) ? (
                      <button
                        type="button"
                        onClick={() => {
                          const p = freePort(isStackMode && activeStackSvc ? activeStackSvc.internalPort : internalPort, usedPorts);
                          if (isStackMode) updateActiveStackSvc({ internalPort: p });
                          else setInternalPort(p);
                        }}
                        className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 transition cursor-pointer"
                      >
                        Busy → Use :{freePort(isStackMode && activeStackSvc ? activeStackSvc.internalPort : internalPort, usedPorts)}
                      </button>
                    ) : (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                        Port Free
                      </span>
                    )}
                  </div>
                  <Input
                    type="number"
                    value={isStackMode && activeStackSvc ? activeStackSvc.internalPort : internalPort}
                    onChange={(e) => {
                      const p = parseInt(e.target.value, 10) || 3000;
                      if (isStackMode) updateActiveStackSvc({ internalPort: p });
                      else setInternalPort(p);
                    }}
                    disabled={!overrideBuild}
                    className="h-8 text-xs font-mono disabled:opacity-75"
                    placeholder="3000"
                  />
                </div>

                <ProcessFields
                  value={activeExtras}
                  onChange={updateExtras}
                  suggested={(activeStackSvc ? activeStackSvc.inspectResult : inspectResult)?.suggested_processes}
                  container={isContainer(activeEngine ?? '')}
                />
                {activeEngine === 'docker' && (
                  <div>
                    <label htmlFor="wizard-service" className="block text-[11px] text-[var(--muted-foreground)] mb-1">{t('processes.composeService')}</label>
                    <Input id="wizard-service" type="text" value={activeExtras.composeService} onChange={(e) => updateExtras({ composeService: e.target.value })} placeholder="web" className="h-8 text-xs font-mono" />
                    <p className="mt-1 text-[11px] text-[var(--muted-foreground)]">{t('processes.composeServiceHint')}</p>
                  </div>
                )}
                {((exposureMode !== 'none' && activeDomain) || !canSkipHealthCheck) && (
                  <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-[var(--border)]/60 pt-3">
                    <p className="sm:col-span-2 text-xs text-[var(--foreground)]">{t('domains.nginx')}</p>
                    <NginxFields value={activeWeb} onChange={updateWeb} proxied={canSkipHealthCheck} />
                  </div>
                )}
              </div>
            </Card>

            {/* Card 4: Environment Variables (.env) */}
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
                <div className="flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-emerald-500" />
                  <span className="text-xs font-bold uppercase tracking-wider text-[var(--foreground)]">
                    {t('gitApp.envVars')}
                  </span>
                  <Badge variant="outline" className="text-[10px] font-mono">
                    .env (0600)
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkEnv(!showBulkEnv)}
                    className="text-[11px] text-[var(--primary)] hover:underline font-medium"
                  >
                    {showBulkEnv ? t('gitApp.rowView') : t('gitApp.pasteEnv')}
                  </button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAddEnv}
                    className="h-7 px-2 text-[11px] gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{t('gitApp.addEnv')}</span>
                  </Button>
                </div>
              </div>

              {showBulkEnv ? (
                <div className="space-y-2.5">
                  <textarea
                    rows={5}
                    value={bulkEnvText}
                    onChange={(e) => setBulkEnvText(e.target.value)}
                    placeholder="NODE_ENV=production&#10;PORT=3000&#10;DATABASE_URL=postgres://..."
                    className="w-full text-xs font-mono p-3 rounded-lg border border-[var(--border)] bg-[var(--background)] focus:outline-none"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleParseBulkEnv}
                    className="h-7 text-xs"
                  >
                    {t('gitApp.applyEnv')}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {currentEnvVars.map((env, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <Input
                        type="text"
                        placeholder="KEY"
                        value={env.key}
                        onChange={(e) => handleEnvChange(idx, 'key', e.target.value)}
                        className="h-8 text-xs font-mono flex-1 uppercase"
                      />
                      <span className="text-xs text-[var(--muted-foreground)] font-mono">=</span>
                      {/* A text input would drop the line breaks of a private key */}
                      <textarea
                        rows={Math.min(env.value.split('\n').length, 5)}
                        placeholder="VALUE"
                        value={env.value}
                        onChange={(e) => handleEnvChange(idx, 'value', e.target.value)}
                        className="min-h-8 px-3 py-1.5 text-xs font-mono flex-1 min-w-0 resize-none rounded-md border border-[var(--border)] bg-[var(--background)] focus:outline-none"
                      />
                      {currentEnvVars.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveEnv(idx)}
                          className="text-red-500 hover:text-red-600 p-1.5 rounded-md hover:bg-red-500/10 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* RIGHT COLUMN (4 COLS): STICKY DEPLOYMENT BLUEPRINT SUMMARY */}
          <div className="lg:col-span-4 lg:sticky lg:top-4 space-y-4">
            <Card className="p-5 space-y-4">
              <div className="border-b border-[var(--border)] pb-3">
                <h3 className="text-sm font-bold text-[var(--foreground)] flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[var(--primary)]" />
                  <span>{t('gitApp.blueprintTitle')}</span>
                </h3>
                <p className="text-[11px] text-[var(--muted-foreground)] mt-0.5 leading-relaxed">
                  {t('gitApp.blueprintSub')}
                </p>
              </div>

              {/* Blueprint Stack Rows */}
              <div className="space-y-2.5 text-xs">
                {isStackMode ? (
                  <div className="space-y-2.5">
                    <div className="p-2.5 rounded-lg bg-[var(--muted)]/40 border border-[var(--border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[var(--muted-foreground)]">
                        <BrandIcon name="github" className="w-3.5 h-3.5 text-[var(--foreground)]" />
                        <span>{t('gitApp.bpSource')}</span>
                      </div>
                      <span className="font-mono font-semibold text-[var(--foreground)] truncate max-w-[160px]">
                        {selectedRepo.name} ({selectedBranch})
                      </span>
                    </div>

                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)] pt-1 flex items-center justify-between">
                      <span>Stack Services ({stackServices.filter((s) => s.selected).length}):</span>
                    </div>

                    <div className="space-y-2">
                      {stackServices.filter((s) => s.selected).map((svc) => (
                        <div key={svc.id} className="p-2.5 rounded-lg border border-[var(--border)] bg-[var(--muted)]/40 text-xs space-y-1">
                          <div className="flex items-center justify-between font-mono font-bold text-[var(--foreground)]">
                            <div className="flex items-center gap-1.5 truncate">
                              <BrandIcon name={svc.framework} className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{svc.appName}</span>
                            </div>
                            <Badge variant="outline" className="text-[10px] shrink-0">:{svc.internalPort}</Badge>
                          </div>
                          <div className="text-[10px] text-[var(--muted-foreground)] flex items-center gap-2 flex-wrap">
                            <span>{svc.rootDir}</span>
                            <span>•</span>
                            <span>{svc.detectedEngine === 'docker' ? 'Docker' : 'PM2'}</span>
                            <span>•</span>
                            <span>{svc.envVars.filter((e) => e.key).length} env vars</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="p-2.5 rounded-lg bg-[var(--muted)]/40 border border-[var(--border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[var(--muted-foreground)]">
                        <BrandIcon name="github" className="w-3.5 h-3.5 text-[var(--foreground)]" />
                        <span>{t('gitApp.bpSource')}</span>
                      </div>
                      <span className="font-mono font-semibold text-[var(--foreground)] truncate max-w-[160px]">
                        {selectedRepo.name} ({selectedBranch})
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[var(--muted)]/40 border border-[var(--border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[var(--muted-foreground)]">
                        <BrandIcon
                          name={activeFramework}
                          className="w-3.5 h-3.5"
                          fallback={<Cpu className="w-3.5 h-3.5 text-[var(--foreground)]" />}
                        />
                        <span>{t('gitApp.bpRuntime')}</span>
                      </div>
                      <span className="font-mono font-semibold text-[var(--foreground)]">
                        {activeFramework}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[var(--muted)]/40 border border-[var(--border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[var(--muted-foreground)]">
                        <BrandIcon
                          name={inspectResult?.detected_engine === 'docker' ? 'docker' : 'pm2'}
                          className="w-3.5 h-3.5"
                          fallback={<Server className="w-3.5 h-3.5" />}
                        />
                        <span>{t('gitApp.bpProcess')}</span>
                      </div>
                      <span className="font-mono text-[var(--foreground)]">
                        {inspectResult?.detected_engine === 'docker' ? 'Docker' : 'PM2'} (:{internalPort})
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[var(--muted)]/40 border border-[var(--border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[var(--muted-foreground)]">
                        <BrandIcon name="nginx" className="w-3.5 h-3.5" />
                        <span>{t('gitApp.bpProxy')}</span>
                      </div>
                      <span className="font-mono text-[var(--foreground)] truncate max-w-[150px] sensitive">
                        {customDomain || `${server.host}:${internalPort}`}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg bg-[var(--muted)]/40 border border-[var(--border)] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[var(--muted-foreground)]">
                        <Lock className="w-3.5 h-3.5 text-emerald-500" />
                        <span>{t('gitApp.bpEnv')}</span>
                      </div>
                      <span className="font-mono text-[var(--foreground)]">
                        {t('gitApp.bpEnvCount', { count: envVars.filter((e) => e.key).length })}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Stack Compatibility Status in Blueprint */}
              {(() => {
                const currentCompat = isStackMode && activeStackSvc ? activeStackSvc.inspectResult?.compatibility : inspectResult?.compatibility;
                if (!currentCompat) return null;
                const isErr = currentCompat.score === 'incompatible';
                const isWarn = currentCompat.score === 'warning';
                return (
                  <div
                    className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                      isErr
                        ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                        : isWarn
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                        : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {isErr ? (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      ) : isWarn ? (
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="font-semibold text-[11px]">Stack Compatibility</span>
                    </div>
                    <span className="font-mono text-[10px] uppercase font-bold">
                      {isErr ? 'Mismatch' : isWarn ? `${currentCompat.issues.length} Notes` : 'Validated'}
                    </span>
                  </div>
                );
              })()}

              {/* Server software the deploy needs */}
              <div className="p-3 rounded-lg border border-[var(--border)] bg-[var(--muted)]/30 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--foreground)]">
                  <span>{t('gitApp.requirements')}</span>
                  <button type="button" onClick={scanSoftware} className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]" aria-label={t('gitApp.recheck')}>
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingSoftware ? 'animate-spin' : ''}`} />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {required.map((id) => {
                    const ok = installedIds?.has(id) && !missing.includes(id);
                    return (
                      <span
                        key={id}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-mono ${
                          !installedIds
                            ? 'border-[var(--border)] text-[var(--muted-foreground)]'
                            : ok
                            ? 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                            : 'border-amber-500/40 text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {installedIds && (ok ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />)}
                        {id}
                        {id === 'node' && plan.nodeTooOld && ` ${installedIds?.get('node')} → ${nodeMajor}`}
                      </span>
                    );
                  })}
                </div>
                {missing.length > 0 && (
                  <p className="text-[10px] text-amber-600 dark:text-amber-400">{t('gitApp.reqMissing', { count: missing.length })}</p>
                )}
              </div>

              {/* Safe Preview Notice */}
              <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-400 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{t('gitApp.previewModeNotice')}</span>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleAskAiPreflight}
                  className="w-full text-xs gap-1.5 h-8 text-[var(--muted-foreground)] hover:text-amber-500 hover:bg-amber-500/10 transition border border-dashed border-[var(--border)] hover:border-amber-500/30"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>{t('gitApp.aiPreflight')}</span>
                </Button>

                <Button
                  size="lg"
                  variant="default"
                  onClick={handleStartDeploy}
                  disabled={inspecting || checkingSoftware}
                  className="w-full text-xs font-semibold gap-2 h-10"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>
                    {isStackMode
                      ? `Deploy Stack (${stackServices.filter((s) => s.selected).length} Services)`
                      : (missing.length ? t('gitApp.installAndDeploy', { count: missing.length }) : t('gitApp.startDeploy'))}
                  </span>
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setStep('repo')}
                  className="w-full text-xs gap-1.5 h-8"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{t('gitApp.changeRepo')}</span>
                </Button>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* ================= STEP 3: FULL-WIDTH MISSION CONTROL LIVE DEPLOYMENT ================= */}
      {step === 'deploying' && (
        <DeployProgress
          task={isStackMode ? undefined : deployTask}
          stageDefs={stageDefs}
          server={server}
          framework={activeFramework}
          repoName={selectedRepo?.full_name}
          branch={selectedBranch}
          appName={appName}
          port={internalPort}
          domain={customDomain}
          services={
            isStackMode
              ? stackServices
                  .filter((s) => s.selected)
                  .map((s) => ({
                    id: s.id,
                    appName: s.appName,
                    rootDir: s.rootDir,
                    framework: s.framework,
                    port: s.internalPort,
                    domain: s.customDomain,
                    task: tasks.find((tk) => tk.id === s.taskId),
                    stageDefs: s.stageDefs || [],
                    status: s.status
                  }))
              : undefined
          }
          onBackToConfig={() => setStep('config')}
          onRetry={() => (isStackMode ? handleStartDeploy() : retryDeploy())}
          onRetryService={isStackMode ? (svcId) => retrySingleStackService(svcId) : undefined}
          onContinueStack={isStackMode ? continueRemainingStack : undefined}
          onDone={() => {
            onAppCreated?.({
              name: appName,
              type: inspectResult?.framework || 'Node.js',
              domain: exposureMode === 'none' ? '' : customDomain || '',
              ports: String(internalPort),
              gitBranch: selectedBranch,
              path: `/var/www/${appName}`,
              modified: t('gitApp.justNow')
            });
            onClose();
          }}
        />
      )}
      <SudoPasswordModal
        isOpen={sudoModalOpen}
        onClose={() => setSudoModalOpen(false)}
        onConfirm={handleSudoConfirm}
        serverName={server.name}
        username={server.username}
        hasExistingPassword={server.hasSudoPassword}
        reason={t('gitApp.sudoReason')}
      />
    </div>
  );
}
