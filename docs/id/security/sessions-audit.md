# Sesi Aktif & Audit Log

Pantau siapa saja yang sedang login dan periksa setiap tindakan konfigurasi di server.

---

## Manajemen Sesi Aktif

Pada menu `#/users?tab=sessions`, Anda dapat melihat seluruh sesi yang sedang aktif beserta jenis peramban, sistem operasi, dan alamat IP. Admin dapat mencabut sesi kapan pun dengan tombol **Cabut Sesi**.

---

## Riwayat Audit & Ekspor CSV

Setiap tindakan yang mengubah sesuatu (seperti pembuatan server, restart Docker, penambahan aturan firewall), setiap login (juga yang gagal), dan setiap sesi terminal dicatat di database lokal beserta pengguna, peran, dan alamat IP-nya. 50.000 catatan terbaru disimpan dan dapat diunduh dalam format spreadsheet **`.csv`**.

