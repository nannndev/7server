# Changelog

All notable changes to **7Server** (`@nannndev/7server` on npm and `ghcr.io/nannndev/7server`) are documented here.

---

## v0.12.0 — One Firewall Page for All Servers & a Closed Port on Docker

### Before you update
- **Docker: update `docker-compose.yml` too.** The files from v0.4.0 to v0.11.0 opened port 5001 on every network, also past UFW. The new file opens it on the machine itself only. A new image alone does not close the port. In the folder with the file:
  ```bash
  git pull && docker compose pull && docker compose up -d
  ```
  Without Git, replace the file with the [new one](https://github.com/nannndev/7server/blob/main/docker-compose.yml). Your data stays.
- **After that, `http://SERVER-IP:5001` no longer opens**, neither for the dashboard nor for apps on other machines that use the AI gateway. Use Nginx or Caddy with HTTPS, or an SSH tunnel. A proxy in another container needs a Docker network it shares with 7Server, and then reaches it at `http://7server:5001`.
- **Docker reads `.env` again.** It was ignored since v0.4.0, so check what is in it. Move your own lines under `environment:` there. This needs Docker Compose 2.24 or newer.
- **Installed Docker before v0.4.0 and never changed the file?** Keep it. Its port is already closed, and its data is in another volume (`7server-data`), which the new file does not use.
- **Going back to v0.11.0** keeps everything.

### Firewall
- **A Firewall page for all servers.** It shows where UFW is on, off or missing, and warns when no rule allows SSH. All rules are in one list you can search by port, source or server.
- **Add rules to several servers at once**, up to 10 rules at a time. A preview shows for each server what is new, what is already there, and which rule has no effect because an older one comes first.
- Rules with a `DENY` go to one server first. If something fails, the remaining servers are not changed, and a change that cuts off SSH undoes itself, as in v0.11.0. Deleting rules stays on the page of each server.
- Outgoing, forwarded and IPv6 rules no longer count as the rule that keeps SSH open. Before, 7Server could let you delete the last real one.

### Docker
- The commands on the setup and sign-in screens work again. They named a service that no longer exists.

### Dashboard
- When a proxy in front of 7Server answers with an error page, the message now names the HTTP status.
- The role table on the Users page now says that operators can manage the firewall. They always could.

### Documentation
- The pages about apps, Docker, databases, backups, processes and Cloudflare Tunnel are now in Indonesian too. Dead links and outdated install steps are fixed.

---

## v0.11.0 — Firewall Changes That Undo Lockouts, Node.js per App & a Lighter Dashboard

### Before you update
- **Scripts that use the API:** the `error` texts of sign-in, users, Git, firewall and monitoring changed and are now always in English. Use the new `code` field instead. Some answers have another status: an unknown user or session is 404, ending someone else's session is 403, and errors from GitHub are 400. A two-factor step that took too long answers `MFA_EXPIRED`.
- **Some firewall changes take a few seconds longer**, because 7Server logs in again before it keeps them.
- **The deploy wizard no longer upgrades the Node.js of the server** for an app that has its own version.
- **Going back to v0.10.0** keeps everything. Apps with their own Node.js version use the one of the server from their next deploy.

### Firewall
- **Changes that cut off SSH undo themselves.** When you delete a rule, add a `DENY` rule or turn UFW on, 7Server logs in again on a new connection. If that fails, the server puts the old rules back after 40 seconds, even when 7Server is offline. It does not cover `ufw` commands in the terminal or from Copilot, or a server that restarts during those 40 seconds.
- Changes to one server run one after the other.

### Deploys
- **A Node.js version for each app**, such as `22` or `22.11.0`, in the wizard and in App Settings. It is used for the build, the app, its workers and its scheduled jobs, and is filled in from `.nvmrc`, `.node-version` or `package.json`. Apps without one use the Node.js of the server, as before.
- 7Server warns when a version does not fit the project or no longer gets security fixes.
- PM2 always runs on the Node.js of the server, so one app cannot affect the others.

### Dashboard
- **Opens faster.** The sign-in screen now downloads 186 kB instead of 641 kB. The other pages follow in the background.
- **Errors in your language** for sign-in, users, Git, firewall and monitoring, and for what the wizard finds in a repository.
- Errors from GitHub and failed test notifications now say what is wrong.
- When the two-factor step takes too long, the sign-in says so instead of calling the code wrong.

### Updates on Linux
- **`7server update` now restarts the service and keeps its port, host and your own changes to it.** Before, the old version kept running until the next restart, and the service was set back to port 5001 on all addresses.

---

## v0.10.0 — A Year of Metrics, Faster SSH & a New Sign-in Screen

### Before you update
- **SSH connections stay open for a while.** 7Server now keeps a connection for 90 seconds after the last command and uses it again. Set `SSH_IDLE_SECONDS` to change that, or to `0` to connect for every command as before.
- **Going back to v0.9.0** keeps everything except the metric history, which starts empty there.

### Speed
- **Commands share SSH connections.** In our test with a delay of 40 ms to the server, a command went from 393 to 85 ms, and opening a folder from 689 to 377 ms. The server also sees far fewer logins.
- Downloads, S3 uploads and the terminal keep a connection of their own, so they do not slow down the rest.
- A download now stops on the server when you close the browser tab.

### Monitoring
- **CPU, RAM and disk history for up to a year.** The chart on a server's Overview now also shows 7 days, 30 days and 1 year. Short peaks stay visible in the long views. The last 24 hours you already have are kept.
- `METRICS_KEEP_DAYS` sets how long the history is kept (365 days).
- A connection that breaks while measuring is no longer drawn as 0%.

### Dashboard
- **New sign-in and first-start screens**, with larger fields, errors next to the field and in your language, and help for a forgotten password. The first start says where to find the setup code.
- **No more white scrollbars** in the dark theme.
- Colors in the dashboard now follow its own theme button. Before, some followed the theme of your system.

---

## v0.9.0 — Migrations, Workers, Several Domains & Calmer Alerts

### Before you update
- **Post-deploy commands of Docker apps now run in the app's container**, not on the server. Check them before the next deploy. A command that calls `docker` itself still runs on the server.
- **Docker deploys clean up after themselves.** Unnamed images of the app are removed, and Docker's build cache is cut to 5 GB for the whole server, including builds you run yourself. Set `DEPLOY_BUILD_CACHE_GB` to keep more, or to `0` to never clean up.
- **A deploy needs 1 GB of free disk space** (`DEPLOY_MIN_FREE_MB`). With less, it stops before it changes the app.
- **A missed backup starts right after the update**, if 7Server was not running when it was planned. A profile with an invalid schedule, which never ran, now sends one alert.
- **Alerts come a little later.** A server or site has to fail 2 checks in a row, and CPU, RAM and disk have to stay high for 5 minutes. Set 1 check and 0 minutes under Monitoring for the old behavior. Problems that are going on during the update are sent once more.
- **Going back to v0.8.0** keeps servers, app settings and uptime addresses, but its deploy history is empty and the uptime history starts again.

### Security
- **Copilot asked too little in Agent mode.** Commands that change something could run without asking when they were hidden behind a read-only one, such as `ls & rm -rf /srv/x`. Copilot also reads logs that others can write to, so update soon if you use Agent mode.
- **Compose apps with OpenSearch got a fixed admin password** that is public in this repository. New apps get a random one. An app that is already deployed keeps its password: set `OPENSEARCH_INITIAL_ADMIN_PASSWORD` under *Edit .env* and change it in OpenSearch too.

### Deploys
- **Pre-release command**, for example for database migrations. It runs before the new version starts; if it fails, the old version keeps running.
- **Workers and scheduled jobs** per app, for PM2, Docker and Compose. 7Server suggests them from a `Procfile` and for Laravel.
- **Several domains per app**, each showing the app or redirecting to the main domain, with one certificate for all. `www` is one click.
- **Nginx options** that survive a redeploy: largest upload, request timeout, responses without buffering, and gzip with browser caching for built files.
- **App Settings** can now change the domain and automatic HTTPS too.
- **Full deploy logs** with search and download, the commit message and the time per stage. Each app keeps its last 50 deploys (`DEPLOY_HISTORY_KEEP`).
- A full disk is named as the reason when it made a deploy fail.
- Laravel projects with a `package.json` are detected as Laravel, not as Vite or Node.js.

### Monitoring
- **Uptime monitors for TCP ports**, and for websites an expected status and a text that has to be on the page. Each monitor can have its own name, interval and timeout.
- **Response time chart** of the last 24 hours or 7 days.
- **Fewer false alerts**: no flapping around a limit, no repeats after a restart, no recovery messages for problems that did not end, and no alerts that stay after a server or domain is removed.

### Backups
- **Time zone per backup profile**, and a field for your own cron expression. Schedules that are invalid or never come up are refused.
- **Missed backups** run as soon as 7Server is back, or only send an alert. A scheduled backup that was cut off by a restart is reported as failed.
- Profiles can be edited, and the list shows the next backup.

### Fixes
- The dashboard no longer stays blank after an update. If yours is blank after an earlier update on Windows, run `7server update` once more.
- A saved GitHub token that can't be read no longer signs you out.

---

## v0.8.0 — One-Click Auto-Deploy & Deploy Alerts

### Before you update
- **Deploy alerts are on.** If Discord, Telegram or a custom webhook is set up under Monitoring, failed deploys are now sent there, with the last lines of the log. Turn it off per app in the *Auto-Deploy Webhook* dialog.

### Security
- Updated `ws`. Before, a signed-in user who may open a terminal could use up the server's memory with a flood of pings.

### Deploys
- **Auto-deploy with one click**: 7Server adds the webhook on GitHub, from the wizard or for an existing app. It also updates it when the secret changes and removes it with the app.
- **Watched paths**: in a monorepo, a push only deploys the apps whose folders it changes.
- **`[skip deploy]`** in the commit message skips a push.
- **Latest webhook calls** shows the last 20 calls per app, and why a push was not deployed.
- **Deploy alerts** when a deploy fails and when it works again, or for every deploy. Values from `.env` are hidden in the log excerpt.
- **Commit status on GitHub**: pending, success, or the stage that failed. On by default for apps whose webhook 7Server set up.

---

## v0.7.0 — Safer Deploys, App Settings & Backup Jobs

### Before you update
- **Lockfiles are followed exactly.** An app whose lockfile does not match `package.json` fails on its next deploy; the running version stays up. Update the lockfile, or turn on *Allow installs to change the lockfile* for that app.
- **HTTP errors fail a deploy.** With a custom health check path, a 4xx answer (for example 401) no longer counts as healthy. Correct the path or set the expected status.
- **PM2 apps run as the SSH user, not root.** An app that needs a port below 1024 or root-only files may need a change.
- **Roles are enforced on every route.** Operators can no longer change alert settings or import and export servers. Reading file contents needs the same permission as writing.
- **Removing an app keeps its Docker volumes.** Delete them from the Docker tab.
- **Folder and SQLite backups have a new file name.** Older ones are no longer pruned automatically; delete them by hand.
- `.env` files are read, not executed: `$(command)` and `$NAME` are now literal for PM2 apps. `${NAME}` still works for variables of the same app.

### Security
- Role and server-scope checks on all remaining routes, including SSH keys, fail2ban, files, databases and server export.
- Task scripts, which can hold `.env` values, are readable only by their owner and deleted after a cancel. Servers where a task was cancelled before may still have some: `sudo rm -f /tmp/__7server_setup_*.sh` while no task is running.
- New backup archives are readable only by the SSH user.

### Deploys
- **App settings**: change the branch, folders, commands, port and health check of a deployed app without the wizard. Changes that are not live yet are listed.
- **A failed or cancelled redeploy keeps the previous version running**, for PM2, Docker and Compose.
- **Deploys continue when the browser disconnects.** Running deploys appear in Background Tasks with a live log and a cancel button, whoever started them.
- **One deploy per app at a time**, at most two per server. Only the newest waiting push runs.
- **Roll back to any commit in the history**, optionally with the settings of that deploy and auto-deploy paused.
- **Health check settings**: expected status, startup timeout, or no HTTP check for workers.
- **Python**: one virtualenv per app, with support for uv, Poetry and Pipenv.
- **Static sites**: the output folder can be set, for example `dist/my-app/browser`.
- **Nginx**: manual edits and HTTPS survive a redeploy. Own directives go in `/etc/nginx/7server/<app>/extra.conf`.
- **PM2 apps start again after a server reboot**, from their next deploy on.
- Special characters and multi-line values in `.env` reach the app unchanged, and saving `.env` offers the restart or redeploy it needs.
- Webhooks ignore tags, other branches and deleted branches.
- Deploying or removing `shop` no longer touches `shop-admin`.

### Backups
- **Backups and restores run as background jobs** with progress, cancel and a time limit per backup (240 minutes by default).
- A failed dump is reported and no longer replaces or prunes good backups.
- Backups work for SSH users with sudo.
- A lost SSH connection no longer counts as a successful backup.
- Faster S3 uploads.

### Firewall
- The firewall panel works again, with exact SSH port detection to avoid lockouts. Failed `ufw` commands are shown.

---

## v0.6.3 — Windows Update & Version Detection
- The dashboard shows the version that is really running.
- `7server update` on Windows no longer leaves a half-deleted installation behind.

## v0.6.2 — Windows Dashboard Fix
- The dashboard loads when 7Server is installed in a folder that starts with a dot, such as `.7server`.

## v0.6.1 — Telemetry Charts & Container Metrics
- New telemetry charts and sparklines in the server overview.
- Live CPU, memory and network usage per Docker container.
- Animated dark/light theme transitions.

---

## v0.6.0 — Off-site S3 Backups, Uptime History & Status Page, Security Update Alerts

### Backups
- **Off-site S3 destinations**: AWS S3, Cloudflare R2, Backblaze B2, MinIO, DigitalOcean Spaces. The secret key is encrypted at rest and never sent back to the browser; saving a destination runs a write/delete connection test. Admins only.
- **Copy backups off-site**: pick a destination in *Backup Now* or in a scheduled profile. The archive streams from the VPS over SFTP into a multipart upload, one folder per server in the bucket. Retention also prunes old archives in the bucket.
- **Cloud (S3) tab**: list, download, delete, and *Copy to server* (puts the archive back in `/var/backups/7server` so the normal restore can use it).
- **Built-in scheduler**: saved backup profiles now run on their cron schedule from 7Server itself (no crontab on the VPS), show the last run and status, and send an alert when a run fails.
- Fixed: backup file names had a double dot before the extension.

### Monitoring
- **Custom uptime URLs**: add any `http(s)` URL next to the nginx domains found automatically (admins only).
- **Uptime history**: 24 h and 7 d uptime plus the last 30 checks for every domain.
- **Public status page** at `/status/<token>`: off by default, shows only the domains you tick, by host name, without server names. *New link* revokes the old one.
- **Security update alerts**: every 6 hours each server's pending `apt` updates are read (no `apt update`, so the dpkg lock is never taken). Fleet cards show the count; pending security updates raise an alert with its own notification toggle.
- **AI check on alerts** (opt-in): when a CPU, RAM, disk or site-down alert fires, a fixed read-only diagnostic runs on the server and the Copilot sends a short root-cause summary to the alert channels. The model never chooses commands; at most once per alert every 30 minutes.
- **ntfy**: custom webhooks pointing at `ntfy.sh` or `ntfy.*` get plain-text pushes with title and priority.

---

## v0.5.0 — Two-Factor Login, Cancelling Deploys & a Windows Installer

### Security
- **Two-factor login (TOTP)** with an authenticator app and recovery codes. `7server reset-2fa` turns it off for a user who is locked out.
- The browser session is an `HttpOnly` cookie, with protection against requests from other sites (CSRF).
- Repeated failed logins are blocked for longer and longer.
- Strict security headers, and terminal connections that need a ticket that works once.

### Deploy
- **Cancel a deploy or a background task** while it runs. The processes on the server are stopped too.
- **Auto-deploy webhooks** can be registered on GitHub from the dashboard.
- **Nixpacks** builds apps that have no Dockerfile.
- Compose services behind a profile, such as developer tools, stay off unless you enable them. MinIO images that are no longer published are replaced.

### Installing
- **Windows installer**: `install.ps1` in PowerShell, without Docker.
- **`7server update`** updates an installation on every platform.
- The npm package is now `@nannndev/7server`.

---

## v0.4.0 — Redeploy & Rollback, More Alert Channels & Cloudflare for Copilot

### Deploy
- **Saved deploy settings** with encrypted env variables, **Redeploy**, a deploy history and **rollback** to an earlier commit.
- **Auto-deploy** on every push to GitHub, a health check path of your own, and a command that runs after the deploy.
- Live app logs and an editor for `.env`.
- The **Apps** tab shows whether each app is running.
- Fixed: redeploying a Compose stack no longer deletes its volumes, and the cleanup no longer removes containers of other apps.

### Monitoring
- **Telegram** and **custom webhooks** next to Discord, with a choice per kind of alert.
- **Alert history** in which alerts can be acknowledged.
- A notice in the dashboard when a new version is out.

### AI
- **Cloudflare for Copilot**: with an API token, Copilot can read and change DNS records, tunnels, SSL settings and the cache. Changes wait for your approval.
- **AI Gateway**: turn single accounts and keys on or off, add your own model IDs, try models in the Playground, and see usage and cost. DeepInfra and SambaNova are new providers.

### Security and installing
- A **deploy user** without root rights that owns `/var/www`, created with one click in the **Security** tab.
- Fixed: the login stayed locked after the 60 seconds were over.
- **Linux installer** (`install.sh`) and a **Homebrew** tap.

---

## v0.3.1 — Universal AI Gateway 2.0, Multi-Account Rotation, Custom `SKILL.md` & `/compact`

### Universal AI Gateway (27 Built-In Providers)
- **8 OAuth Subscription Providers**: Added **Kimi Code** (`km/`), **Kilo Code** (`kc/`), **Muse / Koda CLI** (`ms/`), and **Nous Portal** (`ns/`) alongside **Claude Pro/Max** (`cc/`), **ChatGPT / Codex** (`cx/`), **GitHub Copilot** (`gh/`), and **Gemini CLI** (`gc/`).
- **19 API-Key & OpenAI-Compatible Providers**: Added first-class support for **Groq**, **Mistral**, **xAI Grok**, **Together AI**, **Fireworks**, **Cerebras**, **Perplexity**, **Moonshot Kimi**, **Alibaba Qwen (DashScope)**, **Z.ai GLM**, **MiniMax**, **NVIDIA NIM**, **Cohere**, **Nebius**, **SiliconFlow**, **Hyperbolic**, and **DeepInfra** alongside **OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**, and **Ollama**.
- **Multi-Account Ordered Rotation (`#1 → #2 → #3`)**:
  - Connect unlimited OAuth subscription accounts or API keys per provider (`+ Add Account` / `+ Add Another Key`).
  - Reorder account priority anytime using `↑` / `↓` controls.
  - Automatic per-account `429` rate-limit cooldown and sub-second rotation to the next account before falling back to secondary combo providers.
  - Per-account live quota bars and status badges.

### AI SRE Copilot — Vibe-Code on Server, Custom `SKILL.md` & `/compact`
- **Built-in `devops-engineer` Skill**: Ships with the *Build / Deploy / Ops Hats* methodology and 7-step operational loop (*Observe → Correlate → Root Cause → Minimal Fix → Verify → Harden*) enabled by default.
- **Custom Skills (`SKILL.md`)**: Paste raw `SKILL.md` files (with YAML frontmatter `name` & `triggers`) or author custom SRE playbooks directly in **Copilot Drawer → Agent Settings**.
- **Context Compaction (`/compact` & Auto-Compaction)**:
  - Interactive `/compact` slash command and quick `Compact` pill button condense older messages into an expandable **Context Compacted** summary card.
  - Automatic backend compaction (`compactCopilotHistory`) trims older `UNTRUSTED_OUTPUT` terminal blocks to preserve token budget during long debugging sessions.
- **Sudo Password Support, Pre-Publish Survey & Opt-in Auto-Run**:
  - Approved `sudo` commands automatically use the server's saved sudo password.
  - Surveys active ports, Nginx vhosts, and Cloudflare Tunnels before exposing apps in `/var/www`.
  - Opt-in Auto-Run mode with confirmation dialog.
- **Animated Cyber-SRE Mascot & Server-Pinned Conversations**:
  - Expressive floating AI Copilot mascot bubble with live status visors (`idle` blinking/glancing, `thinking` wave, `executing` `>_` command ticker, `approval` `! !` alert, and `done` `^ ^` badge) while the drawer is closed.
  - Active Copilot conversations stay pinned to their target server even when browsing other servers in the dashboard, with a 1-click switch banner and per-chat server badges in History.

### UI, Branding & Infrastructure
- Added crisp SVG brand icons (`BrandIcon`) for all 27 AI providers across the Dashboard, Landing Page, and Documentation.
- Fixed Docker multi-stage Dockerfile detection during Git deployments.
- Improved squircle brand icon transparency and dark-mode SVG favicon contrast.

---

## v0.2.0 — Cloudflare Tunnels, Git Deploy Studio, 3D Views & Privacy Mode

- **Zero-Trust Cloudflare Tunnels**: 1-click Zero Trust connector and visual ingress route map to expose local webapps behind NAT without opening firewall ports.
- **Full-Width Git Deployment Studio**: Connect GitHub Personal Access Tokens, auto-detect frameworks & monorepo subfolders, pre-install missing runtimes, and stream live build & health-check logs.
- **Automated Let's Encrypt SSL with DNS Pre-Flight**: Validates public DNS A-records before running Certbot to prevent rate-limit lockouts.
- **3D Fleet Visualization**: Interactive 3D Server Rack, 3D Isometric Resource Matrix, and 4-Layer Service Topology Graph.
- **Database Workbench**: Browse tables, run queries, and view interactive ER Diagrams for PostgreSQL, MySQL/MariaDB, MongoDB, Redis, and SQLite.
- **Screencast Privacy Mode**: 1-click toggle in the top bar blurs sensitive server IPs, domains, file paths, local ports, and tokens with hover-to-reveal.

---

## v0.1.1 — Initial Open-Source Release

- **Agentless SSH Architecture**: Connect any Linux VPS over standard OpenSSH (port 22) with zero background daemons installed on target nodes.
- **Local Encrypted Vault**: SQLite storage (`7server.db`) with AES-256-GCM encryption (`secret.key`) for SSH keys, passwords, and tokens.
- **Multi-Tab Browser Terminal & SFTP File Manager**: Full `xterm.js` WebSocket shell with command shortcuts and visual file editor.
- **Workloads & Operations**: Docker containers/images/Compose management, PM2 & systemd service control, visual Crontab scheduler, UFW firewall manager, and scheduled backups.
- **RBAC & Security Audit Trail**: Admin, Operator, and Viewer roles with per-server access scopes, active session revocation, Discord webhook alerts, and CSV audit log export.

