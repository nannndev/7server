// Single source of runtime configuration. Every file that reads or writes server/data/ MUST use
// DATA_DIR from here: computing it relative to a module's own location breaks the moment the module
// moves, and a wrong path for secret.key means every stored SSH credential becomes undecryptable.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

// server/ is the parent of src/ (and of dist/ when compiled), so resolve from this file once.
const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DATA_DIR = process.env.VPSHUB_DATA_DIR ? path.resolve(process.env.VPSHUB_DATA_DIR) : path.join(SERVER_ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const dataFile = (name: string) => path.join(DATA_DIR, name);

/** A whole number from the environment; empty, negative or not a number gives the default. */
const atLeastZero = (value: string | undefined, fallback: number) => {
  const n = value?.trim() ? Math.round(Number(value)) : NaN;
  return n >= 0 && Number.isFinite(n) ? n : fallback;
};

export const config = {
  port: Number(process.env.PORT) || 5001,
  /** Bind address. Empty = all interfaces (dev, Docker). The npm CLI passes 127.0.0.1. */
  host: process.env.HOST || '',
  corsOrigin: process.env.CORS_ORIGIN || '',
  dashboardPassword: process.env.DASHBOARD_PASSWORD || '',
  /**
   * Reverse proxies allowed to set X-Forwarded-For (Express "trust proxy"): e.g. "loopback" when
   * nginx runs on this machine, or "10.0.0.5". Empty = trust nobody and use the socket address.
   */
  trustProxy: process.env.TRUST_PROXY || '',
  /**
   * Built dashboard (vite build output) to serve on the same port as the API. Defaults to
   * ../client/dist when it exists; in dev the Vite server on :3000 serves the UI instead.
   */
  staticDir: process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : path.resolve(SERVER_ROOT, '..', 'client', 'dist'),
  /** Treat Docker bridge peers (172.16/12) as internal for the AI gateway. Off by default: with
   * published ports Docker can make internet callers look like the bridge gateway. */
  trustDockerBridge: process.env.AI_GATEWAY_TRUST_DOCKER_BRIDGE === '1',
  /** How long an unused SSH connection stays open for the next command. 0: log in for every command. */
  sshIdleSeconds: atLeastZero(process.env.SSH_IDLE_SECONDS, 90),
  /** Free disk space a deploy needs, in MB. 0: no check. */
  deployMinFreeMb: atLeastZero(process.env.DEPLOY_MIN_FREE_MB, 1024),
  /** Docker build cache kept on a server after a deploy, in GB. 0: never cleaned up. */
  deployBuildCacheGb: atLeastZero(process.env.DEPLOY_BUILD_CACHE_GB, 5),
  /** Deploys kept per app, with their logs. */
  deployHistoryKeep: Math.min(1000, Math.max(5, Math.round(Number(process.env.DEPLOY_HISTORY_KEEP)) || 50)),
  /** Days of CPU, RAM and disk history kept per server. */
  metricsKeepDays: Math.min(3650, Math.max(1, Math.round(Number(process.env.METRICS_KEEP_DAYS)) || 365)),
  /** Custom CSP frame-ancestors directive (e.g. "https://homarr.local"). Empty = 'none' (cannot be iframed). */
  frameAncestors: process.env.FRAME_ANCESTORS || '',
  /** Additional allowed origins (comma-separated) for WebSocket upgrades and CSRF checks. */
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
};
