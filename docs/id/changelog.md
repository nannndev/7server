# Catatan Rilis (Changelog)

Seluruh pembaruan penting pada **7Server** (`@nannndev/7server` di npm dan `ghcr.io/nannndev/7server`) terdokumentasi di halaman ini.

---

## v0.8.0 — Auto-Deploy Satu Klik & Notifikasi Deploy

### Sebelum memperbarui
- **Notifikasi deploy aktif.** Jika Discord, Telegram, atau webhook khusus sudah diatur di Monitoring, deploy yang gagal kini dikirim ke sana beserta baris terakhir log. Matikan per aplikasi di dialog *Auto-Deploy Webhook*.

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
- ** Penyimpanan Lokal Terenkripsi**: Database SQLite (`7server.db`) dengan enkripsi AES-256-GCM (`secret.key`) untuk private key SSH, password, dan token.
- **Terminal Browser Multi-Tab & Manajer File SFTP**: Shell WebSocket `xterm.js` lengkap dengan pintasan perintah cepat dan editor file visual.
- **Manajemen Workload & Operasional**: Kontrol Docker container/image/Compose, layanan systemd & PM2, penjadwal Crontab visual, firewall UFW, dan backup terjadwal.
- **RBAC & Log Audit Keamanan**: Peran Admin, Operator, dan Viewer dengan pembatasan akses per VPS, pencabutan sesi aktif, notifikasi webhook Discord, dan ekspor Audit Log ke CSV.

