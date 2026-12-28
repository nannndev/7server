# Database Workbench

Buka database di server Anda langsung dari dashboard, baik yang berjalan di dalam container Docker maupun langsung di server.

<img class="only-light" src="/screenshots/databases-light.png" alt="Database Workbench">
<img class="only-dark" src="/screenshots/databases-dark.png" alt="Database Workbench">

---

## Engine yang Didukung

- **PostgreSQL**, **MySQL / MariaDB**, dan **SQLite**: tabel beserta isinya, struktur kolom dan index, konsol SQL, dan diagram ER.
- **MongoDB**: collection, dokumen, dan query.
- **Redis**: key beserta tipe, isi, dan TTL-nya, serta konsol untuk perintah Redis.

**Scan server** mencari database yang sudah berjalan, jadi Anda tidak perlu mengisi alamatnya sendiri.

---

## Hanya Baca, Kecuali Anda Izinkan

Koneksi baru hanya bisa membaca. Query yang mengubah data (`INSERT`, `UPDATE`, `DELETE`, dan perubahan struktur) baru jalan setelah opsi untuk itu dinyalakan di pengaturan koneksinya. Pengguna dengan peran **Viewer** selalu hanya bisa membaca. Lihat [Peran & Hak Akses](../security/rbac.md).

---

## Diagram ER

7Server menggambar diagram relasi (ER) dari struktur database SQL Anda, lengkap dengan primary key, foreign key, dan hubungan antartabel.
