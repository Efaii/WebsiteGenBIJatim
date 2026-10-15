# Runbook operator — kepengurusan lintas periode tanpa coding

Panduan ini untuk **operator** (Admin Global dan Sekretaris umum), bukan untuk pengembang. Isinya langkah yang harus dijalankan manusia saat mengganti periode kepengurusan, beserta hal yang harus diperiksa sebelum dan sesudahnya.

> **Status dokumen.** Seluruh migrasi dan skrip di bawah sudah diuji pada **kloning** database operasional (`genbi_jatim_verify`) dan menambah kolom/tabel tanpa kehilangan satu baris pun. Migrasi **belum** diterapkan ke database produksi — itu keputusan operator, dan langkahnya ada di §2.

---

## 1. Ringkasan: apa yang sekarang bisa dilakukan tanpa coding

| Kebutuhan | Siapa yang melakukannya | Di mana di CMS |
|---|---|---|
| Membuat Periode baru (mis. 2026/2027) | Admin Global | Data & Periode |
| Menyalin Divisi dari periode lama, atau menyusun dari nol | Sekretaris umum | Kepengurusan |
| Mengajukan akun Sekretaris divisi | Sekretaris umum | Kepengurusan |
| Menyetujui/menolak pengajuan akun | Admin Global | Persetujuan Akun Divisi |
| Menyerahkan kata sandi sementara | Sekretaris umum pengaju | Kepengurusan (dialog sekali-tampil) |
| Meminta reset kredensial | Sekretaris umum | Kepengurusan (panel reset) |
| Menyetujui reset | Admin Global | Sistem → Antrean Reset |
| Mengisi Awardee secara manual | Sekretaris umum | Awardee |
| Mengimpor Awardee dari Excel dengan pemetaan Divisi | Sekretaris umum | Awardee → Impor |
| Menulis/mengubah Program Kerja + galeri + dokumen | Sekretaris divisi | Program Kerja |
| Mengajukan revisi Program Kerja yang sudah terbit | Sekretaris divisi | Program Kerja → Revisi |
| Menyetujui/menolak usulan dan revisi | Admin Global | Persetujuan |
| Menulis Berita (tidak terikat periode) | Sekretaris umum/divisi | Berita |
| Mengoreksi data periode tertutup dengan alasan | Admin Global | Koreksi |
| Menutup Periode | Admin Global | Data & Periode |

---

## 2. Menerapkan migrasi ke database produksi

Ada **22 migrasi**; 14 sudah ada di database produksi dan **8 di antaranya baru** dari pekerjaan ini. Kedelapannya aditif.

**Sebelum:**

1. Cadangkan database: `mysqldump` ke berkas, dan simpan di luar repo.
2. Pastikan tidak ada proses API/web yang sedang menulis. Hentikan API.
3. Catat jumlah baris tabel utama sebagai pembanding (periode, divisi, membership, program kerja, akun).

**Terapkan:**

```powershell
cd apps/api
$env:DATABASE_URL = "<url database produksi>"
npx prisma migrate deploy
```

**Sesudah — wajib diperiksa:**

1. Semua 22 migrasi berstatus selesai:
   ```sql
   SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL;  -- harus 22
   ```
2. Jumlah baris tabel utama **tidak berubah** dibanding catatan langkah 3.
3. `Period.lifecycleStatus` seluruh periode lama masih `OPEN` — penutupan periode **tidak** dilakukan otomatis.
4. Aplikasi menyala dan `/ready` melaporkan siap.

> Jika satu migrasi gagal, **jangan** menjalankan `migrate resolve` tanpa membaca pesannya. Prisma menolak melanjutkan sampai keadaan itu diselesaikan, dan pesannya menyebut migrasi serta galat database yang sebenarnya.

---

## 3. Mengisi kolom baru pada data lama (backfill)

Tiga skrip mengisi kolom yang sengaja dibiarkan kosong oleh migrasi. **Semuanya laporan-dulu (dry-run) secara default** dan hanya menulis bila diberi `--apply`.

| Skrip | Mengisi | Aman diulang? |
|---|---|---|
| `src/scripts/backfill_division_name_keys.ts` | `Division.nameKey` (kunci nama resmi, huruf kecil) | Ya — baris yang sudah berkunci dilewati |
| `src/scripts/backfill_assignment_scope_keys.ts` | `CmsAssignment.activeScopeKey` | Ya — baris yang sudah benar dilewati |
| `src/scripts/backfill_program_media.ts` | cermin `foto1..foto6` untuk galeri kelolaan | Ya — program tanpa galeri tidak disentuh |

**Urutan yang benar:**

```powershell
cd apps/api
$env:DATABASE_URL = "<url database produksi>"

# 1. Periksa tabrakan lebih dulu. Skrip backfill MENOLAK jalan bila ada temuan blocker.
npx ts-node src/scripts/inventory_account_scope_collisions.ts

# 2. Baru isi kolomnya.
npx ts-node src/scripts/backfill_division_name_keys.ts --apply
npx ts-node src/scripts/backfill_assignment_scope_keys.ts --apply
```

**Yang diharapkan (terbukti pada kloning):** 60 baris Divisi terisi, 3 penugasan mendapat kunci scope, **0 tabrakan**, dan menjalankan ulang melaporkan "sudah lengkap / 0 akan diisi".

> **Jangan** menjalankan `src/scripts/import.ts`. Skrip itu **menghapus seluruh** Program Kerja lalu memuat ulang dari berkas Excel lama (148 baris vs 153 di database, puluhan tanggal masih contoh template). Skrip itu hanya untuk database kosong. Data hasil rekonsiliasi tidak boleh diimpor ulang.

---

## 4. Mengganti periode: urutan yang disarankan

1. **Admin Global** membuat Periode baru di **Data & Periode**.
2. **Sekretaris umum** menyiapkan Divisi di **Kepengurusan**: salin dari periode lama lalu sesuaikan, atau susun dari nol.
3. **Sekretaris umum** mengajukan akun untuk setiap Sekretaris divisi.
4. **Admin Global** menyetujui pengajuan di **Persetujuan Akun Divisi**. Persetujuan membuat akun + kata sandi sementara dalam satu langkah.
5. **Sekretaris umum** menyerahkan kata sandi lewat dialog **sekali-tampil** (salin atau unduh `.md`). Kata sandi hanya dapat ditampilkan pada sesi itu; setelah ditutup, minta reset bila hilang.
6. **Sekretaris divisi** masuk, diminta **wajib mengganti** kata sandi.
7. **Sekretaris umum/divisi** mengisi Awardee dan Program Kerja untuk periode baru.
8. Setelah periode baru berjalan dan data lama tidak lagi diubah, **Admin Global menutup periode lama**.

> Akun Admin Global **tetap sama** lintas periode — tidak dibuat ulang setiap tahun. Riwayat seluruh periode tetap dapat dibaca (hanya-baca) setelah ditutup.

---

## 5. Hal yang perlu diketahui tentang perilaku periode tertutup

- **Periode tertutup menghentikan tulisan** Awardee dan Program Kerja (termasuk galeri dan dokumen). Yang tetap berjalan: **membaca riwayat**, **Berita** (memang tidak terikat periode), **ganti kata sandi sendiri**, dan **reset kredensial langsung** oleh Admin.
- **Persetujuan pengajuan akun** pada periode tertutup ditolak. Pengajuannya **tidak hilang**: ia tetap menunggu, masih terlihat, dan Admin menyelesaikannya lewat tindakan beralasan. Setelah itu pengaju dapat mengajukan ulang pada periode terbuka.
- **Menutup periode tidak mengubah data apa pun.** Penutupan hanya mengubah status. Bila ada pekerjaan yang belum diputuskan (pengajuan akun, usulan Awardee, batch impor, permintaan reset), sistem **menolak menutup** dan menyebutkan apa yang masih menghalangi. Selesaikan atau batalkan dengan alasan lebih dulu.
- **Koreksi Admin** untuk data periode tertutup selalu wajib beralasan dan tercatat di audit. Koreksi tidak pernah membuka kembali periode, tidak menambah hak tulis sekretaris, dan tidak menerbitkan catatan yang belum pernah terbit.

---

## 6. Hal yang paling sering ditanyakan

**Kata sandi sekretaris hilang.** Jangan membuat akun kedua. Sekretaris umum meminta **reset** untuk akun yang sudah ada; Admin menyetujui; kata sandi baru ditampilkan sekali. Kata sandi lama langsung tidak berlaku.

**Impor Awardee melaporkan semua baris "Divisi tidak dikenal".** Berarti Divisi periode tujuan belum dibuat. Buat/salin Divisi lebih dulu di **Kepengurusan** — impor sekarang **menolak** berjalan bila daftar Divisi tujuan kosong, alih-alih menandai semua baris gagal.

**Nama Divisi di Excel berbeda dari nama resmi** (mis. "Medkom" vs "Media Komunikasi"). Impor menampilkan baris yang tidak dikenali dan meminta operator **memilih** Divisi tujuan. Pilihan itu tersimpan pada pratinjau tersebut; ia **tidak** otomatis menjadi alias tepercaya untuk impor berikutnya, dan tidak berlaku di Komisariat lain.

**Program Kerja sudah terbit tapi ada yang salah.** Jangan mengubah langsung. Ajukan **revisi**; versi lama tetap tayang sampai revisi disetujui, lalu perubahan (isi, galeri, cover, Proposal/LPJ) naik bersamaan.

**Galeri maksimal berapa gambar?** Enam, dan **cover termasuk** di dalamnya — bukan gambar ketujuh.

**Berita ikut terkunci saat periode ditutup?** Tidak. Berita sengaja tidak terikat periode.

---

## 7. Bila ada yang tidak berjalan

1. Periksa `/ready` pada API — ia melaporkan kesiapan konfigurasi, termasuk hal yang berkaitan dengan penyerahan kredensial.
2. Periksa **Data & Periode** untuk memastikan periode yang dituju memang `OPEN`.
3. Periksa **Kepengurusan** untuk memastikan Divisi periode tujuan sudah ada.
4. Untuk kegagalan impor, buka detail batch: setiap baris membawa nomor baris, nilai asli, target yang dipilih, dan kode masalahnya.
5. Perubahan apa pun yang gagal **tidak** meninggalkan data setengah jadi — keputusan, akun, kredensial, dan audit ditulis dalam satu transaksi.
