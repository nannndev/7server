// Decides when a deploy may start: one at a time per app, and a few at a time per server.

/** Builds are heavy; more than this at once can exhaust a small server. */
export const MAX_DEPLOYS_PER_SERVER = 2;

/** The deploy never ran because a newer push to the same app took its place. */
export class DeploySkipped extends Error {
  constructor(reason = 'a newer push to this app replaced it') {
    super(`Skipped: ${reason}`);
  }
}

interface Job {
  serverId: string;
  appName: string;
  replaceable: boolean;
  start: () => void;
  skip: () => void;
}

export interface DeployTurn {
  serverId: string;
  appName: string;
  /** Push deploys: only the newest waiting one per app is worth running. */
  replaceable?: boolean;
  signal?: AbortSignal;
  /** Called with the reason when the deploy can't start right away. */
  onWait?: (reason: string) => void;
}

const waiting: Job[] = [];
const running = new Set<Job>();

const sameApp = (a: Job) => (b: Job) => a.serverId === b.serverId && a.appName === b.appName;
const blockedBy = (job: Job): string | null => {
  const active = [...running];
  if (active.some(sameApp(job))) return `Another deploy of ${job.appName} is running. This one starts when it finishes.`;
  if (active.filter((r) => r.serverId === job.serverId).length >= MAX_DEPLOYS_PER_SERVER) {
    return `${MAX_DEPLOYS_PER_SERVER} deploys are already running on this server. This one starts when one of them finishes.`;
  }
  return null;
};

function startWaiting() {
  for (const job of [...waiting]) {
    if (blockedBy(job)) continue;
    waiting.splice(waiting.indexOf(job), 1);
    running.add(job);
    job.start();
  }
}

/** Resolves when the deploy may start. The caller must call the returned function when it is done. */
export function waitForDeployTurn(turn: DeployTurn): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const cancel = () => {
      const i = waiting.indexOf(job);
      if (i < 0) return;
      waiting.splice(i, 1);
      reject(new Error('Cancelled while waiting for another deploy'));
    };
    const settle = () => turn.signal?.removeEventListener('abort', cancel);
    const job: Job = {
      serverId: turn.serverId,
      appName: turn.appName,
      replaceable: turn.replaceable === true,
      start: () => {
        settle();
        resolve(() => {
          if (running.delete(job)) startWaiting();
        });
      },
      skip: () => {
        settle();
        reject(new DeploySkipped());
      }
    };
    if (turn.signal?.aborted) return reject(new Error('Cancelled while waiting for another deploy'));
    if (job.replaceable) {
      for (const old of waiting.filter((w) => w.replaceable && sameApp(job)(w))) {
        waiting.splice(waiting.indexOf(old), 1);
        old.skip();
      }
    }
    turn.signal?.addEventListener('abort', cancel, { once: true });
    waiting.push(job);
    startWaiting();
    if (waiting.includes(job)) turn.onWait?.(blockedBy(job)!);
  });
}
