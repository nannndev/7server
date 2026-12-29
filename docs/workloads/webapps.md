# Web Apps, Git Deployment & Monorepo Stacks

7Server deploys applications straight from GitHub to your servers over SSH. Pick a repository, check the detected settings, and 7Server clones, builds, starts and (optionally) puts Nginx and a Let's Encrypt certificate in front of the app. Nothing is installed on the server except the software the app itself needs.

<img class="only-light" src="/screenshots/apps-light.png" alt="Apps tab listing projects in /var/www">
<img class="only-dark" src="/screenshots/apps-dark.png" alt="Apps tab listing projects in /var/www">

---

## Overview

Deploys are started from the **Apps** tab of a server (**Deploy New App**) and run through a 3-step wizard: **Select Repository → Configure & Build → Live Deployment**. The deploy runs on 7Server itself, not in your browser: you can reload, close the tab, or lose the connection, and it goes on. Deploys that are running appear in **Background Tasks** with their live log and a cancel button, also when they were started by a push, another user, or another device. When 7Server itself restarts, a running deploy is marked as failed in the history. A deploy that takes longer than 30 minutes is stopped on the server.

```mermaid
flowchart LR
    A[GitHub Repository] --> B[7Server Wizard]
    B --> C{Deployment Mode}
    C -->|Single App| D[One app]
    C -->|Monorepo| E[⚡ Deploy Stack]
    D --> F[PM2 or Docker]
    E --> F
    F --> G{Exposure}
    G -->|Public domain| H[Nginx + Let's Encrypt]
    G -->|Cloudflare Tunnel| I[Tunnel ingress route]
    G -->|None| J[Served on its port]
```

---

## Connecting GitHub

- **Personal Access Token (PAT)**: paste a token; the wizard links to GitHub with the needed scopes preselected.
- **GitHub OAuth**: available once you save a GitHub OAuth client ID and secret in 7Server.
- **Repository browser**: lists the repositories your account can access (personal and organization, public and private).
- **Branch selection**: pick any branch of the repository.

GitHub is the only Git provider today. Private repositories are cloned with the token sent as an HTTP header, so it is not written into `.git/config`.

<img class="only-light" src="/screenshots/deploy-light.png" alt="Connect GitHub with a personal access token">
<img class="only-dark" src="/screenshots/deploy-dark.png" alt="Connect GitHub with a personal access token">

## Step 1: Pick a Repository

Repositories are grouped by account and organization, with filters for owner, language and visibility. Click **Import** on the one you want.

<img class="only-light" src="/screenshots/deploy-repos-light.png" alt="Repository picker grouped by account and organization">
<img class="only-dark" src="/screenshots/deploy-repos-dark.png" alt="Repository picker grouped by account and organization">

## Step 2: Configure

7Server inspects the branch and fills in everything it can: framework, install, build and start commands, a free port, and variables from `.env.example`. The panel on the right shows the server software this app needs; missing ones turn the button into **Install N missing & Deploy**.

<img class="only-light" src="/screenshots/deploy-config-light.png" alt="Configuration step with detected framework and required software">
<img class="only-dark" src="/screenshots/deploy-config-dark.png" alt="Configuration step with detected framework and required software">

---

## Framework Detection

When you select a repository (or a sub-folder of it), 7Server reads its manifests through the GitHub API and fills in suggested commands and a default port:

| Detected | Based on | Runs as | Default port |
| :--- | :--- | :--- | :--- |
| **Docker** | `Dockerfile` or a compose file (`docker-compose.yml`, `compose.yaml`, …) | Docker | port from compose / `EXPOSE`, else 3000 |
| **Next.js** | `next` dependency or `next.config.*` | PM2 | 3000 |
| **Nuxt** | `nuxt` dependency or `nuxt.config.*` | PM2 (`node .output/server/index.mjs`) | 3000 |
| **SvelteKit / Remix / Astro** | their packages in `package.json` | PM2 | 3000 (Astro 4321) |
| **Vite / SPA** | `vite`, `react-scripts` or `vue` without a server framework | Static files (no start command) | 3000 |
| **Node.js API** | Express, Fastify, NestJS, Hono or Koa | PM2 | 3001 |
| **Node.js** | any other `package.json` | PM2 | 3000 |
| **Laravel / PHP** | `composer.json` (Laravel via `laravel/framework`) | Nginx + PHP-FPM | 8000 |
| **FastAPI / Django / Flask** | the dependencies and the file that creates the app (`main.py`, `app/main.py`, `manage.py`, …) | PM2 (Uvicorn for FastAPI, Gunicorn for Django and Flask) | 8000 |
| **Python** | `requirements.txt`, `Pipfile`, `pyproject.toml`, `uv.lock`, `poetry.lock`, `main.py`, `app.py` | PM2 | 8000 |
| **Go** | `go.mod` | PM2 (`./app`) | 8080 |
| **Static** | none of the above | Static files | 3000 |

For Node.js projects the package manager follows the lockfile (npm, pnpm, Yarn or Bun). See [Lockfiles](#lockfiles). The Node.js version can be set per app. See [Node.js version](#node-js-version).

Every Python app gets its own virtualenv in `.venv`, so apps on one server can use different package versions. Install, build, start and post-deploy commands all run inside it: `python` and `pip` are the ones of the app. The install command follows the lockfile (`uv.lock`, `poetry.lock` or `Pipfile`, otherwise `requirements.txt`), and Uvicorn or Gunicorn is added when the project does not list it. If the start command cannot be detected, the wizard asks for it.

A compose file that only runs supporting services (a database or cache, no build) next to a Node.js or PHP app is treated as a **sidecar**: the app is deployed normally and `docker compose up -d` starts those services first.

### Node.js version

Every app can have a Node.js version of its own, in the wizard or later in **App Settings**. It is used for install, build, start, workers and scheduled jobs. Other apps, and the Node.js of the server, stay as they are.

- **What to enter:** `22` or `22.11` for the newest release of it, looked up at every deploy, or `22.11.0` for exactly that one. Empty means the version of the server.
- **Filled in for you:** the wizard takes the version from `.nvmrc` or `.node-version`. Without those it picks one that fits `engines.node` in `package.json`: the major version of the server if possible, otherwise the newest long-term release.
- **Warnings:** the wizard and the deploy log say when the version does not fit `engines.node`. The form also says when a version no longer gets security fixes.
- **Changing it** takes effect with the next deploy. If that deploy fails, the app goes back to the version it had.

7Server downloads each version from nodejs.org, checks it against the published checksum and keeps it in `/opt/7server/node` (about 200 MB each). A successful deploy of any app deletes the versions that no app has used for a day. PM2 is shared by all apps and always runs on the Node.js of the server, so that one is still needed.

Docker and Nixpacks apps get their Node.js version from the image instead.

### Lockfiles

Installs use exactly the versions in the committed lockfile (`npm ci`, `--frozen-lockfile` or `--immutable`), so two deploys of the same commit get the same packages. A plain `npm install` is run as `npm ci` for the same reason.

- **Out of sync:** when the lockfile does not match `package.json`, the deploy fails and says so. Run the install on your computer, commit the lockfile and deploy again. To install anyway, turn on **Allow installs to change the lockfile** in the wizard or in the app's **Auto-Deploy Webhook** settings.
- **No lockfile:** the install still runs, with a warning that versions can change between deploys.
- **Package manager version:** the version in the `packageManager` field of `package.json` is installed next to the server's own one (in `/opt/7server/node`) and used for install, build and start. Without the field, 7Server picks a pnpm or Yarn version that reads the format of the lockfile.

Commands that do more than a plain install, such as `npm install some-package` or `npm --prefix client ci`, run as typed.

You can switch to a different framework preset and edit every command and the port before deploying.

### Health check settings

| Setting | Default | Notes |
| :--- | :--- | :--- |
| **Health Check Path** | `/` | The path 7Server requests after the app starts. |
| **Expected HTTP Status** | `2xx,3xx,4xx` for `/`, `2xx,3xx` for any other path | Comma-separated codes, classes or ranges: `200`, `2xx`, `200-399`. |
| **Startup Timeout** | 60 seconds | 10 to 900 seconds. Raise it for apps that start slowly. |
| **No HTTP health check** | off | For apps that open no port, such as queue workers and bots. The deploy succeeds when the process keeps running for 16 seconds without being restarted. |

The settings are saved per app and used again by redeploys, rollbacks and auto-deploys. Change them later in [App Settings](#app-settings).

### Migrations, workers and scheduled jobs

What an app needs next to its web process. Set it in the wizard or later in [App Settings](#app-settings).

| Setting | What it does |
| :--- | :--- |
| **Pre-release command** | Runs after the build and before the new version starts, while the old version is still online. If it fails, the deploy stops and the old version keeps running. Use it for database migrations. |
| **Workers** | Processes that run next to the app, such as a queue worker: a name, a command and 1 to 10 instances. |
| **Scheduled jobs** | Commands that cron starts: a name, a schedule and a command. |
| **Post-deploy command** | Runs after the new version has started. |

The old version still answers requests while the pre-release command runs, so a migration should keep the database usable for it. Migrations are not undone when a later step of the deploy fails.

**Where the commands run.** Node.js, PHP and Python apps run them in the app's folder with the variables from `.env`. For Docker and Nixpacks they run in the app's image: the pre-release command in a temporary container, workers in containers of their own, scheduled jobs and the post-deploy command in the app's running container. With a compose file they use the app's service. 7Server finds it by its port and name and shows it in the log; set **Compose service** when it picks the wrong one.

::: warning Post-deploy commands of Docker apps
They used to run on the server and now run in the app's container. A command that calls `docker` or `docker-compose` itself still runs on the server, so `docker exec 7server-<app> …` keeps working.
:::

**Workers** are replaced on every deploy, so they always run the new code, and they are deleted with the app. They get a `SIGTERM` and 30 seconds to finish their job. A worker that stops or keeps restarting in the first 10 seconds fails the deploy, and the previous version comes back with its workers. In PM2 they are named `<app>.<worker>-<number>`, as containers `7server-<app>.<worker>-<number>`; in a compose stack they are the services `7server-<worker>`.

**Scheduled jobs** are written to `/etc/cron.d/7server-<app>` when a deploy succeeds. Schedules have five fields (minute, hour, day of month, month, day of week) or a name such as `@daily`, in the time zone of the server. If a run takes longer than the time to the next one, both run at the same time. The output goes to the system log: `journalctl -t 7server-<app>.<job>`. The server needs `cron`; without it, the deploy stops before it changes anything.

**Suggestions.** 7Server offers what it finds in the repository, and adds it only when you click **Add these**:

- `Procfile`: `release` as the pre-release command and every other entry except `web` as a worker
- Laravel: `php artisan migrate --force`, a queue worker (or Horizon) and the scheduler

---

## Environment Variables (.env)

1. **`.env.example` parsing**: keys from `.env.example`, `.env.sample` or `.env.template` in the selected folder are loaded into the form with their example values.
2. **Paste .env**: paste raw `KEY=value` text to fill the form in one go.
3. **Written with 0600 permissions**: on deploy, the variables are written to `.env` in the app folder, readable only by its owner. Keys from the repo's `.env.example` that you did not fill in keep their example value; your values win.
4. **Values arrive unchanged**: characters such as `&`, `$`, `;`, quotes and line breaks (private keys) reach the app exactly as entered, with PM2, Docker and Compose. `.env` is read, never executed. Two things have a meaning, as in any `.env` file: quotes around a whole value are not part of it, and `${NAME}` is replaced when `NAME` is another variable of the app.
5. **Unreadable files stop the deploy**: a quote that is never closed is reported with its line number instead of starting the app with half its variables.
6. **Port and host defaults**: `PORT` and `HOST=0.0.0.0` (plus the Nuxt/Nitro equivalents) are added unless you set them yourself.

---

## Ports

- When the wizard opens, 7Server reads the server's listening TCP ports and suggests the first free port at or above the framework default (80 and 443 are never suggested). If the port you typed is taken, a **Busy → Use :N** button offers the next free one.
- The deploy refuses to start an app on a port that another app already holds, instead of reporting someone else's app as healthy.

---

## Exposure: Domain, Tunnel or None

Under **Configure & Build** you choose how the app is reached:

- **Public domain**: Nginx serves the domain and Certbot requests a certificate. While you type the domain, a [DNS pre-flight check](/workloads/cloudflare-tunnel#dns-pre-flight-validation) shows whether it already points at the server.
- **Cloudflare Tunnel**: the hostname is added to the server's `cloudflared` ingress config and routed in Cloudflare DNS. See [Cloudflare Tunnel](/workloads/cloudflare-tunnel). This mode is preselected when `cloudflared` is running and the server's address is private or a Tailscale IP.
- **Other domains**: next to the main domain, an app can have up to 20 other domains. The wizard suggests the `www` version (or the one without it) with one click. With **Redirect to the main domain**, visitors are sent there and keep the path; without it, the domain shows the app itself. This works for a public domain and for a tunnel.
- **None**: no domain. The app is served directly on its port (it is started with `HOST=0.0.0.0`), and static sites get an Nginx server block on that port.

---

## Step 3: What a Deploy Does

<img class="only-light" src="/screenshots/deploy-running-light.png" alt="Live deployment with pipeline stages and streamed build log">
<img class="only-dark" src="/screenshots/deploy-running-dark.png" alt="Live deployment with pipeline stages and streamed build log">

The live view shows these pipeline stages with the streamed log:

0. **Install Server Software** (only when something is missing): git, Node.js, PM2, Docker/Compose, Nginx, Certbot, PHP/Composer, Python or Go, depending on the app. The Node.js of the server is only upgraded for an app without a [version of its own](#node-js-version) that asks for a newer one. On a non-root user, 7Server asks for the sudo password once (and can save it).
1. **Clone Git Repository**: shallow clone into `/var/www/<app>`. A redeploy fetches the branch and resets to it. An existing folder that is not a git checkout is never overwritten.
2. **Inject Environment (.env)**: writes `.env` as described above.
3. **Install Dependencies**
4. **Compile & Build Artifact**
5. **Process Manager & Port**: runs the [pre-release command](#migrations-workers-and-scheduled-jobs), then starts the app and its workers: PM2 (process named after the app, saved with `pm2 save`) or Docker (container `7server-<app>` with `--restart unless-stopped`, or the repo's compose stack).
6. **Reverse Proxy & Health Check**: writes the Nginx site, requests the certificate, then checks the app answers on its port.

Details that keep small servers and odd repos working:

- **Low memory**: on a server with less than ~3 GB RAM and no swap, a 2 GB swap file is created before building. If the kernel kills the build for running out of memory, the log says so.
- **No hanging builds**: install and build run without stdin and with `CI=1` and framework telemetry disabled, and print a heartbeat with free RAM every 30 seconds.
- **Docker port mapping**: for compose stacks, the app's published port is set to the port you chose, and other host ports that are already taken (for example a second Postgres on 5432) are moved to a free port on `127.0.0.1`.
- **Honest health check**: 7Server polls `http://127.0.0.1:<port>/` until the app gives a healthy answer or the startup timeout (60 seconds by default) is over. Server errors such as HTTP 500 do not count as healthy. Without a domain it also checks that a process on this server really listens on the port. On failure the log shows the last status, the start of the response and the app's recent logs, and the deploy is marked **failed**, not live. See [Health check settings](#health-check-settings).
- **Wrong port in the app**: if a PM2 app listens on a different port than configured, 7Server bridges the configured port to it with Nginx.
- **One deploy per app**: a deploy started while another one of the same app is running waits for it. Of several waiting pushes only the newest runs; the others are marked **skipped** in the history. At most 2 deploys run at the same time on one server.
- A deploy can run for up to 30 minutes.

### When it finishes

**PM2 apps come back after a reboot.** Apps run in the PM2 of the SSH user, also when 7Server uses sudo. At the end of a deploy, 7Server registers PM2 as a systemd service for that user (`pm2-<user>`) if it is not there yet. If that is not possible, the log shows a warning with the command to run. Apps deployed before this feature are covered after their next deploy.

**Redeploys keep the live version safe.** Before a redeploy changes anything, 7Server saves the current commit, build output, `.env` files, process or containers, and Nginx site. If the install or build fails, the running app is not stopped. If the new version fails to start or fails its health check, the previous version is started again. The copy is removed afterwards. It needs free disk space for the build output plus 1 GB; without it the log shows a warning. Database migrations run by a deploy are not undone.

**Disk space.** A deploy stops before it changes anything when the server has less than 1 GB free (`DEPLOY_MIN_FREE_MB`), so a build can't fill the disk that your databases use too. When a deploy fails because the disk is full, the log and the alert say so.

After each Docker deploy, 7Server removes the images of this app that no longer have a name, and cuts Docker's build cache to 5 GB (`DEPLOY_BUILD_CACHE_GB`), oldest first. Docker has one build cache for the whole server, so this includes builds you run yourself; they may take longer the next time. Images of other apps, containers and volumes are not touched. Rollbacks don't need old images: they build the commit again.

**History.** Each app keeps its last 50 deploys with the commit message, how long each stage took, and the full log, which you can search and download. Of a log over about 1 million characters, only the end is kept. Set `DEPLOY_HISTORY_KEEP` (5 to 1000) on the 7Server process to keep more or fewer. The latest successful deploy always stays, so there is something to roll back to. Deleting a server in 7Server deletes its deploy history.

**Rolling back.** The deploy history of an app has a **Rollback** button on every successful deploy. Any commit works as long as it still exists on GitHub, also when it is on another branch or older than the current clone. Two options:

- **Also restore the settings and env variables of that deploy** (off by default): uses the commands, env variables and health check settings saved with that deploy, and keeps them once the rollback succeeds. Domains, Nginx options, port, branch and watched paths stay as they are now. Deploys from before this feature have no saved settings.
- **Pause auto-deploy** (on by default when auto-deploy is enabled): otherwise the next push replaces the rollback. If the rollback fails, auto-deploy is turned on again.

A successful deploy shows **Visit App**. A failed one stops at the stage that broke, keeps the full log, and offers **Retry Deploy**, **Back to Configuration** and **Fix with AI Copilot**.

<img class="only-light" src="/screenshots/deploy-success-light.png" alt="Deployment successful with all stages done">
<img class="only-dark" src="/screenshots/deploy-success-dark.png" alt="Deployment successful with all stages done">

<img class="only-light" src="/screenshots/deploy-failed-light.png" alt="Deployment failed at the build stage, with retry and AI fix">
<img class="only-dark" src="/screenshots/deploy-failed-dark.png" alt="Deployment failed at the build stage, with retry and AI fix">

---

## Nginx & SSL

When a domain is set, or the app is static/PHP without a start command:

- The site is written to `/etc/nginx/sites-available/7server-<app>` and symlinked into `sites-enabled`.
- Apps with a process (PM2/Docker) are proxied with `proxy_pass http://127.0.0.1:<port>`, including WebSocket upgrade headers (`Upgrade`, `Connection "upgrade"`) and `Host` / `X-Real-IP` / `X-Forwarded-*` headers.
- Static and PHP apps are served from the first build folder found (`dist`, `build`, `out`, `.output/public`, `public`), with PHP-FPM when the root contains `index.php`.
- **Output Folder** sets that folder yourself, relative to the root directory, for example `dist/my-app/browser` for Angular or `_site` for Eleventy. If the build does not create it, the deploy stops before the running version is touched, and the log lists the folders that do contain an `index.html`.
- The config is only rewritten when the app's domains, port, folder or Nginx options changed. Otherwise a redeploy leaves the file alone, including your own edits and the HTTPS block from Certbot. After a rewrite, the old file is in `/etc/nginx/7server/<app>/previous.bak`.
- **Nginx options** in the wizard and in App Settings survive every redeploy:
  - **Largest upload**: Nginx allows 1 MB by default and answers larger requests with `413 Request Entity Too Large`.
  - **Request timeout**: how long the app may be silent before visitors get a `504`, 60 seconds by default.
  - **Send responses without buffering**: for live output such as AI answers or server-sent events.
  - **Compress text and cache built files**: turns on gzip, and lets browsers keep files with a hash in their name (`index-BxT3k9Qz.js`, `/_next/static/…`) for a year. Pages, other files and files where the app sets its own `Cache-Control` are not cached. On for new apps; apps from before this option keep it off until you turn it on.
- Other settings of your own go in `/etc/nginx/7server/<app>/extra.conf`. It is included in the app's server block and 7Server never changes it. For the options above, the value in App Settings wins.
- The config is checked with `nginx -t` before Nginx is reloaded. If Nginx rejects a new config, the previous one is put back and the deploy fails.
- With **Auto-issue Let's Encrypt SSL** on and a public domain, Certbot requests a certificate after the health check, and only when the site has no valid one. If the request fails (usually DNS not pointing at the server yet), the deploy logs a warning and the site stays on HTTP. With the option off, Certbot does not run. A site that already has a valid certificate keeps HTTPS either way.
- All domains of an app share one certificate. A domain without a DNS record is left out of the request and served over HTTP; redeploy once the record is there. If the request fails because one domain points elsewhere, the main domain still gets its certificate.
- After you remove a domain, the certificate still contains it, and Certbot can't renew it once that domain no longer points to the server. Before you remove the DNS record, run `certbot certonly --nginx --cert-name <main domain> -d <main domain> -d <other domains you keep>` on the server.
- A domain set with **Point Domain** is saved in the app's deploy settings, so the next redeploy keeps it. The app's other domains stay.

The **SSL & Certificates** tab lists certificates and flags the ones that expire within 30 days.

---

## Monorepo Stacks (`⚡ Deploy Stack`)

When the repository has deployable projects in sub-folders (any folder with a `package.json`, `composer.json`, `Dockerfile`, compose file, `requirements.txt`, `pyproject.toml`, `go.mod`, …), the wizard shows **Monorepo Detected** with two modes:

- **Single App**: pick one package folder and deploy it on its own.
- **⚡ Deploy Stack**: select several packages and configure each one separately: app name, framework preset, install/build/start commands, port (each package gets its own free port) and `.env`.

**Deploy Stack** deploys the selected packages **one after another**, each through the same pipeline as a single app. If one fails, the remaining ones are not started. The live view has a tab per service (`backend (:8001)`, `frontend (:3000)`, …) with its own stages and log, and when all are done it shows a **Visit** link for each service.

---

## AI Assistance

### ✨ AI Pre-Flight Review

Before deploying, **✨ AI Pre-Flight Review** opens the [AI Copilot](/ai/copilot) with your deploy settings: app name, repository, branch, detected framework, root folder and port (or, for a stack, each package with its name, port, framework and number of env vars). It asks Copilot to look for port collisions, compose or env settings that need changing, and dependencies between services before you deploy.

### ✨ Fix with AI Copilot

When a deploy fails, the live view shows a **Fix with AI Copilot** button. It opens Copilot with:

- the app name, repository, branch and port
- the stage that failed
- the last 35 lines of the deploy log

Copilot then investigates the server with the deploy playbook loaded (where 7Server puts apps, PM2 and Docker names, the Nginx site path). Read-only commands run on their own in Agent mode; anything that changes the server waits for you to click **Run**.

---

## Managing Deployed Apps

The **Apps** tab lists every folder in `/var/www` with its detected framework, Nginx domain or port, git branch and last change. Per app you can open its files, edit `.env`, open an SSH terminal in the folder, and run actions from the **Actions** menu:

- git status / `git pull`, Laravel log and `artisan` helpers, PM2 restart, `npm run build` (+ restart), Docker restart, folder size
- **Point Domain (Nginx)**: create an Nginx site for an existing app and, optionally, a Let's Encrypt certificate
- **Point to Cloudflare Tunnel**: add a tunnel route for the app (when `cloudflared` is installed)
- **App Settings**, **Deploy History & Rollback**, **Auto-Deploy Webhook** and **Edit .env**, for apps deployed with 7Server
- **Delete app**

### App Settings

**Actions → App Settings** changes what the wizard asked for: branch, root directory, install, build, start, pre-release and post-deploy commands, workers, scheduled jobs, output folder, domains, Nginx options, port and health check.

- Saving does not touch the running app. The page lists the settings that are **saved, but not live yet**, and the app's **Redeploy** button gets an amber dot until a deploy with them succeeds. A failed deploy leaves them on the list.
- With auto-deploy on, a new branch counts at once: from then on, only pushes to that branch start a deploy.
- When the port changes, a `PORT` variable that had the old port follows it.
- Clearing the start command of a Node.js app turns it into a static site: the next deploy stops the old process and Nginx serves the build output.
- Every change is in the [audit log](/security/sessions-audit) with the old and new value. For environment variables, only the names are logged.
- Viewers can open the page but not change anything.

### Auto-deploy

With auto-deploy on, a push to the app's branch deploys it. The repository needs a webhook for that, and 7Server can add it:

- **In the wizard**, tick **Deploy automatically on every push**. The webhook is added once the app is live.
- **For an existing app**, open **Actions → Auto-Deploy Webhook** and click **Set up on GitHub**.

Both ask for the **public address of this dashboard**, because GitHub has to reach it from the internet. `localhost` and private addresses are refused. The connected GitHub account needs admin access to the repository and a token with the `admin:repo_hook` scope (fine-grained tokens: **Webhooks**, read and write). In 7Server it needs the permission to manage servers, so operators can deploy but not set up webhooks. They can still add one by hand with the URL and secret under **Add the webhook by hand**.

- **Setting it up again** updates the same webhook: the address, the secret and the repository.
- **Regenerating the secret** also changes it on GitHub.
- **Turning auto-deploy off or deleting the app** removes the webhook from GitHub. If that fails, 7Server says so and links to the page where you can delete it. A webhook added by hand is never touched. The pause of a rollback keeps the webhook.

**Watched paths** limit which pushes deploy the app. In a monorepo, an app that watches `backend` is not redeployed by a push that only changes `frontend`. The wizard fills in the app's root directory.

| Path | Matches |
| :--- | :--- |
| `backend` | everything in the folder `backend` |
| `package.json` | that file in the repository root |
| `apps/*/src` | `apps/web/src`, but not `apps/web/lib/src` |
| `**/*.sql` | every `.sql` file, in any folder |

Paths start at the repository root, also when the app has another root directory. Add shared folders and a root lockfile yourself if the app depends on them. When GitHub does not send the full list of changed files (forced pushes, new branches, very large pushes), the app is deployed.

**`[skip deploy]`** in the message of the latest commit of a push skips the deploy.

**Latest webhook calls** in the same dialog shows the last 20 calls, and for each push that was not deployed, why. Of calls with a wrong secret, only the last one is kept.

### Deploy alerts and commit status

Both are set per app under **Actions → Auto-Deploy Webhook** and also apply to deploys you start yourself.

**Deploy alerts** go to the channels from [Monitoring](../servers/telemetry.md) (Discord, Telegram, email, webhook) that are for this server:

| Setting | Sends |
| :--- | :--- |
| **Failed, and working again** (default) | every failed deploy, and the first one that works after it |
| **Every deploy** | successful deploys too |
| **None** | nothing |

A failure message has the app, server, branch, commit, trigger, the stage that failed and the last lines of the log. The values from the app's `.env`, the sudo password and the GitHub token are replaced with `***`. Values shorter than 4 characters are not, and neither are secrets that the app or the build gets from somewhere else and prints. Cancelled and skipped deploys send nothing.

**Show the result on the commit on GitHub** sets a commit status named `7server/<app>`: pending, success, or failed with the stage. It is on for apps whose webhook 7Server set up, and can be turned on for others. The token needs the `repo` scope (fine-grained tokens: **Commit statuses**, read and write). If GitHub refuses, the deploy continues and its log says why. Log lines are never sent to GitHub.

### Editing .env

After **Edit .env** is saved, 7Server tells you what makes the new values live:

| App | Needed |
| :--- | :--- |
| Node.js or Python process, and workers of a PHP app or static site | **Restart app**. It restarts the workers too and checks that the app comes back, with the same health check as a deploy. |
| A changed variable is used by the build (`VITE_`, `NEXT_PUBLIC_`, `REACT_APP_`, `NUXT_` with `nuxt generate`, a variable named in the build command, …) | **Redeploy** |
| Static site with a build command | **Redeploy** |
| Docker, Compose and Nixpacks | **Redeploy**, the container gets its variables when it is created |
| PHP | Nothing, unless `artisan config:cache` or `optimize` runs during the deploy; then **Redeploy** |

A redeploy also brings in the latest commit of the branch.

### Delete app

**Delete app** removes everything a deploy set up for that folder, and the webhook 7Server added on GitHub:

1. its scheduled jobs, and PM2 processes running from the folder, workers included
2. the Docker container, its workers and any compose stack in the folder
3. Nginx sites that serve only this folder (backed up to `/root/7server-removed/` first). Configs shared with another app are kept.
4. Certbot certificates for those sites' domains, and matching Cloudflare Tunnel ingress routes
5. the folder itself (its `.env` is backed up to the same place first)
