// Keeps deploys from filling the server's disk: a check before the work starts, and Docker leftovers removed after it.
import { config } from '../../config.js';
import { sq } from '../../databases/shell.js';
import type { DeploySpec } from './types.js';

const SWAP_MB = 2048;
const MIN_INODES = 10_000;

export const usesDocker = (s: DeploySpec) => s.engine === 'docker' || s.engine === 'nixpacks';

/** Marks the images of an app. A rebuild takes their name away, and nothing else tells whose they were. */
export const imageLabel = (appName: string) => `7server.app=${appName}`;

/**
 * Shell functions for the deploy script:
 * - need_disk <MB>: ends the deploy when a disk it writes to has less than this free.
 * - clean_docker: removes this app's unnamed images and the oldest build cache.
 */
export function diskFunctions(s: DeploySpec): string {
  const project = `com.docker.compose.project=7server-${s.appName}`;
  const cache = `${config.deployBuildCacheGb}GB`;
  return `low_disk() {
  local dirs=(/var/www)
  ${usesDocker(s) ? `# With a time limit: the command hangs when Docker does.
  mapfile -t -O 1 dirs < <(timeout 10 docker info --format '{{.DockerRootDir}}' 2>/dev/null | grep '^/')
  if [ -d /var/lib/containerd ]; then dirs+=(/var/lib/containerd); fi` : ''}
  { df -Pk "\${dirs[@]}" 2>/dev/null || true; } | awk -v min="$1" 'NR>1 && !seen[$6]++ && $4 < min*1024 {printf "  %s has %d MB free\\n", $6, $4/1024}'
  # Some filesystems have no fixed number of inodes and report 0 in total.
  { df -Pi "\${dirs[@]}" 2>/dev/null || true; } | awk 'NR>1 && !seen[$6]++ && $2 > 0 && $4 < ${MIN_INODES} {printf "  %s has room for only %d more files\\n", $6, $4}'
}
need_disk() {
  local low
  [ "$1" -gt 0 ] || return 0
  low=$(low_disk "$1")
  [ -n "$low" ] || return 0
  ${usesDocker(s) ? `echo "Disk space is low. Removing leftovers of earlier Docker builds."
  clean_docker
  low=$(low_disk "$1")
  [ -n "$low" ] || return 0` : ''}
  echo "Not enough disk space for this deploy (needs $1 MB and ${MIN_INODES} files free):"
  echo "$low"
  echo "Delete old backups, logs or unused Docker images, or use a bigger disk, then deploy again."
  exit 1
}
clean_docker() {
  ${usesDocker(s) ? `has docker || return 0
  # Without -f, Docker keeps an image that a container still uses.
  { docker images -q --filter dangling=true --filter ${sq(`label=${imageLabel(s.appName)}`)}; docker images -q --filter dangling=true --filter ${sq(`label=${project}`)}; } 2>/dev/null | sort -u | xargs -r docker rmi >/dev/null 2>&1 || true
  ${config.deployBuildCacheGb ? `# Newer versions of Docker renamed the option.
  docker builder prune -f --reserved-space ${cache} >/dev/null 2>&1 || docker builder prune -f --keep-storage ${cache} >/dev/null 2>&1 || true` : ''}` : ''}
  return 0
}`;
}

/** Bash: npm/Nuxt/Next builds need ~1.5-2GB; without swap a small VPS thrashes instead of failing, which looks like a hang. */
export const ensureSwap = () => `mem=$(free -m | awk '/^Mem:/{print $2}'); swp=$(free -m | awk '/^Swap:/{print $2}')
if [ "$swp" -eq 0 ] && [ "$mem" -lt 3000 ]; then
  if [ ! -f /swapfile ] && [ "$(df -Pk / | awk 'NR==2{print int($4/1024)}')" -lt ${SWAP_MB + config.deployMinFreeMb} ]; then
    echo "Low memory: \${mem}MB RAM and no swap, and not enough disk space for a swap file. The build may run out of memory."
  else
    echo "Low memory: \${mem}MB RAM and no swap. Creating a 2GB swap file so the build doesn't run out of memory."
    if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=${SWAP_MB}; chmod 600 /swapfile; mkswap /swapfile >/dev/null; fi
    swapon /swapfile 2>/dev/null || true
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi`;

/** An explanation when a deploy failed because the disk was full. Watching too many files gives the same error text. */
export const diskFullHint = (log: string): string | undefined =>
  log.split('\n').some((l) => /no space left on device|disk quota exceeded/i.test(l) && !/inotify|watch/i.test(l))
    ? 'The server ran out of disk space during this deploy. Delete old backups, logs or unused Docker images, or use a bigger disk, then deploy again.'
    : undefined;
