# RBAC, firewall terpusat, dan audit per user

Status: **sudah berjalan**. Yang belum selesai ada di [bagian 6](#_6-belum-selesai).
Pasangan dokumen: [backend-architecture.md](backend-architecture.md), [frontend-architecture.md](frontend-architecture.md). Untuk pengguna: [Roles & Scopes](../security/rbac.md).

Dokumen ini awalnya rencana (5 Nov 2026). Isinya sekarang menjelaskan cara kerjanya di kode.

## 1. User dan sesi

| Bagian | Cara kerja | Lokasi |
|---|---|---|
| Penyimpanan | Koleksi `users` dan `sessions` di `7server.db` | `server/src/modules/users/store.ts` |
| Password | Hash dengan salt per user | `server/src/modules/users/passwords.ts` |
| Sesi | Token acak; yang disimpan hanya hash-nya, beserta `expiresAt` (7 hari), IP, dan user agent. Browser memakai cookie `HttpOnly` | `store.ts`, `server/src/http/cookies.ts` |
| Dua faktor | TOTP dengan kode pemulihan; secret-nya terenkripsi. `7server reset-2fa` untuk user yang terkunci | `server/src/modules/users/totp.ts` |
| Batas login | Per IP, dan per username dari IP itu, makin lama tiap kali gagal | `server/src/http/rateLimiter.ts` |
| Admin pertama | Dibuat di browser. Dari komputer lain butuh kode setup 6 digit. `DASHBOARD_PASSWORD` (atau `dashboard.password` dari instalasi lama) membuat user `admin` tanpa langkah itu | `server/src/modules/users/setup.ts` |

## 2. Peran dan izin

Sumbernya `ROLE_PERMISSIONS` di `server/src/modules/users/types.ts`:

| Izin | Untuk | Admin | Operator | Viewer |
|---|---|:-:|:-:|:-:|
| `server.read` | Fleet, metrics, log, status | ✓ | ✓ | ✓ |
| `db.read` | Query baca | ✓ | ✓ | ✓ |
| `copilot.chat` | Copilot, jawaban teks saja | ✓ | ✓ | ✓ |
| `service.control` | Service, Docker, PM2, cron, deploy, backup | ✓ | ✓ | – |
| `terminal.open` | Terminal, batch exec, isi file | ✓ | ✓ | – |
| `db.write` | Query tulis, koneksi, dump | ✓ | ✓ | – |
| `copilot.execute` | Copilot menjalankan perintah | ✓ | ✓ | – |
| `firewall.manage` | Aturan UFW, juga untuk banyak server sekaligus | ✓ | ✓ | – |
| `server.manage` | Tambah/ubah/hapus server, alert, impor/ekspor, webhook GitHub | ✓ | – | – |
| `gateway.manage` | Akun, key, dan combo AI Gateway | ✓ | – | – |
| `users.manage` | User dan sesi orang lain | ✓ | – | – |

**Batas per server:** `servers: ['id-server']` membatasi user ke server tertentu; `'*'` untuk semua.

## 3. Penegakan di server

- `requireAuth` mengisi `req.user`, lalu `need('izin')` dipasang per route (`server/src/http/auth.ts`).
- `serverScope` (`server/src/http/handlers.ts`) dipasang di `/api/servers/:id`, jadi berlaku untuk semua route di bawahnya: 403 kalau servernya di luar batas user.
- Terminal WebSocket memeriksa tiket sekali pakai, `terminal.open`, dan batas server saat koneksi dibuka.
- UI menyembunyikan tombol yang tidak diizinkan, tetapi itu hanya kenyamanan. Yang menentukan tetap server.
- `server/src/http/rbac.test.ts` memanggil **setiap** route yang mengubah sesuatu sebagai viewer dan mengharapkan 403. Route baru tanpa `need()` membuat tes ini gagal. Yang memang terbuka untuk viewer ada di `OPEN_TO_VIEWERS`.

## 4. Firewall terpusat

- `server/src/modules/firewall/service.ts` membaca dan mengubah UFW. Port SSH yang dipakai 7Server tidak bisa ditutup, dan aturan SSH terakhir tidak bisa dihapus.
- **Batal sendiri** (`autoRevert.ts`): perubahan yang bisa memutus SSH dicoba dulu. Kalau 7Server tidak bisa masuk lagi dalam 40 detik, server mengembalikan aturan lama.
- **Banyak server** (`ruleSet.ts`, halaman Firewall): pratinjau per server, konfirmasi, lalu hasil per server. Dashboard memanggil API sekali per server, jadi izin, batas server, dan audit berlaku untuk masing-masing.

## 5. Audit log

- `auditMiddleware` (`server/src/http/audit.ts`) mencatat setiap permintaan selain GET setelah selesai: user, peran, id sesi, IP, path, ringkasan, dan status. Permintaan yang ditolak juga tercatat.
- Ringkasannya hanya berisi field dari daftar aman (`SAFE_FIELDS`), dan route bisa menambah keterangan dengan `auditDetail`. Jangan pernah memasukkan rahasia.
- Login yang berhasil dan gagal, kode 2FA yang salah, logout, serta perubahan password dan sesi dicatat langsung di `server/src/modules/users/service.ts` (`action=login.failed`, `action=session.revoked`, …), karena `/api/login` tidak lewat middleware itu.
- Terminal yang dibuka juga dicatat terpisah (`action=terminal.open`), karena WebSocket tidak lewat middleware itu.
- 50.000 catatan terbaru disimpan. Bisa dicari di dashboard dan diekspor sebagai CSV.

## 6. Belum selesai

- **Login yang diblokir pembatas tidak tercatat** di audit log: permintaannya ditolak sebelum sampai ke `loginService`. Percobaan gagal sebelum blokir tercatat.
- **`copilot.execute` hanya diperiksa di UI.** Di server, perintah dari Copilot lewat route yang sama dengan batch exec, jadi yang menentukan adalah `terminal.open`. Dengan tiga peran bawaan hasilnya sama; peran kustom butuh pemeriksaan sendiri.
- **Peran kustom**: hanya ada tiga peran bawaan. Izinnya sudah bernama, jadi route tidak perlu diubah.
- **iptables/nftables**: hanya UFW yang dibaca. Aturan yang ditulis langsung, termasuk oleh Docker, tidak terlihat.
- **Menghapus aturan di banyak server sekaligus**: masih per server, karena nomor aturannya berbeda.

## 7. Catatan

- AI Gateway publik (`/v1/*`) memakai virtual key, bukan sesi user, jadi peran di atas tidak berlaku untuknya.
- Jangan simpan token sesi mentah di disk; hanya hash.
