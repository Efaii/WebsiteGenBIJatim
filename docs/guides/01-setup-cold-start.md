---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Menyiapkan lingkungan dari repo baru di-clone sampai API dan web berjalan, serta perintah harian
prasyarat: Tidak ada
---

# 01 — Setup cold start

Dari repo yang baru di-clone sampai situs berjalan di lokal. Ditulis untuk Windows + PowerShell (lingkungan yang dipakai proyek ini), dengan catatan untuk lingkungan lain.

## Prasyarat

| Kebutuhan | Versi | Catatan |
|---|---|---|
| Node.js | ≥ 20.9 | `.nvmrc` dan Docker memakai Node 22. Next.js 16 menolak versi lebih rendah |
| npm | 10.x | Proyek memakai npm workspaces, bukan pnpm/yarn |
| MySQL | 8.4 | Laragon di Windows; port **3306** |
| Git | — | `git config core.longpaths true` di Windows (path unggahan bisa dalam) |

## 1. Pasang dependensi

```powershell
# dari root repo
npm install
```

Ini memasang ketiga workspace (`apps/api`, `apps/web`, `packages/types`) sekaligus.

## 2. Siapkan database

Pastikan MySQL berjalan, lalu buat database kosong:

```sql
CREATE DATABASE genbi_jatim CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

`lower_case_table_names=1` **wajib** bila Anda mengelola MySQL sendiri. Nilai ini ditentukan saat inisialisasi data directory dan tidak dapat diubah setelahnya. Docker Compose dan CI sama-sama menyalakannya secara eksplisit; selisih nilai ini menghasilkan skema yang tidak konsisten.

## 3. Siapkan environment API

```powershell
Copy-Item apps/api/.env.example apps/api/.env
```

Nilai minimum untuk pengembangan lokal:

```env
DATABASE_URL="mysql://root:@localhost:3306/genbi_jatim"
PORT=5000
```

Default Laragon memakai `root` tanpa password. Sesuaikan bila instalasi Anda berbeda.

Untuk pengembangan, variabel berikut **tidak** wajib (validasi penuh hanya aktif saat `NODE_ENV` = `staging`/`production`/`test`). Namun `CREDENTIAL_DELIVERY_KEY` tetap diperlukan bila Anda ingin mencoba alur pembuatan akun operator — tanpanya jalur provisioning menolak dengan 503.

## 4. Siapkan environment web (opsional)

```powershell
Copy-Item apps/web/.env.example apps/web/.env.local
```

Tanpa berkas ini web tetap berjalan dan memakai default `http://localhost:5000/api`.

## 5. Siapkan skema dan data

```powershell
cd apps/api
npx prisma generate
npx prisma migrate deploy
```

**Pakai `migrate deploy`, bukan `db push`.** Alasan lengkapnya ada di [`../../AGENTS.md`](../../AGENTS.md) bagian *Migration mode*; ringkasnya: migrasi adalah sumber kebenaran skema di staging dan produksi, dan `check-migration-mode.mjs` menolak `USE_DB_PUSH` di luar dev/test.

Bila database Anda sekali-pakai dan tidak peduli riwayat migrasi, `db push` tetap berfungsi — tetapi jangan memakainya pada database yang akan dipromosikan.

Data awal bergantung pada apa yang ingin Anda lihat:

| Tujuan | Perintah |
|---|---|
| Akun pengembangan | `npm run seed:local --workspace=apps/api` |
| Konten beranda | `npm run seed:home --workspace=apps/api` |
| Profil periode | `npm run seed:profile --workspace=apps/api` |
| Program kerja dari Excel | lihat peringatan di bawah |

> **Impor Program Kerja menghapus seluruh tabel `ProgramKerja` lebih dulu** (foto dan LPJ ikut ter-cascade), lalu memuat ulang dari sheet `ALL`. Jangan pernah menjalankannya pada database yang berisi hasil rekonsiliasi: file Excel di `apps/api/data/excel/` adalah generasi lama, dan impor akan mengganti jadwal hasil rekonsiliasi serta menghapus tautan periode. Impor hanya untuk database kosong.

## 6. Jalankan

Dua terminal:

```powershell
# terminal 1 — API
cd apps/api
npm run dev
# ↳ http://localhost:5000   health: GET /health   readiness: GET /ready

# terminal 2 — web
cd apps/web
npm run dev
# ↳ http://localhost:3000
```

Atau dari root, keduanya sekaligus:

```powershell
npm run dev
```

## 7. Verifikasi bahwa semuanya benar

```powershell
# 1. Proses hidup
Invoke-RestMethod http://localhost:5000/health

# 2. Siap melayani (DB + konfigurasi + penyimpanan)
Invoke-RestMethod http://localhost:5000/ready

# 3. Ada data
Invoke-RestMethod http://localhost:5000/api/v1/commissariats

# 4. Web merender
Invoke-WebRequest http://localhost:3000 -UseBasicParsing | Select-Object StatusCode
```

`/health` yang 200 hanya berarti prosesnya hidup. **`/ready` adalah pemeriksaan yang sesungguhnya** — ia memeriksa koneksi database, konfigurasi runtime, kemampuan menulis ke kedua root penyimpanan, dan kelengkapan konfigurasi pengiriman kredensial.

## Login CMS

Login memverifikasi hash bcrypt di tabel `user`, **bukan** nilai di `.env`. Mengubah `DEV_ADMIN_PASSWORD` tidak mengubah password yang berlaku.

Bila password akun dev tidak diketahui:

```powershell
# mode kering — tidak menulis apa pun
npm run reset:dev-admin --workspace=apps/api

# terapkan: tulis hash baru + cabut sesi lama
npm run reset:dev-admin --workspace=apps/api -- --apply
```

Skrip ini hanya menyentuh akun pengembangan bawaan dump (`admin-dev`, `sekdiv-dev`, `sekdiv-its`, `sekretaris-dev`, `disabled-dev`), menolak `NODE_ENV=staging|production`, dan tidak pernah mencetak password.

## Bila sesuatu gagal

| Gejala | Penyebab paling sering | Perbaikan |
|---|---|---|
| `@prisma/client did not initialize` | Client belum digenerate setelah `npm install` | `npx prisma generate`, lalu restart `npm run dev` (`rs` pada nodemon) |
| API naik tapi `/ready` 503 | Database belum dibuat, `DATABASE_URL` salah, atau root penyimpanan tidak dapat ditulis | Periksa `DATABASE_URL`; pastikan `apps/api/public/uploads` dan `apps/api/private/uploads` dapat ditulis |
| Halaman web kosong / data aneh | API mati, dan web memakai fallback mock | Periksa `/ready`. Beberapa halaman publik sengaja punya fallback yang menyamarkan API mati |
| `ts-node` error soal tipe Prisma | Client tertinggal dari skema | `$env:TS_NODE_TRANSPILE_ONLY='1'` sebelum menjalankan skrip |
| Port 5000/3000 sudah dipakai | Proses lain | Hentikan proses lama atau ubah `PORT` (API) / `next dev -p` (web) |
| EACCES saat `npm install` | PowerShell bukan admin / kebijakan eksekusi | Gunakan PowerShell biasa, bukan sebagai administrator |

## Yang perlu diketahui sebelum menyentuh data

- **Direktori `public/`, `private/`, dan `data/` di root repo adalah sisa**, bukan root unggahan. Root yang hidup ada di dalam `apps/api`. Jangan menaruh berkas di sana.
- **`e2e-public/` dan `e2e-private/` di root berisi artefak runtime**, bukan kode uji. Keduanya gitignored.
- **`apps/api/dist/` adalah hasil build.** Jangan diedit.

Lanjut ke [02 — Alur kerja harian](02-alur-kerja-harian.md).
