# Docker & Compose Stack

Atur container, image, volume, network, dan Compose stack di server Anda dari dashboard. Saat men-deploy aplikasi, 7Server juga menangani beberapa masalah umum, seperti port yang bentrok dan container yang langsung mati.

<img class="only-light" src="/screenshots/docker-light.png" alt="Docker dan Compose stack">
<img class="only-dark" src="/screenshots/docker-dark.png" alt="Docker dan Compose stack">

---

## Yang Bisa Dilakukan

- **Container**: jalankan, hentikan, restart, jeda, dan hapus. Pemakaian CPU, memori, dan network tiap container ikut ditampilkan.
- **Compose**: deploy stack baru, lihat dan ubah file compose-nya, tarik image terbaru, dan hentikan stack.
- **Log**: log container diperbarui setiap beberapa detik, dengan pencarian dan unduhan.
- **Image**: lihat ukuran dan pemakaiannya, tarik image baru, dan hapus yang tidak dipakai.
- **Volume & network**: buat, periksa, dan hapus.

---

## Penanganan Otomatis Saat Deploy

### 1. Port Compose yang bentrok

Repositori dengan `docker-compose.yml` sering membawa PostgreSQL di `5432`, Redis di `6379`, MySQL di `3306`, atau Mailpit di `1025`/`8025`. Port itu mungkin sudah dipakai di server Anda.

Supaya tidak gagal dengan `bind: address already in use`, 7Server:

1. memeriksa port yang terbuka di server sebelum `docker compose up`
2. mencari port yang bentrok
3. membuat file override yang memindahkan port itu ke alamat loopback, misalnya `127.0.0.1:5433:5432`. File compose Anda tidak diubah.
4. membiarkan network internalnya, jadi container lain tetap bisa memakai nama service seperti `postgres:5432`

```
Port 5432 is already in use on host; remapping compose service port to 127.0.0.1:5433:5432
Port 3000 is already in use on host; remapping compose service port to 127.0.0.1:13000:3000
```

### 2. Port dari `EXPOSE`

Aplikasi dengan `Dockerfile` sering memakai port tetap di dalam container, misalnya `EXPOSE 8000`. 7Server membacanya dan menghubungkan port server ke port itu:

```bash
docker run -d --name 7server-<app> -p <port_server>:<port_expose> ...
```

Tanpa ini, container yang mendengarkan di port `8000` bisa dipetakan sebagai `-p 8003:8003`, dan health check gagal karena tidak ada apa-apa di port `8003`.

### 3. Dockerfile untuk pengembangan

Sebagian `Dockerfile` dibuat untuk komputer lokal: tidak ada `COPY` untuk kode aplikasi, karena kodenya di-mount oleh docker-compose. Di server, container seperti itu kosong dan langsung mati (`/var/www/html/artisan: No such file or directory`).

Kalau `Dockerfile` punya `WORKDIR` tetapi tidak menyalin kode proyeknya, 7Server me-mount folder aplikasi ke sana (`-v "$PWD":"$WORKDIR"`). `Dockerfile` Anda tidak perlu diubah.

### 4. Log container yang gagal

Kalau container gagal health check atau berhenti terlalu cepat, 35 baris terakhir log-nya langsung muncul di log deploy. Penyebabnya, seperti variabel Laravel yang kurang atau database yang tidak terhubung, terlihat tanpa membuka SSH.

---

## Konfirmasi

- **Langsung jalan**: melihat container, log, dan variabel environment. Nilai rahasia disembunyikan.
- **Perlu konfirmasi**: menghentikan atau menghapus container, menghapus image, dan membersihkan volume.
