# RizBill RADIUS Edition (Multi-NAS PPPoE & Hotspot)

Edisi khusus **RizkiTechBill** yang mendukung autentikasi dan manajemen jaringan berbasis **FreeRADIUS Multi-NAS** (PPPoE & Hotspot), **Isolir Profil + Redirect Halaman Isolir**, **CoA Disconnect (UDP 3799)**, serta fleksibel untuk **RADIUS Lokal (Docker)** maupun **External RADIUS Server**, tetap dengan dukungan mode **MikroTik API** dan **Hybrid**.

---

## Skema Branch Repository

Repo ini menggunakan satu URL (`https://github.com/berbagibaik1202/rizbillradiusedition.git`) dengan dua branch:

- **`main`** — Source code utama untuk pengembangan.
- **`release-push`** — Paket hasil build produksi siap deploy ke VPS (snapshot terbaru dari folder `release/`, sudah termasuk folder `freeradius/` dan `updater/`).

---

## Install Cepat di VPS (Branch `release-push`)

Jalankan perintah berikut di VPS Anda:

```bash
git clone -b release-push --single-branch https://github.com/berbagibaik1202/rizbillradiusedition.git rizbillradius
cd rizbillradius
bash install-vps.sh
```

Installer akan otomatis menyiapkan `docker.env`, database MariaDB, container aplikasi (`app`), container **FreeRADIUS (`freeradius`)**, `app-watchdog`, dan `app-updater`.

> **Port Firewall VPS yang Perlu Dibuka untuk RADIUS:**
> - **UDP `1812`** — RADIUS Authentication (PPPoE & Hotspot dari router MikroTik)
> - **UDP `1813`** — RADIUS Accounting (`radacct` monitoring sesi online & traffic)
> - *(Di sisi Router MikroTik)* **UDP `3799`** — RADIUS Incoming / CoA Disconnect (untuk isolir, buka isolir, dan ganti paket secara real-time)

---

## Setup RADIUS & Multi-NAS Setelah Deploy

1. Buka **Portal Admin -> Settings -> tab `RADIUS & Multi-NAS`**.
2. Pilih **Mode Provisioning**:
   - **Full RADIUS** — Semua operasi PPPoE, Hotspot, Isolir, & Monitoring sesi lewat RADIUS.
   - **Hybrid (RADIUS + MikroTik API)** — Cocok saat masa migrasi bertahap.
   - **MikroTik API Langsung** — Mode legacy single-router.
3. Pilih **Lokasi Database FreeRADIUS**:
   - **Lokal** — Memakai container `freeradius` + `mariadb` yang sudah berjalan di VPS ini.
   - **Eksternal** — Isi `Host`, `Port`, `User`, `Password`, dan `Database` milik server FreeRADIUS eksternal Anda.
4. Klik **Inisialisasi Skema FreeRADIUS** (membuat 8 tabel standar FreeRADIUS + grup `ISOLIR`).
5. Tambahkan router MikroTik Anda pada bagian **Manajemen Multi-NAS** (`IP Router`, `Nama`, `Secret`, `CoA Port 3799`).
6. Klik **Sync Paket & Pelanggan ke RADIUS**, lalu gunakan **Generator Script MikroTik** untuk copy-paste konfigurasi `/radius`, `/radius incoming`, PPP AAA, Hotspot, serta Firewall NAT halaman isolir ke masing-masing router MikroTik.

---

## Catatan Nginx Proxy Manager & Migrasi Database

- Jika menggunakan **Nginx Proxy Manager (NPM)**, arahkan upstream ke `APP_INSTANCE_NAME:3002`.
- Boot aplikasi tidak menjalankan migrasi skema otomatis. Jika ada perubahan tabel aplikasi, jalankan manual:
  ```bash
  docker compose -f docker-compose.vps.yml --env-file docker.env exec app node dist/backend/migrate.js
  ```

---

## Alur Build & Publish Rilis (Developer)

Dari folder source (`main`):

```bash
npm run release:publish
```

Perintah ini akan menjalankan `tsc`, `vite build`, `build:backend`, memaketkan `dist/` + `freeradius/` + `updater/` ke `release/`, lalu mem-publish snapshot ke branch `release-push`.

---

## Update & Reset Deployment di VPS

### Update Manual Aman (Data Database & Upload Aman)
```bash
git fetch origin
git reset --hard origin/release-push
git clean -fd -e docker.env -e backend/uploads -e backend/whatsapp_session
docker compose --env-file docker.env -f docker-compose.vps.yml up -d --build
```

### Update dari UI Aplikasi
Pastikan di `docker.env`:
- `APP_UPDATE_REPO_URL=https://github.com/berbagibaik1202/rizbillradiusedition.git`
- `APP_UPDATE_GIT_BRANCH=release-push`

Lalu klik tombol update di **Portal Admin -> Settings -> Update App**.

### Reset Total (Menghapus Volume Database!)
```bash
docker compose --env-file docker.env -f docker-compose.vps.yml down -v --remove-orphans
docker compose --env-file docker.env -f docker-compose.vps.yml up -d --build
```
