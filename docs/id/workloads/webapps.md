# Aplikasi Web, Deploy dari Git & Monorepo

7Server men-deploy aplikasi langsung dari GitHub ke server Anda lewat SSH. Pilih repositori, periksa pengaturan yang terdeteksi, lalu 7Server meng-clone, mem-build, dan menjalankannya. Kalau Anda mau, Nginx dan sertifikat Let's Encrypt juga dipasang di depannya. Yang diinstal di server hanya software yang dibutuhkan aplikasinya.

<img class="only-light" src="/screenshots/apps-light.png" alt="Tab Aplikasi dengan proyek di /var/www">
<img class="only-dark" src="/screenshots/apps-dark.png" alt="Tab Aplikasi dengan proyek di /var/www">

---

## Ringkasan

Deploy dimulai dari tab **Aplikasi** sebuah server (**Deploy Aplikasi Baru**), lewat tiga langkah: **Pilih Repositori → Konfigurasi & Build → Live Deployment**. Deploy berjalan di 7Server, bukan di browser Anda: halaman boleh dimuat ulang atau ditutup, dan koneksi boleh putus, deploy tetap lanjut. Deploy yang sedang berjalan muncul di **Background Tasks** dengan log langsung dan tombol batal, juga kalau dimulai oleh push, pengguna lain, atau perangkat lain. Kalau 7Server sendiri di-restart, deploy yang sedang berjalan ditandai gagal di riwayat. Deploy yang lebih lama dari 30 menit dihentikan di server.

```mermaid
flowchart LR
    A[Repositori GitHub] --> B[Wizard 7Server]
    B --> C{Mode deploy}
    C -->|Single App| D[Satu aplikasi]
    C -->|Monorepo| E[⚡ Deploy Stack]
    D --> F[PM2 atau Docker]
    E --> F
    F --> G{Akses}
    G -->|Domain publik| H[Nginx + Let's Encrypt]
    G -->|Cloudflare Tunnel| I[Rute tunnel]
    G -->|Tanpa domain| J[Langsung di portnya]
```

---

## Menghubungkan GitHub

- **Personal Access Token (PAT)**: tempel token Anda. Wizard menyediakan link ke GitHub dengan scope yang dibutuhkan sudah terpilih.
- **GitHub OAuth**: tersedia setelah Anda menyimpan client ID dan secret GitHub OAuth di 7Server.
- **Daftar repositori**: semua repositori yang bisa diakses akun Anda, milik pribadi maupun organisasi, publik maupun privat.
- **Branch**: pilih branch mana pun dari repositori itu.

Saat ini hanya GitHub yang didukung. Repositori privat di-clone dengan token yang dikirim sebagai header HTTP, jadi token tidak tersimpan di `.git/config`.

<img class="only-light" src="/screenshots/deploy-light.png" alt="Menghubungkan GitHub dengan personal access token">
<img class="only-dark" src="/screenshots/deploy-dark.png" alt="Menghubungkan GitHub dengan personal access token">

## Langkah 1: Pilih Repositori

Repositori dikelompokkan per akun dan organisasi, dengan filter pemilik, bahasa, dan visibilitas. Klik **Import** pada repositori yang Anda mau.

<img class="only-light" src="/screenshots/deploy-repos-light.png" alt="Pilihan repositori per akun dan organisasi">
<img class="only-dark" src="/screenshots/deploy-repos-dark.png" alt="Pilihan repositori per akun dan organisasi">

## Langkah 2: Konfigurasi

7Server memeriksa branch itu dan mengisi semua yang bisa diisi: framework, perintah install, build, dan start, port yang bebas, serta variabel dari `.env.example`. Panel di kanan menampilkan software server yang dibutuhkan aplikasi. Kalau ada yang kurang, tombolnya menjadi **Install N yang kurang & Deploy**.

<img class="only-light" src="/screenshots/deploy-config-light.png" alt="Konfigurasi dengan framework yang terdeteksi dan software yang dibutuhkan">
<img class="only-dark" src="/screenshots/deploy-config-dark.png" alt="Konfigurasi dengan framework yang terdeteksi dan software yang dibutuhkan">

---

## Deteksi Framework

Saat Anda memilih repositori (atau subfoldernya), 7Server membaca manifest-nya lewat API GitHub, lalu mengisi perintah dan port yang disarankan:

| Terdeteksi | Berdasarkan | Dijalankan dengan | Port bawaan |
| :--- | :--- | :--- | :--- |
| **Docker** | `Dockerfile` atau file compose (`docker-compose.yml`, `compose.yaml`, …) | Docker | port dari compose / `EXPOSE`, selain itu 3000 |
| **Next.js** | dependensi `next` atau `next.config.*` | PM2 | 3000 |
| **Nuxt** | dependensi `nuxt` atau `nuxt.config.*` | PM2 (`node .output/server/index.mjs`) | 3000 |
| **SvelteKit / Remix / Astro** | paketnya di `package.json` | PM2 | 3000 (Astro 4321) |
| **Vite / SPA** | `vite`, `react-scripts`, atau `vue` tanpa framework server | File statis (tanpa perintah start) | 3000 |
| **API Node.js** | Express, Fastify, NestJS, Hono, atau Koa | PM2 | 3001 |
| **Node.js** | `package.json` lainnya | PM2 | 3000 |
| **Laravel / PHP** | `composer.json` (Laravel lewat `laravel/framework`) | Nginx + PHP-FPM | 8000 |
| **FastAPI / Django / Flask** | dependensi dan file yang membuat app (`main.py`, `app/main.py`, `manage.py`, …) | PM2 (Uvicorn untuk FastAPI, Gunicorn untuk Django dan Flask) | 8000 |
| **Python** | `requirements.txt`, `Pipfile`, `pyproject.toml`, `uv.lock`, `poetry.lock`, `main.py`, `app.py` | PM2 | 8000 |
| **Go** | `go.mod` | PM2 (`./app`) | 8080 |
| **Statis** | tidak ada yang di atas | File statis | 3000 |

Untuk proyek Node.js, package manager mengikuti lockfile (npm, pnpm, Yarn, atau Bun). Lihat [Lockfile](#lockfile). Versi Node.js bisa diatur per aplikasi. Lihat [Versi Node.js](#versi-node-js).

Tiap aplikasi Python punya virtualenv sendiri di `.venv`, jadi aplikasi di satu server bisa memakai versi paket yang berbeda. Perintah install, build, start, dan post-deploy berjalan di dalamnya: `python` dan `pip` yang dipakai adalah milik aplikasi itu. Perintah install mengikuti lockfile (`uv.lock`, `poetry.lock`, atau `Pipfile`, selain itu `requirements.txt`), dan Uvicorn atau Gunicorn ditambahkan kalau proyeknya tidak mencantumkannya. Kalau perintah start tidak terdeteksi, wizard menanyakannya.

File compose yang hanya menjalankan layanan pendukung (database atau cache, tanpa build) di samping aplikasi Node.js atau PHP dianggap sebagai **sidecar**: aplikasinya di-deploy seperti biasa, dan `docker compose up -d` menjalankan layanan itu lebih dulu.

### Versi Node.js

Tiap aplikasi bisa punya versi Node.js sendiri, diatur di wizard atau nanti di **Pengaturan Aplikasi**. Versi itu dipakai untuk install, build, start, worker, dan tugas terjadwal. Aplikasi lain dan Node.js milik server tidak berubah.

- **Yang diisi:** `22` atau `22.11` untuk rilis terbarunya, dicari ulang setiap deploy, atau `22.11.0` untuk versi itu saja. Kosong berarti versi milik server.
- **Terisi otomatis:** wizard mengambil versinya dari `.nvmrc` atau `.node-version`. Kalau keduanya tidak ada, dipilih versi yang cocok dengan `engines.node` di `package.json`: versi mayor milik server kalau bisa, selain itu rilis LTS terbaru.
- **Peringatan:** wizard dan log deploy memberi tahu kalau versinya tidak cocok dengan `engines.node`. Formulirnya juga memberi tahu kalau suatu versi tidak lagi mendapat perbaikan keamanan.
- **Mengubahnya** berlaku mulai deploy berikutnya. Kalau deploy itu gagal, aplikasi kembali ke versi sebelumnya.

7Server mengunduh tiap versi dari nodejs.org, mencocokkannya dengan checksum resmi, dan menyimpannya di `/opt/7server/node` (sekitar 200 MB per versi). Deploy aplikasi mana pun yang berhasil menghapus versi yang sudah sehari tidak dipakai aplikasi apa pun. PM2 dipakai bersama oleh semua aplikasi dan selalu berjalan dengan Node.js milik server, jadi Node.js itu tetap dibutuhkan.

Aplikasi Docker dan Nixpacks memakai versi Node.js dari image-nya.

### Lockfile

Instalasi memakai versi yang persis sama dengan lockfile di repositori (`npm ci`, `--frozen-lockfile`, atau `--immutable`), jadi dua deploy dari commit yang sama mendapat paket yang sama. Karena alasan itu, `npm install` biasa dijalankan sebagai `npm ci`.

- **Tidak cocok:** kalau lockfile tidak sesuai dengan `package.json`, deploy gagal dan menjelaskannya. Jalankan install di komputer Anda, commit lockfile-nya, lalu deploy lagi. Untuk tetap menginstal, nyalakan **Izinkan instalasi mengubah lockfile** di wizard atau di **Webhook Auto-Deploy** aplikasi itu.
- **Tanpa lockfile:** instalasi tetap jalan, dengan peringatan bahwa versinya bisa berubah antar-deploy.
- **Versi package manager:** versi di kolom `packageManager` pada `package.json` dipasang di samping milik server (di `/opt/7server/node`) dan dipakai untuk install, build, dan start. Tanpa kolom itu, 7Server memilih versi pnpm atau Yarn yang bisa membaca format lockfile-nya.

Perintah yang melakukan lebih dari sekadar install, seperti `npm install nama-paket` atau `npm --prefix client ci`, dijalankan apa adanya.

Preset framework, semua perintah, dan port bisa diubah sebelum deploy.

### Pengaturan health check

| Pengaturan | Bawaan | Keterangan |
| :--- | :--- | :--- |
| **Path Health Check** | `/` | Path yang dipanggil 7Server setelah aplikasi berjalan. |
| **Status HTTP yang Diharapkan** | `2xx,3xx,4xx` untuk `/`, `2xx,3xx` untuk path lain | Kode, kelas, atau rentang yang dipisahkan koma: `200`, `2xx`, `200-399`. |
| **Batas Waktu Startup** | 60 detik | 10 sampai 900 detik. Naikkan untuk aplikasi yang lama menyala. |
| **Tanpa health check HTTP** | mati | Untuk aplikasi yang tidak membuka port, seperti queue worker dan bot. Deploy berhasil kalau prosesnya bertahan 16 detik tanpa restart. |

Pengaturan ini disimpan per aplikasi dan dipakai lagi oleh redeploy, rollback, dan auto-deploy. Ubah nanti di [Pengaturan Aplikasi](#pengaturan-aplikasi).

### Migrasi, worker, dan tugas terjadwal

Ini yang dibutuhkan aplikasi di samping proses webnya. Atur di wizard atau nanti di [Pengaturan Aplikasi](#pengaturan-aplikasi).

| Pengaturan | Fungsinya |
| :--- | :--- |
| **Perintah pra-rilis** | Jalan setelah build dan sebelum versi baru dimulai, saat versi lama masih online. Kalau gagal, deploy berhenti dan versi lama tetap jalan. Pakai ini untuk migrasi database. |
| **Worker** | Proses yang berjalan di samping aplikasi, misalnya queue worker: nama, perintah, dan 1 sampai 10 instance. |
| **Tugas terjadwal** | Perintah yang dijalankan cron: nama, jadwal, dan perintah. |
| **Perintah post-deploy** | Jalan setelah versi baru berjalan. |

Versi lama masih melayani permintaan saat perintah pra-rilis berjalan, jadi database harus tetap bisa dipakai olehnya setelah migrasi. Migrasi tidak dibatalkan kalau langkah deploy berikutnya gagal.

**Tempat perintahnya berjalan.** Aplikasi Node.js, PHP, dan Python menjalankannya di folder aplikasi dengan variabel dari `.env`. Untuk Docker dan Nixpacks, perintahnya berjalan di image aplikasi: perintah pra-rilis di container sementara, worker di container sendiri, tugas terjadwal dan perintah post-deploy di container aplikasi yang sedang berjalan. Dengan file compose, yang dipakai adalah service aplikasinya. 7Server menemukannya dari port dan namanya, dan menampilkannya di log. Isi **Service Compose** kalau pilihannya salah.

::: warning Perintah post-deploy aplikasi Docker
Dulu perintah ini berjalan di server, sekarang di container aplikasi. Perintah yang memanggil `docker` atau `docker-compose` sendiri tetap berjalan di server, jadi `docker exec 7server-<app> …` masih berfungsi.
:::

**Worker** diganti pada setiap deploy, jadi selalu menjalankan kode baru, dan ikut dihapus bersama aplikasinya. Worker menerima `SIGTERM` dan punya 30 detik untuk menyelesaikan pekerjaannya. Worker yang berhenti atau terus restart dalam 10 detik pertama membuat deploy gagal, dan versi sebelumnya kembali beserta worker-nya. Namanya di PM2 `<app>.<worker>-<nomor>`, sebagai container `7server-<app>.<worker>-<nomor>`, dan di stack compose menjadi service `7server-<worker>`.

**Tugas terjadwal** ditulis ke `/etc/cron.d/7server-<app>` setelah deploy berhasil. Jadwalnya lima kolom (menit, jam, tanggal, bulan, hari) atau nama seperti `@daily`, dalam zona waktu server. Kalau satu tugas lebih lama dari jeda ke jadwal berikutnya, keduanya berjalan bersamaan. Output-nya masuk ke log sistem: `journalctl -t 7server-<app>.<tugas>`. Server membutuhkan `cron`; tanpa itu, deploy berhenti sebelum mengubah apa pun.

**Saran.** 7Server menawarkan yang ditemukannya di repositori, dan baru menambahkannya kalau Anda mengeklik **Tambahkan**:

- `Procfile`: `release` sebagai perintah pra-rilis, dan entri lain selain `web` sebagai worker
- Laravel: `php artisan migrate --force`, queue worker (atau Horizon), dan scheduler

---

## Environment Variable (.env)

1. **Membaca `.env.example`**: key dari `.env.example`, `.env.sample`, atau `.env.template` di folder yang dipilih dimuat ke formulir beserta nilai contohnya.
2. **Paste .env**: tempel teks `KEY=value` untuk mengisi formulir sekaligus.
3. **Izin file 0600**: saat deploy, variabel ditulis ke `.env` di folder aplikasi dan hanya bisa dibaca pemiliknya. Key dari `.env.example` yang tidak Anda isi tetap memakai nilai contohnya; nilai dari Anda selalu menang.
4. **Nilai tidak berubah**: karakter seperti `&`, `$`, `;`, tanda kutip, dan baris baru (private key) sampai ke aplikasi persis seperti yang diisi, dengan PM2, Docker, maupun Compose. `.env` dibaca, tidak pernah dieksekusi. Ada dua hal yang punya arti, seperti di file `.env` mana pun: tanda kutip yang mengapit seluruh nilai bukan bagian dari nilainya, dan `${NAMA}` diganti kalau `NAMA` adalah variabel lain milik aplikasi itu.
5. **File yang tidak terbaca menghentikan deploy**: tanda kutip yang tidak ditutup dilaporkan dengan nomor barisnya, supaya aplikasi tidak berjalan dengan separuh variabelnya.
6. **Port dan host**: `PORT` dan `HOST=0.0.0.0` (serta padanannya untuk Nuxt/Nitro) ditambahkan, kecuali Anda mengisinya sendiri.

---

## Port

- Saat wizard dibuka, 7Server membaca port TCP yang terpakai di server dan menyarankan port bebas pertama mulai dari port bawaan framework (80 dan 443 tidak pernah disarankan). Kalau port yang Anda ketik sudah dipakai, wizard menawarkan port bebas berikutnya.
- Deploy menolak menjalankan aplikasi di port yang sudah dipegang aplikasi lain, supaya aplikasi orang lain tidak dilaporkan sebagai aplikasi Anda yang sehat.

---

## Akses: Domain, Tunnel, atau Tanpa Domain

Di **Konfigurasi & Build**, Anda memilih cara aplikasi diakses:

- **Domain publik**: Nginx melayani domainnya dan Certbot meminta sertifikat. Saat Anda mengetik domain, [pemeriksaan DNS](/id/workloads/cloudflare-tunnel#pemeriksaan-dns) menunjukkan apakah domain itu sudah mengarah ke server.
- **Cloudflare Tunnel**: hostname ditambahkan ke config `cloudflared` di server dan diarahkan di DNS Cloudflare. Lihat [Cloudflare Tunnel](/id/workloads/cloudflare-tunnel). Pilihan ini terpilih otomatis kalau `cloudflared` berjalan dan alamat server adalah IP privat atau Tailscale.
- **Domain lain**: selain domain utama, aplikasi bisa punya sampai 20 domain lain. Wizard menyarankan versi `www` (atau versi tanpa `www`) dengan satu klik. Dengan **Alihkan ke domain utama**, pengunjung dikirim ke domain utama dengan path yang sama; tanpa itu, domain tersebut langsung menampilkan aplikasinya. Ini berlaku untuk domain publik dan tunnel.
- **Tanpa domain**: aplikasi langsung diakses di portnya (dijalankan dengan `HOST=0.0.0.0`), dan situs statis mendapat server block Nginx di port itu.

---

## Langkah 3: Yang Dilakukan Deploy

<img class="only-light" src="/screenshots/deploy-running-light.png" alt="Deploy yang sedang berjalan dengan tahapan dan log build">
<img class="only-dark" src="/screenshots/deploy-running-dark.png" alt="Deploy yang sedang berjalan dengan tahapan dan log build">

Tampilan langsung menunjukkan tahapan berikut beserta log-nya:

0. **Install Server Software** (hanya kalau ada yang kurang): git, Node.js, PM2, Docker/Compose, Nginx, Certbot, PHP/Composer, Python, atau Go, tergantung aplikasinya. Node.js milik server hanya di-upgrade untuk aplikasi tanpa [versi sendiri](#versi-node-js) yang meminta versi lebih baru. Untuk user selain root, 7Server menanyakan password sudo sekali (dan bisa menyimpannya).
1. **Clone Git Repository**: shallow clone ke `/var/www/<app>`. Redeploy mengambil branch-nya dan me-reset ke sana. Folder yang sudah ada dan bukan hasil clone git tidak pernah ditimpa.
2. **Inject Environment (.env)**: menulis `.env` seperti dijelaskan di atas.
3. **Install Dependencies**
4. **Compile & Build Artifact**
5. **Process Manager & Port**: menjalankan [perintah pra-rilis](#migrasi-worker-dan-tugas-terjadwal), lalu aplikasi dan worker-nya: dengan PM2 (nama prosesnya sama dengan nama aplikasi, disimpan dengan `pm2 save`) atau Docker (container `7server-<app>` dengan `--restart unless-stopped`, atau stack compose dari repositori).
6. **Reverse Proxy & Health Check**: menulis situs Nginx, meminta sertifikat, lalu memeriksa apakah aplikasi menjawab di portnya.

Beberapa hal yang membantu server kecil dan repositori yang tidak biasa:

- **Memori kecil**: di server dengan RAM kurang dari sekitar 3 GB dan tanpa swap, file swap 2 GB dibuat sebelum build. Kalau kernel menghentikan build karena kehabisan memori, log menyebutkannya.
- **Build tidak menggantung**: install dan build berjalan tanpa stdin, dengan `CI=1` dan telemetri framework dimatikan, dan menampilkan sisa RAM setiap 30 detik.
- **Port Docker**: untuk stack compose, port aplikasi diatur ke port pilihan Anda, dan port lain yang sudah terpakai (misalnya Postgres kedua di 5432) dipindah ke port bebas di `127.0.0.1`.
- **Health check yang jujur**: 7Server memanggil `http://127.0.0.1:<port>/` sampai aplikasi memberi jawaban yang sehat atau batas waktu startup (60 detik) habis. Error server seperti HTTP 500 tidak dianggap sehat. Tanpa domain, 7Server juga memeriksa apakah memang ada proses di server ini yang mendengarkan di port itu. Kalau gagal, log menampilkan status terakhir, awal jawabannya, dan log terbaru aplikasi, dan deploy ditandai **gagal**. Lihat [Pengaturan health check](#pengaturan-health-check).
- **Port yang salah di aplikasi**: kalau aplikasi PM2 mendengarkan di port lain, 7Server menghubungkan port yang diatur ke port itu lewat Nginx.
- **Satu deploy per aplikasi**: deploy yang dimulai saat deploy lain dari aplikasi yang sama sedang berjalan akan menunggu. Dari beberapa push yang menunggu, hanya yang terbaru dijalankan; sisanya ditandai **Dilewati** di riwayat. Paling banyak 2 deploy berjalan bersamaan di satu server.
- Satu deploy bisa berjalan sampai 30 menit.

### Setelah selesai

**Aplikasi PM2 hidup lagi setelah reboot.** Aplikasi berjalan di PM2 milik user SSH, juga saat 7Server memakai sudo. Di akhir deploy, 7Server mendaftarkan PM2 sebagai service systemd untuk user itu (`pm2-<user>`) kalau belum ada. Kalau tidak bisa, log menampilkan peringatan dan perintah yang perlu dijalankan. Aplikasi yang di-deploy sebelum fitur ini ada ikut terlindungi setelah deploy berikutnya.

**Redeploy menjaga versi yang sedang online.** Sebelum mengubah apa pun, 7Server menyimpan commit, hasil build, file `.env`, proses atau container, dan situs Nginx yang sekarang. Kalau install atau build gagal, aplikasi yang berjalan tidak dihentikan. Kalau versi baru gagal menyala atau gagal health check, versi sebelumnya dijalankan lagi. Salinannya dihapus setelah itu. Ini butuh ruang disk sebesar hasil build ditambah 1 GB; kalau kurang, log menampilkan peringatan. Migrasi database yang dijalankan deploy tidak dibatalkan.

**Ruang disk.** Deploy berhenti sebelum mengubah apa pun kalau ruang kosong di server kurang dari 1 GB (`DEPLOY_MIN_FREE_MB`), supaya build tidak memenuhi disk yang juga dipakai database Anda. Kalau deploy gagal karena disk penuh, log dan notifikasinya menyebutkan itu.

Setelah tiap deploy Docker, 7Server menghapus image aplikasi ini yang sudah tidak punya nama, dan memangkas build cache Docker menjadi 5 GB (`DEPLOY_BUILD_CACHE_GB`), mulai dari yang paling lama. Build cache Docker dipakai bersama satu server, jadi cache dari build yang Anda jalankan sendiri ikut terhitung dan build berikutnya mungkin lebih lama. Image aplikasi lain, container, dan volume tidak disentuh. Rollback tidak membutuhkan image lama, karena commit-nya di-build ulang.

**Riwayat.** Tiap aplikasi menyimpan 50 deploy terakhir dengan pesan commit, lama tiap tahap, dan log lengkap yang bisa dicari dan diunduh. Untuk log yang lebih dari sekitar 1 juta karakter, hanya bagian akhirnya yang disimpan. Atur `DEPLOY_HISTORY_KEEP` (5 sampai 1000) pada proses 7Server untuk menyimpan lebih banyak atau lebih sedikit. Deploy terakhir yang berhasil selalu disimpan, jadi selalu ada tujuan rollback. Menghapus server di 7Server juga menghapus riwayat deploy-nya.

**Rollback.** Di riwayat deploy aplikasi, setiap deploy yang berhasil punya tombol **Rollback**. Commit mana pun bisa dipakai selama masih ada di GitHub, juga kalau ada di branch lain atau lebih tua dari clone yang sekarang. Ada dua pilihan:

- **Kembalikan juga pengaturan dan variabel env dari deploy itu** (bawaannya mati): memakai perintah, variabel env, dan pengaturan health check yang tersimpan bersama deploy itu, dan mempertahankannya setelah rollback berhasil. Domain, opsi Nginx, port, branch, dan path yang dipantau tetap seperti sekarang. Deploy dari sebelum fitur ini ada tidak menyimpan pengaturan.
- **Jeda auto-deploy** (bawaannya menyala kalau auto-deploy aktif): tanpa ini, push berikutnya menggantikan rollback. Kalau rollback gagal, auto-deploy dinyalakan lagi.

Deploy yang berhasil menampilkan **Kunjungi App**. Deploy yang gagal berhenti di tahap yang bermasalah, menyimpan log lengkapnya, dan menawarkan **Ulangi Deploy**, **Kembali ke Konfigurasi**, dan **Perbaiki dengan AI Copilot**.

<img class="only-light" src="/screenshots/deploy-success-light.png" alt="Deploy berhasil dengan semua tahap selesai">
<img class="only-dark" src="/screenshots/deploy-success-dark.png" alt="Deploy berhasil dengan semua tahap selesai">

<img class="only-light" src="/screenshots/deploy-failed-light.png" alt="Deploy gagal di tahap build, dengan pilihan ulangi dan perbaiki dengan AI">
<img class="only-dark" src="/screenshots/deploy-failed-dark.png" alt="Deploy gagal di tahap build, dengan pilihan ulangi dan perbaiki dengan AI">

---

## Nginx & SSL

Kalau domain diisi, atau aplikasinya statis/PHP tanpa perintah start:

- Situs ditulis ke `/etc/nginx/sites-available/7server-<app>` dengan symlink di `sites-enabled`.
- Aplikasi yang punya proses (PM2/Docker) diteruskan dengan `proxy_pass http://127.0.0.1:<port>`, termasuk header untuk WebSocket (`Upgrade`, `Connection "upgrade"`) dan header `Host` / `X-Real-IP` / `X-Forwarded-*`.
- Aplikasi statis dan PHP disajikan dari folder build pertama yang ditemukan (`dist`, `build`, `out`, `.output/public`, `public`), dengan PHP-FPM kalau folder root-nya berisi `index.php`.
- **Folder Output** menentukan folder itu sendiri, relatif terhadap direktori root, misalnya `dist/my-app/browser` untuk Angular atau `_site` untuk Eleventy. Kalau build tidak membuatnya, deploy berhenti sebelum versi yang berjalan disentuh, dan log menampilkan folder yang berisi `index.html`.
- Config hanya ditulis ulang kalau domain, port, folder, atau opsi Nginx aplikasi berubah. Selain itu, redeploy membiarkan filenya, termasuk perubahan Anda sendiri dan blok HTTPS dari Certbot. Setelah ditulis ulang, file lamanya ada di `/etc/nginx/7server/<app>/previous.bak`.
- **Opsi Nginx** di wizard dan di Pengaturan Aplikasi tetap berlaku setelah redeploy:
  - **Ukuran unggahan terbesar**: bawaan Nginx adalah 1 MB, dan permintaan yang lebih besar dijawab `413 Request Entity Too Large`.
  - **Batas waktu permintaan**: berapa lama aplikasi boleh diam sebelum pengunjung mendapat `504`, bawaannya 60 detik.
  - **Kirim respons tanpa buffer**: untuk output langsung seperti jawaban AI atau server-sent events.
  - **Kompres teks dan simpan file hasil build**: menyalakan gzip, dan browser boleh menyimpan file dengan hash di namanya (`index-BxT3k9Qz.js`, `/_next/static/…`) selama setahun. Halaman, file lain, dan file yang `Cache-Control`-nya diatur aplikasi tidak disimpan. Menyala untuk aplikasi baru; untuk aplikasi dari sebelum opsi ini ada, tetap mati sampai Anda menyalakannya.
- Pengaturan Anda yang lain ditaruh di `/etc/nginx/7server/<app>/extra.conf`. File itu dimuat di server block aplikasi, dan 7Server tidak pernah mengubahnya. Untuk opsi di atas, nilai di Pengaturan Aplikasi yang menang.
- Config diperiksa dengan `nginx -t` sebelum Nginx di-reload. Kalau Nginx menolak config baru, config sebelumnya dikembalikan dan deploy gagal.
- Dengan **Otomatis pasang SSL Let's Encrypt** menyala dan domain publik, Certbot meminta sertifikat setelah health check, dan hanya kalau situsnya belum punya sertifikat yang valid. Kalau gagal (biasanya karena DNS belum mengarah ke server), log deploy menampilkan peringatan dan situsnya tetap HTTP. Kalau opsinya mati, Certbot tidak dijalankan. Situs yang sudah punya sertifikat valid tetap HTTPS.
- Semua domain satu aplikasi memakai satu sertifikat. Domain tanpa record DNS tidak diikutkan dan dilayani lewat HTTP; redeploy setelah record-nya ada. Kalau permintaan gagal karena salah satu domain mengarah ke tempat lain, domain utama tetap mendapat sertifikatnya.
- Setelah Anda menghapus sebuah domain, sertifikatnya masih memuat domain itu, dan Certbot tidak bisa memperbaruinya begitu domain itu tidak lagi mengarah ke server. Sebelum menghapus record DNS-nya, jalankan `certbot certonly --nginx --cert-name <domain utama> -d <domain utama> -d <domain lain yang dipertahankan>` di server.
- Domain yang dipasang dengan **Hubungkan Domain** disimpan di pengaturan deploy aplikasi, jadi redeploy berikutnya mempertahankannya. Domain lain milik aplikasi itu tetap ada.

Tab **SSL & Sertifikat** menampilkan sertifikat dan menandai yang kedaluwarsa dalam 30 hari.

---

## Monorepo (`⚡ Deploy Stack`)

Kalau repositori punya proyek yang bisa di-deploy di subfolder (folder mana pun dengan `package.json`, `composer.json`, `Dockerfile`, file compose, `requirements.txt`, `pyproject.toml`, `go.mod`, …), wizard mengenalinya sebagai monorepo dan menawarkan dua mode:

- **Single App**: pilih satu folder dan deploy sendiri.
- **⚡ Deploy Stack**: pilih beberapa folder dan atur masing-masing: nama aplikasi, preset framework, perintah install/build/start, port (tiap aplikasi mendapat port bebas sendiri), dan `.env`.

**Deploy Stack** men-deploy aplikasi yang dipilih **satu per satu**, dengan tahapan yang sama seperti aplikasi tunggal. Kalau satu gagal, sisanya tidak dimulai. Tampilan langsungnya punya tab per aplikasi (`backend (:8001)`, `frontend (:3000)`, …) dengan tahapan dan log sendiri, dan setelah semuanya selesai ada link untuk membuka masing-masing.

---

## Bantuan AI

### ✨ Review Arsitektur AI

Sebelum deploy, **✨ Review Arsitektur AI** membuka [AI Copilot](/id/ai/copilot) dengan pengaturan deploy Anda: nama aplikasi, repositori, branch, framework yang terdeteksi, folder root, dan port (atau, untuk stack, tiap aplikasi dengan nama, port, framework, dan jumlah variabel env-nya). Copilot diminta mencari port yang bentrok, pengaturan compose atau env yang perlu diubah, dan ketergantungan antarlayanan.

### ✨ Perbaiki dengan AI Copilot

Kalau deploy gagal, tampilan langsungnya punya tombol **Perbaiki dengan AI Copilot**. Copilot dibuka dengan:

- nama aplikasi, repositori, branch, dan port
- tahap yang gagal
- 35 baris terakhir log deploy

Copilot lalu memeriksa server dengan panduan deploy yang sudah dimuat (tempat 7Server menaruh aplikasi, nama PM2 dan Docker, lokasi situs Nginx). Perintah yang hanya membaca berjalan sendiri di mode Agent; apa pun yang mengubah server menunggu persetujuan Anda.

---

## Mengelola Aplikasi

Tab **Aplikasi** menampilkan setiap folder di `/var/www` dengan framework yang terdeteksi, domain Nginx atau port, branch git, dan perubahan terakhirnya. Untuk tiap aplikasi Anda bisa membuka filenya, mengubah `.env`, membuka terminal SSH di foldernya, dan menjalankan aksi dari menunya:

- git status / `git pull`, log Laravel dan perintah `artisan`, restart PM2, `npm run build` (+ restart), restart Docker, ukuran folder
- **Hubungkan Domain (Nginx)**: buat situs Nginx untuk aplikasi yang sudah ada, dan sertifikat Let's Encrypt kalau Anda mau
- **Hubungkan ke Cloudflare Tunnel**: tambah rute tunnel untuk aplikasi itu (kalau `cloudflared` terpasang)
- **Pengaturan Aplikasi**, **Riwayat Deploy & Rollback**, **Webhook Auto-Deploy**, dan **Edit .env**, untuk aplikasi yang di-deploy dengan 7Server
- **Hapus aplikasi**

### Pengaturan Aplikasi

**Pengaturan Aplikasi** di menu aksi mengubah yang dulu ditanyakan wizard: branch, direktori root, perintah install, build, start, pra-rilis, dan post-deploy, worker, tugas terjadwal, folder output, domain, opsi Nginx, port, dan health check.

- Menyimpan tidak menyentuh aplikasi yang berjalan. Halamannya menampilkan pengaturan yang **tersimpan, tetapi belum aktif**, dan tombol **Redeploy** aplikasi mendapat titik kuning sampai ada deploy yang berhasil dengan pengaturan itu. Deploy yang gagal membiarkannya di daftar.
- Kalau auto-deploy menyala, branch baru langsung berlaku: mulai saat itu hanya push ke branch tersebut yang memulai deploy.
- Kalau port berubah, variabel `PORT` yang berisi port lama ikut berubah.
- Mengosongkan perintah start aplikasi Node.js menjadikannya situs statis: deploy berikutnya menghentikan proses lama, dan Nginx menyajikan hasil build.
- Setiap perubahan tercatat di [audit log](/id/security/sessions-audit) dengan nilai lama dan barunya. Untuk environment variable, hanya namanya yang dicatat.
- Viewer bisa membuka halamannya, tetapi tidak bisa mengubah apa pun.

### Auto-deploy

Dengan auto-deploy, push ke branch aplikasi langsung men-deploy-nya. Repositori membutuhkan webhook untuk itu, dan 7Server bisa memasangnya:

- **Di wizard**, centang **Deploy otomatis pada setiap push**. Webhook dipasang setelah aplikasi online.
- **Untuk aplikasi yang sudah ada**, buka **Webhook Auto-Deploy** di menu aksi dan klik **Pasang di GitHub**.

Keduanya meminta **alamat publik dashboard ini**, karena GitHub harus bisa mengaksesnya dari internet. `localhost` dan alamat privat ditolak. Akun GitHub yang terhubung butuh akses admin ke repositori dan token dengan scope `admin:repo_hook` (fine-grained token: **Webhooks**, read and write). Di 7Server dibutuhkan izin untuk mengelola server, jadi operator bisa men-deploy tetapi tidak bisa memasang webhook otomatis. Operator tetap bisa memasangnya sendiri dengan URL dan secret di bagian **Pasang webhook sendiri**.

- **Memasang ulang** memperbarui webhook yang sama: alamat, secret, dan repositorinya.
- **Membuat ulang secret** juga mengubahnya di GitHub.
- **Mematikan auto-deploy atau menghapus aplikasi** menghapus webhook dari GitHub. Kalau gagal, 7Server memberi tahu dan menampilkan link ke halaman tempat Anda bisa menghapusnya. Webhook yang Anda pasang sendiri tidak pernah disentuh. Jeda karena rollback mempertahankan webhook-nya.

**Path yang dipantau** membatasi push mana yang men-deploy aplikasi. Di monorepo, aplikasi yang memantau `backend` tidak di-deploy ulang oleh push yang hanya mengubah `frontend`. Wizard mengisinya dengan direktori root aplikasi.

| Path | Cocok dengan |
| :--- | :--- |
| `backend` | semua isi folder `backend` |
| `package.json` | file itu di root repositori |
| `apps/*/src` | `apps/web/src`, tetapi bukan `apps/web/lib/src` |
| `**/*.sql` | setiap file `.sql`, di folder mana pun |

Path dihitung dari root repositori, juga kalau aplikasinya punya direktori root lain. Tambahkan sendiri folder bersama dan lockfile di root kalau aplikasi bergantung padanya. Kalau GitHub tidak mengirim daftar lengkap file yang berubah (force push, branch baru, push yang sangat besar), aplikasi tetap di-deploy.

**`[skip deploy]`** di pesan commit terakhir sebuah push membuat push itu dilewati.

**Panggilan webhook terbaru** di dialog yang sama menampilkan 20 panggilan terakhir, dan alasannya untuk setiap push yang tidak di-deploy. Dari panggilan dengan secret yang salah, hanya yang terakhir disimpan.

### Notifikasi deploy dan status commit

Keduanya diatur per aplikasi di **Webhook Auto-Deploy** dan juga berlaku untuk deploy yang Anda mulai sendiri.

**Notifikasi deploy** dikirim ke kanal dari [Monitoring](../servers/telemetry.md) (Discord, Telegram, email, webhook) yang berlaku untuk server ini:

| Pilihan | Yang dikirim |
| :--- | :--- |
| **Saat gagal dan pulih** (bawaan) | setiap deploy yang gagal, dan deploy pertama yang berhasil setelahnya |
| **Setiap deploy** | deploy yang berhasil juga |
| **Tidak ada** | tidak ada |

Pesan kegagalan memuat aplikasi, server, branch, commit, pemicu, tahap yang gagal, dan baris terakhir log. Nilai dari `.env` aplikasi, password sudo, dan token GitHub diganti `***`. Nilai yang lebih pendek dari 4 karakter tidak diganti, begitu juga rahasia yang didapat aplikasi atau build dari tempat lain lalu dicetak. Deploy yang dibatalkan dan dilewati tidak mengirim apa pun.

**Tampilkan hasil di commit GitHub** memasang status commit bernama `7server/<app>`: pending, berhasil, atau gagal beserta tahapnya. Ini menyala untuk aplikasi yang webhook-nya dipasang 7Server, dan bisa dinyalakan untuk yang lain. Token butuh scope `repo` (fine-grained token: **Commit statuses**, read and write). Kalau GitHub menolak, deploy tetap lanjut dan log-nya menjelaskan alasannya. Isi log tidak pernah dikirim ke GitHub.

### Mengubah .env

Setelah **Edit .env** disimpan, 7Server memberi tahu apa yang membuat nilai barunya berlaku:

| Aplikasi | Yang dibutuhkan |
| :--- | :--- |
| Proses Node.js atau Python, dan worker aplikasi PHP atau situs statis | **Restart aplikasi**. Worker-nya ikut di-restart, dan aplikasi diperiksa dengan health check yang sama seperti saat deploy. |
| Variabel yang berubah dipakai saat build (`VITE_`, `NEXT_PUBLIC_`, `REACT_APP_`, `NUXT_` dengan `nuxt generate`, variabel yang disebut di perintah build, …) | **Redeploy** |
| Situs statis dengan perintah build | **Redeploy** |
| Docker, Compose, dan Nixpacks | **Redeploy**, karena container mendapat variabelnya saat dibuat |
| PHP | Tidak ada, kecuali `artisan config:cache` atau `optimize` dijalankan saat deploy; kalau begitu, **Redeploy** |

Redeploy juga mengambil commit terbaru dari branch-nya.

### Hapus aplikasi

**Hapus aplikasi** menghapus semua yang dibuat deploy untuk folder itu, beserta webhook yang dipasang 7Server di GitHub:

1. tugas terjadwalnya, dan proses PM2 yang berjalan dari folder itu, termasuk worker
2. container Docker, worker-nya, dan stack compose di folder itu
3. situs Nginx yang hanya melayani folder ini (dicadangkan dulu ke `/root/7server-removed/`). Config yang dipakai bersama aplikasi lain dipertahankan.
4. sertifikat Certbot untuk domain situs itu, dan rute Cloudflare Tunnel yang cocok
5. foldernya sendiri (`.env`-nya dicadangkan dulu ke tempat yang sama)
