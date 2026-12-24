import { Router, Request, Response } from 'express';
import { fetchListeningPorts, fetchNginxSites, fetchWebApps } from '../deployments/service.js';
import { fetchPm2AndSupervisor, fetchRunningProcesses, fetchServices, managePm2Process, manageProcess, manageService, manageSupervisorProcess } from './service.js';
import { getServerById } from '../servers/store.js';
import { manageDockerContainer } from '../docker/service.js';
import { can, need } from '../../http/auth.js';
import { isServerAllowed, withServer } from '../../http/handlers.js';
import {
  buildPointDomainScript,
  buildRemoveScript,
  buildRestartScript,
  canRestart,
  changedEnvKeys,
  describeChanges,
  envNeeds,
  movePort,
  parseDeploySpec,
  parseDotenv,
  runtimeDefaults,
  workDirOf
} from '../deployments/deploy.js';
import { hasAlertChannel } from '../monitoring/monitor.js';
import {
  DEPLOY_NOTIFY,
  commitStatusOn,
  deleteDeployConfig,
  getDeployConfig,
  listDeployConfigs,
  getDeployLog,
  getDeployRecord,
  listDeployHistory,
  publicDeployConfig,
  withRecordedConfig,
  saveDeployConfig,
  updateDeployMeta,
  type SavedDeployConfig
} from '../deployments/store.js';
import { githubConnected, publicOrigin, removeAppHook, setupAutoDeploy, syncHook } from '../deployments/autoDeploy.js';
import { listDeliveries } from '../deployments/deliveries.js';
import { handleDeployWebhook, runStreamTrackedDeploy } from '../deployments/runner.js';
import { streamJob } from '../../infra/jobs.js';
import { getDeployJob, listDeployJobs } from '../deployments/jobs.js';
import { runScript } from '../software/routes.js';
import { executeCommand } from '../../infra/ssh.js';
import { sq } from '../../databases/shell.js';
import { auditDetail } from '../../http/audit.js';
import { HttpError, badRequest, conflict, notFound } from '../../http/errors.js';

export const deployWebhookRoutes = Router();

deployWebhookRoutes.post('/webhooks/deploy/:serverId/:appName', (req: Request, res: Response) => {
  const serverId = String(req.params.serverId || '');
  const appName = String(req.params.appName || '');
  const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});
  const sig = typeof req.headers['x-hub-signature-256'] === 'string' ? req.headers['x-hub-signature-256'] : undefined;
  const token = (typeof req.headers['x-gitlab-token'] === 'string'
    ? req.headers['x-gitlab-token']
    : typeof req.query.token === 'string'
    ? req.query.token
    : typeof req.body?.token === 'string'
    ? req.body.token
    : undefined);
  const event = req.get('x-github-event') || req.get('x-gitlab-event');
  const result = handleDeployWebhook(serverId, appName, rawBody, req.body, sig, token, event);
  res.status(result.status).json(result.payload);
});

export const processesRoutes = Router();

// Middleware helper to check server scope for legacy routes
const checkServerScope = (req: Request, res: Response) => {
  const serverId = req.params.id as string;
  if (req.user && !isServerAllowed(req.user.servers, serverId)) {
    res.status(403).json({ success: false, error: 'Forbidden: Akses ke server ini dibatasi untuk akun Anda' });
    return false;
  }
  return true;
};

processesRoutes.get('/servers/:id/processes', async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const target = getServerById(req.params.id as string, true);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Server not found' });
  }
  const processes = await fetchRunningProcesses(target);
  res.json({ success: true, data: processes });
});

processesRoutes.post('/servers/:id/processes/kill', need('service.control'), async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const { pid, action } = req.body;
  if (!pid) return res.status(400).json({ success: false, error: 'PID is required' });

  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });

  const result = await manageProcess(target, pid, action || 'kill');
  res.json({ success: true, data: result });
});

processesRoutes.get('/servers/:id/services', async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const target = getServerById(req.params.id as string, true);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Server not found' });
  }
  const data = await fetchServices(target);
  res.json({ success: true, data });
});

processesRoutes.post('/servers/:id/services/control', need('service.control'), async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const { serviceName, action } = req.body;
  if (!serviceName || !action) {
    return res.status(400).json({ success: false, error: 'serviceName and action are required' });
  }

  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });

  const result = await manageService(target, serviceName, action);
  res.json({ success: true, data: result });
});

processesRoutes.get('/servers/:id/webapps', async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const target = getServerById(req.params.id as string, true);
  if (!target) {
    return res.status(404).json({ success: false, error: 'Server not found' });
  }
  const apps = await fetchWebApps(target);
  res.json({ success: true, data: apps });
});

const autoDeployNote = async (serverId: string, appName: string, origin: string) => {
  try {
    const { hook, warning } = await setupAutoDeploy(serverId, appName, origin);
    return `Auto-deploy is on: ${hook.repo} calls ${hook.url}${warning ? `\nWarning: ${warning}` : ''}`;
  } catch (err: any) {
    return `Warning: the app is live, but auto-deploy was not set up. ${err.message}`;
  }
};

// Clone/update a GitHub repo into /var/www/<app>, build, run under PM2/Docker and put Nginx in front.
processesRoutes.post('/servers/:id/webapps/deploy', need('service.control'), withServer((t, req, res) => {
  const spec = parseDeploySpec(req.body);
  if (spec.engine === 'native_python' && !spec.startCmd) throw badRequest('A Python app needs a start command');
  // Optional install script for missing software (from the install catalog), run in the same task so sudo is asked once.
  const preScript = typeof req.body?.preScript === 'string' ? req.body.preScript : undefined;
  // Set up here and not by the browser afterwards: the deploy also goes on when the tab is closed.
  const origin = req.body?.autoDeployOrigin ? publicOrigin(req.body.autoDeployOrigin) : '';
  if (origin && !can(req, 'server.manage')) throw new HttpError(403, 'Setting up the webhook on GitHub needs the permission to manage servers');
  return runStreamTrackedDeploy(t, req, res, spec, {
    trigger: 'manual',
    triggeredBy: req.user?.username,
    preScript,
    ...(origin ? { afterSuccess: () => autoDeployNote(t.id, spec.appName, origin) } : {})
  });
}));

// Running and recently ended deploys on every server the user may see, whoever or whatever started them.
processesRoutes.get('/deploys', (req: Request, res: Response) => {
  res.json({ success: true, data: listDeployJobs((serverId) => isServerAllowed(req.user?.servers, serverId)) });
});

const deployJob = (serverId: string, req: Request) => {
  const job = getDeployJob(serverId, String(req.params.jobId || ''));
  if (!job) throw notFound('This deploy is no longer running. Its result is in the deploy history.');
  return job;
};

// ?after=<offset>: continue where an interrupted stream stopped.
processesRoutes.get('/servers/:id/deploys/:jobId/log', withServer(async (t, req, res) => {
  streamJob(deployJob(t.id, req), res, Math.max(0, Number(req.query.after) || 0));
}));

processesRoutes.post('/servers/:id/deploys/:jobId/cancel', need('service.control'), withServer(async (t, req) =>
  ({ cancelled: deployJob(t.id, req).cancel(req.user?.username) })
));

processesRoutes.get('/servers/:id/webapps/configs', withServer(async (t, req) => {
  const configs = listDeployConfigs(t.id);
  if (can(req, 'service.control')) return configs;
  // Same rule as /webapps/:appName/env: variable names are fine to show, values are secrets.
  return configs.map((c) => ({ ...c, spec: { ...c.spec, env: c.spec.env.map((e) => ({ key: e.key, value: '' })) } }));
}));

processesRoutes.get('/servers/:id/webapps/:appName/history', withServer(async (t, req) =>
  listDeployHistory(t.id, String(req.params.appName || ''))
));

processesRoutes.get('/servers/:id/webapps/:appName/history/:recordId/log', withServer(async (t, req, res) => {
  const log = getDeployLog(t.id, String(req.params.appName || ''), String(req.params.recordId || ''));
  if (log === null) throw notFound('There is no log for this deploy');
  res.type('text/plain').send(log);
}));

processesRoutes.get('/servers/:id/webapps/:appName/webhook', need('service.control'), withServer(async (t, req) => {
  const cfg = getDeployConfig(t.id, String(req.params.appName || ''));
  if (!cfg) throw notFound('Deploy configuration not found for this app');
  return {
    autoDeploy: cfg.autoDeploy,
    webhookSecret: cfg.webhookSecret,
    allowLockfileChanges: cfg.spec.allowLockfileChanges === true,
    repo: cfg.spec.repo,
    rootDir: cfg.spec.rootDir,
    watchPaths: cfg.spec.watchPaths ?? [],
    githubConnected: githubConnected(),
    hook: cfg.githubHook ? { repo: cfg.githubHook.repo, url: cfg.githubHook.url } : null,
    deliveries: listDeliveries(t.id, cfg.appName),
    notify: cfg.notify ?? 'failures',
    hasAlertChannel: hasAlertChannel(),
    commitStatus: commitStatusOn(cfg)
  };
}));

// Creates or updates the webhook on GitHub and turns auto-deploy on.
processesRoutes.post('/servers/:id/webapps/:appName/auto-deploy', need('server.manage'), withServer(async (t, req, res) => {
  const { hook, warning } = await setupAutoDeploy(t.id, String(req.params.appName || ''), req.body?.origin);
  auditDetail(res, `webhook on ${hook.repo}: ${hook.url}`);
  return { hook: { repo: hook.repo, url: hook.url }, warning };
}));

processesRoutes.patch('/servers/:id/webapps/:appName/config', need('service.control'), withServer(async (t, req, res) => {
  const appName = String(req.params.appName || '');
  const existing = getDeployConfig(t.id, appName);
  if (!existing) throw notFound('Deploy configuration not found for this app');
  const { autoDeploy, regenerateWebhook, specPatch, notify, commitStatus } = req.body || {};
  if (notify !== undefined && !DEPLOY_NOTIFY.includes(notify)) throw badRequest(`notify must be one of ${DEPLOY_NOTIFY.join(', ')}`);
  const patch = {
    ...(typeof autoDeploy === 'boolean' ? { autoDeploy } : {}),
    ...(typeof commitStatus === 'boolean' ? { commitStatus } : {}),
    notify,
    regenerateWebhook: regenerateWebhook === true
  };
  if (specPatch && typeof specPatch === 'object') {
    const merged = movePort(existing.spec, parseDeploySpec({ ...existing.spec, ...specPatch, appName }));
    if (merged.engine === 'native_python' && !merged.startCmd) throw badRequest('A Python app needs a start command');
    saveDeployConfig(t.id, merged, patch);
  } else {
    updateDeployMeta(t.id, appName, patch);
  }
  const updated = getDeployConfig(t.id, appName)!;
  const warning = await syncHook(existing, updated);
  auditDetail(res, [
    describeChanges(existing.spec, updated.spec),
    existing.autoDeploy !== updated.autoDeploy ? `autoDeploy: ${updated.autoDeploy ? 'on' : 'off'}` : '',
    existing.notify !== updated.notify ? `notify: ${updated.notify}` : '',
    existing.commitStatus !== updated.commitStatus ? `commitStatus: ${updated.commitStatus ? 'on' : 'off'}` : '',
    regenerateWebhook === true ? 'new webhook secret' : '',
    warning ?? ''
  ].filter(Boolean).join('; ') || 'nothing changed');
  return { ...publicDeployConfig(updated), hasWebhookSecret: !!updated.webhookSecret, ...(warning ? { warning } : {}) };
}));

processesRoutes.post('/servers/:id/webapps/:appName/redeploy', need('service.control'), withServer((t, req, res) => {
  const appName = String(req.params.appName || '');
  const cfg = getDeployConfig(t.id, appName);
  if (!cfg) throw notFound('No saved deploy config found for this app. Deploy it via the wizard once first.');
  // From the history: the record knows its commit and the settings it ran with.
  const rec = req.body?.historyId ? getDeployRecord(t.id, appName, String(req.body.historyId)) : null;
  if (req.body?.historyId && !rec?.commit) throw notFound('This deploy is no longer in the history');
  const restoreConfig = req.body?.restoreConfig === true;
  if (restoreConfig && !rec) throw badRequest('restoreConfig needs a historyId');
  const commitSha = rec?.commit ?? (typeof req.body?.commitSha === 'string' && req.body.commitSha.trim() ? req.body.commitSha.trim() : undefined);
  const otherBranch = typeof req.body?.branch === 'string' && req.body.branch.trim() ? { branch: req.body.branch.trim() } : {};
  const spec = parseDeploySpec({ ...(restoreConfig ? withRecordedConfig(cfg.spec, rec!) : cfg.spec), ...otherBranch, ...(commitSha ? { commitSha } : {}) });
  return runStreamTrackedDeploy(t, req, res, spec, {
    trigger: commitSha ? 'rollback' : 'redeploy',
    triggeredBy: req.user?.username,
    persistSpec: restoreConfig ? 'on-success' : !commitSha,
    // Settings saved while it waited for another deploy count, and must not be overwritten by older ones.
    ...(commitSha ? {} : {
      currentSpec: () => {
        const now = getDeployConfig(t.id, appName);
        if (!now) throw new Error('The app was removed while this deploy was waiting');
        return parseDeploySpec({ ...now.spec, ...otherBranch });
      }
    }),
    pauseAutoDeploy: !!commitSha && req.body?.pauseAutoDeploy === true
  });
}));

/** The app's folder on the server. Another root folder only counts once it is deployed. */
const liveWorkDir = (appName: string, cfg: SavedDeployConfig | null) =>
  workDirOf({ appName, rootDir: (cfg?.deployedSpec ?? cfg?.spec)?.rootDir ?? '/' });

const safeAppName = (raw: string) => {
  const name = raw.trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)) throw badRequest('Invalid app name');
  return name;
};

processesRoutes.get('/servers/:id/webapps/:appName/logs', withServer(async (t, req) => {
  const appName = safeAppName(String(req.params.appName || ''));
  const lines = Math.min(300, Math.max(20, Number(req.query.lines) || 120));
  const workDir = liveWorkDir(appName, getDeployConfig(t.id, appName));
  const cmd = `
    if command -v docker >/dev/null 2>&1 && (docker ps -a --format '{{.Names}}' | grep -qE "^7server-${appName}|^${appName}" || [ -f ${sq(workDir)}/docker-compose.yml ] || [ -f ${sq(workDir)}/compose.yml ]); then
      if [ -f ${sq(workDir)}/docker-compose.yml ] || [ -f ${sq(workDir)}/compose.yml ]; then
        cd ${sq(workDir)} && docker compose -p ${sq('7server-' + appName)} logs --tail ${lines} --no-color 2>&1 || docker compose logs --tail ${lines} --no-color 2>&1
      else
        docker logs --tail ${lines} ${sq('7server-' + appName)} 2>&1
      fi
    elif command -v pm2 >/dev/null 2>&1; then
      pm2 logs ${sq(appName)} --lines ${lines} --nostream --raw 2>&1 || true
    else
      echo "No Docker or PM2 logs found for ${appName}"
    fi
  `;
  const r = await executeCommand(t, cmd);
  return { logs: r.stdout || r.stderr || '' };
}));

processesRoutes.get('/servers/:id/webapps/:appName/env', need('service.control'), withServer(async (t, req) => {
  const appName = safeAppName(String(req.params.appName || ''));
  const workDir = liveWorkDir(appName, getDeployConfig(t.id, appName));
  const r = await executeCommand(t, `cat ${sq(workDir + '/.env')} 2>/dev/null || true`);
  return { content: r.stdout || '', path: `${workDir}/.env` };
}));

processesRoutes.put('/servers/:id/webapps/:appName/env', need('service.control'), withServer(async (t, req, res) => {
  const appName = safeAppName(String(req.params.appName || ''));
  const content: string = typeof req.body?.content === 'string' ? req.body.content : '';
  const cfg = getDeployConfig(t.id, appName);
  const workDir = liveWorkDir(appName, cfg);
  const parsed = parseDotenv(content); // rejects an unclosed quote before anything is written
  const b64 = Buffer.from(content.replace(/\r\n/g, '\n'), 'utf8').toString('base64');
  const r = await executeCommand(t, `printf '%s' ${sq(b64)} | base64 -d > ${sq(workDir + '/.env')} && chmod 644 ${sq(workDir + '/.env')} && { cat ${sq(workDir + '/.env.example')} 2>/dev/null || true; }`);
  if (r.code !== 0) throw new Error(`.env could not be written: ${(r.stderr || r.stdout).trim() || `exit code ${r.code}`}`);
  if (!cfg) return { saved: true, path: `${workDir}/.env`, needs: null };

  // The file also holds what a deploy adds by itself. As settings, those would stay behind when the port or the example changes.
  const own = new Set(cfg.spec.env.map((e) => e.key));
  const added = new Set([...exampleEnv(r.stdout), ...runtimeDefaults(cfg.deployedSpec ?? cfg.spec)].map((e) => `${e.key}=${e.value}`));
  const env = parsed.filter((e) => own.has(e.key) || !added.has(`${e.key}=${e.value}`));
  const saved = saveDeployConfig(t.id, { ...cfg.spec, env });
  auditDetail(res, describeChanges(cfg.spec, saved.spec) || 'no variables changed');
  const live = saved.deployedSpec;
  const diff = changedEnvKeys((live ?? cfg.spec).env, env);
  const needs = envNeeds(live ?? saved.spec, [...diff.added, ...diff.changed, ...diff.removed]);
  // Read on every request: live from here on.
  if (live && !needs) updateDeployMeta(t.id, appName, { deployedSpec: { ...live, env } });
  return { saved: true, path: `${workDir}/.env`, needs };
}));

/** An example nobody can read adds no variables; the deploy skips it too. */
function exampleEnv(text: string) {
  try {
    return parseDotenv(text);
  } catch {
    return [];
  }
}

// Makes a saved .env live without fetching or building anything.
processesRoutes.post('/servers/:id/webapps/:appName/restart', need('service.control'), withServer((t, req, res) => {
  const appName = safeAppName(String(req.params.appName || ''));
  const cfg = getDeployConfig(t.id, appName);
  if (!cfg) throw notFound('No saved deploy config found for this app');
  const live = cfg.deployedSpec ?? cfg.spec;
  if (!canRestart(live)) throw badRequest('This app has no process of its own to restart. Redeploy it instead.');
  if (listDeployJobs((id) => id === t.id).some((j) => j.appName === appName && !j.finished)) {
    throw conflict('A deploy of this app is running. Restart it when that is finished.');
  }
  return runScript(t, req, res, buildRestartScript(live), (live.startupTimeout || 60) * 1000 + 5 * 60 * 1000, () => {
    const now = getDeployConfig(t.id, appName);
    if (now?.deployedSpec) updateDeployMeta(t.id, appName, { deployedSpec: { ...now.deployedSpec, env: cfg.spec.env } });
  });
}));

// Delete an app folder plus the PM2/Docker/Nginx/SSL setup that points at it.
processesRoutes.post('/servers/:id/webapps/remove', need('service.control'), withServer((t, req, res) => {
  const name = String(req.body?.name || '');
  // Only once the app is really gone: a failed removal keeps its redeploy button and webhook.
  return runScript(t, req, res, buildRemoveScript(name), undefined, () => {
    const cfg = getDeployConfig(t.id, name);
    deleteDeployConfig(t.id, name);
    return removeAppHook(cfg);
  });
}));

// Point an existing webapp to a public domain via Nginx + optional Let's Encrypt SSL
processesRoutes.post('/servers/:id/webapps/point-domain', need('service.control'), withServer((t, req, res) => {
  const appName = String(req.body?.appName || '');
  const port = req.body?.port ? Number(req.body.port) : undefined;
  const enableSsl = req.body?.enableSsl !== false;
  const domain = String(req.body?.domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const cfg = getDeployConfig(t.id, appName);
  // Not the saved settings: a new port or folder that is not deployed yet would point the domain at nothing.
  const live = cfg && (cfg.deployedSpec ?? cfg.spec);
  const spec = live && parseDeploySpec({
    ...live, domain, exposure: 'public', autoSsl: enableSsl,
    // The port of a deployed app is known to work; the one in the request is only what was found listening.
    port: cfg.lastDeployAt ? live.port : port ?? live.port
  });
  const script = buildPointDomainScript({ appName, domain, port, enableSsl, spec: spec || undefined });
  // Saved once it works, so a redeploy keeps the domain. Read again: the settings may have changed meanwhile.
  return runScript(t, req, res, script, undefined, () => {
    const now = getDeployConfig(t.id, appName);
    if (!now || !spec) return;
    const pointed = { domain: spec.domain, exposure: spec.exposure, autoSsl: spec.autoSsl };
    const aliases = now.spec.aliases?.filter((a) => a.domain !== spec.domain);
    saveDeployConfig(t.id, { ...now.spec, ...pointed, aliases, ...(now.lastDeployAt ? {} : { port: spec.port }) }, now.deployedSpec ? { deployedSpec: { ...now.deployedSpec, ...pointed, aliases: spec.aliases } } : {});
  });
}));

processesRoutes.post('/servers/:id/docker/control', need('service.control'), async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const { containerId, action } = req.body;
  if (!containerId || !action) {
    return res.status(400).json({ success: false, error: 'containerId and action are required' });
  }

  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });

  const result = await manageDockerContainer(target, containerId, action);
  res.json({ success: true, data: result });
});

processesRoutes.get('/servers/:id/pm2', async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });
  const data = await fetchPm2AndSupervisor(target);
  res.json({ success: true, data });
});

processesRoutes.post('/servers/:id/pm2/control', need('service.control'), async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const { target: procTarget, action } = req.body;
  if (procTarget === undefined || !action) {
    return res.status(400).json({ success: false, error: 'target and action are required' });
  }
  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });
  const result = await managePm2Process(target, procTarget, action);
  res.json({ success: true, data: result });
});

processesRoutes.post('/servers/:id/supervisor/control', need('service.control'), async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const { target: procTarget, action } = req.body;
  if (!procTarget || !action) {
    return res.status(400).json({ success: false, error: 'target and action are required' });
  }
  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });
  const result = await manageSupervisorProcess(target, procTarget, action);
  res.json({ success: true, data: result });
});

processesRoutes.get('/servers/:id/nginx', async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });
  const data = await fetchNginxSites(target);
  res.json({ success: true, data });
});

processesRoutes.get('/servers/:id/ports', async (req: Request, res: Response) => {
  if (!checkServerScope(req, res)) return;
  const target = getServerById(req.params.id as string, true);
  if (!target) return res.status(404).json({ success: false, error: 'Server not found' });
  const data = await fetchListeningPorts(target);
  res.json({ success: true, data });
});
