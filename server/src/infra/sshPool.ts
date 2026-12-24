// Keeps SSH connections open for a short while, so commands to the same server share one login.
//
// A connection is shared by up to MAX_CHANNELS commands. It is not used for new commands once it is MAX_AGE_MS
// old, because a login sees the groups the user had when it started (usermod -aG docker), and it is closed when
// it has been unused for `idleMs`.
import crypto from 'crypto';
import type { Client } from 'ssh2';
import type { ServerCredentials } from '../modules/servers/types.js';

/**
 * Half of OpenSSH's default MaxSessions (10): sshd frees the place of a finished command a moment later, so two
 * rounds of commands right after each other count together.
 */
const MAX_CHANNELS = 5;
const MAX_AGE_MS = 5 * 60_000;
/** After this long without use, ask the server whether the connection still works (reboot, laptop asleep). */
const CHECK_AFTER_MS = 10_000;
const CHECK_TIMEOUT_MS = 5_000;

interface Entry {
  serverId: string;
  key: string;
  conn: Promise<Client>;
  busy: number;
  max: number;
  born: number;
  used: number;
  idle?: NodeJS.Timeout;
}

type Open<T> = (conn: Client, cb: (err: Error | undefined, channel: T) => void) => void;
/** Call once the channel is done. `retire`: no new commands on this connection. */
export type Release = (retire?: boolean) => void;

const keyOf = (s: ServerCredentials) => crypto.createHash('sha256')
  .update(JSON.stringify([s.id, s.host, s.port, s.username, s.authType, s.password, s.privateKey, s.passphrase])).digest('hex');

/** The server refused the channel or the connection was gone, so the command did not start and can be sent again. */
const neverStarted = (err: Error) => err.message === 'Not connected' || err.message.startsWith('(SSH) Channel open failure');

/** Any answer will do, also "no": the request undoes a port forward that never existed. */
const answers = (conn: Client) => new Promise<boolean>((resolve) => {
  const timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
  const done = (ok: boolean) => { clearTimeout(timer); resolve(ok); };
  try { conn.unforwardIn('127.0.0.1', 0, (err?: Error | null) => done(!/no response/i.test(err?.message ?? ''))); } catch { done(false); }
});

export function createSshPool(connect: (s: ServerCredentials) => Promise<Client>, idleMs: number, maxAgeMs = MAX_AGE_MS, checkAfterMs = CHECK_AFTER_MS) {
  /** Connections that take new commands. A retired one is no longer here, and closes when its last command is done. */
  const entries = new Set<Entry>();

  const end = (e: Entry) => { clearTimeout(e.idle); e.conn.then((c) => c.end(), () => {}); };
  const retire = (e: Entry) => { if (entries.delete(e) && !e.busy) end(e); };

  function release(e: Entry, dropIt = false) {
    e.busy--;
    e.used = Date.now();
    if (dropIt || !idleMs) entries.delete(e);
    if (e.busy) return;
    if (!entries.has(e)) return end(e);
    e.idle = setTimeout(() => retire(e), idleMs);
    e.idle.unref();
  }

  function take(s: ServerCredentials, not: Entry[]): { e: Entry; isNew: boolean } {
    const key = keyOf(s);
    for (const e of entries) {
      if (e.key !== key || not.includes(e)) continue;
      if (Date.now() - e.born > maxAgeMs) { retire(e); continue; }
      if (e.busy >= e.max) continue;
      clearTimeout(e.idle);
      e.busy++;
      return { e, isNew: false };
    }
    const now = Date.now();
    const e: Entry = { serverId: s.id, key, conn: connect(s), busy: 1, max: idleMs ? MAX_CHANNELS : 1, born: now, used: now };
    entries.add(e);
    e.conn.then((c) => { e.used = Date.now(); c.on('close', () => { clearTimeout(e.idle); entries.delete(e); }); }, () => entries.delete(e));
    return { e, isNew: true };
  }

  async function acquire(s: ServerCredentials, not: Entry[]): Promise<{ e: Entry; conn: Client; isNew: boolean }> {
    for (;;) {
      const { e, isNew } = take(s, not);
      let conn: Client;
      try { conn = await e.conn; } catch (err) { release(e, true); throw err; }
      if (isNew || Date.now() - e.used < checkAfterMs || await answers(conn)) return { e, conn, isNew };
      release(e, true);
    }
  }

  /**
   * Opens a channel on a shared connection and hands it to `onOpen` right away, so that none of its events are missed.
   * Rejects when it can't be opened.
   */
  async function open<T>(s: ServerCredentials, start: Open<T>, timeoutMs: number, onOpen: (channel: T, release: Release) => void, refused: Entry[] = []): Promise<void> {
    const { e, conn, isNew } = await acquire(s, refused);
    let released = false;
    const done: Release = (drop) => { if (!released) { released = true; release(e, drop); } };
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          done(true);
          reject(Object.assign(new Error(`Command timed out after ${timeoutMs / 1000}s`), { name: 'TimeoutError' }));
        }, timeoutMs);
        start(conn, (err, channel) => {
          clearTimeout(timer);
          if (released) return; // too late, and the connection is on its way out
          if (err) return reject(err);
          onOpen(channel, done);
          resolve();
        });
      });
    } catch (err: any) {
      const again = !isNew && neverStarted(err);
      // Full (a low MaxSessions, or stopped commands that still run): leave it to the commands it has.
      if (again) e.max = Math.max(1, e.busy - 1);
      done(isNew || e.busy === 1);
      if (!again) throw err;
      return open(s, start, timeoutMs, onOpen, [...refused, e]);
    }
  }

  return {
    open,
    /** No new commands on the open connections of this server; running ones finish. */
    close(serverId: string) { for (const e of [...entries]) if (e.serverId === serverId) retire(e); },
    size: () => entries.size
  };
}
