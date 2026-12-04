---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Perintah yang dipakai berulang — dev, build, lint, test, seed, reset data, dan urutannya
prasyarat: 01-setup-cold-start.md
---

# 02 — Alur kerja harian

Kumpulan perintah yang dipakai berulang, beserta kapan masing-masing dipakai. Semua perintah dijalankan dari root repo kecuali disebut lain.

## Siklus kerja

```powershell
npm run dev          # API + web sekaligus lewat turbo
npm run lint         # tsc --noEmit (api) + eslint (web)
npm run build        # build kedua workspace
```

Bila hanya menggarap satu sisi, jalankan dari direktori workspace-nya agar log lebih mudah dibaca:

```powershell
cd apps/api ; npm run dev
cd apps/web ; npm run dev
```

## Memilih perintah test

Ini bagian yang paling sering salah dipakai, karena keempat lapisan punya kebutuhan berbeda.

| Perintah | Butuh MySQL? | Cakupan | Kapan dipakai |
|---|---|---|---|
| `npm test --workspace=apps/api` | **Tidak** | 80 berkas uji unit & domain | Setiap perubahan di `domain/`, `services/`, atau controller |
| `npm test --workspace=@repo/web` | **Tidak** | 22 berkas uji presentasi & logika web | Setiap perubahan di `lib/` web |
| `npm run test:integration --workspace=apps/api` | **Ya** (testbench) | 5 berkas integrasi | Perubahan skema, migrasi, kredensial |
| `npm run testbench:run --workspace=apps/api` | **Ya** | 13 skenario alur API | Sebelum rilis, atau setelah perubahan alur |
| `npm run test:e2e` (root) | **Ya** (API hidup) | Smoke HTTP end-to-end | Verifikasi sebelum deploy |

**Uji unit API tidak menyentuh database sama sekali.** `run-unit-tests.cjs` menyuntikkan `DATABASE_URL` dummy dan `NODE_ENV=test`, sehingga tidak ada risiko menyentuh database pengembangan Anda. Karena itu tidak ada alasan melewatkannya.

Perintah integrasi dan testbench dilindungi guard: keduanya menolak berjalan kecuali diarahkan ke database bertanda uji (nama basis data harus bergaya `genbi_jatim_test`) dan flag `--allow-testbench` diberikan secara eksplisit.

## Memilih perintah build

```powershell
npm run build                          # semua workspace
npm run build --workspace=@repo/types  # WAJIB lebih dulu bila mengubah packages/types
npm run build --workspace=apps/api
npm run build --workspace=@repo/web
```

`packages/types` dikompilasi ke `dist/`, dan API mengimpor hasil kompilasi itu. **Mengubah `packages/types/src/index.ts` tanpa membangun ulang paket akan membuat API tetap memakai versi lama.** Urutannya: `@repo/types` → `api`/`web`.

## Seed dan reset data

Dijalankan dari `apps/api`, atau dengan `--workspace=apps/api` dari root.

| Perintah | Melakukan | Peringatan |
|---|---|---|
| `npm run seed:local` | Akun pengembangan | Profil dijaga per `NODE_ENV` |
| `npm run seed:home` | Konten beranda | — |
| `npm run seed:profile` | Profil periode | — |
| `npm run reset:dev-admin` | Pulihkan password akun dev | Tanpa `--apply` hanya mode kering |
| `npm run seed:e2e` | Data untuk uji e2e | Dipakai CI; jangan pada data nyata |
| `npm run seed:staging` | Data staging | Dijaga terhadap salah arah |

`prisma/seed.ts` (dipanggil `prisma db seed`) berisi testimonial dan FAQ contoh. **Bukan untuk produksi** — rujukannya ada di `docs/production-deployment.md`.

## Setelah mengubah skema Prisma

Urutannya mengikat:

```powershell
# 1. sunting apps/api/prisma/schema.prisma
# 2. buat migrasi
npx prisma migrate dev --name deskripsi_singkat
# 3. generate client
npx prisma generate
# 4. restart dev server
```

Jika muncul `@prisma/client did not initialize`, langkah 3 terlewat atau server belum di-restart. Pada nodemon: kirim `rs`.

## Menjalankan skrip operasional

Skrip di `apps/api/src/scripts/` memerlukan `ts-node` dan kadang menuntut variabel approval:

```powershell
# client Prisma tertinggal dari skema? lewati pemeriksaan tipe:
$env:TS_NODE_TRANSPILE_ONLY='1'
npx ts-node src/scripts/nama_skrip.ts
```

Skrip yang menulis data **menolak berjalan** tanpa nilai approval yang benar, dan sebagian juga menuntut `SCHEMA_PLAN_HASH` yang cocok. Menjalankannya tanpa itu bukan gagal diam-diam — ia menolak secara eksplisit. Rincian per skrip ada di dokumen operasi (tahap 4).

## Gerbang rilis di root

Tidak dibutuhkan untuk kerja harian, tetapi inilah yang dijalankan CI:

| Perintah | Memeriksa |
|---|---|
| `npm run verify:production-env` | Bentuk `.env.production` |
| `npm run check:migration-mode` | Melarang `USE_DB_PUSH` di luar dev/test |
| `npm run check:schema-readiness` | Kesiapan skema terhadap migrasi |
| `npm run preflight:legacy-schema` | Preflight skema legacy |
| `npm run verify:backup-restore` | Kecocokan ID bukti backup (non-destruktif) |
| `npm run verify:backup-file` | Drill pemulihan nyata ke database sekali-pakai |
| `npm run evidence:readiness` | Menulis `artifacts/readiness/latest.json` |

## Sebelum menyerahkan pekerjaan

Urutan minimum yang masuk akal untuk perubahan biasa:

```powershell
npm run lint                                  # 1. tipe & aturan
npm test --workspace=apps/api                 # 2. uji unit (tanpa DB)
npm test --workspace=@repo/web                # 3. uji web (bila menyentuh web)
npm run build --workspace=@repo/types         # 4. hanya bila mengubah packages/types
```

Tambahkan uji integrasi hanya bila perubahan menyentuh skema, migrasi, atau kredensial — dan sebutkan bila tidak dijalankan.

## Repo ini tidak punya

Agar tidak ada yang mencarinya:

- **Pre-commit hook.** Tidak ada Husky, tidak ada `lint-staged`. Lint dijalankan manual atau oleh CI.
- **Perintah format otomatis saat menyimpan.** `npm run format` (Prettier) hanya berjalan bila Anda mengetiknya.
- **Watch mode selain `next dev` dan nodemon.** Build API memakai `tsc` biasa, tanpa `--watch`.

Lanjut ke [03 — Menambah endpoint](03-menambah-endpoint.md).
