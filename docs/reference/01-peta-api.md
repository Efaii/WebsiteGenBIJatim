---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: 140 endpoint pada 21 route, dikelompokkan per domain; prefix mount, peran, dan urutan pencocokan yang mengikat
prasyarat: 03-peta-modul.md, 06-autentikasi-otorisasi.md
---

# 01 — Peta API

Seluruh permukaan API dalam satu halaman. Kontrak detail per domain ada di dokumen 02–05; dokumen ini menjawab "endpoint apa yang ada di mana, siapa yang boleh memanggilnya, dan aturan pencocokan mana yang mengikat".

Angka di dokumen ini dihitung dari kode: **140 endpoint pada 21 berkas route**. Bila berbeda dengan kode, kode yang benar.

## Prefix yang di-mount

Dari `apps/api/src/index.ts`, berurutan:

| Prefix | Berkas route | Akses |
|---|---|---|
| `/health`, `/ready` | `readiness.route.ts` | Publik |
| `/api/contact` | `contact.route.ts` | Publik, rate-limited |
| `/api/awardee` | `awardee.route.ts` | Publik (legacy) |
| `/api/commissariats` | `commissariat.route.ts` | Publik (legacy) |
| `/api/v1/auth` | `v1-auth.route.ts` | Publik (login) + sesi |
| `/api/v1/news` | `v1-news.route.ts` | Publik + CMS |
| `/api/v1/home` | `v1-home.route.ts` | Publik + CMS |
| `/api/v1/faqs` | `v1-faq.route.ts` | Publik + CMS |
| `/api/v1/membership-imports` | `membership-import.route.ts` | CMS |
| `/api/v1/memberships` | `membership.route.ts` | Publik + CMS |
| `/api/v1/masters` | `master.route.ts` | Publik + CMS |
| `/api/v1/programs` | `program.route.ts` | CMS |
| `/api/v1/periods` | `public-periods.route.ts` | Publik |
| `/api/v1/commissariats` | `public-structure.route.ts` | Publik |
| `/api/v1/awardees` | `public-awardee.route.ts` | Publik |
| `/api/v1/cms-accounts` | `cms-account.route.ts` | CMS, Admin Global |
| `/api/v1/cms-account-requests` | `account-request.route.ts` | CMS, guard sendiri |
| `/api/v1/cms-credential-resets` | `credential-reset.route.ts` | CMS, guard sendiri |
| `/api/v1/cms-admin-corrections` | `admin-correction.route.ts` | CMS, guard sendiri |
| `/api/v1/overview` | `overview.route.ts` | CMS |
| `/api/v1/profile` | `v1-profile.route.ts` | Publik + CMS |
| `/uploads/*` | `express.static` | Publik |

Tiga prefix terakhir sebelum `/uploads` sengaja **tidak** memakai pola `/api/v1/cms-accounts/...`. Alasannya ada di [06 — Autentikasi & otorisasi](../architecture/06-autentikasi-otorisasi.md): guard mutasi sensitif mencocokkan prefix secara literal, sehingga permukaan itu harus dapat dicabut sendiri dan memasang guard-nya sendiri.

## Endpoint per berkas

Dihitung langsung dari kode. Kolom "Akses" merujuk ke peran minimum.

### Kesehatan

| Metode | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/health` | Publik | Liveness; selalu 200 selama proses hidup |
| GET | `/ready` | Publik | Readiness; 503 bila DB/konfigurasi/penyimpanan gagal |

### Autentikasi — `v1-auth.route.ts`

| Metode | Path | Akses |
|---|---|---|
| POST | `/login` | Publik, rate-limited 10/15 menit |
| POST | `/logout` | Sesi |
| GET | `/me` | Sesi |
| POST | `/change-password` | Sesi |

Prefix ini dipasangi `privateNoStore` di `index.ts`, jadi setiap respons — termasuk 401 — membawa `private, no-store`.

### Program Kerja — `program.route.ts` (31 endpoint)

Berkas terbesar. Pola path berulang: koleksi, item, turunan (`revisions`, `media`, `artifacts`), dan aksi (`transition`, `publish`, `preview`).

| Metode | Path | Akses |
|---|---|---|
| GET | `/` | Sesi, semua peran |
| POST | `/` | Sesi, Admin Global + Sekretaris divisi |
| POST | `/preview` | Sesi |
| GET | `/revision-queue` | Sesi, Admin Global |
| PATCH | `/:id` | Sesi |
| POST | `/:id/preview` | Sesi |
| POST | `/:id/transition` | Sesi |
| POST | `/:id/publish` | Sesi, Admin Global |
| POST | `/:id/execution-transition` | Sesi |
| GET | `/:id/revision-state` | Sesi |
| POST | `/:id/revisions` | Sesi |
| PATCH | `/:id/revisions/:revisionId` | Sesi |
| POST | `/:id/revisions/:revisionId/transition` | Sesi |
| POST | `/:id/revisions/:revisionId/preview` | Sesi |
| GET | `/:id/revisions/:revisionId/media` | Sesi |
| POST | `/:id/revisions/:revisionId/media` | Sesi |
| PATCH | `/:id/revisions/:revisionId/media` | Sesi |
| DELETE | `/:id/revisions/:revisionId/media/:assetId` | Sesi |
| GET | `/:id/revisions/:revisionId/media/:assetId/file` | Sesi |
| GET | `/:id/media` | Sesi |
| POST | `/:id/media` | Sesi |
| PATCH | `/:id/media` | Sesi |
| DELETE | `/:id/media/:assetId` | Sesi |
| GET | `/:id/media/:assetId/file` | Sesi |
| GET | `/:id/artifacts` | Sesi |
| POST | `/:id/artifacts` | Sesi |
| GET | `/:id/artifacts/:artifactId` | Sesi |
| DELETE | `/:id/artifacts/:artifactId` | Sesi |

**Urutan pendaftaran wajib dipertahankan.** `/preview` dan `/revision-queue` harus mendahului `/:id`; `revision-state` mendahului `:revisionId`; `artifacts/:artifactId` didaftarkan setelah koleksinya; `media/:assetId/file` setelah rute media lainnya. Express mencocokkan pola secara berurutan, jadi menambah rute statis baru di akhir daftar akan membuatnya tertelan parameter dinamis.

### Berita — `v1-news.route.ts` (19 endpoint)

| Metode | Path | Akses |
|---|---|---|
| GET | `/` | Publik |
| GET | `/cms` | Sesi |
| GET | `/:slug` | Publik |
| POST | `/` | Sesi, penulis |
| PATCH | `/:id` | Sesi, penulis |
| POST | `/:id/transition` | Sesi |
| POST | `/:id/publish` | Sesi, Admin Global |
| POST | `/:id/revisions` | Sesi |
| PATCH | `/:id/revisions/:revisionId` | Sesi |
| POST | `/:id/revisions/:revisionId/transition` | Sesi |
| POST | `/:id/revisions/:revisionId/cancel` | Sesi |
| GET | `/:id/preview` | Sesi |
| POST | `/:id/featured` | Sesi, Admin Global |
| POST | `/:id/gallery` | Sesi |
| POST | `/:id/gallery/order` | Sesi |
| DELETE | `/:id/gallery/:assetId` | Sesi |
| POST | `/:id/slug` | Sesi, Admin Global |

`GET /:slug` didaftarkan sebelum rute tulis pada bentuk path yang sama. Menambah koleksi statis baru (mis. `/featured`) **setelah** `/:slug` akan membuat path itu tertelan sebagai slug.

### Membership & Awardee

| Berkas | Endpoint | Catatan |
|---|---|---|
| `membership.route.ts` | 16 | Publik `GET /`; sisanya `/cms/*` termasuk usulan perubahan (`changes/:changeId/{submit,approve,reject,cancel,archive}`) |
| `membership-import.route.ts` | 12 | Pratinjau, commit, template, pemetaan divisi, dan review alias |
| `public-awardee.route.ts` | 1 | `GET /api/v1/awardees` |
| `awardee.route.ts` | 1 | `GET /api/awardee` (legacy) |
| `public-periods.route.ts` | 1 | `GET /api/v1/periods` |
| `public-structure.route.ts` | 1 | `GET /api/v1/commissariats/:slug/structure` |
| `membership.controller.ts` via `membership.route.ts` | — | Proyeksi publik ada di `domain/public-membership.ts` |

### Master data — `master.route.ts` (12 endpoint)

| Metode | Path | Akses |
|---|---|---|
| GET | `/` | Publik |
| GET | `/context` | Sesi |
| GET | `/divisions/setup` | Sesi |
| POST | `/divisions` | Sesi, Admin Global |
| PATCH | `/divisions/:id` | Sesi, Admin Global |
| DELETE | `/divisions/:id` | Sesi, Admin Global |
| POST | `/periods` | Sesi, Admin Global |
| DELETE | `/periods/:id` | Sesi, Admin Global |
| POST | `/periods/:id/close` | Sesi, Admin Global |
| GET | `/periods/:id/closure-inventory` | Sesi, Admin Global |
| POST | `/periods/:id/copy-divisions` | Sesi, Admin Global |
| POST | `/periods/:id/resolve-work` | Sesi, Admin Global |

### Konten situs

| Berkas | Endpoint | Isi |
|---|---|---|
| `v1-home.route.ts` | 4 | `GET /`, `PATCH /`, `POST/DELETE /media/:slot` |
| `v1-faq.route.ts` | 6 | Publik `GET /`; `GET /cms`; tulis dan `/order` |
| `v1-profile.route.ts` | 4 | `GET /`, `GET /:slug`, `PUT /:slug`, `POST /:slug/media` |
| `contact.route.ts` | 1 | `POST /` publik, 5/15 menit |

### Akun operator

| Berkas | Endpoint | Isi |
|---|---|---|
| `cms-account.route.ts` | 7 | Daftar, buat, reset password, ubah status, dan tiga langkah kredensial (`credentials/:id`, `/open`, `/finish`) |
| `account-request.route.ts` | 5 | Pengajuan akun baru: buat, daftar, approve, reject, `mine` |
| `credential-reset.route.ts` | 5 | Permintaan reset: buat, daftar, approve, reject, `mine` |
| `admin-correction.route.ts` | 7 | Koreksi periode tertutup: daftar, buat, detail, ubah, cancel, commit, daftar target |
| `overview.route.ts` | 1 | Ringkasan dasbor per peran |

### Legacy

| Berkas | Endpoint | Catatan |
|---|---|---|
| `commissariat.route.ts` | 5 | `/`, `/stats`, `/proker`, `/proker/:id`, `/:slug` |

`/stats` dan `/proker` **wajib** mendahului `/:slug`. Bila terbalik, keduanya tertelan sebagai slug dan mengembalikan 404 "komisariat tidak ditemukan" untuk path yang sebenarnya ada.

## Bentuk respons

Semua endpoint yang memakai `sendSuccess` mengembalikan envelope:

```json
{
  "data": { },
  "meta": { "requestId": "..." }
}
```

Kesalahan memakai envelope terpisah:

```json
{
  "error": { "code": "FORBIDDEN", "message": "...", "details": { } },
  "meta": { "requestId": "..." }
}
```

`code` adalah nilai mesin yang stabil; `message` adalah teks yang dapat berubah. **Ketergantungan kode klien harus pada `code`, bukan `message`.**

Daftar kode error lengkap ada di [`07-kode-error.md`](07-kode-error.md).

## Aturan yang berlaku di seluruh permukaan

| Aturan | Konsekuensi |
|---|---|
| Snapshot read-only untuk semua endpoint | Tidak ada endpoint yang menulis tanpa sesi sah, kecuali `POST /api/contact` dan `POST /api/v1/auth/login` |
| Respons CMS membawa `private, no-store` | Jangan menambahkan cache header sendiri di controller |
| Status 401 hanya dari sesi | 403 berarti terautentikasi tetapi ditolak; 409 berarti keadaan konflik (periode tertutup, klaim gagal) |
| Rate limit memakai `CF-Connecting-IP` | Bukan `req.ip`; lihat alasan di dokumen autentikasi |
| Urutan pendaftaran rute mengikat | Rute statis selalu sebelum parameter dinamis pada bentuk path yang sama |

Kontrak detail per domain — body, validasi, dan error spesifik — ada di dokumen berikutnya.
