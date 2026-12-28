# Firewall Terpusat (UFW) & Pencegahan Lockout SSH

Mengelola firewall multi-server sering kali berisiko memutus koneksi SSH operator secara tidak sengaja. 7Server menyediakan antarmuka UFW terpusat dengan fitur **SSH Lockout Safeguard**.

---

## Fitur Proteksi SSH Lockout

7Server menolak perubahan yang pasti memutus akses SSH-nya sendiri:

- memblokir port SSH yang dipakainya untuk server itu
- menghapus satu-satunya aturan yang mengizinkan SSH di port itu
- mengaktifkan UFW saat ada aturan tersimpan yang memblokir port itu. Saat diaktifkan, aturan yang mengizinkannya ditambahkan lebih dulu.

### Perubahan yang batal sendiri

Ada penguncian yang tidak terlihat sebelumnya. Misalnya, aturan SSH yang tersisa hanya mengizinkan alamat lain, atau router meneruskan port yang berbeda ke server. Karena itu, menghapus aturan, menambah aturan `DENY`, dan mengaktifkan UFW dicoba dulu:

1. Server menyimpan aturan yang sekarang dan mulai menghitung mundur 40 detik.
2. Perubahan dipasang, lalu 7Server masuk lagi lewat koneksi baru.
3. Kalau berhasil, perubahannya dipertahankan. Biasanya hanya beberapa detik.
4. Kalau gagal, server mengembalikan aturan yang disimpan dengan sendirinya, juga saat 7Server mati atau offline. Dashboard lalu memberi tahu bahwa perubahannya dibatalkan.

Perubahan pada satu server dijalankan bergantian. Perubahan yang kamu buat selama hitung mundur akan menunggu.

Hitung mundur ini berlaku untuk perubahan di halaman ini, bukan untuk perintah `ufw` di terminal atau dari Copilot. Yang diperiksa adalah apakah 7Server bisa masuk, bukan komputermu sendiri.

---

## Semua server sekaligus

Halaman **Firewall** di sidebar menampilkan firewall semua server yang boleh kamu lihat:

- apakah UFW aktif, mati, atau belum terpasang, dan apakah SSH masih diizinkan
- satu daftar berisi semua aturan. Aturan yang sama di beberapa server menjadi satu baris, lengkap dengan servernya. Cari berdasarkan port, sumber, atau server, misalnya `3306` untuk melihat di mana MySQL terbuka.

Saat mati, UFW tidak menampilkan aturannya, jadi server itu terlihat kosong.

### Menambah aturan ke beberapa server

Ini butuh izin `firewall.manage` (Admin atau Operator).

1. Klik **Tambah aturan ke beberapa server**, isi paling banyak 10 aturan, lalu pilih servernya.
2. Klik **Lihat perubahannya**. Untuk tiap server terlihat apakah aturannya baru, sudah ada, menggantikan aturan lain, atau tidak berpengaruh karena ada aturan lama yang lebih dulu. UFW memakai aturan pertama yang cocok. Server yang tidak bisa memakai aturan itu dilewati beserta alasannya: UFW belum ada, server offline, atau aturannya memblokir port SSH server itu.
3. Konfirmasi. Hasilnya muncul untuk tiap server.

Aturan yang sudah ada dilewati, jadi kumpulan yang sama boleh dijalankan lagi. Cara ini hanya menambah aturan. Untuk menghapus, buka halaman server itu sendiri.

Kumpulan yang berisi aturan `DENY` dicoba dulu seperti dijelaskan di atas. Server pertama dikerjakan sendiri, lalu yang lain menyusul empat sekaligus. Kalau satu gagal, server berikutnya tidak diubah.
