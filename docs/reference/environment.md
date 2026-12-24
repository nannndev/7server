# Environment Variables & Configuration

7Server is configured using standard environment variables or a local `.env` file located in `server/.env`.

---

## Core Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `5001` | The HTTP port the backend server listens on. |
| `DASHBOARD_PASSWORD` | *(Auto-generated)* | Initial admin password created on first start. |
| `TRUST_PROXY` | `127.0.0.1,::1` | Comma-separated list of trusted reverse proxy IPs. |
| `DATA_DIR` | `./data` | Directory where SQLite database (`7server.db`) and secrets reside. |
| `DEPLOY_MIN_FREE_MB` | `1024` | Free disk space a server needs before a deploy starts, in MB. `0` turns the check off. |
| `DEPLOY_BUILD_CACHE_GB` | `5` | Docker build cache kept on a server after a deploy, in GB. `0` never cleans it up. |
| `METRICS_KEEP_DAYS` | `365` | Days of CPU, RAM and disk history kept per server (1 to 3650). |
| `DEPLOY_HISTORY_KEEP` | `50` | Deploys kept per app, with their logs (5 to 1000). |
| `SSH_IDLE_SECONDS` | `90` | How long an unused SSH connection to a server stays open, so the next command needs no new login. `0` logs in for every command. |

---

## AI Gateway Configuration

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ANTHROPIC_API_KEY` | *(None)* | Optional Anthropic API key fallback. |
| `OPENAI_API_KEY` | *(None)* | Optional OpenAI API key fallback. |
| `GEMINI_API_KEY` | *(None)* | Optional Google Gemini API key fallback. |

