---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Konvensi kode yang benar-benar ditegakkan repo ini — penamaan, struktur berkas, aturan impor, dan batas lapisan
prasyarat: 03-peta-modul.md
---

# 08 — Konvensi kode

Hanya aturan yang **ditegakkan** oleh konfigurasi, uji, atau sengaja dijaga karena pernah menimbulkan bug. Preferensi gaya yang tidak ditegakkan tidak dimuat di sini — untuk itu jalankan `npm run format`.

## Yang ditegakkan mesin

| Alat | Cakupan | Perintah |
|---|---|---|
| `tsc --noEmit` | `apps/api` — `strict: true` | `npm run lint --workspace=apps/api` |
| `next lint` (ESLint) | `apps/web` — `eslint-config-next` core-web-vitals + typescript | `npm run lint --workspace=@repo/web` |
| Prettier | `*.ts`, `*.tsx`, `*.md` di seluruh monorepo | `npm run format` |
| `tsc` | `apps/web` — `strict: true`, alias `@/*` → `./*` | lewat `next build` |

Keduanya memakai `strict: true`. Jangan menambahkan `// @ts-ignore` atau `as any` untuk melewati pemeriksaan; dua pengecualian yang ada di `eslint.config.mjs` dibatasi ke berkas tertentu dan punya alasan historis.

## Aturan impor antar lapisan

Berlaku di `apps/api` dan **dijaga oleh struktur uji**, bukan oleh linter:

| Aturan | Boleh | Dilarang |
|---|---|---|
| `domain/` bebas I/O | Tipe & enum dari `@prisma/client` | `lib/prisma`, `express`, `fs`, apa pun yang menyentuh jaringan atau disk |
| `controllers/` satu-satunya yang menyentuh `req`/`res` | Memanggil service dan domain | Logika domain langsung |
| `services/` memegang I/O dan transaksi | Memanggil domain dan `lib/` | Memanggil controller |
| `lib/` lapisan paling bawah | Primitif murni | Mengimpor `controllers/`, `routes/`, `services/` |

**Mengapa aturan `domain/` penting secara praktis:** 80 berkas uji unit berjalan tanpa MySQL justru karena `domain/` tidak menyentuh database. Menaruh satu panggilan Prisma di `domain/` memindahkan seluruh berkas itu ke himpunan uji integrasi yang butuh database nyata.

Cara memeriksa pelanggaran:

```powershell
# dari root repo
Get-ChildItem apps/api/src/domain -Filter *.ts | Select-String "lib/prisma|from 'express'|from \""express\""|require\('fs'\)"
```

Hasil kosong berarti aturan terpenuhi.

## Struktur penamaan

| Hal | Pola | Contoh |
|---|---|---|
| Berkas route | `<domain>.route.ts` | `program.route.ts` |
| Berkas controller | `<domain>.controller.ts` | `v1-news.controller.ts` |
| Berkas service | `<domain>.service.ts` | `program-revision.service.ts` |
| Modul domain murni | `<konsep>.ts` tanpa akhiran | `status-transitions.ts` |
| Middleware | `<nama>.middleware.ts` | `cms-session.middleware.ts` |
| Uji | `<topik>.test.ts` | `t09-program-ownership.test.ts` |
| Halaman App Router | `page.tsx` di dalam folder rute | `app/news/[slug]/page.tsx` |
| Komponen | `PascalCase.tsx` | `ProgramCard.tsx` |
| Util & logika presentasi | `kebab-case` (`.ts` atau `.mjs`) | `program-presentation.mjs` |
| Variabel & fungsi | `camelCase` | `assertScopeAccess` |
| Tipe & interface | `PascalCase` | `CmsSession` |
| Konstanta modul | `SCREAMING_SNAKE_CASE` | `ACTIVE_PROGRAM_REVISION_STATUSES` |

Awalan `tXX-` pada nama uji merujuk nomor tugas pada spesifikasi asal (T03, T04, …). Pertahankan bila berkas itu memang berasal dari tugas tersebut; jangan mengganti nama menjadi lebih deskriptif tanpa memperbarui rujukannya di spesifikasi.

## Gaya berkas

- Berkas API sebagian memakai kutip tunggal, sebagian kutip ganda — **tidak konsisten dan tidak ditegakkan**. Prettier hanya dijalankan manual; ikuti gaya berkas yang sedang Anda sunting, jangan mencampur dalam satu berkas.
- Modul API memakai `export const namaFungsi = async (...)` untuk handler, bukan `export async function`. Ikuti pola berkas di sekitarnya.
- Setiap berkas di `routes/`, `controllers/`, dan modul domain yang punya perilaku tidak jelas **wajib** diawali komentar blok `/* ... */` yang menjelaskan tanggung jawab dan batasan. Komentar ini bukan hiasan: beberapa berkas menyimpan aturan yang tidak dapat disimpulkan dari kode di bawahnya (urutan mount, pengecualian gerbang, larangan menebak kepemilikan).

## Aturan yang lahir dari bug nyata

Masing-masing pernah menghasilkan insiden, dan masing-masing mudah dilanggar tanpa sadar.

### 1. Rute statis sebelum parameter dinamis

Express mencocokkan pola **berurutan**. `/:slug` yang didaftarkan lebih dulu akan menelan `/stats`, `/proker`, dan path statis lain, lalu mengembalikan 404 yang menyesatkan.

Berlaku di: `commissariat.route.ts`, `program.route.ts`, `membership.route.ts`, `membership-import.route.ts`, `v1-news.route.ts`.

Saat menambah rute statis ke berkas yang sudah punya parameter dinamis, **letakkan sebelum** rute dinamis itu.

### 2. Router sensitif baru wajib didaftarkan di guard CSRF

`SENSITIVE_MUTATION_PREFIXES` di `cms-sensitive-mutation.middleware.ts` adalah daftar prefix **literal**. Prefix yang tidak terdaftar tidak terlindungi, **tanpa error apa pun**. Ada uji yang menjaga daftar itu (`t04-sensitive-mutation-guard.test.ts`).

### 3. Jangan memakai `updatedAt` untuk deteksi usang

Gunakan `contentVersion` dan `baselineContentVersion`. `updatedAt` naik pada setiap simpan draf, sehingga batch sehat akan ditandai usang. Lihat [05 — Model data](../architecture/05-model-data.md) aturan 4.

### 4. Jangan menyusun path berkas sendiri

Selalu lewat `publicStoragePath()` atau `privateStoragePath()` di `lib/storage.ts`. Keduanya memanggil `resolveWithin()`, yang menolak path keluar dari root. Menyusun path manual membuka path traversal.

### 5. Jangan mempercayai `Content-Type` klien

Jenis berkas ditentukan dari **magic bytes**. Semua unggahan melewati validasi ini sebelum ditulis; jangan menambahkan jalur unggah yang melewatinya.

### 6. Status diklaim dengan syarat, bukan dibaca lalu ditulis

Pola yang benar: `updateMany({ where: { id, status: { in: [...] } }, data: { status: baru } })`, lalu periksa `count === 1`. Pola yang salah: `findUnique` untuk memeriksa status, lalu `update`. Yang kedua balapan antar-penulis dan sudah menghasilkan penerbitan ganda pada uji konkurensi.

### 7. Jangan menyentuh `apps/api/dist/`

Hasil build. Mengubahnya tidak mengubah perilaku; yang berjalan di produksi dibangun ulang dari `src/`.

## Di sisi web

| Aturan | Alasan |
|---|---|
| Web tidak memutuskan autentikasi | `lib/cms-session.ts` meneruskan cookie ke API; API sumber kebenaran |
| Halaman admin dilindungi di layout, bukan per halaman | `app/admin/(protected)/layout.tsx` + `lib/cms-guard.ts` |
| Hanya satu route handler di seluruh web | `app/api/v1/programs/[id]/media/[assetId]/file/route.ts` — proxy media privat. Menambah route handler baru berarti menambah permukaan server yang harus ikut diaudit |
| `NEXT_PUBLIC_*` di-*bake* saat build | Mengubah nilainya butuh build ulang, bukan restart |
| Komponen presentasi dipisah dari logika | Logika presentasi ada di `lib/*.mjs` dengan uji `.test.mjs` sendiri, sehingga dapat diuji tanpa merender React |

## Commit

Repo memakai Conventional Commits sesuai `README.md`:

```
feat: deskripsi singkat
fix: deskripsi singkat
chore: ...
docs: ...
```

Branch: `fitur/nama-fitur` atau `fix/nama-perbaikan`.

## Yang tidak ditegakkan

Agar tidak ada yang mengira ini otomatis: repo **tidak** memiliki pre-commit hook, tidak ada `lint-staged`, dan Prettier tidak berjalan otomatis. `npm run lint` dijalankan manual atau oleh CI. Jangan mengandalkan hook yang tidak ada.
