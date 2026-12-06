# CMS Profil per periode

## Cakupan

Menu **Konten → Profil** pada `/admin/profil` hanya untuk Admin Global. Seluruh teks dan foto mengikuti periode yang dipilih, termasuk visi/misi. Struktur desain, warna, animasi, komposisi 4–6 foto kegiatan (slot 1–4 wajib, slot 5–6 opsional) dan sepuluh slot kolase cerita tetap.

Admin dapat mengelola daftar misi, kegiatan, paragraf cerita, dan foto selain poster struktur organisasi. Poster struktur tersimpan 2025/2026 tetap tampil di halaman publik, tetapi tidak lagi dikelola melalui CMS. Periode baru tanpa poster struktur tidak menampilkan bagian tersebut.

## Alur editor

1. Pilih periode. Periode baru tidak menyalin cerita, visi/misi, atau foto periode lama.
2. Isi teks dan unggah foto pada slot yang sesuai. Unggahan hanya masuk ke draft editor, belum mengganti Profil publik.
3. Periksa pratinjau langsung di panel kanan; komponen isi Profil sama dengan renderer publik (geser horizontal bila perlu).
4. Klik **Simpan** setelah seluruh konten wajib lengkap. Simpan langsung menerbitkan perubahan; tidak ada tombol Terbitkan terpisah.
5. Jika membatalkan perubahan, muat ulang konten tersimpan. Foto staging yang belum dipakai tidak menjadi konten publik.

Pada desktop, cerita yang panjang tetap dapat dibaca melalui area teks yang dapat digulir dengan keyboard; foto kolase tidak bergeser atau tertutup teks. Cerita pendek 2025/2026 tetap memakai komposisi awal.

Perubahan belum tersimpan dapat hilang ketika meninggalkan editor. Foto staging menggunakan URL aset yang dapat dimuat untuk pratinjau; hanya referensi dalam konten tersimpan yang tampil di Profil publik.

## Periode publik

- `/profil` memilih periode terbaru yang memiliki konten Profil tersimpan.
- `/profil/2025-2026` hanya memuat konten 2025/2026.
- `GET /api/v1/profile` mengembalikan `periods`, `availablePeriods` (urut menurun), dan `latestPeriod`; halaman publik maupun editor membacanya tanpa cache (`no-store`) agar hasil **Simpan** langsung terlihat.
- Periode dikenal tanpa konten tetap menampilkan halaman belum tersedia dengan akses ke periode sebelumnya. Desain halaman tersebut dipertahankan.
- Periode tidak dikenal tidak valid. Kegagalan API tidak diisi dengan cerita/foto dari periode lain.
- Ketersediaan konten Profil independen dari ketersediaan awardee atau data komisariat.

## Data awal dan media

Seed konten 2025/2026 merupakan salinan terkurasi tampilan sebelum integrasi. Seed harus aditif/idempoten: tidak menimpa Profil yang sudah ada, tidak mengimpor ulang Program Kerja, dan tidak menghapus foto asal. Seluruh foto dipindahkan sebagai salinan ke penyimpanan mandiri `/uploads/profil/` pada API agar pergantian data proker tidak merusak Profil.

Migrasi aditif modul ini: [SQL migrasi Profil](../apps/api/prisma/migrations/20261013190000_profile_content/migration.sql). Tinjau dan terapkan sesuai alur migrasi lingkungan tujuan, lalu hasilkan Prisma client. Database lokal yang digunakan saat implementasi sudah dimigrasikan dan konten 2025/2026 sudah di-seed.

**Simpan tidak menghapus aset.** Aset `STAGED`/`LIVE` yang tidak lagi direferensikan konten tersimpan (termasuk aset milik periode lain) tetap ada; pembersihannya adalah alur terpisah yang sadar-referensi, bukan efek samping Simpan. Seed mencari berkas sumber relatif terhadap root repo, sehingga hasilnya sama walau dijalankan dari direktori mana pun.

Sesudah schema Profil ditambahkan dan Prisma client dihasilkan:

```powershell
npm run seed:profile --workspace=apps/api -- --dry-run
npm run seed:profile --workspace=apps/api
```

Jangan menjalankan `prisma db push --accept-data-loss`, reset database, atau impor proker untuk mengaktifkan modul ini. Tinjau SQL migrasi aditif dan ambil backup sebelum menerapkannya pada database berisi data; ikuti guard migrasi repository untuk staging/produksi.

## Verifikasi

- API `/health` sehat; profil 2025/2026 memiliki konten dan seluruh media dapat dimuat.
- Profil 2026/2027 kosong sampai konten pertama yang lengkap disimpan.
- Tulisan dan unggahan ditolak untuk pengunjung anonim serta role selain Admin Global.
- Unggahan tidak mengubah GET konten sebelum Simpan.
- Simpan menolak foto milik periode lain dan konten tidak lengkap.
- Pratinjau dan publik menggunakan renderer yang sama; verifikasi desktop/mobile dan interaksi editor.

Latar keputusan: [ADR 0020](adr/0020-konten-profil-cms-per-periode.md).
