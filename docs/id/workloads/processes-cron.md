# Service Systemd, PM2 & Cron

Atur service, worker aplikasi, dan tugas terjadwal tanpa membuka terminal.

<img class="only-light" src="/screenshots/pm2-light.png" alt="PM2 dan worker">
<img class="only-dark" src="/screenshots/pm2-dark.png" alt="PM2 dan worker">

---

## Service, PM2 & Proses

- **Service systemd**: lihat status unit seperti `nginx`, `postgresql`, `docker`, dan `redis`, lalu jalankan, hentikan, restart, atau reload.
- **PM2**: proses beserta pemakaian memori, lama berjalan, dan jumlah restart. Program yang dijalankan **Supervisor** juga tampil di sini.
- **Proses**: 50 proses yang paling banyak memakai CPU, dengan pilihan untuk menghentikannya.

Aplikasi yang di-deploy dengan 7Server punya worker dan tugas terjadwalnya sendiri. Lihat [Migrasi, worker, dan tugas terjadwal](./webapps.md#migrasi-worker-dan-tugas-terjadwal).

---

## Editor Cron

<img class="only-light" src="/screenshots/cron-light.png" alt="Tugas terjadwal">
<img class="only-dark" src="/screenshots/cron-dark.png" alt="Tugas terjadwal">

- **Preset**: setiap menit, setiap 5 menit, setiap jam, harian, dan mingguan, atau ekspresi cron Anda sendiri.
- **Jeda**: matikan tugas tanpa menghapusnya.
- **Uji sekarang**: jalankan perintahnya saat itu juga untuk melihat output, exit code, dan lamanya.
