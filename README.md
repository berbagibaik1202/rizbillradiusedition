# RizBill RADIUS Edition (Multi-NAS PPPoE & Hotspot)

Edisi khusus **RizkiTechBill** yang beroperasi murni berbasis **FreeRADIUS Multi-NAS** (PPPoE & Hotspot) tanpa koneksi langsung ke MikroTik API, lengkap dengan **Isolir Profil + Redirect Halaman Isolir**, **CoA Disconnect (UDP 3799)**, serta fleksibel untuk **RADIUS Lokal (Docker)** maupun **External RADIUS Server**.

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

### Menjalankan Multi-Instance Aman di 1 VPS

Installer sudah dilengkapi proteksi multi-instance otomatis sehingga **tidak akan menimpa aplikasi lain** (baik versi API maupun sesama RADIUS Edition):

- **Isolasi otomatis per folder**: cukup clone ke folder berbeda (misal `rizbillradius-a`, `rizbillradius-b`). `APP_INSTANCE_NAME`, `COMPOSE_PROJECT_NAME`, volume database `mariadb-data`, network internal, dan folder `uploads`/`whatsapp_session` otomatis terpisah per instance.
- **Anti-tabrakan project & alias NPM**: `install-vps.sh` mengecek apakah `COMPOSE_PROJECT_NAME` atau hostname alias pada `proxy-network` sudah dipakai aplikasi lain di folder berbeda — jika bentrok, installer berhenti aman tanpa menimpa.
- **Auto-assign port UDP RADIUS bebas**: jika port `1812/1813` sudah dipakai instance pertama, instance kedua otomatis mendapatkan pasangan port bebas berikutnya (`1814/1815`, `1816/1817`, dst.) dan menyimpannya di `docker.env`.
- **Opsi tanpa FreeRADIUS lokal (External RADIUS)**: jika beberapa instance memakai 1 server FreeRADIUS eksternal, jalankan:
  ```bash
  START_LOCAL_RADIUS=false bash install-vps.sh
  ```

---

## Setup RADIUS & Multi-NAS Setelah Deploy

1. Buka **Portal Admin -> Network -> `NAS & RADIUS`**.
   - Banner di bagian atas otomatis menampilkan **Port FreeRADIUS Instance Ini** (`Auth UDP`, `Acct UDP`, `CoA UDP`), termasuk peringatan jika instance memakai custom port (multi-instance).
2. Masuk ke tab **Pengaturan Server RADIUS & Isolir**, pilih **Lokasi Database FreeRADIUS**:
   - **Lokal** — Memakai container `freeradius` + `mariadb` yang sudah berjalan di VPS ini.
   - **Eksternal** — Isi `Host`, `Port`, `User`, `Password`, dan `Database` milik server FreeRADIUS eksternal Anda.
3. Klik **Inisialisasi Skema FreeRADIUS** (membuat 8 tabel standar FreeRADIUS + grup `ISOLIR`), lalu klik **Sync Paket & Pelanggan ke RADIUS**.
4. Masuk ke tab **Daftar NAS**, tambahkan router MikroTik Anda (`IP Router / IP Tunnel VPN`, `Nama`, `Secret`, `CoA Port 3799`).
5. Setelah disimpan (atau lewat tombol **Script ROS 6/7** di tabel NAS), copy-paste **Script MikroTik RouterOS v6 atau v7** ke New Terminal Winbox untuk mengaktifkan `/radius`, `/radius incoming`, PPP AAA, Hotspot, serta Firewall NAT halaman isolir.
6. *(Opsional Migrasi)* Di menu **PPPoE -> Users**, gunakan tombol **Import Backup (.rsc / CSV)** untuk mengimpor backup `/ppp secret export show-sensitive` dari MikroTik langsung ke FreeRADIUS, atau **Export MikroTik (.rsc) / CSV** untuk backup balik ke MikroTik.

---

## Setup VPN WireGuard Server (`wg1`) di Host VPS (Untuk MikroTik Tanpa IP Publik)

Jika router MikroTik berada di belakang NAT / IP dinamis, buat server WireGuard terpisah **`wg1`** di VPS (aman berdampingan dengan `wg0` yang sudah ada di host):

### 1. Buat Interface `wg1` & Buka Firewall UFW di VPS
```bash
# Generate keypair khusus server wg1
sudo sh -c 'umask 077 && wg genkey | tee /etc/wireguard/wg1_private.key | wg pubkey > /etc/wireguard/wg1_public.key'

# Buat konfigurasi /etc/wireguard/wg1.conf (subnet terpisah 10.100.0.0/24)
sudo bash -c 'cat > /etc/wireguard/wg1.conf <<EOF
[Interface]
Address = 10.100.0.1/24
ListenPort = 51820
PrivateKey = $(cat /etc/wireguard/wg1_private.key)
SaveConfig = false
EOF'
sudo chmod 600 /etc/wireguard/wg1.conf

# Buka firewall UFW untuk port WireGuard & trafik masuk dari interface wg1 (RADIUS Auth/Acct + ping)
sudo ufw allow 51820/udp
sudo ufw allow in on wg1

# Aktifkan wg1 sekarang + otomatis saat reboot
sudo systemctl enable --now wg-quick@wg1

# Tampilkan Public Key Server wg1 (copy ke aplikasi billing)
sudo cat /etc/wireguard/wg1_public.key
```
> Jika VPS menggunakan firewall panel cloud provider, pastikan **UDP `51820`** juga dibuka.

### 2. Hubungkan di Aplikasi Billing (**Network -> VPN Management**)
1. Masuk tab **Pengaturan VPN Server**:
   - **IP Publik / Domain VPN Server**: isi IP Publik VPS
   - **Interface WireGuard Server VPS**: `wg1`
   - **WireGuard Port (UDP)**: `51820`
   - **Subnet Tunnel VPN**: `10.100.0.0/24` *(Gateway otomatis `10.100.0.1`)*
   - **WireGuard Server Public Key**: paste output `sudo cat /etc/wireguard/wg1_public.key`
   - Klik **Simpan Pengaturan VPN Server**.
2. Masuk tab **Daftar Akun VPN**, buat akun VPN untuk router MikroTik:
   - Copy tab **RouterOS v7** (atau **RouterOS v6** untuk L2TP/PPTP/OpenVPN) -> paste ke **New Terminal** MikroTik.
   - Klik tombol **Copy `wg set`** (atau buka tab **Command VPS (`wg1`)**) -> jalankan di terminal VPS:
     ```bash
     sudo wg set wg1 peer <PUBLIC_KEY_CLIENT> allowed-ips 10.100.0.2/32
     ```
     *(Tambahkan juga blok `[Peer]` ke `/etc/wireguard/wg1.conf` agar permanen setelah reboot).*
3. Tes `/ping 10.100.0.1` dari MikroTik. Setelah reply, klik tombol **Jadikan NAS** pada baris VPN tersebut, lalu di **Network -> NAS & RADIUS** gunakan **IP Server RADIUS = `10.100.0.1`** untuk generate script MikroTik.

### Catatan Keamanan WireGuard
- Untuk melihat info WireGuard yang sedang aktif di VPS: `sudo wg show` atau `sudo wg show wg1`.
- Untuk melihat Private Key host (jika dibutuhkan saat setup ulang `wg1.conf`): `sudo wg show wg1 private-key` (jangan bagikan Private Key ke publik).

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
