---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Perilaku yang berbeda dari dugaan wajar, dikumpulkan agar tidak ditemukan lewat kegagalan produksi
prasyarat: 01-setup-cold-start.md
---

# 06 — Jebakan

Hal-hal yang berperilaku berbeda dari yang tampak wajar. Setiap butir di sini pernah menimbulkan kebingungan atau insiden; tidak ada yang bersifat hipotetis.

Ditulis sebagai "gejala → sebab → tindakan", bukan sebagai ringkasan arsitektur. Penjelasan lengkapnya ada di dokumen yang ditautkan.

## Autentikasi

### `JWT_SECRET` wajib, tetapi tidak dipakai

**Gejala.** Anda mencari kode yang menandatangani token, tidak menemukan apa pun, dan mulai curiga ada jalur lain.

**Sebab.** Sesi CMS adalah token acak 32 byte yang disimpan sebagai `sha256` di tabel `CmsSession`. Tidak ada satu pun panggilan `jwt.sign`/`jwt.verify` di `apps/api/src`. `JWT_SECRET` hanya divalidasi panjangnya demi kompatibilitas konfigurasi.

**Tindakan.** Jangan merancang keamanan sesi dengan asumsi JWT. Baca [06 — Autentikasi](../architecture/06-autentikasi-otorisasi.md).

### 403 punya lima penyebab berbeda

**Gejala.** Operator melaporkan "tidak punya akses" pada beberapa halaman, tetapi tidak pada yang lain.

**Sebab.** Lima gerbang berbeda semuanya mengembalikan 403 dengan pesan mirip: guard mutasi, status password, peran, kepemilikan resource, dan scope.

**Tindakan.** Periksa berurutan dari atas. 401 selalu berarti sesi. Bila ragu antara "tidak berhak" dan "periode tertutup", ingat bahwa periode tertutup adalah **409**, bukan 403.

### Akun yang periodenya ditutup masih bisa menulis Berita

**Gejala.** Periode sudah ditutup, tetapi sekretaris masih dapat membuat berita.

**Sebab.** Ini disengaja. `domain/news-lifecycle.ts` menyatakan Berita tidak boleh ikut terkunci penutupan periode — penutupan tidak boleh diam-diam mematikan akun.

**Tindakan.** Jangan "memperbaiki" ini dengan menambahkan gerbang periode ke modul Berita.

### Login gagal setelah mengubah `DEV_ADMIN_PASSWORD`

**Gejala.** Anda mengganti variabel env, tetapi password lama masih berlaku.

**Sebab.** Login memverifikasi hash bcrypt di tabel `user`, bukan nilai env.

**Tindakan.** `npm run reset:dev-admin --workspace=apps/api -- --apply`.

## Data dan skema

### `db push` vs `migrate deploy`

**Gejala.** Skema lokal cocok, tetapi staging menolak start atau `check:migration-mode` gagal.

**Sebab.** Migrasi adalah sumber kebenaran skema. `USE_DB_PUSH=true` ditolak di luar `development`/`test`.

**Tindakan.** `migrate deploy` untuk database apa pun yang akan dipromosikan; `db push` hanya untuk database lokal sekali-pakai.

### Satu model gagal pada setiap query

**Gejala.** Semua query ke satu model error, model lain baik-baik saja.

**Sebab.** Model itu tidak punya `@@map`, sehingga Prisma mencari nama tabel hasil lowercase nama model, sementara migrasi membuat nama snake_case. Ini pernah terjadi pada `MembershipImportMapping` dan komentarnya masih ada di skema.

**Tindakan.** Saat menambah model, tentukan `@@map` sejak awal.

### Penanda usang yang salah

**Gejala.** Batch impor yang sehat ditandai usang; penyuntingan draf membuat pratinjau dianggap basi.

**Sebab.** `updatedAt` naik pada setiap simpan draf. Yang benar adalah `contentVersion` dan `baselineContentVersion`.

**Tindakan.** Jangan memakai `updatedAt` untuk staleness.

### Menghapus komisariat gagal

**Gejala.** `DELETE` pada komisariat atau periode ditolak database.

**Sebab.** Hampir semua relasi memakai `onDelete: Restrict` — histori organisasi tidak boleh hilang karena satu perintah hapus.

**Tindakan.** Ini perilaku yang benar. Arsipkan atau tutup, jangan hapus.

## Berkas dan media

### Berkas tidak ditemukan padahal unggahan berhasil

**Gejala.** Unggahan sukses, metadata tersimpan, tetapi berkasnya tidak ada.

**Sebab.** `PUBLIC_STORAGE_ROOT` dan `PRIVATE_STORAGE_ROOT` default-nya relatif terhadap `process.cwd()`. Menjalankan proses dari direktori berbeda memindahkan root secara diam-diam — tanpa error.

**Tindakan.** Jalankan dari direktori yang konsisten, atau isi kedua variabel secara eksplisit. Di produksi keduanya sudah eksplisit (`/data/public`, `/data/private`).

### `/uploads/proker/*` dilayani web, bukan API

**Gejala.** Anda menambahkan koleksi media baru di bawah `/uploads/` dan mendapat 404.

**Sebab.** Caddy mengarahkan `/uploads/proker/*` ke `web:3000` karena galeri proker lama tersimpan di dalam image web. Aturan itu diperiksa sebelum `/uploads/*` yang menuju API.

**Tindakan.** Koleksi media baru masuk ke root API. Bila perlu aturan Caddy baru, letakkan sebelum aturan proker dan uji urutannya.

### Berkas yatim menumpuk di penyimpanan publik

**Gejala.** Berkas tanpa rujukan baris database.

**Sebab.** Promosi media berjalan di dalam transaksi, tetapi rollback database tidak mengembalikan berkas. Bila pembersihan di luar transaksi terlewat, berkas tetap ada.

**Tindakan.** Jalur penerbitan sudah menangani ini; jangan menyalin pola transaksi itu ke tempat lain tanpa mekanisme pembersihannya.

### Gambar 404 setelah deploy

**Gejala.** Situs naik, halaman tampil, tetapi semua gambar hilang.

**Sebab.** Media tidak ikut ke dalam image. Volume `api_public` dan `api_private` harus dipindahkan terpisah; bila tidak, `/ready` juga gagal.

**Tindakan.** Lihat runbook deployment. `/ready` 503 dengan situs yang tampak hidup adalah gejala khasnya.

## Routing dan permintaan

### 404 untuk path yang jelas ada

**Gejala.** `/api/commissariats/stats` mengembalikan "komisariat tidak ditemukan".

**Sebab.** Rute statis didaftarkan setelah parameter dinamis, sehingga tertelan. Express mencocokkan berurutan.

**Tindakan.** Pindahkan rute statis ke atas. Berlaku juga saat menambah rute baru ke berkas yang sudah punya `:id`/`:slug`.

### Semua orang terkunci dari login

**Gejala.** Beberapa pengunjung berbeda mendapat 429 bersamaan.

**Sebab.** Di belakang Cloudflare Tunnel, `req.ip` adalah IP `cloudflared` untuk semua pengunjung, sehingga satu ember rate limit dipakai bersama. Pernah terjadi pada rehearsal 1 November 2026.

**Tindakan.** Pembatas memakai `CF-Connecting-IP` yang sudah divalidasi. Jangan mengubahnya kembali ke `req.ip`.

### CMS terus memuat lalu gagal

**Gejala.** Halaman admin tidak pernah selesai memuat.

**Sebab.** Server component Next.js meneruskan cookie ke API; bila API tidak siap, tidak ada yang menjawab.

**Tindakan.** Periksa `/ready`, bukan `/health`. `/health` 200 hanya berarti prosesnya hidup.

## Frontend

### Data terlihat aneh padahal tidak ada bug tampilan

**Gejala.** Angka atau daftar tidak sesuai, tetapi komponennya benar.

**Sebab.** Beberapa halaman publik punya fallback ke data mock ketika API gagal. Fallback menyamarkan API yang mati sebagai masalah tampilan.

**Tindakan.** Pastikan API hidup sebelum menyimpulkan ada bug UI.

### Mengubah `NEXT_PUBLIC_API_URL` tidak berefek

**Gejala.** Nilai baru diabaikan setelah restart.

**Sebab.** Variabel `NEXT_PUBLIC_*` di-*bake* saat build, bukan dibaca saat runtime.

**Tindakan.** Build ulang. Di Docker, domain masuk sebagai build arg — mengganti domain berarti membangun ulang image web.

### Halaman admin terbuka tanpa sesi

**Gejala.** Anda mengira ada `middleware.ts` yang melindungi `/admin`, lalu tidak menemukannya.

**Sebab.** Tidak ada `middleware.ts`. Perlindungan ada di `app/admin/(protected)/layout.tsx` + `lib/cms-guard.ts`, dan web **tidak pernah** memutuskan autentikasi sendiri — ia meneruskan cookie ke API.

**Tindakan.** Jangan menambahkan pemeriksaan sesi di sisi web. Itu menciptakan sumber kebenaran kedua.

## Kode dan build

### Perubahan di `packages/types` tidak terlihat

**Gejala.** Tipe baru tidak dikenali API, atau perubahan tidak berefek.

**Sebab.** Paket dikompilasi ke `dist/`; API mengimpor hasil kompilasi.

**Tindakan.** `npm run build --workspace=@repo/types` sebelum membangun/menjalankan API.

### Mengedit `apps/api/dist/` tidak mengubah apa pun

**Gejala.** Anda memperbaiki berkas hasil build, tetapi perilaku tetap sama.

**Sebab.** `dist/` adalah keluaran `tsc` dari `src/`. Ia ditimpa setiap build.

**Tindakan.** Sunting `src/`.

### Direktori di root yang bukan milik aplikasi

| Path | Kenyataan |
|---|---|
| `apps/api/dist/` | Hasil build |
| `e2e-public/`, `e2e-private/` | Artefak berkas dari eksekusi e2e, bukan kode uji |
| `public/`, `private/`, `data/` (root) | Sisa root unggahan; root hidup ada di `apps/api` |
| `graphify-out/`, `.archify/`, `.kilo/` | Workspace perkakas lokal, tidak di-track git |
| `tests/visual/` | Sekumpulan tangkapan layar, tanpa harness asersi |

## Dokumentasi

### Tautan mati di dokumen lama

**Gejala.** Tautan ke `apps/web/app/program/page.tsx` gagal — halaman itu sudah dihapus.

**Sebab.** Sebagian dokumen audit dan laporan historis menunjuk path yang sudah tidak ada. Dokumen tersebut **sengaja tidak diperbarui** (lihat [`../archive/README.md`](../archive/README.md)), sementara sebagian lain masih aktif.

**Tindakan.** Periksa tanggal verifikasi di frontmatter. Dokumen dengan `status: beku` adalah jejak audit, bukan panduan.

### Dua konvensi path tautan

**Gejala.** Pemeriksa tautan melaporkan banyak tautan rusak padahal berkasnya ada.

**Sebab.** Sebagian dokumen menulis path relatif terhadap berkasnya, sebagian lagi relatif terhadap akar repo. Keduanya sah di repo ini.

**Tindakan.** Pemeriksa tautan harus mencoba kedua basis sebelum menyimpulkan tautan mati.

Lanjut ke [02 — Alur kerja harian](02-alur-kerja-harian.md) untuk perintah sehari-hari, atau [`../reference/08-konvensi-kode.md`](../reference/08-konvensi-kode.md) untuk aturan kode.
