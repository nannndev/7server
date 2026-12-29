# Panduan Mulai Cepat

Jalankan 7Server di komputer lokal atau server manajemen Anda dalam hitungan menit.

::: tip Prasyarat
- **Node.js 22.13** atau lebih baru
- **npm** atau **pnpm**
- Akses SSH (`user`, `host`, dan password atau private key) ke minimal satu VPS Linux.
:::

---

## 1. Kloning & Instalasi

Kloning repositori dan pasang dependensi backend dan frontend:

```bash
git clone https://github.com/nannndev/7server.git
cd 7server

# Pasang dependensi backend
cd server && npm install

# Pasang dependensi frontend
cd ../client && npm install
```

---

## 2. Menjalankan Aplikasi

Dari direktori utama repositori, jalankan:

```bash
npm run dev
# Atau jalankan seluruh modul (dashboard, landing, docs):
node start.js --all
```

Layanan yang aktif:
- **Backend API & SSH Engine**: `http://localhost:5001`
- **Dashboard Web**: `http://localhost:3000`
- **Dokumentasi**: `http://localhost:3002`

---

## 3. Membuat Akun Admin

Tidak ada password bawaan. Buka [http://localhost:3000](http://localhost:3000), lalu tentukan username dan password (minimal 8 karakter) untuk admin pertama.

Kalau dashboard dibuka dari komputer lain, Anda juga diminta mengisi kode setup 6 digit. 7Server menampilkannya di terminalnya, supaya orang asing tidak bisa mengambil alih dashboard yang baru dijalankan.

::: info Tanpa langkah di browser
Jalankan 7Server dengan `DASHBOARD_PASSWORD` untuk membuat user `admin` dengan password itu:
```bash
export DASHBOARD_PASSWORD="PasswordKuatAnda"
npm run dev
```
Ini hanya berlaku selama belum ada pengguna.
:::

---

## 4. Menambahkan Server Pertama

1. Klik **Tambah server**.
2. Isi nama, alamat IP atau hostname, port SSH (bawaannya `22`), username, dan password atau private key.
3. Tes koneksinya, lalu simpan. Kredensialnya disimpan terenkripsi, dan server langsung muncul di Fleet.

Penjelasan lengkapnya ada di [Menghubungkan Server](/id/servers/overview).
