# Real-Time Telemetry & Monitoring

7Server provides live and historical telemetry for every server in your fleet without installing Prometheus node exporters or Telegraf daemons.

<img class="only-light" src="/screenshots/fleet-matrix-light.png" alt="3D Resource Saturation Matrix">
<img class="only-dark" src="/screenshots/fleet-matrix-dark.png" alt="3D Resource Saturation Matrix">

---

## How Telemetry Works (Agentless)

Every poll interval (configurable per server), 7Server issues lightweight, single-flight POSIX commands over SSH:

```bash
# CPU calculation from /proc/stat differential
cat /proc/stat | grep '^cpu '

# RAM utilization from /proc/meminfo
cat /proc/meminfo

# Disk space and inode status
df -k -P /
```

7Server keeps the results for a year, so the chart on a server's **Overview** can show the last hour up to the last year. Samples are kept as measured for 2 days, then as averages per 5 minutes for 30 days and per hour after that. The highest value of each period is kept too, so a short peak stays visible. `METRICS_KEEP_DAYS` changes how long the history is kept.

Because these commands run directly against the Linux kernel virtual filesystem (`/proc`), they produce practically zero CPU and memory footprint on the remote VPS.

---

## Monitored Metrics

1. **CPU Usage & Load Averages**:
   - Total CPU percentage across all cores.
   - 1-minute, 5-minute, and 15-minute load averages (`uptime`).
2. **Memory Breakdown**:
   - Total, Used, Free, Buffers, and Cached RAM.
   - Swap space utilization and swap-in/swap-out activity.
3. **Storage Volumes**:
   - Root filesystem and mounted block volumes.
   - Used vs Available gigabytes with visual threshold warning bars.
4. **Network I/O**:
   - RX/TX throughput per network interface (`eth0`, `ens3`, `wg0`).

---

## Uptime Monitors

**Monitoring → Uptime & SSL** checks every domain in the nginx config of your servers. Add your own monitors with **Add monitor**:

- **Website (HTTP)**: any URL, also on your internal network. By default it is down when there is no answer or an HTTP 5xx.
  - **Expected status**: for example `200`, `2xx` or `200-399`, separated by commas. Any other status, such as a 404, is down. Redirects are followed, unless you expect a 3xx.
  - **Text on the page**: down when this text is missing from the first 1 MB, for example when the site answers 200 with an error page.
- **TCP port**: a database, mail server or anything else that listens on a port, such as `db.example.com:5432`. It is up when the port accepts a connection.

Each monitor can have a name, a timeout (10 seconds by default) and its own interval. Without one, it uses the interval under **Monitoring → Alerts**. The arrow in front of a row opens its response times over the last 24 hours or 7 days.

The checks run from the machine 7Server runs on, so a port has to be reachable from there.

---

## Discord & Webhook Alerts

Alerts go to Discord, Telegram or a custom webhook. Set the limits and channels under **Monitoring → Alerts**.

| Alert | Sent when | Ends when |
| --- | --- | --- |
| CPU, RAM, disk | the value stays above its limit (90%) for 5 minutes | the value is 5 points below the limit |
| Server offline | 2 checks in a row fail | a check works again |
| Site or port down | 2 checks in a row fail | a check works again |
| SSL certificate | fewer than 14 days are left | the certificate is renewed |
| Security updates | updates are pending | they are installed |

- The limits, the 5 minutes, the 2 checks and the 14 days can be changed. With 0 minutes, the first value above the limit sends an alert.
- "Above its limit for 5 minutes" allows short dips of less than 5 points below the limit.
- A site that fails is checked again after a minute, whatever the check interval is.
- **Alerts survive a restart of 7Server**: they are not sent again, acknowledged alerts stay acknowledged, and a problem that ended meanwhile still sends its recovery.
- When a server, domain or monitor is removed, or monitoring is turned off, its alerts disappear without a message.

