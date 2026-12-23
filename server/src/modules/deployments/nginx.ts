import { sq } from '../../databases/shell.js';
import { DeploySpec } from './types.js';

/** Proxy block shared by the wizard and Point Domain. Both write it through an unquoted heredoc, hence the \\$. */
const proxyLocation = (port: number) => `  location / {
    proxy_pass http://127.0.0.1:${port};
    proxy_http_version 1.1;
    proxy_set_header Upgrade \\$http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host \\$host;
    proxy_set_header X-Real-IP \\$remote_addr;
    proxy_set_header X-Forwarded-For \\$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \\$scheme;
  }`;

interface SiteOptions {
  appName: string;
  domain: string; // empty: a static site on its own port
  port?: number;
  proxied: boolean;
  workDir: string;
  outputDir?: string;
  autoSsl: boolean;
}

/** Bash that sets WEBROOT to the folder with the built files. */
const findWebroot = (workDir: string, outputDir?: string) => outputDir
  ? `WEBROOT=${sq(outputDir === '.' ? workDir : `${workDir}/${outputDir}`)}
[ -d "$WEBROOT" ] || { echo "The output folder ${outputDir} does not exist in ${workDir}"; exit 1; }`
  : `WEBROOT=${sq(workDir)}
for d in dist build out .output/public public; do if [ -d "${workDir}/$d" ]; then WEBROOT="${workDir}/$d"; break; fi; done`;

/** Bash for right after the build of a static site: a wrong output folder is reported while the old version still runs. */
export function checkOutput(s: DeploySpec, workDir: string): string {
  const suggest = `(find . -maxdepth 5 \\( -name node_modules -o -name .git \\) -prune -o -name index.html -printf '%h\\n' 2>/dev/null || true) | sed -n '1,10{s|^\\./||;s|^|  |;p}'`;
  if (s.outputDir) {
    const dir = s.outputDir === '.' ? workDir : `${workDir}/${s.outputDir}`;
    return `if [ ! -d ${sq(dir)} ]; then
  echo "The output folder ${s.outputDir} does not exist after the build. Folders with an index.html:"
  ${suggest}
  exit 1
fi`;
  }
  return `${findWebroot(workDir)}
if [ ! -e "$WEBROOT/index.html" ] && [ ! -e "$WEBROOT/index.php" ]; then
  echo "Warning: no index.html in $WEBROOT. Set the output folder in the settings of this app. Folders with an index.html:"
  ${suggest}
fi`;
}

export const isProxied = (s: DeploySpec) => !!s.startCmd || s.engine === 'docker' || s.engine === 'nixpacks';

/**
 * Bash functions that write an app's site.
 * - site_apply: writes the config only when the app's own settings changed, so edits by hand and by Certbot stay. A
 *   rewrite keeps HTTPS while the certificate is valid. A config that Nginx rejects is replaced by the previous one.
 * - site_ssl: the only place that asks Certbot for a certificate, and only when the site has no valid one.
 * - site_remap <port>: proxies to another port than the configured one, until the next site_apply.
 */
function siteFunctions(o: SiteOptions): string {
  const site = `7server-${o.appName}`;
  const dir = `/etc/nginx/7server/${o.appName}`;
  const extra = `  include ${dir}/*.conf;`;
  const body = (o.proxied
    ? proxyLocation(o.port!)
    : `  root $WEBROOT;
  index index.php index.html;
  location / { try_files \\$uri \\$uri/ $FALLBACK; }
$PHPBLOCK`) + `\n${extra}`;
  // The internal health check and Cloudflare Tunnel reach a static site on its own port. That is a block of its own:
  // Certbot turns every plain HTTP listen of the block it edits into a redirect.
  const ownPort = !o.proxied && o.domain && o.port ? `
server {
  listen ${o.port};
  server_name _;
${body}
}` : '';
  const name = o.domain || '_';
  return `SITE=/etc/nginx/sites-available/${site}
SITE_LINK=/etc/nginx/sites-enabled/${site}
SITE_DIR=${dir}
WEBROOT=${sq(o.workDir)}; FALLBACK=/index.html; PHPBLOCK=""
${o.proxied ? '' : `${findWebroot(o.workDir, o.outputDir)}
if [ -f "$WEBROOT/index.php" ]; then
  SOCK=$(ls /run/php/php*-fpm.sock 2>/dev/null | head -n 1 || true)
  FALLBACK='/index.php?$query_string'
  if [ -n "$SOCK" ]; then PHPBLOCK="  location ~ \\.php\$ { include snippets/fastcgi-php.conf; fastcgi_pass unix:$SOCK; }"; fi
fi
`}
nginx_reload() { systemctl reload nginx 2>/dev/null || nginx -s reload; }
site_has_ssl() { grep -qsE '^[[:space:]]*ssl_certificate[[:space:]]' "$1"; }
# <certificate> <key>: usable for this domain and not expired. Without openssl, existing files have to do.
site_cert_ok() {
  [ -s "$1" ] && [ -s "$2" ] || return 1
  command -v openssl >/dev/null 2>&1 || return 0
  openssl x509 -checkend 3600 -noout -in "$1" >/dev/null 2>&1 && openssl x509 -noout -checkhost ${sq(name)} -in "$1" 2>/dev/null | grep -q 'does match'
}
# Sets CERT and KEY from the ssl_certificate lines of a config.
site_cert_of() {
  CERT=$(awk '$1=="ssl_certificate"{gsub(/[;\\x22\\x27]/,"",$2); print $2; exit}' "$1" 2>/dev/null || true)
  KEY=$(awk '$1=="ssl_certificate_key"{gsub(/[;\\x22\\x27]/,"",$2); print $2; exit}' "$1" 2>/dev/null || true)
}
site_find_cert() {
  local d
  site_cert_of "$1"
  site_cert_ok "$CERT" "$KEY" && return 0
  for d in /etc/letsencrypt/live/${o.domain} /etc/letsencrypt/live/${o.domain}-0*; do
    CERT=$d/fullchain.pem KEY=$d/privkey.pem
    site_cert_ok "$CERT" "$KEY" && return 0
  done
  CERT="" KEY=""
  return 1
}
site_render() {
  echo "# 7server-config $1"
  if [ -z "$CERT" ]; then
    cat <<NGINX_EOF
server {
  listen ${o.domain ? 80 : o.port};
  server_name ${name};
${body}
}${ownPort}
NGINX_EOF
    return
  fi
  local opts=""
  if [ -f /etc/letsencrypt/options-ssl-nginx.conf ]; then opts="  include /etc/letsencrypt/options-ssl-nginx.conf;"; fi
  if [ -f /etc/letsencrypt/ssl-dhparams.pem ]; then opts="$opts
  ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;"; fi
  cat <<NGINX_EOF
server {
  listen 80;
  server_name ${name};
  location / { return 301 https://\\$host\\$request_uri; }
}
server {
  listen 443 ssl;
  server_name ${name};
  ssl_certificate $CERT;
  ssl_certificate_key $KEY;
$opts
${body}
}${ownPort}
NGINX_EOF
}
# Returns 1 when Nginx rejects the new config, or with "strict" also when another site's config is broken.
site_apply() {
  local id current="" old="$SITE" had="" linked="" out
  mkdir -p /etc/nginx/sites-available /etc/nginx/sites-enabled "$SITE_DIR" || return 1
  [ -e "$SITE_DIR/extra.conf" ] || cat > "$SITE_DIR/extra.conf" <<'NGINX_EXTRA_EOF'
# Your own Nginx settings for ${o.appName}, inside its server block. 7Server never changes this file. For example:
# client_max_body_size 50m;
# proxy_read_timeout 300s;
NGINX_EXTRA_EOF
  id=$(printf '%s' "${name}|${o.port ?? ''}|$WEBROOT|$FALLBACK|$PHPBLOCK" | cksum | tr ' ' '-')
  if [ -f "$SITE" ]; then
    had=1
${o.proxied ? `    sed -i 's|\\(proxy_pass http://127\\.0\\.0\\.1:\\)[0-9]*; # 7server: .*|\\1${o.port};|' "$SITE"
` : ''}    current=$(sed -n 's/^# 7server-config //p' "$SITE" | head -n 1)
${o.proxied && o.domain ? `    # Written before configs had an id: keep it when it already serves this domain and port.
    if [ -z "$current" ] && grep -qE '^[[:space:]]*server_name[^;]*[[:space:]]${o.domain.replace(/\./g, '\\.')}[[:space:];]' "$SITE" && grep -qF 'proxy_pass http://127.0.0.1:${o.port};' "$SITE"; then
      sed -i -e "1i # 7server-config $id" -e '0,/location \\/ {/s||include ${dir}/*.conf;\\n  location / {|' "$SITE"
      current=$id
    fi
` : ''}  elif [ -n "$SNAP" ] && [ -f "$SNAP/nginx$SITE" ]; then
    old="$SNAP/nginx$SITE"
  fi
  if [ -e "$SITE_LINK" ] || [ -L "$SITE_LINK" ]; then linked=1; fi

  if [ "$current" = "$id" ]; then
    ln -sf "$SITE" "$SITE_LINK"
    if out=$(nginx -t 2>&1); then
      nginx_reload
      echo "Nginx: config for ${o.domain || `port ${o.port}`} is unchanged"
      return 0
    fi
    echo "$out"
    echo "Warning: the Nginx config has an error (see above), so Nginx was not reloaded."
    [ "$1" != strict ]
    return
  fi

  CERT="" KEY=""
${o.domain ? `  if [ "${o.autoSsl ? 1 : 0}" = 1 ] || site_has_ssl "$old"; then
    site_find_cert "$old" || ! site_has_ssl "$old" || echo "Warning: there is no valid certificate for ${o.domain}, so it is served over HTTP for now."
  fi
` : ''}  if [ -n "$had" ]; then
    cp -p "$SITE" "$SITE_DIR/previous.bak" || return 1
    echo "Nginx: the app's domain, port or folder changed; the previous config is in $SITE_DIR/previous.bak"
  fi
  site_render "$id" > "$SITE" || return 1
  ln -sf "$SITE" "$SITE_LINK"
  if out=$(nginx -t 2>&1); then
    nginx_reload
    echo "Nginx: ${o.domain || `static files on port ${o.port}`} configured"
    return 0
  fi
  echo "$out"
  # Is it this config, or was something else broken already?
  cp -p "$SITE" "$SITE_DIR/rejected.bak"
  if [ -n "$had" ]; then cp -p "$SITE_DIR/previous.bak" "$SITE"; else rm -f "$SITE"; fi
  [ -n "$linked" ] || rm -f "$SITE_LINK"
  if nginx -t >/dev/null 2>&1; then
    nginx_reload
    echo "Nginx rejected the new config (see above, saved as $SITE_DIR/rejected.bak). Check $SITE_DIR/extra.conf. The previous config is back."
    return 1
  fi
  if [ "$1" = strict ]; then
    echo "Nginx already had an error before this change (see above). Fix it first, then try again."
    return 1
  fi
  mv "$SITE_DIR/rejected.bak" "$SITE"
  ln -sf "$SITE" "$SITE_LINK"
  echo "Warning: Nginx has an error in another config (see above), so it was not reloaded. ${o.domain || 'The site'} works once that is fixed."
}
site_remap() {
  [ -f "$SITE" ] || return 0
  sed -i "s|proxy_pass http://127\\.0\\.0\\.1:${o.port};|proxy_pass http://127.0.0.1:$1; # 7server: the app does not listen on ${o.port}|" "$SITE"
  nginx -t 2>/dev/null && nginx_reload || true
}
${o.domain ? `site_ssl() {
  [ -f "$SITE" ] || return 0
  if site_has_ssl "$SITE"; then
    site_cert_of "$SITE"
    if site_cert_ok "$CERT" "$KEY"; then echo "HTTPS: the certificate for ${o.domain} is valid"; return 0; fi
  fi
  if ! command -v certbot >/dev/null 2>&1; then
    echo "Warning: Certbot is not installed, so ${o.domain} has no HTTPS (install Certbot from Software)"
    return 0
  fi
  echo "Requesting a Let's Encrypt certificate for ${o.domain}..."
  certbot --nginx -d ${o.domain} --non-interactive --agree-tos --register-unsafely-without-email --redirect || echo "Warning: the certificate request failed. Check that the DNS record of ${o.domain} points to this server."
}` : ''}`;
}

export function nginxSite(s: DeploySpec, workDir: string): string {
  const proxied = isProxied(s);
  if (!s.domain && proxied) return 'echo "No domain set: skipping Nginx"';
  return `${siteFunctions({ appName: s.appName, domain: s.domain, port: s.port, proxied, workDir, outputDir: s.outputDir, autoSsl: wantsSsl(s) })}
if ! command -v nginx >/dev/null 2>&1; then
  echo "Nginx is not installed: skipping reverse proxy"
else
  site_apply || exit 1
${(s.exposure === 'tunnel' && s.domain) ? `  if command -v cloudflared >/dev/null 2>&1; then
    echo "Registering route in Cloudflare Tunnel for ${s.domain}..."
    CF_CFG=""
    for p in /etc/cloudflared/config.yml /etc/cloudflared/config.yaml /root/.cloudflared/config.yml ~/.cloudflared/config.yml; do
      if [ -f "$p" ]; then CF_CFG="$p"; break; fi
    done
    if [ -n "$CF_CFG" ]; then
      node -e '
const fs = require("fs");
const [cfg, host, svc] = [process.argv[1], process.argv[2], process.argv[3]];
if (fs.existsSync(cfg)) {
  let content = fs.readFileSync(cfg, "utf8");
  let lines = content.split(/\\r?\\n/);
  let hostIdx = -1, fallbackIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l === "hostname: " + host || l === "- hostname: " + host) hostIdx = i;
    if (l.includes("http_status:404")) {
      let bIdx = i;
      for (let k = i; k >= Math.max(0, i - 2); k--) {
        if (/^\\s*-\\s+/.test(lines[k])) { bIdx = k; break; }
      }
      fallbackIdx = bIdx;
    }
  }
  if (hostIdx !== -1) {
    for (let j = hostIdx; j < Math.min(lines.length, hostIdx + 5); j++) {
      if (lines[j].trim().startsWith("service:")) {
        lines[j] = "    service: " + svc;
        break;
      }
    }
  } else {
    const newLines = ["  - hostname: " + host, "    service: " + svc];
    if (fallbackIdx !== -1) {
      lines.splice(fallbackIdx, 0, ...newLines);
    } else {
      lines.push(...newLines);
      lines.push("  - service: http_status:404");
    }
  }
  fs.writeFileSync(cfg, lines.join("\\n"), "utf8");
}
' "$CF_CFG" ${sq(s.domain)} ${sq(`http://localhost:${s.port}`)} 2>/dev/null || true
      CF_TUNNEL_NAME=${sq(s.tunnelName || '')}
      if [ -z "$CF_TUNNEL_NAME" ]; then
        CF_TUNNEL_NAME=$(grep -E '^[[:space:]]*tunnel:' "$CF_CFG" | head -n 1 | awk '{print $NF}')
      fi
      if [ -n "$CF_TUNNEL_NAME" ]; then
        cloudflared tunnel route dns "$CF_TUNNEL_NAME" ${sq(s.domain)} 2>&1 || true
      fi
      systemctl restart cloudflared 2>/dev/null || pkill -HUP cloudflared 2>/dev/null || true
      echo "Cloudflare Tunnel: https://${s.domain} successfully routed to http://localhost:${s.port}"
    else
      echo "Notice: Cloudflare config.yml not found. Add route in Tunnels tab."
    fi
  else
    echo "cloudflared is not installed on this server."
  fi` : ''}
fi`;
}

/** Behind a tunnel, Cloudflare terminates HTTPS. */
export const wantsSsl = (s: DeploySpec) => !!s.autoSsl && !!s.domain && (s.exposure ?? 'public') === 'public';

export function buildPointDomainScript(opts: {
  appName: string;
  domain: string;
  port?: number;
  enableSsl?: boolean;
  /** The app's saved settings: the site is then the same one a redeploy would write. */
  spec?: DeploySpec;
}): string {
  const { appName, domain, port, enableSsl = true, spec } = opts;
  if (!appName || !/^[a-zA-Z0-9_-]+$/.test(appName)) {
    throw new Error('Invalid app name: only letters, numbers, hyphens, and underscores are allowed');
  }
  const cleanDomain = (domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!cleanDomain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(cleanDomain) || cleanDomain.includes('..')) {
    throw new Error('Invalid domain: must be a valid fully-qualified domain name');
  }
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error('Invalid port: must be between 1 and 65535');
  }
  const proxied = spec ? isProxied(spec) : !!port;
  const sub = (spec?.rootDir || '/').replace(/^\/+|\/+$/g, '');
  const site = siteFunctions({
    appName, domain: cleanDomain, port: spec?.port ?? port, proxied, autoSsl: enableSsl, outputDir: spec?.outputDir,
    workDir: `/var/www/${appName}${sub ? `/${sub}` : ''}`
  });
  // The port found on the server only counts when the app does not listen on its configured one.
  const remap = spec && proxied && port && port !== spec.port ? `answers() { (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null; }
if ! answers ${spec.port} && answers ${port}; then
  echo "Nothing answers on port ${spec.port}; using port ${port}"
  site_remap ${port}
fi
` : '';

  return `set -eo pipefail
echo "==> Configuring Nginx VirtualHost for ${appName} on ${cleanDomain}"
if ! command -v nginx >/dev/null 2>&1; then
  echo "Error: Nginx is not installed. Please install Nginx first from Software."
  exit 1
fi
SNAP=""
${site}
site_apply strict || exit 1
${remap}${enableSsl ? 'site_ssl\n' : ''}SCHEME=http
if site_has_ssl "$SITE"; then SCHEME=https; fi
echo "App ${appName} successfully pointed to $SCHEME://${cleanDomain}"
`;
}
