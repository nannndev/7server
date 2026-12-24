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

## Discord & Webhook Alerts

Alerts go to Discord, Telegram or a custom webhook. Set the limits and channels under **Monitoring → Alerts**.

| Alert | Sent when | Ends when |
| --- | --- | --- |
| CPU, RAM, disk | the value stays above its limit (90%) for 5 minutes | the value is 5 points below the limit |
| Server offline | 2 checks in a row fail | a check works again |
| Site down (no answer or HTTP 5xx) | 2 checks in a row fail | a check works again |
| SSL certificate | fewer than 14 days are left | the certificate is renewed |
| Security updates | updates are pending | they are installed |

- The limits, the 5 minutes, the 2 checks and the 14 days can be changed. With 0 minutes, the first value above the limit sends an alert.
- "Above its limit for 5 minutes" allows short dips of less than 5 points below the limit.
- A site that fails is checked again after a minute, whatever the check interval is.
- **Alerts survive a restart of 7Server**: they are not sent again, acknowledged alerts stay acknowledged, and a problem that ended meanwhile still sends its recovery.
- When a server, domain or URL is removed, or monitoring is turned off, its alerts disappear without a message.

