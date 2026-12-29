# Environment Variables & Configuration

7Server is configured with environment variables. When you run it from source, they can also be in `server/.env`. For Docker, put them in `.env` next to `docker-compose.yml`, except `HOST`, `PORT` and `VPSHUB_DATA_DIR`, which are fixed there.

---

## Core Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `5001` | The port 7Server listens on. |
| `HOST` | `127.0.0.1` for the `7server` command, otherwise all interfaces | The address 7Server listens on. |
| `VPSHUB_DATA_DIR` | `~/.7server` for the `7server` command, `server/data` from source | Folder with the database (`7server.db`) and `secret.key`. Back up both together. |
| `DASHBOARD_PASSWORD` | *(None)* | Creates the user `admin` with this password while there is no user yet. Without it, you create the admin in the browser. |
| `TRUST_PROXY` | *(None)* | Reverse proxies that may set `X-Forwarded-For`, separated by commas, such as `loopback` or `172.16.0.0/12`. |
| `ALLOWED_ORIGINS` | *(None)* | Other addresses the dashboard is opened from, separated by commas. |
| `FRAME_ANCESTORS` | *(None)* | Sites that may show the dashboard in a frame. By default none may. |
| `DEPLOY_MIN_FREE_MB` | `1024` | Free disk space a server needs before a deploy starts, in MB. `0` turns the check off. |
| `DEPLOY_BUILD_CACHE_GB` | `5` | Docker build cache kept on a server after a deploy, in GB. `0` never cleans it up. |
| `METRICS_KEEP_DAYS` | `365` | Days of CPU, RAM and disk history kept per server (1 to 3650). |
| `DEPLOY_HISTORY_KEEP` | `50` | Deploys kept per app, with their logs (5 to 1000). |
| `SSH_IDLE_SECONDS` | `90` | How long an unused SSH connection to a server stays open, so the next command needs no new login. `0` logs in for every command. |

---

## AI Gateway Configuration

API keys of AI providers are added in the dashboard under **AI Gateway**, not here.

| Variable | Default | Description |
| :--- | :--- | :--- |
| `AI_GATEWAY_ALLOWED_IPS` | *(None)* | Other IP addresses that may call the gateway, separated by commas, besides private networks and your servers. |
| `AI_GATEWAY_TRUST_DOCKER_BRIDGE` | *(Off)* | `1` treats callers on the Docker bridge as local. Only for a bridge where everything is trusted. |
| `GEMINI_OAUTH_CLIENT_ID`, `GEMINI_OAUTH_CLIENT_SECRET` | *(None)* | Google sign-in for Gemini CLI accounts. |
