# Telemetri & Monitoring Real-Time

Pantau beban CPU, RAM, disk, dan riwayat utilisasi seluruh server Anda secara *real-time* tanpa perlu menginstal Prometheus node-exporter atau Telegraf.

---

## Metrik yang Dipantau

- **CPU & Load Average**: Persentase pemakaian CPU real-time dan load average (1m, 5m, 15m).
- **RAM & Swap**: Total, terpakai, free, cache, dan pemakaian memori swap.
- **Penyimpanan Disk**: Kapasitas partisi root dan storage volume tambahan.
- **Peringatan Discord, Telegram & Webhook**: Notifikasi otomatis saat CPU, RAM, atau disk di atas 90% selama 5 menit, atau saat server atau situs gagal dicek 2 kali berturut-turut. Batas, menit, dan jumlah cek bisa diubah di **Monitoring → Alerts**. Alert selesai setelah nilainya 5 poin di bawah batas, dan tidak dikirim ulang saat 7Server di-restart.

