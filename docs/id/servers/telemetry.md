# Telemetri & Monitoring Real-Time

Pantau beban CPU, RAM, disk, dan riwayat utilisasi seluruh server Anda secara *real-time* tanpa perlu menginstal Prometheus node-exporter atau Telegraf.

---

## Metrik yang Dipantau

- **CPU & Load Average**: Persentase pemakaian CPU real-time dan load average (1m, 5m, 15m).
- **RAM & Swap**: Total, terpakai, free, cache, dan pemakaian memori swap.
- **Penyimpanan Disk**: Kapasitas partisi root dan storage volume tambahan.
- **Riwayat**: Grafik di **Overview** server menampilkan 1 jam sampai 1 tahun terakhir. Data disimpan apa adanya selama 2 hari, lalu sebagai rata-rata per 5 menit selama 30 hari, dan per jam setelahnya. Nilai tertinggi tiap periode ikut disimpan, jadi lonjakan singkat tetap terlihat. Lama penyimpanan diatur dengan `METRICS_KEEP_DAYS` (bawaan 365 hari).
- **Uptime**: Semua domain di config nginx dicek otomatis. Lewat **Tambah monitor** di **Monitoring → Uptime & SSL**, Anda bisa menambah URL (dengan status yang diharapkan dan teks yang harus ada di halaman) atau port TCP seperti `db.example.com:5432`, masing-masing dengan nama, batas waktu, dan interval sendiri. Panah di depan baris membuka grafik waktu respons 24 jam atau 7 hari terakhir.
- **Alert**: Notifikasi otomatis saat CPU, RAM, atau disk di atas 90% selama 5 menit, atau saat server atau situs gagal dicek 2 kali berturut-turut. Batas, menit, dan jumlah cek bisa diubah di **Monitoring → Alert & kanal**. Alert selesai setelah nilainya 5 poin di bawah batas, dan tidak dikirim ulang saat 7Server di-restart.
- **Batas untuk server tertentu**: server database yang RAM-nya selalu 95% bisa punya batas CPU, RAM, dan disk sendiri. Kolom kosong memakai batas umum.

---

## Kanal alert

Tambahkan kanal sebanyak yang Anda perlukan di **Monitoring → Alert & kanal**, juga beberapa dengan jenis yang sama:

- **Discord**: URL webhook dari channel Discord.
- **Telegram**: token bot dan chat ID.
- **Email**: server SMTP, pengirim, dan paling banyak 20 penerima. Pakai server, port, dan enkripsi dari penyedia email Anda, biasanya STARTTLS di port 587 atau TLS di port 465. Gmail dan beberapa penyedia lain butuh app password. Dengan STARTTLS, tidak ada yang dikirim kalau server-nya tidak menyediakan enkripsi.
- **Webhook**: alamat apa pun yang menerima JSON, misalnya Slack atau Gotify. Alamat ntfy menerima teks biasa dengan judul.

**Tes** langsung mengirim pesan dan menampilkan jawabannya. Hanya admin yang melihat kanal, dan rahasianya disimpan terenkripsi serta tidak pernah ditampilkan lagi.

Setiap kanal menentukan apa yang diterimanya:

| Kirim | Isinya |
| --- | --- |
| Hanya alert kritis | server, situs, atau port mati, deploy atau backup gagal |
| Peringatan dan alert kritis | juga CPU, RAM, disk, sertifikat SSL, update keamanan, dan backup yang terlambat |
| Semuanya | juga deploy yang berhasil, bila Anda menyalakannya |

- **Untuk**: semua server, atau hanya beberapa. Server yang ditambahkan nanti ikut kanal untuk semua server.
- Domain yang ada di config nginx beberapa server dikirim ke kanal setiap server itu.
- **Monitor tanpa server** adalah monitor yang Anda tambahkan sendiri di **Uptime & SSL**.
- Kabar bahwa masalahnya selesai masuk ke kanal yang sama dengan alert-nya.

**Kalau pesan tidak bisa dikirim**, misalnya karena server email tidak bisa dihubungi, 7Server mencoba lagi setelah 15 detik, lalu dengan jeda yang makin lama, sampai satu jam. Pesan berikutnya di kanal itu menunggu, jadi urutannya tetap benar. Pesan yang ditolak untuk seterusnya, misalnya karena password salah, tidak diulang. Daftar kanal menampilkan hasil pesan terakhir dan berapa yang menunggu. Pesan yang menunggu hilang saat 7Server berhenti.
