---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Health vs readiness, log, request ID, bukti rilis, dan cara membaca kegagalan
prasyarat: 01-deployment.md
---

# 04 — Observability

Sistem ini tidak punya APM, tidak punya agregator log, dan tidak punya metrik. Yang ada: dua endpoint kesehatan, log stdout container, `requestId` pada setiap respons, dan berkas bukti rilis. Dokumen ini menjelaskan cara memakai keempatnya dengan jujur — termasuk batasnya.

## Dua endpoint yang sering tertukar

| Endpoint | Menjawab | Perilaku |
|---|---|---|
| `GET /health` | Apakah proses hidup dan menerima koneksi? | Selalu 200 selama proses berjalan |
| `GET /ready` | Apakah sistem dapat melayani permintaan dengan benar? | 503 bila ada yang gagal |

**`/health` 200 bukan bukti sistem berfungsi.** Ia tidak menyentuh database, tidak membaca konfigurasi, dan tidak memeriksa penyimpanan. Proses yang menunggu database mati akan tetap menjawab 200.

`/ready` memeriksa empat hal dan gagal-tertutup:

```mermaid
flowchart TB
    probe["GET /ready"] --> db{"1. Database<br/>SELECT 1"}
    db --> cfg{"2. Konfigurasi runtime<br/>assertRuntimeConfig"}
    cfg --> store{"3. Root penyimpanan<br/>dapat ditulis"}
    store --> cred{"4. Konfigurasi kredensial<br/>(staging/produksi)"}
    cred --> ok["200 ready"]
    db -->|"gagal"| e503["503"]
    cfg -->|"gagal"| e503
    store -->|"gagal"| e503
    cred -->|"gagal"| e503
```

Ketika `/ready` 503, sumbernya pasti salah satu dari keempat itu — bukan sesuatu yang lain. Empat penyebab dan perbaikannya:

| Pemeriksaan gagal | Gejala | Perbaikan |
|---|---|---|
| Database | Data tidak tampil; CMS gagal memuat | `DATABASE_URL`, container `db`, `lower_case_table_names=1` |
| Konfigurasi runtime | Boot gagal sebelum listen | Variabel wajib kosong atau tidak sah |
| Root penyimpanan | Unggahan gagal; `/ready` 503 | Direktori tidak ada atau tidak dapat ditulis |
| Konfigurasi kredensial | Boot gagal di staging/produksi | `CREDENTIAL_DELIVERY_KEY` salah bentuk atau kosong |

Respons `/ready` yang berhasil juga melaporkan `credentialDelivery.ready` dan `issue` — berupa **kode masalah, bukan nilai konfigurasi**, supaya kunci tidak ikut tercetak ke log.

## Request ID

Setiap respons membawa `meta.requestId` dan header `x-request-id`. Nilainya selalu UUID yang dibuat server.

**Klien tidak dapat memilih request ID.** Komentar di `request-context.middleware.ts` menyatakan alasannya: memakai ID kiriman pemanggil memungkinkan pengulangan ID dan pemalsuan korelasi log. Bila Anda membutuhkan trace lintas layanan, gunakan header terpisah.

Alur saat melaporkan masalah:

1. Minta `requestId` dari pengguna (ada di tab network, atau pada pesan error di CMS).
2. Cari ID itu di `docker compose logs api`.
3. Baris log yang cocok adalah satu-satunya cara menghubungkan laporan pengguna dengan eksekusi tertentu.

## Log

Log keluar ke stdout container. Tidak ada berkas log, tidak ada rotasi, tidak ada agregator.

```powershell
docker compose logs -f api        # ikuti
docker compose logs --tail=200 api
docker compose logs preflight     # WAJIB dicek lebih dulu saat stack tidak naik
```

Yang benar-benar dicatat:

| Kejadian | Isi |
|---|---|
| Error tak tertangani (status ≥ 500) | `[Unhandled Error]:` diikuti objek error |
| Start dan shutdown | `[server]: API listening on 0.0.0.0:<port>`, `[server]: SIGTERM received; draining connections.` |
| Query Prisma | Hanya saat `NODE_ENV=development` (`log: ['query','error','warn']`) — **tidak** di produksi |

Yang **tidak** dicatat:

- Permintaan yang berhasil. Tidak ada access log.
- Respons 4xx. Tidak ada jejak 401/403/409 yang ditolak.
- Waktu respons dan latensi per endpoint.

Batasan ini nyata: **penolakan otorisasi tidak meninggalkan jejak log.** Bila operator melaporkan 403, yang tersedia hanyalah `requestId` pada respons di peramban mereka, dan tidak ada baris log untuk dicari. Untuk kasus itu, `AuditEvent` di database adalah satu-satunya sumber — dan ia hanya mencatat transisi yang berhasil, bukan penolakan.

## Jejak audit

`AuditEvent` mencatat setiap transisi status yang berhasil:

| Field | Isi |
|---|---|
| `cmsAccountId` | Akun pelaku — **akun bersama**, bukan identitas orang |
| `action` | Status tujuan atau nama aksi |
| `entity`, `entityId` | Entitas yang berubah |
| `oldStatus`, `newStatus` | Transisi |
| `metadata` | Data tambahan (mis. jumlah media yang dipromosikan) |
| `commissariatId`, `periodId`, `divisionId` | Scope saat aksi, didenormalisasi |
| `createdAt` | Waktu |

Karena akun berbasis jabatan, audit mengidentifikasi **scope**, bukan orang. Ini konsekuensi yang sudah diketahui saat keputusan akun bersama diambil; tidak dapat diperbaiki dengan menambah kolom.

## Bukti rilis

CI menghasilkan `artifacts/readiness/latest.json` dan mengunggahnya sebagai artefak. Gerbang migrasi menghasilkan bukti skema di `MIGRATION_EVIDENCE_DIR`.

```powershell
npm run evidence:readiness   # menulis artifacts/readiness/latest.json
```

Isinya merangkum lulus/gagal tiap lapisan pemeriksaan (`health`, `ready`, `api-unit`, `api-integration`, `e2e-smoke`) beserta ID bukti backup. Berkas inilah yang diperiksa `preflight` di produksi lewat `SCHEMA_READINESS_PATH` dan `RESTORE_EVIDENCE_PATH`.

Direktori terkait: `artifacts/migration/`, `artifacts/membership/`, `artifacts/initial-production/`, `artifacts/readiness/` — semuanya gitignored, semuanya bukti, bukan dokumentasi.

## Membaca kegagalan

Tabel ini memetakan gejala ke **tempat pertama yang harus diperiksa**, bukan tebakan.

| Gejala | Periksa lebih dulu | Kemungkinan besar |
|---|---|---|
| Situs hidup, data kosong | `/ready` | Database atau konfigurasi |
| Situs hidup, semua gambar 404 | `/ready` | Volume media tidak dipindahkan |
| Container `api` restart berulang | `docker compose logs api` | Konfigurasi wajib kosong/tidak sah (boot melempar) |
| `caddy` tidak naik | `docker compose logs preflight` | Rantai hulu gagal, bukan Caddy |
| Container terbunuh tanpa pesan | `docker stats` | Plafon `mem_limit` tercapai |
| Login selalu 429 | Header `CF-Connecting-IP` | Rate limit terkunci ke IP proxy, bukan pengunjung |
| CMS 403 tanpa penjelasan | Dokumen autentikasi, bukan log | Salah satu dari lima gerbang |
| Upload gagal tanpa error jelas | `/ready` + direktori penyimpanan | Root tidak dapat ditulis |

## Yang tidak dimiliki sistem ini

Disebut eksplisit agar tidak dicari:

- **Tidak ada metrik** (Prometheus, StatsD, apa pun). Kapasitas diukur manual lewat skrip di `scripts/bandwidth-test/` dan tercatat di `docs/optimization/`.
- **Tidak ada tracing terdistribusi.** `requestId` hanya berlaku dalam satu permintaan.
- **Tidak ada alerting.** Tidak ada yang memberi tahu Anda saat situs mati; healthcheck Docker hanya me-restart container yang gagal.
- **Tidak ada dashboard.**
- **Tidak ada log akses.** Permintaan yang berhasil tidak tercatat sama sekali.

Bila kemampuan observability dibutuhkan, itu penambahan kemampuan baru — bukan perubahan konfigurasi — dan perlu diputuskan sebagai ADR.
