import { sq } from '../../databases/shell.js';
import { DeploySpec } from './types.js';

export const DEFAULT_STARTUP_TIMEOUT = 60; // seconds
const WORKER_SECONDS = 16;

/** "2xx,404,500-503" -> [[200,299],[404,404],[500,503]]. Null when it is not a valid list. */
export function parseStatusRanges(list: string): Array<[number, number]> | null {
  const ranges = list.split(',').map((part): [number, number] | null => {
    const m = /^(?:([1-5])xx|([1-5]\d\d)(?:-([1-5]\d\d))?)$/.exec(part);
    if (!m) return null;
    if (m[1]) return [Number(m[1]) * 100, Number(m[1]) * 100 + 99];
    const from = Number(m[2]);
    const to = Number(m[3] || m[2]);
    return from <= to ? [from, to] : null;
  });
  return ranges.every((r) => r !== null) ? (ranges as Array<[number, number]>) : null;
}

/** An API without a home page answers 404 on "/", but a 404 on a path the user typed means the path is wrong. */
export function expectedStatus(s: DeploySpec): string {
  return s.healthCheckStatus || ((s.healthCheckPath || '/') === '/' ? '2xx,3xx,4xx' : '2xx,3xx');
}

/** Waits until the new version is healthy, or explains why it is not and exits 1. */
export function healthCheck(s: DeploySpec, site: string): string {
  const isDocker = s.engine === 'docker' || s.engine === 'nixpacks';
  const helpers = isDocker ? dockerHelpers(s) : pm2Helpers(s);
  // Static and PHP sites have no process of their own, so HTTP is the only thing to check.
  if (s.healthCheck === 'none' && (isDocker || s.startCmd)) return `${helpers}\n${workerCheck(s, isDocker)}`;

  const expected = expectedStatus(s);
  const url = `http://127.0.0.1:${s.port}${s.healthCheckPath || '/'}`;
  const timeout = s.startupTimeout || DEFAULT_STARTUP_TIMEOUT;
  const attempts = Math.ceil(timeout / 2) + 1;
  const tests = parseStatusRanges(expected)!.map(([from, to]) => `{ [ "$1" -ge ${from} ] && [ "$1" -le ${to} ]; }`).join(' || ');
  return `${helpers}
status_ok() { ${tests}; }
health_failed() {
  if [ "$code" = "000" ]; then
    echo "Nothing is answering on port ${s.port}. Ports listening on this server:"
    ss -ltnH 2>/dev/null | awk '{print "  " $4}' | sort -u || true
    return 0
  fi
  echo "Health check failed: ${url} answers HTTP $code, expected ${expected}."
  echo "Response (first 1000 bytes):"
  # Indented, so a page can't print something the log would take for a stage marker.
  { curl -s -m 10 ${sq(url)} | head -c 1000 | tr -d '\\000-\\010\\013-\\037' | sed 's/^/  /'; echo; } || true
}
health_start=$SECONDS
for i in $(seq 1 ${attempts}); do
  code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' ${sq(url)} || true)
  code="\${code:-000}"
  if status_ok "$code"; then
    echo "Health check: ${url} -> HTTP $code"
    ${s.domain ? '' : `# "|| true": under set -e + pipefail a grep with no match would kill the script silently right here.
    bind=$(ss -ltnH 2>/dev/null | awk '{print $4}' | grep -E ':${s.port}$' | head -n 1 || true)
    [ -n "$bind" ] || bind=$(netstat -ltn 2>/dev/null | awk '{print $4}' | grep -E ':${s.port}$' | head -n 1 || true)
    if [ -z "$bind" ]; then
      echo "Deployment is NOT live: HTTP $code came from 127.0.0.1:${s.port}, but no process on this server listens on that port."
      echo "Something outside this Linux holds the port (e.g. the Windows host under WSL), so the app cannot bind it."
      echo "Listening sockets on this server:"
      ss -ltnp 2>/dev/null | awk 'NR>1{print "  " $4 "  " $6}' | sort -u || true
      ${isDocker
      ? `for _cn in $(docker_project_containers); do
        docker ps -a --filter "name=^/$_cn$" --format '  {{.Names}}  {{.Status}}  {{.Ports}}' 2>/dev/null || true
        docker logs --tail 25 "$_cn" 2>&1 || true
      done`
      : `pm2_as "$PM2_USER" describe ${sq(s.appName)} 2>/dev/null | grep -E 'status|restarts|pid' || true
      echo "App log:"; pm2_as "$PM2_USER" logs ${sq(s.appName)} --lines 30 --nostream 2>/dev/null || true
      pm2_as "$PM2_USER" logs ${sq(s.appName)} --lines 50 --nostream 2>/dev/null | grep -q EADDRINUSE && echo "The app crashed with EADDRINUSE: port ${s.port} is taken. Pick a different Internal Port and deploy again." || true`}
      exit 1
    fi
    echo "Listening on: $bind"
    pub=$(hostname -I 2>/dev/null | awk '{print $1}')
    case "$bind" in
      127.*|\\[::1\\]*)
        if [ -n "$pub" ] && command -v nginx >/dev/null 2>&1; then
          echo "App bound to localhost ($bind); configuring Nginx bridge on $pub:${s.port} -> 127.0.0.1:${s.port}"
          cat > /etc/nginx/sites-available/${site} <<NGINX_BRIDGE_EOF
server {
  listen $pub:${s.port};
  server_name _;
  location / {
    proxy_pass http://127.0.0.1:${s.port};
    proxy_http_version 1.1;
    proxy_set_header Upgrade \\$http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host \\$host;
    proxy_set_header X-Real-IP \\$remote_addr;
    proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \\$scheme;
  }
}
NGINX_BRIDGE_EOF
          ln -sf /etc/nginx/sites-available/${site} /etc/nginx/sites-enabled/${site}
          nginx -t 2>/dev/null && { systemctl reload nginx 2>/dev/null || nginx -s reload; } || true
        else
          echo "Warning: the app only listens on localhost, so http://<server-ip>:${s.port} will be refused. Set HOST=0.0.0.0 in the app config or add a domain."
        fi
        ;;
    esac
    if [ -n "$pub" ]; then
      if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
        ufw allow ${s.port}/tcp >/dev/null 2>&1 || true
      fi
      ext=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "http://$pub:${s.port}/" || true)
      echo "Check via http://$pub:${s.port}/ -> HTTP \${ext:-000}"
      if [ -z "$ext" ] || [ "$ext" = "000" ]; then
        echo "Warning: http://$pub:${s.port}/ is unreachable from the host public IP — check your cloud Security Group / firewall for TCP port ${s.port}."
      fi
    fi`}
    break
  fi
  LAST=0
  if [ "$i" -ge ${attempts} ] || [ $((SECONDS - health_start)) -ge ${timeout} ]; then LAST=1; fi
  if [ $((i % 5)) -eq 0 ]; then
    if [ "$code" = "000" ]; then
      echo "Waiting for app to respond on :${s.port} ($((SECONDS - health_start))s of ${timeout}s)..."
    else
      echo "Waiting for a healthy answer: HTTP $code, expected ${expected} ($((SECONDS - health_start))s of ${timeout}s)..."
    fi
  fi
  # Self-healing: if after 3 tries nothing answers on ${s.port}, check if the app process started on a hardcoded port (e.g. 3000/8080) and bridge it.
  if [ "$i" = 3 ] && [ "$code" = "000" ] && [ "${isDocker ? '1' : '0'}" = "0" ] && command -v pm2 >/dev/null 2>&1; then
    APP_PID=$(pm2_as "$PM2_USER" pid ${sq(s.appName)} 2>/dev/null | head -n 1 || true)
    if [ -n "$APP_PID" ] && [ "$APP_PID" != "0" ]; then
      ACTUAL_PORT=$(ss -ltnpH 2>/dev/null | grep -E "pid=($APP_PID|$(pgrep -P "$APP_PID" 2>/dev/null | tr '\\n' '|' | sed 's/|$//'))," | awk '{print $4}' | sed 's/.*://' | grep -E '^[0-9]+$' | head -n 1 || true)
      if [ -n "$ACTUAL_PORT" ] && [ "$ACTUAL_PORT" != "${s.port}" ] && command -v nginx >/dev/null 2>&1; then
        echo "App hardcoded internal port $ACTUAL_PORT instead of ${s.port}; bridging ${s.domain ? `80 (${s.domain})` : s.port} -> 127.0.0.1:$ACTUAL_PORT via Nginx..."
${s.domain ? '        site_remap "$ACTUAL_PORT"\n' : `        cat > /etc/nginx/sites-available/${site} <<NGINX_REMAP_EOF
server {
  listen ${s.port};
  server_name _;
  location / {
    proxy_pass http://127.0.0.1:$ACTUAL_PORT;
    proxy_http_version 1.1;
    proxy_set_header Upgrade \\$http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host \\$host;
    proxy_set_header X-Real-IP \\$remote_addr;
    proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \\$scheme;
  }
}
NGINX_REMAP_EOF
        ln -sf /etc/nginx/sites-available/${site} /etc/nginx/sites-enabled/${site}
        nginx -t 2>/dev/null && { systemctl reload nginx 2>/dev/null || nginx -s reload; } || true
`}      fi
    fi
  fi
  ${isDocker ? `if [ "$i" -ge 5 ] && docker_crashed; then
    echo "Container crash detected — stopping wait early (after $((SECONDS - health_start))s)."
    docker_report
    echo "Deployment failed: container(s) crashed on startup. Fix the error or .env configuration shown above, then redeploy."
    exit 1
  fi
  if [ "$LAST" = 1 ]; then
    health_failed
    docker_report
    if [ "$code" = "000" ]; then
      docker_ports
      echo "Set Internal Port to the port the app actually listens on (or check the container logs above), then redeploy."
    fi
    exit 1
  fi` : `if [ "$LAST" = 1 ]; then
    health_failed
    pm2_report
    if [ "$code" = "000" ]; then echo "Set Internal Port to the port the app actually listens on, then redeploy."; fi
    exit 1
  fi`}
  sleep 2
done`;
}

/** For apps without HTTP (queue workers, bots): healthy means it keeps running without being restarted. */
function workerCheck(s: DeploySpec, isDocker: boolean): string {
  const steps = WORKER_SECONDS / 2;
  return `echo "No HTTP health check: watching for ${WORKER_SECONDS}s that ${s.appName} keeps running"
for i in $(seq 1 ${steps}); do
  sleep 2
${isDocker ? `  if { [ "$i" -ge 5 ] && docker_crashed; } || { [ "$i" = ${steps} ] && [ -z "$(docker_running)" ]; }; then
    docker_report
    echo "Deployment failed: container(s) stopped or keep restarting. Fix the error shown above, then redeploy."
    exit 1
  fi` : `  state=$(pm2_state)
  if [ "$state" != "online 0" ]; then
    echo "Deployment failed: the process does not keep running (PM2 status and restarts: \${state:-not found})."
    pm2_report
    exit 1
  fi`}
done
echo "Health check: ${s.appName} is running"`;
}

function pm2Helpers(s: DeploySpec): string {
  return `# "<status> <restarts>" of the app, from whichever user's PM2 runs it.
pm2_state() {
  local u
  for u in $(pm2_users); do
    pm2_as "$u" jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const p=JSON.parse(s.trim().split("\\n").pop()).find(p=>p.name===process.argv[1]);if(p)console.log(p.pm2_env.status+" "+(p.pm2_env.restart_time||0))}catch{}})' "$APP_NAME" || true
  done | tail -n 1
}
pm2_report() {
  local u
  has pm2 || return 0
  echo "App log:"
  for u in $(pm2_users); do pm2_as "$u" logs ${sq(s.appName)} --lines 30 --nostream 2>/dev/null || true; done
}`;
}

function dockerHelpers(s: DeploySpec): string {
  return `docker_project_containers() {
  {
    docker ps -a --filter "label=com.docker.compose.project=7server-${s.appName}" --format "{{.Names}}" 2>/dev/null || true
    [ -n "\${CP_PROJECT:-}" ] && docker ps -a --filter "label=com.docker.compose.project=\${CP_PROJECT}" --format "{{.Names}}" 2>/dev/null || true
    docker ps -a --filter "name=^/7server-${s.appName}\$" --format "{{.Names}}" 2>/dev/null || true
    if [ -n "\${COMPOSE_FILE:-}" ] && [ -f "$COMPOSE_FILE" ]; then
      for _cn_cfg in $( (grep -E '^[[:space:]]*container_name:' "$COMPOSE_FILE" 2>/dev/null || true) | awk '{gsub(/[\\x22\\x27]/, ""); print $NF}'); do
        docker ps -a --filter "name=^/$_cn_cfg$" --format "{{.Names}}" 2>/dev/null || true
      done
    fi
  } | awk 'NF && !seen[$0]++'
}
docker_running() {
  local c
  for c in $(docker_project_containers); do
    if [ "$(docker inspect -f '{{.State.Status}}' "$c" 2>/dev/null || true)" = "running" ]; then echo "$c"; fi
  done
}
# Collects crashed or crash-looping containers in DOCKER_FAIL_CONTAINERS.
docker_crashed() {
  DOCKER_FAIL_CONTAINERS=""
  for _cn in $(docker_project_containers); do
    _meta=$(docker inspect -f '{{.State.Status}}|{{.State.ExitCode}}|{{.RestartCount}}|{{.State.OOMKilled}}' "$_cn" 2>/dev/null || true)
    [ -n "$_meta" ] || continue
    _st=\${_meta%%|*}; _rest=\${_meta#*|}
    _ec=\${_rest%%|*}; _rest=\${_rest#*|}
    _rc=\${_rest%%|*}; _oom=\${_rest#*|}
    if [ "$_st" = "restarting" ] || [ "$_st" = "dead" ] || [ "$_oom" = "true" ] || { [ "$_st" = "exited" ] && [ "\${_ec:-0}" != "0" ]; } || { [ "\${_rc:-0}" -ge 2 ] 2>/dev/null; } || { [ -z "\${COMPOSE_FILE:-}" ] && [ "$_st" = "exited" ]; }; then
      DOCKER_FAIL_CONTAINERS="$DOCKER_FAIL_CONTAINERS $_cn"
    fi
  done
  [ -n "$DOCKER_FAIL_CONTAINERS" ]
}
docker_report() {
  echo "=== Container status for ${s.appName} ==="
  _P_CONTAINERS=$(docker_project_containers)
  if [ -n "$_P_CONTAINERS" ]; then
    for _cn in $_P_CONTAINERS; do
      docker ps -a --filter "name=^/$_cn$" --format "  {{.Names}}  {{.Status}}  {{.Ports}}" 2>/dev/null || true
    done
  else
    docker ps -a --format "  {{.Names}}  {{.Status}}  {{.Ports}}" 2>/dev/null || true
  fi
  echo "Recent container logs:"
  _LOG_TARGETS="\${DOCKER_FAIL_CONTAINERS:-}"
  [ -n "$_LOG_TARGETS" ] || _LOG_TARGETS="$_P_CONTAINERS"
  if [ -n "$_LOG_TARGETS" ]; then
    for _cn in $_LOG_TARGETS; do
      _cst=$(docker inspect -f '{{.State.Status}} (exit={{.State.ExitCode}}, restarts={{.RestartCount}})' "$_cn" 2>/dev/null || echo "unknown")
      echo "--- Logs: $_cn [$_cst] ---"
      docker logs --tail 35 "$_cn" 2>&1 || true
    done
  else
    docker logs --tail 35 ${sq('7server-' + s.appName)} 2>&1 || docker compose -p ${sq('7server-' + s.appName)} logs --tail 30 2>&1 || docker compose logs --tail 30 2>&1 || true
  fi
}
docker_ports() {
  command -v nsenter >/dev/null 2>&1 || return 0
  for _cn in $(docker_project_containers); do
    _cpid=$(docker inspect -f '{{.State.Pid}}' "$_cn" 2>/dev/null || true)
    if [ -n "$_cpid" ] && [ "$_cpid" != "0" ]; then
      _cports=$(nsenter -t "$_cpid" -n ss -ltnH 2>/dev/null | awk '{print $4}' | sed 's/.*://' | grep -E '^[0-9]+$' | sort -u | tr '\\n' ',' | sed 's/,$//' || true)
      if [ -n "$_cports" ]; then echo "Detected container '$_cn' listening internally on port(s): $_cports"; fi
    fi
  done
}`;
}
