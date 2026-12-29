# Systemd Services & Cron Jobs

Manage background daemons, application workers, and scheduled recurring tasks without touching the command line.

<img class="only-light" src="/screenshots/pm2-light.png" alt="PM2 Process Manager and Workers">
<img class="only-dark" src="/screenshots/pm2-dark.png" alt="PM2 Process Manager and Workers">

---

## Systemd Services & PM2

- **Service Status**: Inspect systemd units (`nginx`, `postgresql`, `docker`, `redis`).
- **Unit Actions**: Start, stop, restart, or reload.
- **Node.js PM2 Workers**: View active PM2 clusters, memory per process, uptime, and restart counts.
- **Supervisor**: Programs run by Supervisor are listed next to PM2.
- **Top CPU Consumers**: View the 50 processes that use the most CPU, with options to stop or kill runaway processes.

---

## Visual Crontab Editor

<img class="only-light" src="/screenshots/cron-light.png" alt="Scheduled Cron Tasks">
<img class="only-dark" src="/screenshots/cron-dark.png" alt="Scheduled Cron Tasks">

- **Quick Presets**: Every minute, every 5 minutes, hourly, daily and weekly, or your own cron expression with five fields.
- **Pause**: Turn a job off without deleting it.
- **Execution Testing**: Trigger cron commands on-demand to test their exit code and verify stdout/stderr output.

