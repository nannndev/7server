# Cloudflare Tunnel

Dengan **Cloudflare Tunnel** (`cloudflared`), aplikasi di server Anda bisa diakses dari internet lewat jaringan Cloudflare, tanpa membuka port di firewall dan tanpa alamat IPv4 publik.

<img class="only-light" src="/screenshots/nginx-light.png" alt="Halaman Nginx dan Cloudflare Tunnel">
<img class="only-dark" src="/screenshots/nginx-dark.png" alt="Halaman Nginx dan Cloudflare Tunnel">

---

## Kapan Memakainya?

- **Tanpa port masuk yang terbuka**: `cloudflared` sendiri yang menghubungi Cloudflare. Port 80 dan 443 tidak perlu dibuka di firewall atau security group.
- **Di balik NAT atau dengan IP privat**: cocok untuk homelab, jaringan lokal, Tailscale, atau VPC internal.
- **Proteksi DDoS dan HTTPS** ditangani oleh Cloudflare.

---

## Memasang dengan Token Zero Trust

Di halaman Nginx server, buka tab **Cloudflare Tunnels**:

1. Klik **Setup Cloudflare Tunnel**.
2. Pilih tab **Zero Trust Token (1-Click)**.
3. Tempel token tunnel Anda, atau seluruh perintah instalasi dari dashboard Cloudflare Zero Trust:
   ```bash
   curl -L --output cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb && sudo dpkg -i cloudflared.deb && sudo cloudflared service install <TOKEN>
   ```
4. 7Server mengambil tokennya, memasang `cloudflared` dari repositori paket Cloudflare kalau belum ada, mendaftarkannya sebagai service, dan memeriksa apakah service itu berjalan.

Kalau Anda sudah memakai sertifikat Cloudflare di server, ada juga cara **CLI Login (`cert.pem`)**.

---

## Peta Rute

Tab **Visual Map** menampilkan jalur setiap rute dalam tiga kolom:

```mermaid
flowchart LR
    A[Hostname publik<br/>subdomain.domainanda.com] -->|HTTPS lewat Cloudflare| B[Tunnel<br/>UUID · cloudflared]
    B -->|Proxy lokal| C[Service tujuan<br/>http://127.0.0.1:3000]
```

- **Hostname publik**: semua domain dan subdomain yang terdaftar, dengan link untuk membukanya.
- **Tunnel**: UUID, status `cloudflared`, lokasi config (`/etc/cloudflared/config.yml`), dan alamat server.
- **Service tujuan**: alamat lokal yang dituju, misalnya `http://localhost:80` untuk Nginx atau `http://localhost:3000` untuk aplikasi.

---

## Menghubungkan Aplikasi

Di tab **Aplikasi**, 7Server melihat jenis alamat server Anda:

- **IP publik**: menawarkan domain lewat Nginx, dengan SSL Let's Encrypt dan pemeriksaan DNS.
- **IP privat atau Tailscale**: menawarkan rute tunnel, dengan port aplikasi yang sudah terisi.

Saat menambah rute tunnel, Anda bisa:

1. memilih aplikasi yang sudah di-deploy, supaya portnya terisi otomatis
2. mengisi hostname publiknya, misalnya `api.domainanda.com`
3. menyalakan **Auto-create Cloudflare DNS route**, supaya server menjalankan `cloudflared tunnel route dns <tunnel> <hostname>`

---

## Pemeriksaan DNS

Saat Anda mengetik domain, 7Server memeriksa apakah domain itu sudah ada di DNS dan ke mana arahnya. Dengan begitu, salah arah ketahuan sebelum permintaan sertifikat gagal karenanya.
