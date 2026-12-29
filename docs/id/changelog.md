# Catatan Rilis (Changelog)

Seluruh pembaruan penting pada **7Server** (`@nannndev/7server` di npm dan `ghcr.io/nannndev/7server`) terdokumentasi di halaman ini.

---

## v0.12.0 — Satu Halaman Firewall untuk Semua Server & Port Docker yang Tertutup

### Sebelum memperbarui
- **Docker: perbarui juga `docker-compose.yml`.** File dari v0.4.0 sampai v0.11.0 membuka port 5001 ke semua jaringan, juga melewati UFW. File yang baru hanya membukanya untuk komputer itu sendiri. Image baru saja tidak menutup port itu. Di folder tempat file itu berada:
  ```bash
  git pull && docker compose pull && docker compose up -d
  ```
  Tanpa Git, ganti file itu dengan [yang baru](https://github.com/nannndev/7server/blob/main/docker-compose.yml). Datamu tetap ada.
- **Setelah itu `http://IP-SERVER:5001` tidak bisa dibuka lagi**, baik untuk dashboard maupun untuk aplikasi di komputer lain yang memakai AI gateway. Pakai Nginx atau Caddy dengan HTTPS, atau SSH tunnel. Proxy di container lain harus berada di jaringan Docker yang sama dengan 7Server, lalu menghubunginya di `http://7server:5001`.
- **Docker membaca `.env` lagi.** Sejak v0.4.0 file itu diabaikan, jadi periksa isinya. Pindahkan baris buatanmu di bawah `environment:` ke sana. Ini membutuhkan Docker Compose 2.24 atau lebih baru.
- **Memasang Docker sebelum v0.4.0 dan tidak pernah mengubah filenya?** Biarkan saja. Port-nya sudah tertutup, dan datanya ada di volume lain (`7server-data`) yang tidak dipakai file baru.
- **Kembali ke v0.11.0** mempertahankan semuanya.

### Firewall
- **Halaman Firewall untuk semua server.** Halaman ini menampilkan di mana UFW aktif, mati, atau belum terpasang, dan memberi peringatan jika tidak ada aturan yang mengizinkan SSH. Semua aturan ada dalam satu daftar yang bisa dicari menurut port, sumber, atau server.
- **Tambahkan aturan ke beberapa server sekaligus**, sampai 10 aturan sekali jalan. Pratinjau menunjukkan untuk tiap server mana yang baru, mana yang sudah ada, dan aturan mana yang tidak berpengaruh karena ada aturan lama di depannya.
- Aturan dengan `DENY` dikirim ke satu server dulu. Kalau ada yang gagal, server sisanya tidak diubah, dan perubahan yang memutus SSH batal sendiri, seperti di v0.11.0. Menghapus aturan tetap dilakukan di halaman masing-masing server.
- Aturan keluar, aturan forward, dan aturan IPv6 tidak lagi dihitung sebagai aturan yang menjaga SSH tetap terbuka. Sebelumnya 7Server bisa membiarkanmu menghapus aturan terakhir yang sebenarnya.

### Docker
- Perintah di layar setup dan layar login berfungsi lagi. Sebelumnya perintah itu menyebut service yang sudah tidak ada.

### Dashboard
- Saat proxy di depan 7Server menjawab dengan halaman error, pesannya kini menyebutkan status HTTP.
- Tabel peran di halaman Pengguna kini menyebutkan bahwa operator bisa mengelola firewall. Sejak dulu memang bisa.

### Dokumentasi
- Halaman tentang aplikasi, Docker, database, backup, proses, dan Cloudflare Tunnel kini juga ada dalam bahasa Indonesia. Tautan mati dan langkah instalasi yang usang sudah diperbaiki.

---

## v0.11.0 — Perubahan Firewall yang Batal Sendiri, Node.js per Aplikasi & Dashboard Lebih Ringan

### Sebelum memperbarui
- **Skrip yang memakai API:** teks `error` dari login, pengguna, Git, firewall, dan monitoring berubah dan kini selalu berbahasa Inggris. Pakai kolom baru `code` sebagai gantinya. Beberapa jawaban punya status lain: pengguna atau sesi yang tidak dikenal menjadi 404, mengakhiri sesi orang lain menjadi 403, dan error dari GitHub menjadi 400. Langkah dua faktor yang terlalu lama dijawab dengan `MFA_EXPIRED`.
- **Beberapa perubahan firewall butuh beberapa detik lebih lama**, karena 7Server masuk lagi sebelum mempertahankannya.
- **Wizard deploy tidak lagi meng-upgrade Node.js milik server** untuk aplikasi yang punya versi sendiri.
- **Kembali ke v0.10.0** mempertahankan semuanya. Aplikasi dengan versi Node.js sendiri memakai versi server mulai deploy berikutnya.

### Firewall
- **Perubahan yang memutus SSH batal sendiri.** Saat kamu menghapus aturan, menambah aturan `DENY`, atau mengaktifkan UFW, 7Server masuk lagi lewat koneksi baru. Kalau gagal, server mengembalikan aturan lama setelah 40 detik, juga saat 7Server offline. Ini tidak berlaku untuk perintah `ufw` di terminal atau dari Copilot, dan untuk server yang restart selama 40 detik itu.
- Perubahan pada satu server dijalankan bergantian.

### Deploy
- **Versi Node.js untuk tiap aplikasi**, misalnya `22` atau `22.11.0`, di wizard dan di Pengaturan Aplikasi. Versi itu dipakai untuk build, aplikasi, worker, dan tugas terjadwalnya, dan diisi otomatis dari `.nvmrc`, `.node-version`, atau `package.json`. Aplikasi tanpa versi sendiri memakai Node.js milik server, seperti sebelumnya.
- 7Server memberi peringatan jika versinya tidak cocok dengan proyek atau tidak lagi mendapat perbaikan keamanan.
- PM2 selalu berjalan dengan Node.js milik server, jadi satu aplikasi tidak bisa memengaruhi yang lain.

### Dashboard
- **Lebih cepat terbuka.** Layar login kini mengunduh 186 kB, sebelumnya 641 kB. Halaman lain menyusul di latar belakang.
- **Pesan error dalam bahasamu** untuk login, pengguna, Git, firewall, dan monitoring, serta untuk temuan wizard di repositori.
- Error dari GitHub dan notifikasi percobaan yang gagal kini menyebutkan masalahnya.
- Saat langkah dua faktor terlalu lama, layar login menjelaskannya, bukan menyebut kodenya salah.

### Update di Linux
- **`7server update` kini me-restart service serta mempertahankan port, host, dan perubahanmu sendiri di dalamnya.** Sebelumnya versi lama tetap berjalan sampai restart berikutnya, dan service dikembalikan ke port 5001 di semua alamat.

---

## v0.10.0 — Metrik Setahun, SSH Lebih Cepat & Layar Login Baru

### Sebelum memperbarui
- **Koneksi SSH dibiarkan terbuka sebentar.** 7Server kini menyimpan koneksi selama 90 detik setelah perintah terakhir dan memakainya lagi. Atur `SSH_IDLE_SECONDS` untuk mengubahnya, atau `0` agar setiap perintah membuat koneksi sendiri seperti sebelumnya.
- **Kembali ke v0.9.0** mempertahankan semuanya kecuali riwayat metrik, yang di sana mulai dari kosong.

### Kecepatan
- **Perintah berbagi koneksi SSH.** Di pengujian kami dengan jeda 40 ms ke server, satu perintah turun dari 393 ke 85 ms, dan membuka folder dari 689 ke 377 ms. Login yang tercatat di server juga jauh lebih sedikit.
- Unduhan, unggahan ke S3, dan terminal tetap memakai koneksi sendiri, jadi tidak memperlambat yang lain.
- Unduhan kini berhenti di server saat kamu menutup tab browser.

### Monitoring
- **Riwayat CPU, RAM, dan disk sampai setahun.** Grafik di Overview server kini juga menampilkan 7 hari, 30 hari, dan 1 tahun. Lonjakan singkat tetap terlihat di rentang panjang. Data 24 jam terakhir yang sudah ada tetap disimpan.
- `METRICS_KEEP_DAYS` mengatur lama riwayat disimpan (365 hari).
- Koneksi yang putus saat pengukuran tidak lagi digambar sebagai 0%.

### Dashboard
- **Layar login dan layar pertama kali yang baru**, dengan kolom lebih besar, pesan error di dekat kolomnya dan dalam bahasamu, serta bantuan saat lupa password. Layar pertama kali menjelaskan letak kode setup.
- **Tidak ada lagi scrollbar putih** di tema gelap.
- Warna di dashboard kini mengikuti tombol temanya sendiri. Sebelumnya sebagian mengikuti tema sistemmu.

---

## v0.9.0 — Migrasi, Worker, Beberapa Domain & Alert yang Lebih Tenang

### Sebelum memperbarui
- **Perintah post-deploy aplikasi Docker kini berjalan di dalam container aplikasinya**, bukan di server. Periksa perintahnya sebelum deploy berikutnya. Perintah yang memanggil `docker` sendiri tetap berjalan di server.
- **Deploy Docker membersihkan sisanya sendiri.** Image tanpa nama milik aplikasi dihapus, dan build cache Docker dipangkas menjadi 5 GB untuk seluruh server, termasuk build yang kamu jalankan sendiri. Atur `DEPLOY_BUILD_CACHE_GB` untuk menyimpan lebih banyak, atau `0` agar tidak pernah dibersihkan.
- **Deploy butuh ruang disk kosong 1 GB** (`DEPLOY_MIN_FREE_MB`). Jika kurang, deploy berhenti sebelum mengubah aplikasi.
- **Backup yang terlewat langsung dijalankan setelah update**, jika 7Server sedang mati pada waktu yang dijadwalkan. Profil dengan jadwal tidak valid, yang selama ini tidak pernah berjalan, kini mengirim satu alert.
- **Alert datang sedikit lebih lambat.** Server atau situs harus gagal 2 kali berturut-turut, dan CPU, RAM, serta disk harus tinggi selama 5 menit. Atur 1 cek dan 0 menit di Monitoring untuk perilaku lama. Masalah yang sedang berlangsung saat update dikirim sekali lagi.
- **Kembali ke v0.8.0** mempertahankan server, pengaturan aplikasi, dan alamat uptime, tetapi riwayat deploy di sana kosong dan riwayat uptime mulai dari awal.

### Keamanan
- **Copilot terlalu jarang bertanya di mode Agent.** Perintah yang mengubah sesuatu bisa berjalan tanpa bertanya jika disembunyikan di balik perintah yang hanya membaca, misalnya `ls & rm -rf /srv/x`. Copilot juga membaca log yang bisa ditulisi orang lain, jadi segera perbarui jika kamu memakai mode Agent.
- **Aplikasi Compose dengan OpenSearch mendapat password admin tetap** yang tertulis di repositori publik ini. Aplikasi baru mendapat password acak. Aplikasi yang sudah di-deploy tetap memakai password lamanya: atur `OPENSEARCH_INITIAL_ADMIN_PASSWORD` lewat *Edit .env* dan ubah juga di OpenSearch.

### Deploy
- **Perintah pra-rilis**, misalnya untuk migrasi database. Berjalan sebelum versi baru dimulai; jika gagal, versi lama tetap berjalan.
- **Worker dan tugas terjadwal** per aplikasi, untuk PM2, Docker, dan Compose. 7Server menyarankannya dari `Procfile` dan untuk Laravel.
- **Beberapa domain per aplikasi**, masing-masing menampilkan aplikasi atau dialihkan ke domain utama, dengan satu sertifikat untuk semuanya. `www` cukup satu klik.
- **Opsi Nginx** yang tetap ada setelah redeploy: ukuran unggahan terbesar, batas waktu permintaan, respons tanpa buffer, serta gzip dan cache browser untuk file hasil build.
- **Pengaturan Aplikasi** kini juga bisa mengubah domain dan HTTPS otomatis.
- **Log deploy lengkap** dengan pencarian dan unduhan, pesan commit, dan waktu per tahap. Tiap aplikasi menyimpan 50 deploy terakhir (`DEPLOY_HISTORY_KEEP`).
- Disk penuh disebutkan sebagai penyebab jika itu yang membuat deploy gagal.
- Proyek Laravel yang punya `package.json` terdeteksi sebagai Laravel, bukan Vite atau Node.js.

### Monitoring
- **Monitor uptime untuk port TCP**, dan untuk situs web: status yang diharapkan dan teks yang harus ada di halaman. Tiap monitor bisa punya nama, interval, dan batas waktu sendiri.
- **Grafik waktu respons** selama 24 jam atau 7 hari terakhir.
- **Lebih sedikit alert palsu**: tidak bolak-balik di sekitar batas, tidak terulang setelah restart, tidak ada pesan pulih untuk masalah yang belum selesai, dan tidak ada alert yang tertinggal setelah server atau domain dihapus.

### Backup
- **Zona waktu per profil backup**, dan kolom untuk ekspresi cron sendiri. Jadwal yang tidak valid atau tidak pernah tiba ditolak.
- **Backup yang terlewat** dijalankan begitu 7Server hidup lagi, atau hanya mengirim alert. Backup terjadwal yang terputus karena restart dilaporkan gagal.
- Profil bisa diedit, dan daftarnya menampilkan backup berikutnya.

### Perbaikan
- Dashboard tidak lagi kosong setelah update. Jika dashboard-mu kosong setelah update sebelumnya di Windows, jalankan `7server update` sekali lagi.
- Token GitHub tersimpan yang tidak bisa dibaca tidak lagi membuatmu keluar dari akun.

---

## v0.8.0 — Auto-Deploy Satu Klik & Notifikasi Deploy

### Sebelum memperbarui
- **Notifikasi deploy aktif.** Jika Discord, Telegram, atau webhook khusus sudah diatur di Monitoring, deploy yang gagal kini dikirim ke sana beserta baris terakhir log. Matikan per aplikasi di dialog *Webhook Auto-Deploy*.

### Keamanan
- Memperbarui `ws`. Sebelumnya, pengguna yang sudah login dan boleh membuka terminal bisa menghabiskan memori server dengan membanjiri ping.

### Deploy
- **Auto-deploy satu klik**: 7Server menambahkan webhook di GitHub, dari wizard atau untuk aplikasi yang sudah ada. Webhook juga diperbarui saat secret berubah dan dihapus bersama aplikasinya.
- **Path yang dipantau**: di monorepo, sebuah push hanya men-deploy aplikasi yang foldernya berubah.
- **`[skip deploy]`** di pesan commit melewati push itu.
- **Panggilan webhook terbaru** menampilkan 20 panggilan terakhir per aplikasi, dan alasan sebuah push tidak di-deploy.
- **Notifikasi deploy** saat deploy gagal dan saat berhasil lagi, atau untuk setiap deploy. Nilai dari `.env` disembunyikan di cuplikan log.
- **Status commit di GitHub**: pending, berhasil, atau tahap yang gagal. Aktif secara bawaan untuk aplikasi yang webhook-nya dipasang 7Server.

---

## v0.7.0 — Deploy Lebih Aman, Pengaturan Aplikasi & Backup di Latar Belakang

### Sebelum memperbarui
- **Lockfile diikuti persis.** Aplikasi yang lockfile-nya tidak cocok dengan `package.json` akan gagal pada deploy berikutnya; versi yang berjalan tetap hidup. Perbarui lockfile, atau aktifkan *Izinkan instalasi mengubah lockfile* untuk aplikasi itu.
- **Error HTTP membuat deploy gagal.** Untuk path health check khusus, jawaban 4xx (misalnya 401) tidak lagi dianggap sehat. Perbaiki path-nya atau atur status yang diharapkan.
- **Aplikasi PM2 berjalan sebagai user SSH, bukan root.** Aplikasi yang memakai port di bawah 1024 atau file khusus root mungkin perlu disesuaikan.
- **Hak akses diterapkan di semua route.** Operator tidak bisa lagi mengubah pengaturan alert atau mengimpor dan mengekspor server. Membaca isi file butuh izin yang sama dengan menulis.
- **Menghapus aplikasi tidak menghapus volume Docker-nya.** Hapus lewat tab Docker.
- **Backup folder dan SQLite memakai nama file baru.** Backup lama tidak lagi dibersihkan otomatis; hapus secara manual.
- File `.env` dibaca, bukan dijalankan: `$(perintah)` dan `$NAMA` kini menjadi teks biasa untuk aplikasi PM2. `${NAMA}` tetap berfungsi untuk variabel aplikasi yang sama.

### Keamanan
- Pemeriksaan role dan cakupan server di semua route yang tersisa, termasuk SSH key, fail2ban, file, database, dan ekspor server.
- Skrip tugas, yang bisa memuat nilai `.env`, hanya bisa dibaca pemiliknya dan dihapus setelah dibatalkan. Server yang pernah membatalkan tugas sebelum versi ini mungkin masih menyimpannya: `sudo rm -f /tmp/__7server_setup_*.sh` saat tidak ada tugas berjalan.
- Arsip backup baru hanya bisa dibaca oleh user SSH.

### Deploy
- **Pengaturan aplikasi**: ubah branch, folder, perintah, port, dan health check aplikasi yang sudah di-deploy tanpa wizard. Perubahan yang belum aktif ditampilkan.
- **Redeploy yang gagal atau dibatalkan mempertahankan versi sebelumnya**, untuk PM2, Docker, dan Compose.
- **Deploy tetap berjalan saat browser terputus.** Deploy yang berjalan muncul di Background Tasks dengan log langsung dan tombol batal, siapa pun yang memulainya.
- **Satu deploy per aplikasi dalam satu waktu**, paling banyak dua per server. Dari push yang menunggu, hanya yang terbaru yang dijalankan.
- **Rollback ke commit mana pun di riwayat**, bisa sekaligus dengan pengaturan deploy itu dan menjeda auto-deploy.
- **Pengaturan health check**: status yang diharapkan, batas waktu startup, atau tanpa cek HTTP untuk worker.
- **Python**: satu virtualenv per aplikasi, mendukung uv, Poetry, dan Pipenv.
- **Situs statis**: folder output bisa diatur, misalnya `dist/my-app/browser`.
- **Nginx**: perubahan manual dan HTTPS tetap ada setelah redeploy. Direktif sendiri ditaruh di `/etc/nginx/7server/<app>/extra.conf`.
- **Aplikasi PM2 hidup kembali setelah server reboot**, mulai dari deploy berikutnya.
- Karakter khusus dan nilai multi-baris di `.env` sampai ke aplikasi tanpa berubah, dan menyimpan `.env` menawarkan restart atau redeploy sesuai kebutuhan.
- Webhook mengabaikan tag, branch lain, dan branch yang dihapus.
- Deploy atau penghapusan `shop` tidak lagi menyentuh `shop-admin`.

### Backup
- **Backup dan restore berjalan di latar belakang** dengan progres, tombol batal, dan batas waktu per backup (bawaan 240 menit).
- Dump yang gagal dilaporkan dan tidak lagi menimpa atau membersihkan backup yang baik.
- Backup berfungsi untuk user SSH dengan sudo.
- Koneksi SSH yang terputus tidak lagi dianggap backup berhasil.
- Upload ke S3 lebih cepat.

### Firewall
- Panel firewall berfungsi lagi, dengan deteksi port SSH yang tepat agar tidak terkunci dari server. Perintah `ufw` yang gagal ditampilkan.

---

## v0.6.3 — Update di Windows & Deteksi Versi
- Dashboard menampilkan versi yang benar-benar berjalan.
- `7server update` di Windows tidak lagi meninggalkan instalasi yang terhapus separuh.

## v0.6.2 — Perbaikan Dashboard di Windows
- Dashboard bisa dibuka kalau 7Server terpasang di folder yang diawali titik, seperti `.7server`.

## v0.6.1 — Grafik Telemetri & Metrik Container
- Grafik telemetri dan sparkline baru di Overview server.
- Pemakaian CPU, memori, dan network langsung untuk tiap container Docker.
- Transisi animasi antara tema gelap dan terang.

---

## v0.6.0 — Backup ke S3, Riwayat Uptime & Halaman Status, Alert Update Keamanan

### Backup
- **Tujuan S3 di luar server**: AWS S3, Cloudflare R2, Backblaze B2, MinIO, DigitalOcean Spaces. Secret key disimpan terenkripsi dan tidak pernah dikirim kembali ke browser; saat tujuan disimpan, 7Server mencoba menulis dan menghapus file di sana. Khusus admin.
- **Salin backup ke luar server**: pilih tujuannya di *Backup Sekarang* atau di profil terjadwal. Arsip dialirkan dari VPS lewat SFTP sebagai multipart upload, satu folder per server di bucket. Retensi juga menghapus arsip lama di bucket.
- **Tab Cloud (S3)**: lihat, unduh, hapus, dan *Salin ke server* (arsip dikembalikan ke `/var/backups/7server` supaya bisa di-restore seperti biasa).
- **Penjadwal bawaan**: profil backup yang tersimpan kini dijalankan sesuai jadwal cron-nya oleh 7Server sendiri (tanpa crontab di VPS), menampilkan status terakhirnya, dan mengirim alert kalau gagal.
- Diperbaiki: nama file backup punya titik ganda sebelum ekstensinya.

### Monitoring
- **URL uptime sendiri**: tambahkan URL `http(s)` apa pun di samping domain nginx yang ditemukan otomatis (khusus admin).
- **Riwayat uptime**: uptime 24 jam dan 7 hari serta 30 pengecekan terakhir untuk tiap domain.
- **Halaman status publik** di `/status/<token>`: bawaannya mati, dan hanya menampilkan domain yang Anda centang, tanpa nama server. *Link baru* mencabut link lama.
- **Alert update keamanan**: setiap 6 jam, update `apt` yang tertunda di tiap server dibaca (tanpa `apt update`, jadi kunci dpkg tidak pernah diambil). Jumlahnya tampil di kartu Fleet; update keamanan yang tertunda memicu alert dengan sakelar notifikasinya sendiri.
- **Pemeriksaan AI saat ada alert** (opsional): saat alert CPU, RAM, disk, atau situs mati muncul, diagnosis tetap yang hanya membaca dijalankan di server, dan Copilot mengirim ringkasan penyebabnya ke kanal alert. Model tidak pernah memilih perintahnya; paling banyak sekali per alert setiap 30 menit.
- **ntfy**: webhook yang mengarah ke `ntfy.sh` atau `ntfy.*` mendapat notifikasi teks biasa dengan judul dan prioritas.

---

## v0.5.0 — Login Dua Faktor, Membatalkan Deploy & Installer Windows

### Keamanan
- **Login dua faktor (TOTP)** dengan aplikasi autentikator dan kode pemulihan. `7server reset-2fa` mematikannya untuk pengguna yang terkunci.
- Sesi browser memakai cookie `HttpOnly`, dengan perlindungan terhadap permintaan dari situs lain (CSRF).
- Login yang gagal berulang kali diblokir makin lama.
- Security header yang ketat, dan koneksi terminal yang butuh tiket sekali pakai.

### Deploy
- **Batalkan deploy atau tugas latar belakang** yang sedang berjalan. Prosesnya di server ikut dihentikan.
- **Webhook auto-deploy** bisa didaftarkan di GitHub dari dashboard.
- **Nixpacks** mem-build aplikasi yang tidak punya Dockerfile.
- Service Compose di balik profile, seperti alat developer, tetap mati kecuali Anda menyalakannya. Image MinIO yang tidak lagi diterbitkan diganti.

### Instalasi
- **Installer Windows**: `install.ps1` di PowerShell, tanpa Docker.
- **`7server update`** memperbarui instalasi di semua platform.
- Paket npm-nya kini bernama `@nannndev/7server`.

---

## v0.4.0 — Redeploy & Rollback, Kanal Alert Baru & Cloudflare untuk Copilot

### Deploy
- **Pengaturan deploy tersimpan** dengan variabel env terenkripsi, **Redeploy**, riwayat deploy, dan **rollback** ke commit sebelumnya.
- **Auto-deploy** pada setiap push ke GitHub, path health check sendiri, dan perintah yang berjalan setelah deploy.
- Log aplikasi langsung dan editor untuk `.env`.
- Tab **Aplikasi** menunjukkan apakah tiap aplikasi sedang berjalan.
- Diperbaiki: redeploy stack Compose tidak lagi menghapus volume-nya, dan pembersihan tidak lagi menghapus container aplikasi lain.

### Monitoring
- **Telegram** dan **webhook** di samping Discord, dengan pilihan per jenis alert.
- **Riwayat alert** yang bisa ditandai sudah diketahui.
- Pemberitahuan di dashboard saat ada versi baru.

### AI
- **Cloudflare untuk Copilot**: dengan API token, Copilot bisa membaca dan mengubah record DNS, tunnel, pengaturan SSL, dan cache. Perubahan menunggu persetujuan Anda.
- **AI Gateway**: nyalakan atau matikan akun dan key satu per satu, tambah ID model sendiri, coba model di Playground, dan lihat pemakaian serta biayanya. DeepInfra dan SambaNova adalah provider baru.

### Keamanan dan instalasi
- **User deploy** tanpa hak root yang memiliki `/var/www`, dibuat dengan satu klik di tab **Keamanan**.
- Diperbaiki: login tetap terkunci setelah 60 detiknya habis.
- **Installer Linux** (`install.sh`) dan tap **Homebrew**.

---

## v0.3.1 — Universal AI Gateway 2.0, Rotasi Multi-Account, Custom `SKILL.md` & `/compact`

### Universal AI Gateway (27 Provider Bawaan)
- **8 Provider Langganan OAuth**: Menambahkan **Kimi Code** (`km/`), **Kilo Code** (`kc/`), **Muse / Koda CLI** (`ms/`), dan **Nous Portal** (`ns/`) melengkapi **Claude Pro/Max** (`cc/`), **ChatGPT / Codex** (`cx/`), **GitHub Copilot** (`gh/`), dan **Gemini CLI** (`gc/`).
- **19 Provider API-Key & OpenAI-Compatible**: Dukungan penuh untuk **Groq**, **Mistral**, **xAI Grok**, **Together AI**, **Fireworks**, **Cerebras**, **Perplexity**, **Moonshot Kimi**, **Alibaba Qwen (DashScope)**, **Z.ai GLM**, **MiniMax**, **NVIDIA NIM**, **Cohere**, **Nebius**, **SiliconFlow**, **Hyperbolic**, dan **DeepInfra** bersama **OpenAI**, **Anthropic**, **Google Gemini**, **OpenRouter**, dan **Ollama**.
- **Multi-Account & Rotasi Berurutan (`#1 → #2 → #3`)**:
  - Hubungkan banyak akun langganan OAuth atau beberapa API key sekaligus pada setiap provider (`+ Add Account` / `+ Add Another Key`).
  - Atur urutan prioritas akun kapan saja menggunakan tombol `↑` / `↓`.
  - Cooldown otomatis saat akun terkena rate-limit `429` dan rotasi instan ke akun berikutnya sebelum *failover* ke provider cadangan.
  - Indikator bar kuota real-time untuk masing-masing akun.

### AI SRE Copilot — Vibe-Coding di Server, Custom `SKILL.md` & `/compact`
- **Built-in `devops-engineer` Skill**: Dilengkapi metodologi *Build / Deploy / Ops Hats* dan alur kerja 7 langkah secara default.
- **Custom Skills (`SKILL.md`)**: Tempel langsung file `SKILL.md` (lengkap dengan YAML frontmatter `name` & `triggers`) atau buat playbook SRE kustom di **Copilot Drawer → Pengaturan Agen**.
- **Kompresi Konteks (`/compact` & Auto-Compaction)**:
  - Perintah `/compact` dan tombol cepat **Compact** untuk merangkum riwayat pesan lama menjadi kartu **Context Compacted**.
  - Kompresi otomatis di sisi backend (`compactCopilotHistory`) yang memangkas blok output terminal lama agar hemat token.
- **Dukungan Password Sudo, Survei Pre-Publish & Mode Auto-Run**:
  - Perintah `sudo` yang disetujui otomatis menggunakan password sudo server yang tersimpan.
  - Memeriksa port aktif, vhost Nginx, dan Cloudflare Tunnel sebelum mempublikasikan aplikasi di `/var/www`.
- **Maskot Cyber-SRE Animasi & Pin Server per Percakapan**:
  - Tombol melayang AI Copilot kini tampil hidup dengan karakter robot SRE (ekspresi mata berkedip/melirik saat `idle`, gelombang saat `thinking`, ticker perintah `>_` saat `executing`, peringatan `! !` saat butuh `approval`, dan `^ ^` saat `done`).
  - Percakapan Copilot otomatis terkunci (*pinned*) ke server awalnya meskipun Anda berpindah halaman server di dashboard, dilengkapi banner pindah cepat 1-klik dan badge nama server di History.

### UI, Branding & Infrastruktur
- Menambahkan SVG brand icon (`BrandIcon`) untuk seluruh 27 provider AI di Dashboard, Landing Page, dan Dokumentasi.
- Perbaikan deteksi multi-stage Dockerfile pada saat Git deployment.
- Peningkatan kontras favicon SVG di dark mode dan transparansi ikon brand.

---

## v0.2.0 — Cloudflare Tunnel, Studio Deploy Git, Visual 3D & Mode Privasi

- **Cloudflare Tunnel Zero-Trust**: Konektor token 1-klik dan peta visual rute ingress untuk membuka akses webapp lokal di balik NAT tanpa membuka port firewall publik.
- **Studio Deploy Git Layar Penuh**: Integrasi token GitHub, deteksi otomatis framework & subfolder monorepo, instalasi otomatis runtime yang belum tersedia, serta streaming log build secara live.
- **Otomatisasi SSL Let's Encrypt & Validasi DNS Pre-Flight**: Memeriksa kecocokan A-record DNS sebelum menjalankan Certbot.
- **Visualisasi Armada 3D**: Rak Server 3D interaktif, Matriks Resource Isometrik 3D, dan Grafik Topologi Layanan 4 Lapisan.
- **Database Workbench**: Jelajahi tabel, jalankan query, dan lihat diagram relasi (ER Diagram) untuk PostgreSQL, MySQL/MariaDB, MongoDB, Redis, dan SQLite.
- **Mode Privasi Screencast**: Sensor 1-klik di TopBar untuk menyamarkan IP server, domain, path aplikasi, port lokal, dan token saat presentasi atau live streaming.

---

## v0.1.1 — Rilis Perdana Open-Source

- **Arsitektur SSH Tanpa Agen (Agentless)**: Terhubung ke VPS Linux mana pun melalui OpenSSH standar (port 22) tanpa menginstal daemon di server target.
- **Penyimpanan Lokal Terenkripsi**: Database SQLite (`7server.db`) dengan enkripsi AES-256-GCM (`secret.key`) untuk private key SSH, password, dan token.
- **Terminal Browser Multi-Tab & Manajer File SFTP**: Shell WebSocket `xterm.js` lengkap dengan pintasan perintah cepat dan editor file visual.
- **Manajemen Workload & Operasional**: Kontrol Docker container/image/Compose, layanan systemd & PM2, penjadwal Crontab visual, firewall UFW, dan backup terjadwal.
- **RBAC & Log Audit Keamanan**: Peran Admin, Operator, dan Viewer dengan pembatasan akses per VPS, pencabutan sesi aktif, notifikasi webhook Discord, dan ekspor Audit Log ke CSV.

