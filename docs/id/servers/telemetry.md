# Telemetri & Monitoring Real-Time

Pantau beban CPU, RAM, disk, dan riwayat utilisasi seluruh server Anda secara *real-time* tanpa perlu menginstal Prometheus node-exporter atau Telegraf.

---

## Metrik yang Dipantau

- **CPU & Load Average**: Persentase pemakaian CPU real-time dan load average (1m, 5m, 15m).
- **RAM & Swap**: Total, terpakai, free, cache, dan pemakaian memori swap.
- **Penyimpanan Disk**: Kapasitas partisi root dan storage volume tambahan.
- **Riwayat**: Grafik di **Overview** server menampilkan 1 jam sampai 1 tahun terakhir. Data disimpan apa adanya selama 2 hari, lalu sebagai rata-rata per 5 menit selama 30 hari, dan per jam setelahnya. Nilai tertinggi tiap periode ikut disimpan, jadi lonjakan singkat tetap terlihat. Lama penyimpanan diatur dengan `METRICS_KEEP_DAYS` (bawaan 365 hari).
- **Uptime**: Semua domain di config nginx dicek otomatis. Lewat **Tambah monitor** di **Monitoring → Uptime & SSL**, Anda bisa menambah URL (dengan status yang diharapkan dan teks yang harus ada di halaman) atau port TCP seperti `db.example.com:5432`, masing-masing dengan nama, batas waktu, dan interval sendiri. Panah di depan baris membuka grafik waktu respons 24 jam atau 7 hari terakhir.
- **Peringatan Discord, Telegram & Webhook**: Notifikasi otomatis saat CPU, RAM, atau disk di atas 90% selama 5 menit, atau saat server atau situs gagal dicek 2 kali berturut-turut. Batas, menit, dan jumlah cek bisa diubah di **Monitoring → Alerts**. Alert selesai setelah nilainya 5 poin di bawah batas, dan tidak dikirim ulang saat 7Server di-restart.

