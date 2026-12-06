# Handoff — GenBI Jatim

Dokumen serah-terima proyek per **6 Desember 2026**. Ditulis untuk agen yang
menerima proyek ini **tanpa konteks percakapan sebelumnya**.

Baca dokumen ini sampai habis sebelum menyentuh produksi. Ada beberapa kondisi
yang tidak terlihat dari kode dan bisa merusak situs kalau diabaikan.

---

## 1. Ringkasan dalam 60 detik

| Hal | Nilai |
|---|---|
| Situs | https://genbijatim.com |
| Repo | https://github.com/Efaii/WebsiteGenBIJatim (branch `main`) |
| Commit terakhir saat handoff | `6a51a67` |
| Server | `genbijatim@43.173.41.16`, direktori `/opt/genbijatim` |
| Image produksi yang berjalan | `genbi-jatim-web:20261206-5`, `genbi-jatim-api:20261206-5` |
| Arsitektur | Next.js 16 (web) + Express/Prisma (api) + MySQL 8.4 + Caddy + Cloudflare Tunnel |
| Data | 153 program kerja, 623 awardee, 4 berita, 9 komisariat, 18 periode |
| Ukuran DB | 3,1 MB (37 tabel) |
| Media | 125 berkas / 21 MB di volume `genbijatim_api_public` |
| Status | **Situs hidup dan stabil. Ada utang teknis yang diblokir, lihat §9.** |

---

## 2. Struktur & stack

```
apps/
  web/        Next.js 16.4.0, React 19.2.3, Tailwind, App Router
  api/        Express 4.22, Prisma 5.22, MySQL 8.4
packages/
  types/      Tipe + skema zod bersama
docs/         Dokumentasi (lihat §11)
docker-compose.yml, Caddyfile, .env.production.example
```

Monorepo npm workspaces + turbo. Node **wajib ≥ 20.9** (`.nvmrc` = 22;
Docker memakai Node 22). Perangkat pengembangan sebelumnya memakai Node 24.17 —
jalan, tetapi Docker adalah acuan.

---

## 3. Akses server — BACA INI DULU

### 3.1 Kredensial SSH

Konfigurasi ada di `~/.ssh/config` pada mesin pengembang sebelumnya:

```
Host genbijatim
  HostName 43.173.41.16
  User genbijatim
  IdentityFile ~/.ssh/id_ed25519_genbijatim_com

Host genbijatim-com
  HostName 43.173.41.16
  User ubuntu
  IdentityFile ~/.ssh/id_rsa_genbijatim_com
```

| Alias | User | Kegunaan |
|---|---|---|
| `genbijatim` | `genbijatim` | **Dipakai untuk semua operasi Docker.** Punya akses daemon Docker. |
| `genbijatim-com` | `ubuntu` | Akun biasa di host yang sama. **TIDAK punya akses Docker.** |

Ada juga entri `Host 43.156.68.148` (`root`, kunci `id_ed25519_genbijatim`) —
**itu host yang BERBEDA**, bukan server GenBI. Jangan tertukar.

> ⚠️ **Kunci SSH tidak disertakan dalam handoff ini.** Yang diwariskan adalah
> *nama* kunci dan lokasinya. Agen penerima harus mendapatkan berkas kunci
> (atau kunci baru yang ditambahkan ke `~/.ssh/authorized_keys` akun
> `genbijatim`) dari pemilik proyek lewat kanal aman. **Jangan pernah
> menaruh kunci privat di dalam repo.**

### 3.2 Server dipakai BERSAMA proyek lain

Ini sumber kesalahan paling berbahaya. Host `43.173.41.16` juga menjalankan:

```
gisikcemandi-web-1     (port 127.0.0.1:8080)
gisikcemandi-db-1
gisik-quicktunnel
```

**Aturan:**
- Jangan pernah `docker system prune`, `docker volume prune`, atau
  `docker network prune` — itu menghapus milik proyek lain.
- Jangan `docker compose down` tanpa `-p genbijatim`.
- Jangan mengubah firewall global, Docker daemon, atau konfigurasi host.
- Disk: 28 GB bebas dari 59 GB. Memori: 3,6 GB total, ~1,9 GB tersedia.

### 3.3 Nama proyek Compose — JEBAKAN UTAMA

`docker-compose.yml` berisi `name: genbi-jatim`, **tetapi produksi berjalan
sebagai proyek `genbijatim`** karena stack pertama kali dibuat sebelum baris
`name:` ditambahkan.

Akibatnya:

```bash
# SALAH — membuat stack KEDUA dengan volume KOSONG
docker compose --env-file .env.production up -d

# BENAR — memakai volume & jaringan yang berisi data asli
docker compose -p genbijatim --env-file .env.production up -d
```

Kalau ini terlewat, akan muncul `genbi-jatim-*` yang tidak bisa memakai port
80/443 (sudah dipegang `genbijatim-caddy-1`) dan memakai volume berbeda —
situs bisa menunjuk database kosong. Pernah terjadi; sudah dibereskan, jangan
diulang. **Selalu pakai `-p genbijatim`.**

Perbaikan permanen (belum dikerjakan, perlu keputusan pemilik): hapus baris
`name:` dari compose, atau rename proyek produksi secara terencana.

### 3.4 Hanya SATU port binding yang boleh aktif

`genbijatim-caddy-1` memegang `127.0.0.1:80` dan `:443`. Cloudflare Tunnel
(`genbijatim-cloudflared-1`) meneruskan ke `http://caddy:80`. Jangan
menjalankan container lain yang mengikat port itu.

---

## 4. Cara masuk dan memeriksa

```bash
ssh genbijatim
cd /opt/genbijatim

# Isi direktori: docker-compose.yml, Caddyfile, .env.production, secrets/,
# artifacts/migration/, backups/, dan beberapa .tar image lama (total 1,9 GB,
# boleh dibersihkan — lihat §12).

# Status
docker compose -p genbijatim --env-file .env.production ps

# Kesehatan
curl -s localhost:5000/health      # dari dalam jaringan; dari host pakai curl ke domain
curl -s https://genbijatim.com/ready

# Log (log API MINIM — hanya baris startup; jangan andalkan untuk audit)
docker logs genbijatim-api-1 --tail 50
docker logs genbijatim-web-1 --tail 50
```

### 4.1 Berkas environment

`.env.production` di VPS memuat 27 kunci. **Nilai rahasia tidak ditulis di
dokumen ini.** Kunci yang ada:

```
SITE_DOMAIN  SITE_URL  CORS_ORIGIN
DATABASE_NAME  DATABASE_USER  DATABASE_PASSWORD  MYSQL_ROOT_PASSWORD  DATABASE_URL
PORT  TRUST_PROXY_HOPS  PUBLIC_STORAGE_ROOT  PRIVATE_STORAGE_ROOT
CREDENTIAL_DELIVERY_KEY  CREDENTIAL_DELIVERY_KEY_VERSION
CMS_LOGIN_URL  ADMIN_USERNAME  ADMIN_PASSWORD
JWT_SECRET  SESSION_COOKIE_SECRET
MIGRATION_EVIDENCE_DIR  SCHEMA_PLAN_HASH
NEXT_PUBLIC_NEWS_PREVIEW  IMAGE_TAG
CADDY_AUTO_HTTPS  TUNNEL_TOKEN
CADDY_HTTP_BIND_IP  CADDY_HTTPS_BIND_IP  CADDY_HTTPS_UDP_BIND_IP
```

Untuk membaca nilainya: `ssh genbijatim "cat /opt/genbijatim/.env.production"`.
Salinan lokal di mesin pengembang ada di `.env.production` (gitignored).

#### Rekonstruksi `.env.production` lokal

`.env.production` **tidak di-track git**. Tanpa berkas ini build gagal. Kalau
berkas itu hilang dari mesin lama:

```bash
cp .env.production.example .env.production
```

Lalu isi minimal kunci berikut — **nilainya harus diambil dari VPS, jangan
dikarang**:

| Kunci | Nilai yang benar |
|---|---|
| `SITE_DOMAIN` | `genbijatim.com` |
| `SITE_URL` | `https://genbijatim.com` |
| `CORS_ORIGIN` | `https://genbijatim.com` |
| `DATABASE_NAME` | `genbi_jatim_initial_production` |
| `IMAGE_TAG` | tag yang akan dibangun |
| `NEXT_PUBLIC_NEWS_PREVIEW` | `0` |

⚠️ **Jangan menyalin seluruh `.env.production` VPS ke lokal** tanpa memeriksa
`DATABASE_URL` dan path volume — nilai itu menunjuk jaringan Docker internal
(`db:3306`), bukan host. Untuk build, yang dibutuhkan hanya `SITE_DOMAIN`,
`SITE_URL`, dan `NEXT_PUBLIC_NEWS_PREVIEW`; sisanya dipakai saat runtime di
server.

**Verifikasi wajib sebelum build:**

```bash
grep -E '^SITE_DOMAIN=' .env.production    # HARUS genbijatim.com
npm run verify:production-env -- --file .env.production
```

Pernah terjadi: berkas lokal masih berisi `genbijatim.codebyreno.my.id`
(domain mati) sehingga **semua foto Beranda kosong** di produksi meski
kodenya benar.

> ⚠️ **`JWT_SECRET` diwajibkan dan divalidasi panjangnya, tetapi TIDAK dipakai
> menandatangani apa pun.** Sesi CMS adalah token acak di tabel `cms_session`
> (yang disimpan adalah hash sha256), bukan JWT. Jangan membangun fitur di atas
> asumsi JWT.

### 4.2 Database

```bash
docker exec genbijatim-db-1 sh -c \
  'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -D genbi_jatim_initial_production -e "SHOW TABLES;"'
```

Nama database: `genbi_jatim_initial_production` (juga dipakai di lokal).
⚠️ Host MySQL di dalam jaringan Docker adalah `db:3306`; dari host `127.0.0.1`
**tidak** terbuka. Di macOS/Linux lokal onboarding baru, gunakan `localhost`.

### 4.3 Cloudflare

- Domain `genbijatim.com` **publik**.
- `/admin` dan `/admin/*` dilindungi Cloudflare Access (aplikasi bernama
  "GenBI Jatim Rehearsal"). **Satu hostname per aplikasi Access** — tidak bisa
  menggabungkan halaman publik dan terlindungi dalam satu aplikasi.
- Tunnel berjalan sebagai container `genbijatim-cloudflared-1` memakai
  `TUNNEL_TOKEN` dari `.env.production`.
- Akses dashboard Cloudflare: **tidak disertakan**; pemilik proyek harus
  mengundang agen penerima.

### 4.4 Perintah diagnosa cepat (sudah terbukti dipakai)

```bash
# Siapa melayani apa
docker compose -p genbijatim --env-file .env.production ps \
  --format '{{.Name}}  {{.Image}}  {{.Status}}'

# Image mana yang benar-benar berjalan + kapan dibuat
docker inspect genbijatim-web-1 --format '{{.Config.Image}} | {{.Created}}'

# Apakah sebuah perubahan KODE benar-benar ada di image yang berjalan?
# (grep di dalam container — bukan di repo)
docker exec genbijatim-web-1 sh -c "grep -rl '<penanda>' .next | wc -l"

# Data konten (dua yang paling sering ditanyakan)
docker exec genbijatim-db-1 sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" \
  --default-character-set=utf8mb4 -N -D genbi_jatim_initial_production \
  -e "SELECT content->>\"\$.quote\" FROM profile_content WHERE periodSlug=\"2025-2026\";"'

# Konten yang benar-benar dikirim API ke publik
curl -s https://genbijatim.com/api/v1/profile/2025-2026 | head -c 400

# Apakah foto Beranda tampil? (jalur optimizer, bukan URL mentah)
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' \
  'https://genbijatim.com/_next/image?url=https%3A%2F%2Fgenbijatim.com%2Fuploads%2Fhome%2F<file>.webp&w=640&q=75'
```

**Pola diagnosa yang terbukti:** jangan percaya "kode sudah diubah" atau
"sudah di-deploy". Buktikan tiga lapis terpisah — (1) isi repo, (2) isi image
yang berjalan, (3) yang benar-benar dikirim API ke peramban. Banyak kebingungan
di proyek ini berasal dari ketiganya tidak sinkron.

---

## 5. Alur deploy (yang benar-benar dipakai)

Build di laptop (Docker Desktop), kirim lewat SCP — **tanpa registry**.

```powershell
# 1. Pastikan bersih
git status                       # harus bersih
git push origin main

# 2. Build (Docker Desktop HARUS berjalan)
$env:IMAGE_TAG = "YYYYMMDD-N"
docker compose --env-file .env.production build web        # atau: api web
# build exit=$LASTEXITCODE harus 0

# 3. Ekspor + hash
$out = "artifacts/deployment/genbi-jatim-web-$env:IMAGE_TAG.tar"
docker save "genbi-jatim-web:$env:IMAGE_TAG" -o $out
(Get-FileHash $out -Algorithm SHA256).Hash.ToLower()

# 4. Kirim
scp -o BatchMode=yes $out genbijatim:/opt/genbijatim/
```

Di server:

```bash
cd /opt/genbijatim
TAG=YYYYMMDD-N
sha256sum genbi-jatim-web-$TAG.tar      # WAJIB cocok dengan laptop
docker load -i genbi-jatim-web-$TAG.tar

# Samakan tag api supaya compose tidak mencoba build ulang api
docker tag genbi-jatim-api:20261206-1 "genbi-jatim-api:$TAG"

sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=$TAG/" .env.production
docker compose -p genbijatim --env-file .env.production up -d --no-deps api web
```

### 5.1 Kenapa `--no-deps`

Layanan `preflight` **selalu gagal** saat ini (lihat §9). Tanpa `--no-deps`,
`up -d` berhenti dan situs tetap mati. `--no-deps` melewatinya.

Ini **kompromi yang disadari**, bukan praktik yang baik. Gate-nya harus
diperbaiki (§9 poin 1) supaya bisa kembali ke `up -d` biasa.

### 5.2 Downtime

Deploy **bukan** zero-downtime. Container web+api dibuat ulang; situs tidak
bisa diakses sekitar **30–60 detik**.

### 5.3 Rollback

```bash
sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=<tag-lama>/" .env.production
docker compose -p genbijatim --env-file .env.production up -d --no-deps api web
```

Rollback **tidak** mengembalikan perubahan database. Kalau rilis mengubah data,
siapkan SQL pembalik sebelum deploy.

### 5.4 Jangan lupa: `.env.production` lokal dibekukan saat build

`SITE_URL`/`SITE_DOMAIN`/`NEXT_PUBLIC_API_URL` ditanam ke bundle saat build.
Berkas `.env.production` lokal pernah berisi domain lama
(`genbijatim.codebyreno.my.id`, sudah mati) dan menyebabkan **semua foto Beranda
kosong** di produksi. Sebelum build, pastikan:

```bash
grep -E 'SITE_DOMAIN|SITE_URL' .env.production    # harus genbijatim.com
npm run verify:production-env -- --file .env.production
```

---

## 6. Peta kode penting

| Kebutuhan | Berkas |
|---|---|
| Konten Beranda (fallback statis) | `apps/web/content/home.ts`, `apps/web/lib/home-content.ts` |
| Konten Beranda (CMS) | `apps/api/src/controllers/v1-home.controller.ts`, tabel `homemediaasset`, `homestorymilestone` |
| Konten Profil per periode | `apps/api/src/controllers/v1-profile.controller.ts`, `apps/api/src/domain/profile-content.ts`, tabel `profile_content` (JSON) |
| Editor Profil | `apps/web/app/admin/(protected)/profil/ProfileEditor.tsx` |
| Halaman Profil | `apps/web/app/profil/ProfilView.tsx`, `ProfilSections.tsx`, `ProfilCerita.tsx` |
| Auth CMS | `apps/api/src/middlewares/cms-session.middleware.ts` |
| Skema DB | `apps/api/prisma/schema.prisma` |
| Media Beranda | `apps/web/public/assets/…` (ikut image) + volume `api_public` (dikelola API) |
| Proker & komisariat | `apps/api/src/controllers/commissariat.controller.ts` |

### 6.1 Tiga sumber konten — jangan tertukar

Ini penyebab paling sering "sudah diubah tapi tidak berubah":

1. **Kode statis** — `apps/web/content/*.ts`. Untuk Beranda hanya dipakai
   sebagai *fallback* bila CMS kosong.
2. **Database** — sumber kebenaran untuk Beranda, Profil, Berita, Proker.
   Mengubah kode **tidak** mengubah yang tampil bila baris DB ada.
3. **Seed / snapshot** — `apps/api/data/*.json`, `apps/web/content/profile-seed.json`.
   Hanya dibaca skrip seed dan tes. **Tidak pernah dibaca saat runtime.**

Konten Profil: `year` selalu dari kode, `title`/`description` diutamakan dari DB.
`apps/web/content/profil.ts` adalah **berkas mati** (nol importir) — mengeditnya
tidak berpengaruh apa pun.

---

## 7. Akun & izin CMS

7 akun di `cmsaccount`:

| Peran | Jumlah | Bisa apa |
|---|---|---|
| `ADMIN_GLOBAL` | **1** | Semua, termasuk konten Profil (`/admin/profil`) |
| `SEKRETARIS_UMUM` | 1 | Terbatas |
| `SEKRETARIS_DIVISI` | 6 | Terbatas |

`PUT /api/v1/profile/:slug` hanya untuk `ADMIN_GLOBAL`. Akun lain akan melihat
panel "tidak berhak" dan simpanannya ditolak 403 **tanpa** penjelasan yang
jelas di UI versi produksi saat ini.

Peran lain bersifat *fail-closed*.

---

## 8. Pengujian & pemeriksaan

```bash
npm run lint                      # turbo lint
npm test --workspace=apps/web     # 136 tes (135 lulus, 1 skip)
npm test --workspace=apps/api     # memakai DB uji terisolasi, tidak menyentuh MySQL
cd apps/web && npm run build      # build produksi
npm run verify:production-env -- --file .env.production
npm run check:schema-readiness
```

Standar yang dipakai pemilik proyek: **build + inspeksi HTML + cek ukuran**,
ditambah Playwright untuk verifikasi visual/perilaku. Klaim runtime harus
dibuktikan dengan menjalankan aplikasinya, bukan hanya membaca kode.

---

## 9. Utang teknis yang DIBLOKIR — harus diselesaikan

### 9.1 🔴 Preflight selalu gagal: bukti drill backup kedaluwarsa

`artifacts/migration/restore-verification.json`:
```
verifiedAt : 2026-11-01T12:51:03Z
expiresAt  : 2026-12-01T12:51:03Z   ← SUDAH LEWAT
status     : verified
```
`schema-readiness.json` juga `expiresAt: 2026-12-01`.

Akibatnya `preflight` menolak setiap deploy dan harus dilewati dengan
`--no-deps`. **Ini gerbang yang bekerja benar**, bukan bug — buktinya basi.

**Tindakan:** jalankan drill pemulihan lalu perbarui buktinya.

```bash
# Flag yang benar adalah --dump (BUKAN --file).
# Butuh DATABASE_URL di environment yang menunjuk database UJI sekali-pakai.
npm run verify:backup-file -- --dump backups/<nama-dump>.sql.gz

# Opsional:
#   --manifest <path>      manifes dump
#   --purge-report <path>  laporan pembersihan
#   --keep                 pertahankan database restore sementara
#   --purge-report / --keep saling berkaitan; baca skripnya sebelum memakai
```

Skrip: `scripts/verify-backup-file-restore.mjs`. Ia membuat database restore
sementara bernama `genbi_restore_<hash>`, memulihkan dump ke sana, memeriksa,
lalu menghapusnya.

Setelah drill berhasil, tulis bukti baru:

```bash
npm run evidence:readiness
```

Skrip `scripts/write-readiness-evidence.mjs` menulis
`MIGRATION_EVIDENCE_DIR/schema-readiness.json` (default `./artifacts/migration`).
**Di VPS nilainya `./artifacts/migration`** — jadi bukti harus diperbarui di
server, di direktori `/opt/genbijatim`.

⚠️ Perintah ini butuh kredensial DB uji. **Agen penerima perlu meminta
persetujuan pemilik sebelum menjalankannya**, dan **jangan** mengarahkannya ke
`genbi_jatim_initial_production`. Setelah bukti diperbarui, deploy bisa kembali
memakai `docker compose up -d` tanpa `--no-deps`.

### 9.2 🟡 Nama proyek Compose ganda

Lihat §3.3. Perlu keputusan pemilik: hapus `name:` dari compose, atau rename
proyek produksi secara terencana (butuh downtime).

### 9.3 🟡 Perbaikan CMS Profil belum di-deploy

Commit `5f0505b` menambahkan:
- input "Struktur organisasi" (`labels.structure`, `labels.structureDescription`)
  yang sebelumnya divalidasi API tetapi **tidak punya input sama sekali**;
- pesan galat yang terbaca (`LABEL_NAMES`) dan awalan "Tidak ada yang tersimpan.";
- scrollbar berwarna + bilah penanda untuk kotak gulir Cerita.

**Belum ada di image produksi `20261206-5`** (diverifikasi: jejaknya 0 di
bundle). Sudah ada di `main`.

### 9.4 🟡 Kotak gulir "Cerita Kami" — diputuskan DIPERTAHANKAN

Blok Cerita membatasi `max-height: 23cqw`. Cerita 4 paragraf (658 karakter)
menyisakan ~53% isi tersembunyi di balik kotak yang scrollbar-nya tidak
terlihat sampai digulir.

Sudah dicoba dua pendekatan dan **keduanya ditolak pemilik**:
- melepas batas tinggi → teks menimpa 5 dari 10 slot foto (kolase diposisikan
  absolut terhadap `.composition` ber-`aspect-ratio` tetap);
- menumpuk teks lalu kolase → pemilik memilih versi kotak gulir.

**Pemilik menyatakan versi kotak gulir "sudah bagus".** Commit `3219455`
ditulis lalu **di-revert** (`6a51a67`). **Jangan mengubah tata letak ini lagi
tanpa persetujuan eksplisit.**

### 9.5 🟢 Poster hero mobile

Poster hero adalah foto landscape 1280×720. Di ponsel portrait, `object-cover`
hanya menampilkan **~26% lebar** gambar — terlihat seperti kotak-kotak tanpa
logo utuh. Pemilik menyatakan "aman" dan memilih tidak mengubahnya.
Solusi yang pernah ditawarkan: poster portrait khusus mobile. Belum dikerjakan.

### 9.6 🟢 Observability minim

Tidak ada metrik (Prometheus/StatsD). **Log API hanya berisi satu baris startup**
(terverifikasi: `docker logs genbijatim-api-1 | wc -l` = 1) — tidak ada log
permintaan sama sekali. Sulit mengaudit "siapa menyimpan apa".
`docs/operations/04-observability.md` mencatat ini.

Log **web** justru berisi galat yang perlu diketahui. Saat handoff tertangkap:

```
⨯ internal image response failed for /uploads/home/… 404
```

Galat ini **berulang** meski foto Beranda sudah tampil. Kemungkinan berasal dari
permintaan sebelum perbaikan `ac1442e` yang masih tersimpan di cache, atau dari
jalur yang belum tertutup. **Kalau muncul lagi setelah deploy berikutnya,
selidiki** — jangan diabaikan. Petunjuk: `/uploads/home/**` hanya ada di volume
`api_public` dan dilayani API, tidak pernah ada di dalam image web.

---

## 10. Riwayat rilis terakhir

| Tag | Commit | Isi |
|---|---|---|
| `20261206-5` | `ac1442e` | **Berjalan sekarang.** Foto Beranda kembali (domain benar), judul 2024 "GenBI Jatim" |
| `20261206-4` | — | Percobaan perbaikan judul |
| `20261206-3` | — | Percobaan path media relatif (gagal, di-rollback) |
| `20261206-2` | — | Domain `genbijatim.com` dibetulkan |
| `20261206-1` | `471a267` | Audio latar, hero mobile, favicon, statistik hero |
| `20261110-3` | `796091f` | Rilis sebelumnya |

Setelah `20261206-5`, ada commit yang **belum dirilis**: `5f0505b`
(perbaikan CMS Profil) dan `6a51a67` (revert tata letak).

---

## 11. Dokumentasi yang sudah ada (jangan diduplikasi)

| Topik | Berkas |
|---|---|
| Indeks dokumentasi | `docs/README.md` |
| Arsitektur (C4, data, auth, alur bisnis) | `docs/architecture/0*.md` |
| Referensi API, konfigurasi, kode error, konvensi | `docs/reference/0*.md` |
| Panduan setup, kerja harian, tambah endpoint, tes, jebakan | `docs/guides/0*.md` |
| Deployment, backup/restore, migrasi, observability, keamanan | `docs/operations/0*.md` |
| Deploy detail (build → SCP → load) | `docs/production-deployment.md` |
| CMS Profil | `docs/cms-profil.md` |
| Cloudflare & tunnel | `docs/panduan-domain-dan-tunnel.md`, `docs/panduan-cloudflare-buka-akses.md` |
| Keputusan arsitektur (ADR 0001–0021) | `docs/adr/` |
| Aturan kerja agen | `AGENTS.md` |
| Glosarium domain | `CONTEXT.md` |

Baca `docs/adr/` sebelum menyimpulkan "ini seharusnya begini".

---

## 12. Hal kecil yang menghemat waktu

- **Sampah yang boleh dibersihkan** di VPS: `*.tar` lama di `/opt/genbijatim`
  (total **1,9 GB**, terverifikasi). Sisakan yang berjalan + satu sebelumnya
  untuk rollback.
- `backups/` berisi dump `.gpg` mingguan. Backup pre-deploy manual:
  `backups/pre-deploy-20261206-*.sql.gz`.
- **Windows/PowerShell**: jangan pakai heredoc (`<<'EOF'`) — parser PowerShell
  menolaknya. Tulis skrip ke berkas lalu jalankan, atau base64 ke VPS.
- `git config core.longpaths true` untuk path panjang.
- `apps/api/dist/` adalah hasil build; yang mengubah perilaku hanya `src/`.
- `graphify-out/`, `.archify/`, `.kilo/`, `.scratch/`, `.checkpoints/` adalah
  workspace perkakas, bukan aplikasi, dan tidak di-track.
- Cabut `.tar` image dari repo secara tidak sengaja? `.gitignore` sudah
  menutup `*.tar` dan `artifacts/deployment/`.
- Port lokal: web `3000`, API `5000`, MySQL `3306`.
- MySQL lokal (Laragon) **sering mati**; `mysqld` kadang perlu dijalankan manual
  sebelum API dev bisa melayani data.

---

## 13. Checklist serah-terima

- [ ] Akses SSH `genbijatim` berfungsi (`ssh genbijatim "docker ps"`)
- [ ] Kunci privat diterima lewat kanal aman, **tidak** dimasukkan ke repo
- [ ] Nilai `.env.production` (lokal **dan** VPS) sudah dibaca dan disimpan aman
- [ ] Akses repo GitHub `Efaii/WebsiteGenBIJatim` dialihkan/diundang
- [ ] Akses dashboard Cloudflare diundang
- [ ] Akses CMS: 1 akun `ADMIN_GLOBAL`, kredensial diterima
- [ ] Baca `AGENTS.md` + `docs/README.md` + `docs/adr/`
- [ ] Jalankan `npm run lint`, `npm test`, `npm run build` di lokal — semua hijau
- [ ] Pahami §3.3 (nama proyek Compose) **sebelum** deploy pertama
- [ ] Putuskan siapa yang mengerjakan §9.1 (drill backup) — ini yang memblokir
      deploy normal
- [ ] Pemilik mengonfirmasi tata letak Cerita (§9.4) **tidak** akan diubah

---

## 14. Yang TIDAK boleh dilakukan

1. **Jangan** `docker compose up -d` tanpa `-p genbijatim` (§3.3).
2. **Jangan** menjalankan `docker * prune` di host ini (§3.2).
3. **Jangan** mengubah tata letak "Cerita Kami" tanpa persetujuan (§9.4).
4. **Jangan** mengedit `apps/web/content/profil.ts` dan mengharapkan perubahan
   — berkas itu mati.
5. **Jangan** membangun fitur di atas `JWT_SECRET` seolah itu JWT (§4.1).
6. **Jangan** menjalankan import proker di database yang sudah berisi data
   rekonsiliasi — import **menghapus** semua `ProgramKerja` lebih dulu
   (`AGENTS.md`).
7. **Jangan** memakai `prisma db push` untuk DB yang akan dipromosikan; pakai
   `migrate deploy`.
8. **Jangan** menaruh kunci privat, `.env`, atau dump berisi data pribadi
   anggota ke dalam repo.

---

*Dokumen ini ditulis berdasarkan pemeriksaan langsung server, database, dan repo
pada 6 Desember 2026. Bila ada yang berbeda saat dibaca, percayai keadaan
sekarang dan perbarui dokumen ini.*
