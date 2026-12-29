# Backup & Jadwal Retensi

7Server mencadangkan database, folder, dan file konfigurasi di server Anda, sesuai jadwal atau kapan saja Anda mau.

<img class="only-light" src="/screenshots/backups-light.png" alt="Backup dan retensi">
<img class="only-dark" src="/screenshots/backups-dark.png" alt="Backup dan retensi">

---

## Jenis Backup

1. **Database**: MySQL dan MariaDB (`mysqldump`), PostgreSQL (`pg_dump`), MongoDB (`mongodump`), Redis (`dump.rdb`), dan file SQLite.
2. **File & Aplikasi**: folder aplikasi, `/etc/nginx/`, atau folder volume Docker sebagai `.tar.gz`. `node_modules`, `.git`, dan file cache tidak ikut.

Arsip disimpan di `/var/backups/7server` pada server itu. Lewat **Salin juga ke luar server**, arsipnya juga disalin ke S3, Cloudflare R2, Backblaze B2, MinIO, atau DigitalOcean Spaces. Tujuannya ditambahkan oleh admin di tab **Cloud (S3)**.

---

## Backup dan Restore yang Lama

Yang menjalankan backup dan restore adalah 7Server, bukan tab browser Anda. Halamannya boleh ditutup dan dibuka lagi nanti.

- **Kemajuan**: *Background Tasks* menampilkan output langsung: berapa yang sudah ditulis, sejauh mana restore membaca arsipnya, dan berapa yang sudah disalin ke S3. Backup terjadwal juga muncul di sana.
- **Batalkan**: tombol di *Background Tasks* juga menghentikan dump di server dan menghapus file yang belum selesai. Backup yang tinggal disalin ke S3 tetap ada di server; bagian yang sudah masuk ke bucket dihapus.
- **Batas waktu**: 240 menit, bisa diatur dari 1 sampai 1440 untuk tiap backup, tiap profil terjadwal, dan tiap restore. Kalau batasnya tercapai, hasilnya sama seperti dibatalkan.
- **Koneksi terputus**: kalau koneksi SSH hilang, 7Server melaporkan kegagalan, tetapi skripnya menyelesaikan pekerjaannya di server.

> [!IMPORTANT]
> **Restore yang terhenti**: Restore dump SQL, arsip MongoDB, dan folder mengubah data sedikit demi sedikit. Kalau dibatalkan atau gagal, mungkin baru sebagian data yang pulih: jalankan lagi untuk menyelesaikannya. File Redis dan SQLite diganti sekaligus, jadi isinya selalu versi lama atau versi baru.

---

## Jadwal

Profil terjadwal dijalankan oleh 7Server sendiri, jadi crontab server Anda tidak diubah. Buat, ubah, dan hapus profil di **Backup → Profil Otomatisasi**.

- **Frekuensi**: harian, mingguan, setiap 6 jam, hanya manual, atau ekspresi cron Anda sendiri dengan lima kolom (`30 1 * * mon-fri`) atau nama seperti `@daily`. Ekspresi yang tidak valid ditolak.
- **Zona waktu**: diatur per profil; profil baru memakai zona waktu browser Anda. Profil dari sebelum pengaturan ini ada tetap memakai zona waktu tempat 7Server berjalan, biasanya UTC di Docker. Tiap profil menampilkan zona waktunya dan waktu backup berikutnya.
- **Perubahan jam musim panas**: jam yang terlewat saat jam dimajukan dijalankan satu jam kemudian. Jam yang muncul dua kali saat jam dimundurkan dijalankan sekali.

**Kalau 7Server tidak berjalan** pada waktunya, backup dimulai begitu 7Server kembali, satu kali saja, berapa pun yang terlewat. Anda juga bisa memilih untuk melewatinya. Keduanya mengirim pesan ke kanal dari [Monitoring](../servers/telemetry.md), begitu juga backup yang terputus karena 7Server berhenti. Keterlambatan sampai 10 menit tidak dilaporkan. Backup yang jatuh tempo saat backup sebelumnya masih berjalan akan dilewati.

---

## Retensi & Pemulihan

- **Rotasi retensi**: simpan N backup terakhir. Yang lebih lama dihapus otomatis, di server dan di bucket S3.
- **Download**: unduh arsip ke komputer Anda lewat SFTP.
- **Pulihkan (Restore)**: kembalikan arsip ke server. 7Server meminta konfirmasi lebih dulu, karena data yang ada akan ditimpa.
