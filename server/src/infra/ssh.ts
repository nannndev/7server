import { Client, ClientChannel, ConnectConfig, SFTPWrapper } from 'ssh2';
import { WebSocket } from 'ws';
import { ServerCredentials, CommandResult } from '../modules/servers/types.js';
import { config } from '../config.js';
import { createSshPool, type Release } from './sshPool.js';

export function createSSHClient(serverConfig: ServerCredentials): Promise<Client> {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let isSettled = false;

    const timeout = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        try { conn.end(); } catch (e) {}
        reject(new Error('Connection timed out (15s)'));
      }
    }, 15000);

    conn.on('ready', () => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timeout);
        // Like the ssh program: otherwise every SFTP read can wait 40 ms for the server's acknowledgement.
        conn.setNoDelay(true);
        resolve(conn);
      }
    });

    conn.on('error', (err) => {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timeout);
        reject(err);
      }
    });

    const connConfig: ConnectConfig = {
      host: serverConfig.host,
      port: serverConfig.port || 22,
      username: serverConfig.username || 'root',
      readyTimeout: 12000,
      keepaliveInterval: 10000,
      keepaliveCountMax: 3
    };

    if (serverConfig.authType === 'key' || (!serverConfig.password && serverConfig.privateKey)) {
      connConfig.privateKey = serverConfig.privateKey;
      if (serverConfig.passphrase) {
        connConfig.passphrase = serverConfig.passphrase;
      }
    } else {
      connConfig.password = serverConfig.password;
    }

    try {
      conn.connect(connConfig);
    } catch (err) {
      if (!isSettled) {
        isSettled = true;
        clearTimeout(timeout);
        reject(err);
      }
    }
  });
}

const pool = createSshPool(createSSHClient, config.sshIdleSeconds * 1000);
/** For a server that was changed or deleted. Commands that are running finish. */
export const closeConnectionsOf = pool.close;

/** Always logs in again, so it tests the credentials. */
export async function testConnection(serverConfig: any): Promise<{ success: boolean; message: string }> {
  try {
    const conn = await createSSHClient(serverConfig);
    conn.end();
    return { success: true, message: 'SSH connection successful' };
  } catch (err: any) {
    return { success: false, message: err.message || 'SSH connection failed' };
  }
}

// opts.stdin is written then closed (keeps secrets/queries off the remote command line);
// opts.maxBytes caps stdout and stops the command once reached.
export async function executeCommand(
  serverConfig: ServerCredentials,
  command: string,
  timeoutMs = 25000,
  opts: { stdin?: string; maxBytes?: number } = {}
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let isDone = false;
    let truncated = false;

    pool.open<ClientChannel>(serverConfig, (conn, cb) => conn.exec(command, cb), timeoutMs, (stream, release) => {
      const timeout = setTimeout(() => {
        if (isDone) return;
        isDone = true;
        // Only this command: others may be using the connection. New ones get another, as this one may be what hangs.
        try { stream.close(); } catch {}
        release(true);
        const err = new Error(`Command timed out after ${timeoutMs / 1000}s`);
        err.name = 'TimeoutError';
        reject(err);
      }, timeoutMs);

      stream.on('close', (code: number, signal: string) => {
        if (!isDone) {
          isDone = true;
          clearTimeout(timeout);
          release();
          resolve({ stdout, stderr, code: code !== undefined ? code : 0, signal, truncated: truncated || undefined });
        }
      });

      stream.on('data', (data: Buffer) => {
        if (truncated) return;
        stdout += data.toString();
        if (opts.maxBytes && stdout.length > opts.maxBytes) {
          truncated = true;
          stdout = stdout.slice(0, opts.maxBytes);
          stream.close();
        }
      });

      stream.stderr.on('data', (data: Buffer) => {
        if (stderr.length < 64 * 1024) stderr += data.toString();
      });

      if (opts.stdin !== undefined) stream.end(opts.stdin);
    }).catch(reject);
  });
}

/**
 * Execute command with real-time streaming chunks for long operations (docker pull, apt install, etc.).
 * On a connection of its own, so that cancelling it never touches other commands.
 */
export async function executeCommandStream(
  serverConfig: ServerCredentials,
  command: string,
  onChunk: (chunk: string, isStderr: boolean) => void,
  timeoutMs = 180000,
  opts: { stdin?: string; signal?: AbortSignal } = {}
): Promise<CommandResult> {
  if (opts.signal?.aborted) {
    const err = new Error('Task cancelled by user');
    err.name = 'AbortError';
    throw err;
  }

  const conn = await createSSHClient(serverConfig);

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let isDone = false;
    let activeStream: any = null;

    const cleanup = () => {
      clearTimeout(timeout);
      pool.close(serverConfig.id); // it may have changed the user's groups, which only a new login sees
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (isDone) return;
      isDone = true;
      cleanup();
      try { activeStream?.signal?.('TERM'); } catch {}
      try { activeStream?.close?.(); } catch {}
      try { conn.end(); } catch {}
      const err = new Error('Task cancelled by user');
      err.name = 'AbortError';
      reject(err);
    };

    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timeout = setTimeout(() => {
      if (!isDone) {
        isDone = true;
        cleanup();
        try { conn.end(); } catch (e) {}
        const err = new Error(`Command timed out after ${timeoutMs / 1000}s`);
        err.name = 'TimeoutError';
        reject(err);
      }
    }, timeoutMs);

    conn.exec(command, (err, stream) => {
      if (err) {
        if (!isDone) {
          isDone = true;
          cleanup();
          conn.end();
          return reject(err);
        }
        return;
      }

      if (isDone) {
        try { stream.close(); } catch {}
        try { conn.end(); } catch {}
        return;
      }

      activeStream = stream;

      stream.on('close', (code: number, signal: string) => {
        if (!isDone) {
          isDone = true;
          cleanup();
          conn.end();
          resolve({ stdout, stderr, code: code !== undefined ? code : 0, signal, ...(code === undefined && !signal ? { lost: true } : {}) });
        }
      });

      stream.on('data', (data: Buffer) => {
        const text = data.toString('utf-8');
        stdout += text;
        try { onChunk(text, false); } catch {}
      });

      stream.stderr.on('data', (data: Buffer) => {
        const text = data.toString('utf-8');
        stderr += text;
        try { onChunk(text, true); } catch {}
      });

      if (opts.stdin !== undefined) stream.end(opts.stdin);
    });
  });
}

export async function attachTerminal(ws: WebSocket, serverConfig: ServerCredentials, initialCols = 80, initialRows = 24): Promise<void> {
  let conn: Client;
  try {
    conn = await createSSHClient(serverConfig);
  } catch (err: any) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'error', data: `SSH Connection Failed: ${err.message}\r\n` }));
      ws.close();
    }
    return;
  }

  conn.on('close', () => pool.close(serverConfig.id)); // the user may have changed their groups in it

  conn.shell({
    term: 'xterm-256color',
    cols: initialCols,
    rows: initialRows
  }, (err, stream) => {
    if (err) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', data: `Failed to open shell: ${err.message}\r\n` }));
        ws.close();
      }
      conn.end();
      return;
    }

    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'connected' }));
    }

    // SSH stream -> WebSocket
    stream.on('data', (data: Buffer) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'data', data: data.toString('utf-8') }));
      }
    });

    stream.on('close', () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'closed', data: '\r\n[Session closed by remote host]\r\n' }));
        ws.close();
      }
      conn.end();
    });

    // WebSocket -> SSH stream
    ws.on('message', (message: string | Buffer) => {
      try {
        const msg = JSON.parse(message.toString());
        if (msg.type === 'data') {
          stream.write(msg.data);
        } else if (msg.type === 'resize' && msg.cols && msg.rows) {
          stream.setWindow(msg.rows, msg.cols, 0, 0);
        }
      } catch (e) {
        // Raw text input fallback
        stream.write(message.toString());
      }
    });

    ws.on('close', () => {
      try {
        stream.end();
        conn.end();
      } catch (e) {}
    });

    ws.on('error', () => {
      try {
        stream.end();
        conn.end();
      } catch (e) {}
    });
  });
}


const SFTP_OPEN_TIMEOUT_MS = 25_000;
/**
 * Opens an SFTP session, runs fn, always closes it. `bulk`: on a connection of its own, for files of any size: on a
 * shared one, a long transfer would keep short commands waiting.
 */
export async function withSftp<T>(serverConfig: ServerCredentials, fn: (sftp: SFTPWrapper) => Promise<T>, { bulk = false } = {}): Promise<T> {
  if (bulk) {
    const conn = await createSSHClient(serverConfig);
    try {
      return await fn(await new Promise<SFTPWrapper>((resolve, reject) => conn.sftp((err, s) => (err ? reject(err) : resolve(s)))));
    } finally {
      conn.end();
    }
  }
  const { sftp, release } = await new Promise<{ sftp: SFTPWrapper; release: Release }>((resolve, reject) => {
    pool.open<SFTPWrapper>(serverConfig, (conn, cb) => conn.sftp(cb), SFTP_OPEN_TIMEOUT_MS, (sftp, release) => resolve({ sftp, release })).catch(reject);
  });
  try {
    return await fn(sftp);
  } finally {
    sftp.end();
    release();
  }
}
