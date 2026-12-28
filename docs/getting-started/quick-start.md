# Quick Start Guide

Get 7Server up and running on your local machine or dedicated management node in less than two minutes.

::: tip Prerequisites
- **Node.js 22.13** or newer
- **npm** or **pnpm**
- SSH access (`user`, `host`, and password or private key) to at least one Linux VPS.
:::

---

## 1. Clone & Install

Clone the repository and install dependencies for the backend and frontend:

```bash
git clone https://github.com/nannndev/7server.git
cd 7server

# Install backend dependencies
cd server && npm install

# Install frontend dependencies
cd ../client && npm install
```

---

## 2. Launch the Application

From the project root directory, run:

```bash
npm run dev
# Or start with landing page & docs:
node start.js --all
```

The process launches:
- **Backend API & SSH Engine**: `http://localhost:5001`
- **Dashboard UI**: `http://localhost:3000`
- **AI Gateway & Copilot Server**: `http://localhost:5001/v1`

---

## 3. Create the Admin Account

There is no default password. Open [http://localhost:3000](http://localhost:3000) and choose a username and a password of at least 8 characters for the first admin.

When you open the dashboard from another machine, it also asks for a 6-digit setup code. 7Server prints it in its terminal, so a stranger can't claim a dashboard that has just been started.

::: info Without the browser step
Start 7Server with `DASHBOARD_PASSWORD` to create the user `admin` with that password:
```bash
export DASHBOARD_PASSWORD="YourStrongCustomPasswordHere"
npm run dev
```
It only counts while there is no user yet.
:::

---

## 4. Add Your First Server

1. Click **+ Add Server** in the top navigation bar.
2. Enter your server connection details:
   - **Label / Name**: e.g. `Production Web 01`
   - **Host / IP**: `192.168.1.100` or `vps.yourdomain.com`
   - **Port**: `22` (default)
   - **Username**: `root` or a `sudo`-capable user
   - **Authentication**: Password or upload an OpenSSH Private Key (RSA / Ed25519).
3. Click **Test Connection**. 7Server verifies SSH handshake and latency immediately before saving.
4. Click **Save Server**. 7Server encrypts the credentials into its AES-256-GCM vault and starts streaming real-time telemetry!

