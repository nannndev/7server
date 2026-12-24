// Keeps the live version of an app while a redeploy runs, and brings it back when the redeploy fails.
import { sq } from '../../databases/shell.js';
import { DeploySpec } from './types.js';
import { isProxied } from './nginx.js';
import { pm2Functions } from './pm2Users.js';
import { workerFunctions, workerTakedown } from './processes.js';

/** Where the live version is kept during a redeploy. The dot hides it from the app list, which globs /var/www/*. */
export const snapshotDir = (appName: string) => `/var/www/.7server-prev-${appName}`;
/** Old container while its replacement starts. Wizard app names can't contain a dot, so no other app owns this name. */
export const parkedContainer = (appName: string) => `7server-${appName}.prev`;

/** Matches the tags that keep an app's live images during a redeploy, e.g. 7server-prev:shop-1a2b3c4d5e6f. */
export const savedImages = (appName: string) => `^7server-prev:${appName}-[0-9a-f]{12}$`;

// Folders created by installs and builds.
const BUILD_DIRS = ['node_modules', 'dist', 'build', 'out', '.output', '.next', '.nuxt', '.svelte-kit', 'vendor', 'venv', '.venv'];
// Never entered: they usually hold user data, which must not be rolled back.
const SKIP_DIRS = ['.git', 'data', 'storage', 'uploads'];
const names = (list: string[]) => `\\( ${list.map((n) => `-name ${n}`).join(' -o ')} \\)`;
const label = (key: string) => `{{index .Config.Labels "com.docker.compose.${key}"}}`;

/**
 * Shell functions for the deploy script:
 * - save_previous: records what is live (commit, build output, env, PM2, containers, Nginx) before anything changes.
 * - take_down_previous: called right before the new version starts, once its build has succeeded.
 * - restore_files / restore_running: put all of it back. Without a previous version nothing is started.
 * - drop_previous: deletes the saved copy once the deploy is over, and the images it leaves without a name.
 */
export function rollbackFunctions(s: DeploySpec, appDir: string, site: string): string {
  // A build output folder with a name of its own.
  const own = !s.startCmd && s.outputDir && s.outputDir !== '.' && !s.outputDir.split('/').some((d) => BUILD_DIRS.includes(d) || SKIP_DIRS.includes(d))
    ? `./${s.rootDir}/${s.outputDir}`.replace(/\/+/g, '/') : '';
  const ownDir = own ? ` -o -type d -path ${sq(own)} -prune -print0` : '';
  // Without a domain, only a static site or a bridge on the app's own port answers to any name.
  const ownPortSite = !s.domain && isProxied(s) ? ` || grep -qsE '^[[:space:]]*server_name _;' $SITE_FILES` : '';
  return `APP_NAME=${sq(s.appName)}
APP_DIR=${sq(appDir)}
SNAP=${sq(snapshotDir(s.appName))}
CONTAINER=${sq(`7server-${s.appName}`)}
PARKED=${sq(parkedContainer(s.appName))}
SITE_FILES="/etc/nginx/sites-available/${site} /etc/nginx/sites-enabled/${site}"
HAS_PREV=0      # a live version was found and saved
SWAPPED=0       # the old version was taken down, or Nginx was changed
COMPOSE_DOWN=0
PORT_RE='listen[[:space:]]+([^;]*:)?${s.port}[[:space:];]'
has() { command -v "$1" >/dev/null 2>&1; }

${pm2Functions}
pm2_delete_app() {
  has pm2 || return 0
  local u
  for u in $(pm2_users); do pm2_as "$u" delete "$APP_NAME" >/dev/null 2>&1 || true; done
}
${workerFunctions(s)}
${workerTakedown(s)}

# Docker's containerd store deletes an image as soon as a rebuild takes over its name, even while its container
# runs. A second tag keeps the live images until the deploy is over.
saved_tag() { echo "7server-prev:$APP_NAME-\${1: -12}"; }
saved_images() { docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -E ${sq(savedImages(s.appName))} || true; }

build_dirs() {
  (cd "$APP_DIR" && find . -maxdepth 5 ${names(SKIP_DIRS)} -prune -o -type d ${names(BUILD_DIRS)} -prune -print0${ownDir}) |
  while IFS= read -r -d '' d; do
    # Folders that only hold tracked files come back with git reset.
    if [ -n "$(git -C "$APP_DIR" ls-files --others -- "$d" 2>/dev/null | head -n 1)" ]; then printf '%s\\0' "$d"; fi
  done
}
# Files git does not bring back: env files, our generated files, compiled binaries, and tracked files edited in place.
loose_files() {
  (cd "$APP_DIR" && find . -maxdepth 5 -type d ${names([...SKIP_DIRS, ...BUILD_DIRS])} -prune -o -type f \\( -name '.env*' -o -name '.7server-*' -o -perm -u+x \\) ! -name .7server-deploying -print0)
  git -C "$APP_DIR" diff --name-only --diff-filter=d -z HEAD 2>/dev/null || true
}

save_previous() {
  # Left behind by a deploy that was killed: it describes the last working version, the folder may be half changed.
  if [ -f "$SNAP/complete" ]; then
    echo "The last deploy was interrupted; keeping its saved copy of the live version"
    HAS_PREV=1
    if [ -f "$SNAP/swapped" ]; then SWAPPED=1; COMPOSE_DOWN=1; fi
    return 0
  fi
  rm -rf "\${SNAP:?}"
  [ -d "$APP_DIR/.git" ] || return 0
  (umask 077; mkdir -p "$SNAP/files" "$SNAP/nginx") || return 1
  git -C "$APP_DIR" rev-parse HEAD > "$SNAP/commit" || return 1

  local u f id live=0
  if has pm2 && has node; then
    pm2_own_home
    for u in $(pm2_users); do
      # Lines: folder, script, interpreter, status, then one line per argument.
      pm2_as "$u" jlist 2>/dev/null | node -e '
        let s = "";
        process.stdin.on("data", (d) => (s += d)).on("end", () => {
          try {
            const line = s.split("\\n").find((l) => l.startsWith("[{"));
            const p = JSON.parse(line || "[]").find((p) => p.name === process.argv[1]);
            if (!p) return;
            const e = p.pm2_env;
            const args = Array.isArray(e.args) ? e.args : e.args ? [e.args] : [];
            console.log([e.pm_cwd, e.pm_exec_path, e.exec_interpreter || "node", e.status, ...args].join("\\n"));
          } catch {}
        })' "$APP_NAME" > "$SNAP/pm2.$u" || true
      if [ -s "$SNAP/pm2.$u" ]; then live=1; else rm -f "$SNAP/pm2.$u"; fi
      # One file per worker, "worker.<n>.<user>": its name, then the same lines.
      pm2_list "$u" save "$SNAP" "$u"
      if [ -e "$SNAP/worker.0.$u" ]; then live=1; fi
    done
  fi
  if has docker; then
    if docker container inspect -f '{{.Image}}' "$CONTAINER" > "$SNAP/container" 2>/dev/null; then live=1; else rm -f "$SNAP/container"; fi
    # project|folder|service|compose files|env file|image id|image name, for this app's running compose containers only
    for id in $(docker ps -q --filter "label=com.docker.compose.project" 2>/dev/null); do
      docker container inspect -f '${label('project')}|${label('project.working_dir')}|${label('service')}|${label('project.config_files')}|${label('project.environment_file')}|{{.Image}}|{{.Config.Image}}' "$id" 2>/dev/null || true
    done | awk -F'|' -v p="$CONTAINER" -v d="$APP_DIR" '$1==p || $2==d || index($2, d "/")==1' > "$SNAP/compose"
    if [ -s "$SNAP/compose" ]; then live=1; else rm -f "$SNAP/compose"; fi
  fi
  for f in $SITE_FILES; do
    if [ -e "$f" ] || [ -L "$f" ]; then
      mkdir -p "$SNAP/nginx$(dirname "$f")" && cp -P "$f" "$SNAP/nginx$f" || return 1
      live=1
    fi
  done
  for f in $(cat "$SNAP/container" 2>/dev/null; cut -d'|' -f6 "$SNAP/compose" 2>/dev/null | sort -u); do
    docker tag "$f" "$(saved_tag "$f")" 2>/dev/null || echo "Warning: could not keep Docker image $f of the live version"
  done
  # Nothing is running (an earlier first deploy failed): there is no version to go back to.
  if [ "$live" != 1 ]; then rm -rf "\${SNAP:?}"; return 0; fi

  echo "Saving the live version ($(git -C "$APP_DIR" rev-parse --short HEAD)) in case this deploy fails"
  loose_files > "$SNAP/loose.list"
  (cd "$APP_DIR" && xargs -0 -r cp -p --parents -t "$SNAP/files") < "$SNAP/loose.list" || return 1
  build_dirs > "$SNAP/dirs.list"
  local need free
  need=$( (cd "$APP_DIR" && du -sck --files0-from=-) < "$SNAP/dirs.list" 2>/dev/null | tail -n 1 | cut -f 1)
  free=$(df -Pk /var/www | awk 'NR==2{print $4}')
  # Leave 1 GB for the build itself.
  if [ "\${free:-0}" -gt "$(( \${need:-0} + 1048576 ))" ] && (cd "$APP_DIR" && xargs -0 -r cp -a --reflink=auto --parents -t "$SNAP/files") < "$SNAP/dirs.list"; then
    touch "$SNAP/has-build"
  else
    echo "Warning: not enough disk space to keep the current build output. If this deploy fails, the old version may need a redeploy."
    while IFS= read -r -d '' f; do rm -rf "\${SNAP:?}/files/\${f:?}"; done < "$SNAP/dirs.list"
  fi
  touch "$SNAP/complete"
  HAS_PREV=1
}

# The file tells the next deploy that the old version is down, in case this one is killed.
mark_swapped() { SWAPPED=1; if [ "$HAS_PREV" = 1 ]; then touch "$SNAP/swapped"; fi; }
take_down_previous() {
  mark_swapped
  stop_workers
  pm2_delete_app
  # The bridge an earlier deploy made for an app that only listens on localhost holds the same port.
  # It is written again if the new version still needs it, and restored if this deploy fails.
  if grep -qsE "$PORT_RE" $SITE_FILES${ownPortSite}; then
    rm -f $SITE_FILES
    if has nginx; then systemctl reload nginx 2>/dev/null || nginx -s reload 2>/dev/null || true; sleep 1; fi
  fi
  has docker || return 0
  if docker container inspect "$PARKED" >/dev/null 2>&1; then
    # An interrupted deploy already parked the working container, so the current one is its unfinished replacement.
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  elif docker container inspect "$CONTAINER" >/dev/null 2>&1; then
    docker stop "$CONTAINER" >/dev/null 2>&1 || true
    docker rename "$CONTAINER" "$PARKED"
  fi
}

restore_files() {
  local f
  cd /
  if [ -f "$SNAP/has-build" ]; then
    build_dirs > "$SNAP/new.list"
    while IFS= read -r -d '' f; do rm -rf "\${APP_DIR:?}/\${f:?}"; done < "$SNAP/new.list"
  fi
  # Generated files the old version did not have; the ones it had are copied back below.
  find "$APP_DIR" -maxdepth 5 ${names([...SKIP_DIRS, 'node_modules'])} -prune -o -type f -name '.7server-*' -exec rm -f {} +
  git -C "$APP_DIR" reset -q --hard "$(cat "$SNAP/commit")" || return 1
  if [ -f "$SNAP/has-build" ]; then
    while IFS= read -r -d '' f; do
      mkdir -p "$APP_DIR/$(dirname "$f")"
      rm -rf "\${APP_DIR:?}/\${f:?}"
      # Copied, not moved, so an incomplete restore can be repeated.
      cp -a --reflink=auto "$SNAP/files/$f" "$APP_DIR/$f" || return 1
    done < "$SNAP/dirs.list"
  fi
  while IFS= read -r -d '' f; do
    mkdir -p "$APP_DIR/$(dirname "$f")"
    cp -p "$SNAP/files/$f" "$APP_DIR/$f" || return 1
  done < "$SNAP/loose.list"
}

# A rebuild moves the image name to the new image; point it back at the one that was live.
restore_images() {
  has docker || return 0
  local image name bad=0
  if [ -f "$SNAP/container" ]; then docker tag "$(saved_tag "$(cat "$SNAP/container")")" "$CONTAINER" >/dev/null 2>&1 || bad=1; fi
  if [ -f "$SNAP/compose" ]; then
    while IFS='|' read -r _ _ _ _ _ image name; do
      case "$name" in *@*|sha256:*) ;; *) docker tag "$(saved_tag "$image")" "$name" >/dev/null 2>&1 || bad=1 ;; esac
    done < "$SNAP/compose"
  fi
  return $bad
}

# Puts Nginx back as it was; without a previous version the site is removed.
restore_nginx() {
  local f
  [ -d /etc/nginx ] || return 0
  for f in $SITE_FILES; do
    rm -f "$f"
    if [ -e "$SNAP/nginx$f" ] || [ -L "$SNAP/nginx$f" ]; then cp -P "$SNAP/nginx$f" "$f"; fi
  done
  if has nginx && nginx -t >/dev/null 2>&1; then systemctl reload nginx 2>/dev/null || nginx -s reload 2>/dev/null; fi
  return 0
}

# Starts what take_down_previous stopped. Returns 1 when any part of it did not start.
restore_running() {
  local bad=0 f u p dir files env args svcs lines
  if has docker && docker container inspect "$PARKED" >/dev/null 2>&1; then
    docker rm -f "$CONTAINER" >/dev/null 2>&1
    docker rename "$PARKED" "$CONTAINER" && docker start "$CONTAINER" >/dev/null || bad=1
  fi
  if [ "$COMPOSE_DOWN" = 1 ] && [ -f "$SNAP/compose" ]; then
    for p in $(cut -d'|' -f1 "$SNAP/compose" | sort -u); do
      IFS='|' read -r dir files env < <(awk -F'|' -v p="$p" '$1==p{print $2 "|" $4 "|" $5; exit}' "$SNAP/compose")
      args=(-p "$p")
      while IFS= read -r f; do args+=(-f "$f"); done < <(echo "$files" | tr ',' '\\n')
      if [ -n "$env" ]; then args+=(--env-file "$env"); fi
      # Naming the services also starts the ones behind a compose profile.
      svcs=$(awk -F'|' -v p="$p" '$1==p{print $3}' "$SNAP/compose" | sort -u)
      (cd "$dir" && docker compose "\${args[@]}" up -d --no-build $svcs) || bad=1
      sleep 3
      # "up" also succeeds for containers that crash right after.
      for f in $(docker ps -aq --filter "label=com.docker.compose.project=$p"); do
        case "$(docker container inspect -f '{{.State.Status}}|{{.State.ExitCode}}|' "$f")" in 'running|'*|'exited|0|') ;; *) bad=1 ;; esac
      done
    done
  fi
  for f in "$SNAP"/pm2.*; do
    [ -f "$f" ] || continue
    u=\${f##*/pm2.}
    mapfile -t lines < "$f"
    args=(start "\${lines[1]}" --name "$APP_NAME" --cwd "\${lines[0]}" --interpreter "\${lines[2]}" --update-env)
    if [ "\${#lines[@]}" -gt 4 ]; then args+=(-- "\${lines[@]:4}"); fi
    (cd "\${lines[0]}" && pm2_as "$u" "\${args[@]}" >/dev/null) || { bad=1; continue; }
    if [ "\${lines[3]}" = stopped ]; then pm2_as "$u" stop "$APP_NAME" >/dev/null 2>&1; fi
    pm2_as "$u" save >/dev/null 2>&1
  done
  for f in "$SNAP"/worker.*; do
    [ -f "$f" ] || continue
    u=\${f##*/worker.}; u=\${u#*.}
    mapfile -t lines < "$f"
    pm2_as "$u" delete "\${lines[0]}" >/dev/null 2>&1
    (cd "\${lines[1]}" && pm2_as "$u" start "\${lines[2]}" --name "\${lines[0]}" --cwd "\${lines[1]}" "\${PM2_WORKER_OPTS[@]}" >/dev/null) || { bad=1; continue; }
    if [ "\${lines[4]}" = stopped ]; then pm2_as "$u" stop "\${lines[0]}" >/dev/null 2>&1; fi
    pm2_as "$u" save >/dev/null 2>&1
  done
  if has docker; then
    for f in $(docker_workers '\\.prev'); do
      docker rm -f "\${f%.prev}" >/dev/null 2>&1
      docker rename "$f" "\${f%.prev}" && docker start "\${f%.prev}" >/dev/null || bad=1
    done
  fi
  return $bad
}

drop_previous() {
  if has docker; then { echo "$PARKED"; docker_workers '\\.prev'; } | xargs docker rm -f >/dev/null 2>&1 || true; saved_images | xargs -r docker rmi >/dev/null 2>&1 || true; fi
  rm -rf "\${SNAP:?}"
  clean_docker
}`;
}
