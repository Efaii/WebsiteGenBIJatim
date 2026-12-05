---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Tanggung jawab direktori dan lapisan di apps/api, apps/web, packages/types, serta aturan ketergantungan antar lapisan
prasyarat: 02-container.md
---

# 03 — Peta modul

Peta, bukan atlas. Dokumen ini menjelaskan peran setiap lapisan dan **aturan siapa boleh memanggil siapa**. Isi tiap berkas tidak dijelaskan di sini — untuk itu baca kodenya, yang selalu lebih baru daripada dokumen ini.

## Monorepo

```
WebsiteGenBIJatim/
├── apps/
│   ├── api/          Express + Prisma + MySQL
│   └── web/          Next.js 16 App Router
├── packages/
│   └── types/        Tipe bersama + skema zod
├── scripts/          Gate rilis & verifikasi (Node, berjalan di root)
├── docs/             Dokumentasi ini
└── artifacts/        Bukti gate rilis (gitignored)
```

Workspace memakai npm workspaces + turbo. `npm run dev` dari root menjalankan keduanya.

## Lapisan di `apps/api`

```
index.ts            entry: middleware global, mount router, graceful shutdown
  ↓
routes/*.route.ts   deklarasi path + rantai middleware + pilih controller
  ↓
controllers/        parsing request, panggil service/domain, bentuk response
  ↓
services/           logika ber-I/O: database, berkas, transaksi
  ↓
domain/             aturan murni tanpa I/O — dapat diuji tanpa database
  ↓
lib/                primitif lintas potong: prisma, storage, config, error, rich-text
```

### Aturan ketergantungan

| Aturan | Alasan | Cara memeriksa |
|---|---|---|
| `domain/` **tidak boleh** mengimpor `lib/prisma`, `express`, atau melakukan I/O | Aturan domain harus dapat diuji tanpa database; ini yang membuat 80 berkas uji unit berjalan tanpa MySQL | Cari `from '../lib/prisma'`, `from 'express'`, atau `fs` di `domain/` |
| `domain/` **boleh** mengimpor tipe & enum dari `@prisma/client` | Yang dilarang adalah I/O, bukan tipe. Beberapa modul domain mengimpor `CmsRole`, `PublicationStatus`, `ImportRowClassification` | Impor bertipe `import type`/enum aman |
| `services/` dan `controllers/` **tidak boleh** dipanggil langsung dari `domain/` | Arah ketergantungan satu arah: domain adalah daun | — |
| Hanya `controllers/` yang menyentuh `req`/`res` | Menjaga logika tetap dapat dipanggil dari skrip dan uji | — |
| `lib/` tidak boleh mengimpor `controllers/` atau `routes/` | `lib/` adalah lapisan paling bawah | — |

Konsekuensi praktis: bila sebuah aturan bisnis perlu diuji tanpa database, tempatnya di `domain/`. Bila membutuhkan Prisma, tempatnya di `services/`. Menaruh I/O di `domain/` tidak hanya melanggar aturan — ia memindahkan berkas itu dari kumpulan uji unit yang cepat ke kumpulan uji integrasi yang butuh MySQL.

### Peran tiap direktori

| Path | Tanggung jawab | Hal yang perlu diketahui |
|---|---|---|
| `src/index.ts` | Satu-satunya entry point | Urutan `app.use()` menentukan perilaku; lihat catatan di bawah |
| `src/routes/` | Deklarasi endpoint | **Urutan pendaftaran berpengaruh** — Express mencocokkan pola secara berurutan |
| `src/controllers/` | Orkestrasi satu request | Berkas terbesar ada di sini; `program.controller.ts` memuat alur terpanjang |
| `src/services/` | Logika ber-I/O dan transaksi | Nama berkas mengikuti domain (`program-media`, `cms-scope`, `period-lifecycle`) |
| `src/domain/` | Aturan murni | Berisi mesin status, aturan scope, klasifikasi impor, proyeksi publik |
| `src/middlewares/` | Lintas potong | `cms-session`, `cms-sensitive-mutation`, `rate-limit`, `upload`, `request-context` |
| `src/lib/` | Primitif | `prisma`, `storage`, `runtime-config`, `api-error`, `rich-text` |
| `src/scripts/` | Skrip operasional yang butuh tipe Prisma | Dijalankan via `ts-node`, sebagian mewajibkan env approval |
| `src/__tests__/` | Uji unit & integrasi | 80 berkas; dijalankan tanpa MySQL |
| `prisma/` | Skema dan migrasi | Sumber kebenaran bentuk data |

### Tiga jebakan di `index.ts`

Ketiganya adalah sumber bug yang sudah pernah terjadi, bukan hipotesis:

1. **Urutan mount menetapkan prioritas.** `readinessRoutes` di-mount sebelum router fitur; `privateNoStore` dipasang khusus untuk `/api/v1/auth` sebelum guard CSRF global. Memindahkan satu baris dapat membuka atau menutup akses tanpa perubahan yang terlihat di berkas router.
2. **Guard mutasi sensitif mencocokkan prefix secara literal.** `cmsSensitiveMutationGuard` memakai daftar prefix tetap. Router sensitif baru yang tidak didaftarkan di daftar itu **tidak terlindungi secara diam-diam**. Beberapa router (pengajuan akun, reset kredensial, koreksi admin) sengaja memakai prefix berbeda dan memasang guard-nya sendiri justru karena alasan ini.
3. **`express.static('/uploads')` hanya melayani root publik.** Media privat tidak pernah tersedia lewat jalur ini; ia harus melewati controller ber-otorisasi.

## Lapisan di `apps/web`

Next.js App Router. Tidak ada `middleware.ts`; otorisasi halaman dilakukan di server component.

```
app/                rute halaman (App Router)
  ├── (publik)      page.tsx di about, awardee, commissariat, contact, news, profil, program
  ├── admin/        login + area terproteksi
  └── api/          satu-satunya route handler: proxy media privat
components/         komponen UI, dikelompokkan per domain
lib/                klien API, sesi, penyajian
  ├── services/     pemanggil endpoint per domain, termasuk varian CMS
  └── api.ts        instance axios tunggal
config/             site, footer, contact — sumber kebenaran navigasi & teks statis
```

### Aturan dan batas

| Aturan | Penjelasan |
|---|---|
| Web **tidak pernah** memutuskan autentikasi sendiri | `lib/cms-session.ts` meneruskan cookie `genbi_cms_session` ke API dan memakai hasilnya. Sumber kebenaran sesi ada di API |
| Ada dua base URL API | `NEXT_PUBLIC_API_URL` di-*bake* saat build dan dipakai peramban; `API_URL` dibaca saat runtime dan dipakai server. Di Docker, server memakai `http://api:5000/api` sementara peramban memakai domain publik |
| Satu-satunya route handler | `app/api/v1/programs/[id]/media/[assetId]/file/route.ts` — proxy same-origin untuk pratinjau media privat di CMS |
| Halaman admin dilindungi di layout | `app/admin/(protected)/layout.tsx` + `lib/cms-guard.ts`; pemeriksaan peran per halaman memakai panel terbatas, bukan redirect |

### Bagian yang menyesatkan

Direktori-direktori berikut **bukan** kode produk dan tidak boleh dijadikan acuan:

| Path | Kenyataan |
|---|---|
| `apps/api/dist/` | Hasil build. Jangan diedit; yang mengubah perilaku hanya `src/` |
| `e2e-public/`, `e2e-private/` di root | Artefak berkas dari eksekusi e2e (sampul berita, PDF privat). Bukan kode uji |
| `public/`, `private/`, `data/` di root | Sisa root unggahan; root yang hidup ada di dalam `apps/api`. Jangan menaruh berkas di sini |
| `graphify-out/`, `.archify/`, `.kilo/` | Workspace perkakas lokal, bukan aplikasi. Tidak di-track git |

## `packages/types`

Satu berkas `src/index.ts`. Dua peran yang tercampur di dalamnya:

1. **Tipe tampilan lama** (`NewsItem`, `ProkerData`, `BPHMember`, `CommissariatData`, dan sejenisnya) — dipakai jalur data lama dan komponen tertentu.
2. **Kontrak kanonik** — skema zod untuk tulis (`newsWriteSchema`, `programWriteSchema`, `membershipWriteSchema`), enum bersama (`CMS_ROLES`, `PUBLICATION_STATUSES`), serta skema envelope response dan error.

Paket ini dikompilasi ke `dist/` sebelum dipakai API. Mengubah `src/index.ts` tanpa membangun ulang paket akan membuat API tetap memakai versi lama — jalankan `npm run build --workspace @repo/types` lebih dulu. Aturan proyek juga melarang menaruh artefak kompilasi di samping sumber (lihat [`../adr/0003-no-compiled-artifacts-beside-sources.md`](../adr/0003-no-compiled-artifacts-beside-sources.md)).

Kontrak mana yang mengikat, dan bagaimana bentuk request/response-nya, didokumentasikan di `reference/` (tahap 3).

Lanjutkan ke [04 — Alur runtime](04-alur-runtime.md).
