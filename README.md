# RizBill RADIUS Edition — Release Package

Paket hasil build produksi **RizkiTechBill RADIUS Multi-NAS Edition** (PPPoE, Hotspot, Isolir Profile + Halaman Isolir, CoA 3799, serta FreeRADIUS Docker siap pakai).

## Install Cepat di VPS

```bash
git clone -b release-push --single-branch https://github.com/berbagibaik1202/rizbillradiusedition.git rizbillradius
cd rizbillradius
bash install-vps.sh
```

Installer akan otomatis membuat `docker.env`, database MariaDB, container `app`, container `freeradius` (UDP `1812` & `1813`), `app-watchdog`, dan `app-updater`.

Pastikan firewall VPS membuka **UDP 1812** (Auth) dan **UDP 1813** (Acct), serta di router MikroTik aktifkan `/radius incoming` port **UDP 3799** untuk CoA Disconnect.
Setelah berjalan, buka **Portal Admin -> Settings -> RADIUS & Multi-NAS** untuk inisialisasi skema FreeRADIUS, tambah NAS router, dan generate script MikroTik.

Kalau pakai Nginx Proxy Manager, arahkan upstream ke `APP_INSTANCE_NAME:3002`.

## Update Deployment Manual (Aman, Tanpa Hapus Database)

```bash
git fetch origin
git reset --hard origin/release-push
git clean -fd -e docker.env -e backend/uploads -e backend/whatsapp_session
docker compose --env-file docker.env -f docker-compose.vps.yml up -d --build
```

Untuk update dari UI (**Settings -> Update App**), pastikan di `docker.env`:
- `APP_UPDATE_REPO_URL=https://github.com/berbagibaik1202/rizbillradiusedition.git`
- `APP_UPDATE_GIT_BRANCH=release-push`

## Reset Total dan Build Ulang (Menghapus Database!)

```bash
docker compose --env-file docker.env -f docker-compose.vps.yml down -v --remove-orphans
docker compose --env-file docker.env -f docker-compose.vps.yml up -d --build
```
