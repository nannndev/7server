# Backups & Retention Schedules

Protecting server data is an essential operation. 7Server provides an automated backup manager for files, directories, and databases.

<img class="only-light" src="/screenshots/backups-light.png" alt="Backups and Retention">
<img class="only-dark" src="/screenshots/backups-dark.png" alt="Backups and Retention">

---

## Backup Types

1. **Database Dumps**:
   - MySQL and MariaDB (`mysqldump`), PostgreSQL (`pg_dump`) and MongoDB (`mongodump`), compressed
   - Redis (`dump.rdb`) and SQLite files
2. **Directory & Configuration Archives**:
   - Compress application folders, `/etc/nginx/`, or Docker volume directories into `.tar.gz`.

---

## Long Backups and Restores

7Server itself runs a backup or restore, not your browser tab. You can close the page and come back.

- **Progress**: *Background Tasks* shows the live output: how much has been written so far, how far a restore has read its archive, and how much has been copied to S3. Scheduled backups appear there too.
- **Cancel**: the button in *Background Tasks* also stops the dump on the server and removes its unfinished file. A backup that was only being copied to S3 stays on the server; the parts already in the bucket are removed.
- **Time limit**: 240 minutes by default, from 1 to 1440, set per backup, per scheduled profile and per restore. Reaching it does the same as cancelling.
- **Lost connection**: if 7Server loses the SSH connection, it reports a failure, but the script finishes its work on the server.

> [!IMPORTANT]
> **Interrupted restores**: Restoring SQL dumps, MongoDB archives and folders changes data step by step. If such a restore is cancelled or fails, only part of the data may be restored: run it again to complete it. Redis and SQLite files are replaced whole, so they are either the old or the new version.

---

## Schedules

A scheduled profile runs from 7Server itself, so nothing is added to the crontab of your server. Create, edit and delete profiles under **Backups → Scheduled Profiles**.

- **Frequency**: daily, weekly, every 6 hours, only by hand, or your own cron expression with five fields (`30 1 * * mon-fri`) or a name such as `@daily`. An expression that is not valid is refused.
- **Time zone**: set per profile; a new one starts with the time zone of your browser. Profiles from before this setting keep the time zone 7Server runs in, which is usually UTC in Docker. Each profile shows it, with the time of the next backup.
- **Clock changes**: a time that is skipped in spring runs an hour later. A time that comes twice in autumn runs once.

**When 7Server is not running** at the planned time, the backup starts as soon as 7Server is back, once, no matter how many were missed. You can also choose to skip it. Both send a message to the channels from [Monitoring](../servers/telemetry.md), and so does a backup that was interrupted because 7Server stopped. Delays of up to 10 minutes are not reported. A backup that is due while the one before is still running is skipped.

---

## Retention Policies & Restoration

- **Retention Limits**: Configure retention windows (e.g. keep last 7 daily backups, prune older archives automatically to save disk space).
- **One-Click Download**: Download backups directly to your local computer over SFTP.
- **One-Click Restore**: Restore databases or archives back into the target server, after you confirm that the data there is overwritten.

