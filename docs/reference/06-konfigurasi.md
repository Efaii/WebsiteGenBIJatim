---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Seluruh environment variable API dan web, wajib/opsional, tempat validasi, dan dampak bila salah
prasyarat: 02-container.md
---

# 06 — Konfigurasi

Dua berkas contoh adalah sumber daftar yang lengkap: `apps/api/.env.example` dan `apps/web/.env.example`. Dokumen ini menjelaskan **dampak** tiap variabel, bukan mengulang daftarnya.

Aturan yang mengikat: `.env` dan `.env.local` tidak pernah masuk git. Nilai produksi ada di `.env.production` di host, dengan template `.env.production.example`.

## API — `apps/api/.env`

### Wajib

| Variabel | Validasi | Bila salah |
|---|---|---|
| `DATABASE_URL` | Wajib saat `NODE_ENV` = `staging`/`production`/`test` | Boot gagal (`runtime-config.ts`) |
| `ADMIN_PASSWORD` | Wajib; ≥ 16 karakter di staging/produksi | Boot gagal |
| `SESSION_COOKIE_SECRET` | Wajib; ≥ 32 karakter di staging/produksi | Boot gagal |
| `JWT_SECRET` | Wajib; ≥ 32 karakter di staging/produksi | Boot gagal — **lihat catatan di bawah** |
| `CREDENTIAL_DELIVERY_KEY` | Base64 standar, **tepat 32 byte** | Boot gagal di staging/produksi (fail closed) |
| `CREDENTIAL_DELIVERY_KEY_VERSION` | Label versi, mis. `v1` | Boot gagal |
| `CMS_LOGIN_URL` | URL absolut; wajib `https` di staging/produksi; tanpa kredensial/query/fragment | Boot gagal |

> **`JWT_SECRET` tidak dipakai menandatangani apa pun.** Tidak ada satu pun panggilan sign/verify di `apps/api/src` — sesi CMS adalah token acak di tabel `CmsSession`. Variabel ini tetap diwajibkan dan divalidasi demi kompatibilitas konfigurasi yang sudah ada. Jangan mengasumsikan adanya JWT dari keberadaan variabel ini.

### Opsional dengan default

| Variabel | Default | Catatan |
|---|---|---|
| `NODE_ENV` | — | Menentukan ketatnya validasi. Nilai selain `development`/`test` memicu pemeriksaan penuh |
| `PORT` | `5000` | Harus bilangan bulat 1–65535; nilai lain melempar error saat boot |
| `TRUST_PROXY_HOPS` | `1` di produksi/test, `0` lainnya | 0–8. Menentukan berapa hop `X-Forwarded-For` dipercaya |
| `CORS_ORIGIN` | `http://localhost:3000`, `http://127.0.0.1:3000` | Daftar dipisah koma |
| `SENSITIVE_MUTATION_ALLOWED_ORIGINS` | Kosong → memakai `CORS_ORIGIN` | Origin tambahan yang boleh menulis sensitif. Origin yang tidak ada tetap diterima (klien non-peramban) |
| `ADMIN_USERNAME` | — | Opsional; dipakai skrip provisioning admin |
| `PUBLIC_STORAGE_ROOT` | `<cwd>/public/uploads` | **Relatif terhadap `process.cwd()`** — lihat peringatan di bawah |
| `PRIVATE_STORAGE_ROOT` | `<cwd>/private/uploads` | Idem |

### Pengiriman kredensial

| Variabel | Default | Rentang sah |
|---|---|---|
| `CREDENTIAL_DELIVERY_TTL_SECONDS` | 86400 | 300–604800 |
| `CREDENTIAL_DISCLOSURE_TTL_SECONDS` | 300 | 30–900 |

Nilai di luar rentang ditolak. Jangan menurunkan `CREDENTIAL_DELIVERY_KEY` dari `ADMIN_PASSWORD`, `JWT_SECRET`, atau `SESSION_COOKIE_SECRET` — komentar di `.env.example` menyatakan larangan ini secara eksplisit, karena kunci yang diturunkan dari nilai lain dapat dihitung ulang bila nilai itu bocor.

### Hanya untuk pengembangan & pengujian

| Variabel | Dipakai oleh |
|---|---|
| `DEV_ADMIN_USERNAME`, `DEV_ADMIN_PASSWORD` | Seed dan `reset:dev-admin` |
| `DEV_SEKRETARIS_*` | Seed profil |
| `SEED_API_URL` | Seed profil yang memanggil API |
| `PROFILE_WEB_PUBLIC_ROOT` | Seed profil |
| `PROGRAM_MEDIA_BACKFILL_ALLOW_WRITES` | Skrip backfill media |

Login pengembangan memverifikasi hash bcrypt di tabel `user`, **bukan** nilai env. Mengubah `DEV_ADMIN_PASSWORD` tidak mengubah password yang berlaku sampai `npm run reset:dev-admin --workspace=apps/api -- --apply` dijalankan.

### Gerbang migrasi dan rilis

Variabel berikut tidak dibaca aplikasi saat melayani permintaan; mereka menggerbangi skrip:

`SCHEMA_MIGRATION_APPROVAL`, `DATA_MIGRATION_APPROVAL`, `SCHEMA_PLAN_HASH`, `SCHEMA_READINESS_PATH`, `RESTORE_EVIDENCE_PATH`, `USE_DB_PUSH`, `MIGRATION_GUARD_DATABASE_NAME`, `PRISMA_MIGRATIONS_PATH`, `INITIAL_PRODUCTION_*`, `PRODUCTION_*_APPROVAL`, `MEMBERSHIP_*`.

Beberapa di antaranya menuntut **nilai literal** berbahasa Indonesia (mis. `SETUJUI DATA MIGRASI`). Rincian per skrip ada di dokumen operasi (tahap 4).

## Web — `apps/web/.env.local`

| Variabel | Waktu dibaca | Catatan |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | **Saat build** | Di-*bake* ke bundel. Mengubahnya butuh build ulang, bukan restart |
| `API_URL` | Saat runtime, hanya di server | Di Docker diisi `http://api:5000/api`. Menang atas `NEXT_PUBLIC_API_URL` di sisi server |
| `SITE_URL` | Runtime | Origin kanonik untuk URL absolut (metadata, sitemap, robots) |
| `NEXT_PUBLIC_NEWS_PREVIEW` | Build | `1` mengaktifkan data pratinjau; **harus `0` di produksi** |

### Dua base URL, satu jebakan

`lib/api.ts` memilih base URL begini:

```
(server: API_URL) || NEXT_PUBLIC_API_URL || "http://localhost:5000/api"
```

Artinya di server, `API_URL` menang; di peramban, `NEXT_PUBLIC_API_URL` yang dipakai karena `API_URL` tidak tersedia. Di Docker keduanya sengaja berbeda: server memakai `http://api:5000/api` (nama service di jaringan privat), peramban memakai `https://<domain>/api`.

Menyamakan keduanya akan memecahkan salah satu sisi. Menyetel `API_URL` ke domain publik membuat server melakukan perjalanan keluar-masuk melalui Cloudflare untuk setiap render.

## Peringatan: root penyimpanan relatif terhadap `cwd`

`PUBLIC_STORAGE_ROOT` dan `PRIVATE_STORAGE_ROOT` default-nya `<process.cwd()>/public/uploads` dan `<process.cwd()>/private/uploads`.

Menjalankan proses dari direktori berbeda akan **memindahkan root secara diam-diam** — aplikasi tidak gagal, ia hanya menulis dan membaca di tempat lain. Gejalanya: unggahan berhasil tetapi berkas tidak ditemukan, atau `/ready` gagal menulis.

Di produksi kedua variabel diisi eksplisit (`/data/public`, `/data/private`) justru untuk menghilangkan ketergantungan ini. Untuk pengembangan, jalankan perintah dari direktori yang konsisten (root repo atau `apps/api`), jangan berganti-ganti.

## Peringatan: variabel yang menentukan nasib boot

Empat kelompok ini membuat API **gagal start** alih-alih berjalan dengan konfigurasi separuh:

1. `DATABASE_URL` tidak ada → `required()` melempar.
2. `PORT` bukan bilangan bulat 1–65535 → melempar sebelum listen.
3. `TRUST_PROXY_HOPS` di luar 0–8 → melempar sebelum listen.
4. Konfigurasi pengiriman kredensial tidak sah di staging/produksi → `assertCredentialDeliveryConfig()` melempar.

Konsekuensi operasional: kontainer `api` yang tidak mau naik di produksi hampir selalu berarti salah satu dari empat hal di atas, bukan masalah kode. Periksa log `api`, lalu jalankan `npm run verify:production-env` terhadap berkas `.env.production`.

## Memeriksa konfigurasi sebelum deploy

| Perintah | Memeriksa |
|---|---|
| `npm run verify:production-env` | Bentuk `.env.production` secara keseluruhan |
| `npm run check:migration-mode` | Menolak `USE_DB_PUSH=true` di luar dev/test |
| `npm run check:schema-readiness` | Kesiapan skema terhadap migrasi |
| `GET /ready` | Database, konfigurasi runtime, root penyimpanan dapat ditulis, konfigurasi kredensial |

`GET /ready` adalah pemeriksaan gabungan yang paling cepat. Bila ia 503, sumbernya salah satu dari empat yang diperiksanya — bukan sesuatu yang lain.
