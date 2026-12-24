import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { ServerCredentials } from '../servers/types.js';
import { getServerById } from '../servers/store.js';
import { executeSoftwareScript } from '../software/service.js';
import { getActiveIntegration, getDecryptedAccessToken } from '../git/store.js';
import { buildDeployScript, gitAuth } from './deploy.js';
import type { DeploySpec } from './types.js';
import { DeploySkipped, waitForDeployTurn } from './queue.js';
import { streamJob } from '../../infra/jobs.js';
import { recordDelivery, recordRejected } from './deliveries.js';
import { skipReason } from './pushFilter.js';
import { diskFullHint } from './disk.js';
import { stageClock } from './stages.js';
import { lastStage, notifyDeploy, reportCommit } from './report.js';
import { startDeployJob, type DeployJob } from './jobs.js';
import {
  createDeployRecord,
  extractCommitFromOutput,
  extractCommitMessage,
  finishDeployRecord,
  getDeployConfig,
  saveDeployConfig,
  startDeployRecord,
  updateDeployMeta,
  type DeployHistoryRecord,
  type SavedDeployConfig
} from './store.js';

export interface TrackedDeployOpts {
  trigger: DeployHistoryRecord['trigger'];
  triggeredBy?: string;
  preScript?: string;
  sudoPassword?: string;
  /** "on-success": the settings only become the app's settings once they are live. */
  persistSpec?: boolean | 'on-success';
  /** Rollback: turn auto-deploy off so the next push doesn't undo it. Turned on again if the deploy fails. */
  pauseAutoDeploy?: boolean;
  /** Reads the spec again when the deploy's turn comes, so settings changed while it waited are used. */
  currentSpec?: () => DeploySpec;
  /** Runs once the deploy succeeded. What it returns is added to the log; it cannot fail the deploy. */
  afterSuccess?: () => Promise<string>;
}

/** Starts a deploy that runs to its end on its own. Follow, or cancel, it through the returned job. */
export function startTrackedDeploy(server: ServerCredentials, spec: DeploySpec, opts: TrackedDeployOpts) {
  const pause = !!opts.pauseAutoDeploy && !!getDeployConfig(server.id, spec.appName)?.autoDeploy;
  if (pause) updateDeployMeta(server.id, spec.appName, { autoDeploy: false });
  const rec = createDeployRecord({
    serverId: server.id,
    appName: spec.appName,
    branch: spec.branch,
    commit: spec.commitSha,
    trigger: opts.trigger,
    triggeredBy: opts.triggeredBy
  });
  return startDeployJob(rec, server.name, async (job) => {
    let live = false;
    try {
      const result = await queueDeploy(server, spec, opts, rec, job);
      live = result.ok;
      return result;
    } finally {
      if (pause && !live) updateDeployMeta(server.id, spec.appName, { autoDeploy: true });
    }
  });
}

export const executeTrackedDeploy = (server: ServerCredentials, spec: DeploySpec, opts: TrackedDeployOpts) =>
  startTrackedDeploy(server, spec, opts).result;

/** Waits for its turn (one deploy per app at a time), then runs the deploy. The history shows both states. */
async function queueDeploy(server: ServerCredentials, spec: DeploySpec, opts: TrackedDeployOpts, rec: DeployHistoryRecord, job: DeployJob) {
  let release: () => void;
  try {
    release = await waitForDeployTurn({
      serverId: server.id,
      appName: spec.appName,
      replaceable: opts.trigger === 'webhook',
      signal: job.signal,
      onWait: (reason) => job.append(`${reason}\n`)
    });
  } catch (err: any) {
    finishDeployRecord(rec.id, { status: err instanceof DeploySkipped ? 'skipped' : 'failed', log: `${job.text}\n${err.message}` });
    throw err;
  }
  try {
    startDeployRecord(rec.id);
    return await runDeploy(server, spec, opts, rec, job);
  } finally {
    release();
  }
}

async function runDeploy(server: ServerCredentials, queuedSpec: DeploySpec, opts: TrackedDeployOpts, rec: DeployHistoryRecord, job: DeployJob) {
  let accLog = '';
  const stages = stageClock();
  let spec = queuedSpec;
  let token: string | undefined;
  let pending: Promise<unknown> = Promise.resolve();
  /** Alert and commit status of a finished deploy. */
  const report = async (ok: boolean, log: string, commit: string | undefined, needsPassword = false) => {
    // Someone is there to cancel, or to enter the password the deploy asks for: no news for the channels.
    const attended = job.signal.aborted || (needsPassword && opts.trigger !== 'webhook');
    const done = { ...rec, commit };
    if (!attended) notifyDeploy(server.name, done, { ok, log, secrets: [...spec.env.map((e) => e.value), opts.sudoPassword, token, token && gitAuth(token)] });
    await pending; // or it could arrive last and stay
    const stage = lastStage(log);
    const [state, text] = ok ? (['success', 'Deployed'] as const) : job.signal.aborted ? (['error', 'Cancelled'] as const) : (['failure', stage ? `Failed: ${stage}` : 'Failed'] as const);
    const warning = await reportCommit(done, spec.repo, state, text);
    if (warning) job.append(`\n${warning}\n`);
  };
  try {
    if (opts.currentSpec) spec = opts.currentSpec();
    if (opts.persistSpec !== false && opts.persistSpec !== 'on-success') saveDeployConfig(server.id, spec);

    const integration = getActiveIntegration('github');
    token = integration ? getDecryptedAccessToken(integration) : undefined;
    pending = reportCommit({ ...rec, commit: spec.commitSha }, spec.repo, 'pending', 'Deploying');
    const pre = opts.preScript ? `${opts.preScript}\n` : '';
    const script = pre + buildDeployScript(spec, token);

    const result = await executeSoftwareScript(
      server,
      script,
      opts.sudoPassword,
      (chunk) => {
        accLog += chunk;
        if (accLog.length > 20_000) accLog = accLog.slice(-15_000);
        stages.read(chunk);
        job.append(chunk);
      },
      30 * 60 * 1000,
      job.signal
    );
    // After the last line, so it is also what an alert shows.
    const hint = result.ok ? undefined : diskFullHint(job.text);
    if (hint) job.append(`\n${hint}\n`);
    const fullLog = (result.output || accLog) + (hint ? `\n${hint}` : '');
    const commit = extractCommitFromOutput(fullLog) || spec.commitSha;
    const status = result.ok ? 'success' : 'failed';
    finishDeployRecord(rec.id, { status, commit, message: extractCommitMessage(job.text), log: job.text, stages: stages.end(), ...(result.ok ? { spec } : {}) });
    if (result.ok && opts.persistSpec === 'on-success') saveDeployConfig(server.id, spec);
    updateDeployMeta(server.id, spec.appName, {
      lastDeployAt: new Date().toISOString(),
      lastCommit: commit,
      lastStatus: status,
      ...(result.ok ? { deployedSpec: spec } : {})
    });
    if (result.ok && opts.afterSuccess) {
      job.append(`\n${await opts.afterSuccess().catch((err: any) => `Warning: ${err?.message || err}`)}\n`);
    }
    await report(result.ok, fullLog, commit, result.sudoRequired);
    return result;
  } catch (err: any) {
    if (err instanceof DeploySkipped) {
      finishDeployRecord(rec.id, { status: 'skipped', log: err.message });
      throw err;
    }
    const errLog = `${accLog}\n${err?.message || 'Deploy failed'}`;
    finishDeployRecord(rec.id, {
      status: 'failed', commit: extractCommitFromOutput(job.text), message: extractCommitMessage(job.text),
      log: `${job.text}\n${err?.message || 'Deploy failed'}`, stages: stages.end()
    });
    updateDeployMeta(server.id, spec.appName, {
      lastDeployAt: new Date().toISOString(),
      lastStatus: 'failed'
    });
    await report(false, errLog, extractCommitFromOutput(accLog) || spec.commitSha);
    throw err;
  }
}

/** Starts a deploy for a request. With ?stream=1 the response follows its log; leaving doesn't stop the deploy. */
export async function runStreamTrackedDeploy(
  server: ServerCredentials,
  req: Request,
  res: Response,
  spec: DeploySpec,
  opts: Omit<TrackedDeployOpts, 'sudoPassword'>
) {
  const isStream = req.query.stream === '1' || req.headers.accept?.includes('text/event-stream');
  const sudoPassword = req.body?.sudoPassword ? String(req.body.sudoPassword) : undefined;
  const { job, result } = startTrackedDeploy(server, spec, { ...opts, sudoPassword });
  if (!isStream) return result;
  streamJob(job, res);
}

export function verifyWebhookSignature(
  secret: string,
  rawBody: Buffer | string,
  signatureHeader?: string,
  tokenHeaderOrQuery?: string
): boolean {
  if (!secret) return false;

  // 1. GitHub HMAC-SHA256: x-hub-signature-256: sha256=...
  if (signatureHeader && signatureHeader.startsWith('sha256=')) {
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(signatureHeader);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  // 2. GitLab token (x-gitlab-token) or query / payload token (?token=...)
  const tokenCandidate = tokenHeaderOrQuery || (!signatureHeader?.startsWith('sha256=') ? signatureHeader : undefined);
  if (tokenCandidate) {
    const a = Buffer.from(tokenCandidate);
    const b = Buffer.from(secret);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  return false;
}

/** Handles a webhook call and notes it, with the reason when nothing is deployed, for the app's list of deliveries. */
export function handleDeployWebhook(
  serverId: string,
  appName: string,
  rawBody: Buffer | string,
  body: any,
  signatureHeader?: string,
  gitlabTokenOrQueryToken?: string,
  event?: string
): { status: number; payload: any } {
  const cfg = getDeployConfig(serverId, appName);
  if (!cfg) return { status: 404, payload: { error: 'Deploy configuration not found' } };

  if (!verifyWebhookSignature(cfg.webhookSecret, rawBody, signatureHeader, gitlabTokenOrQueryToken)) {
    recordRejected(serverId, appName, 'The secret does not match');
    return { status: 401, payload: { error: 'Invalid webhook signature' } };
  }

  const result = answerWebhook(cfg, body, event);
  recordDelivery(serverId, appName, result.status === 202 ? 'deploy' : 'ignored', result.payload.reason ?? result.payload.error, body, event);
  return result;
}

function answerWebhook(cfg: SavedDeployConfig, body: any, event?: string): { status: number; payload: any } {
  const { serverId, appName } = cfg;
  if (event === 'ping') return { status: 200, payload: { ignored: true, reason: 'Test call from GitHub: the webhook works' } };
  // GitHub sends "push", GitLab "Push Hook". A call without an event header is a manual trigger (e.g. curl with ?token=).
  if (event && !/^push( hook)?$/i.test(event)) {
    return { status: 200, payload: { ignored: true, reason: `Event "${event}" does not trigger a deploy` } };
  }
  if (body?.deleted === true || /^0+$/.test(String(body?.after ?? ''))) {
    return { status: 200, payload: { ignored: true, reason: 'Branch was deleted' } };
  }

  if (!cfg.autoDeploy) {
    return { status: 200, payload: { ignored: true, reason: 'Auto-deploy is disabled for this app' } };
  }

  const expectedRef = `refs/heads/${cfg.spec.branch}`;
  const ref = String(body?.ref || '');
  if ((ref || event) && ref !== expectedRef) {
    return { status: 200, payload: { ignored: true, reason: `Push was to ${ref || 'an unknown ref'}, watching ${expectedRef}` } };
  }

  const skip = skipReason(body, cfg.spec.watchPaths);
  if (skip) return { status: 200, payload: { ignored: true, reason: skip } };

  const server = getServerById(serverId, true);
  if (!server) return { status: 404, payload: { error: 'Server not found' } };

  const commitSha = typeof body?.after === 'string' && /^[0-9a-fA-F]{7,40}$/.test(body.after) ? body.after : undefined;
  const sender = body?.pusher?.name || body?.sender?.login || 'github-webhook';

  // Run in background so GitHub webhook responds within timeout
  executeTrackedDeploy(
    server,
    { ...cfg.spec, ...(commitSha ? { commitSha } : {}) },
    {
      trigger: 'webhook',
      triggeredBy: String(sender),
      persistSpec: false,
      currentSpec: () => {
        const now = getDeployConfig(serverId, appName);
        if (!now) throw new Error('The app was removed while this deploy was waiting');
        // Turned off, or paused by a rollback, since the push arrived.
        if (!now.autoDeploy) throw new DeploySkipped('auto-deploy was turned off while this push was waiting');
        // Its branch was switched while waiting: the pushed commit no longer applies.
        return { ...now.spec, ...(commitSha && now.spec.branch === cfg.spec.branch ? { commitSha } : {}) };
      }
    }
  ).catch((err) => {
    if (err instanceof DeploySkipped) return;
    console.warn('[deploy-webhook] %s/%s failed: %s', serverId, appName, err?.message);
  });

  return { status: 202, payload: { accepted: true, appName, branch: cfg.spec.branch } };
}
