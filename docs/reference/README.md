---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Indeks folder referensi
prasyarat: Tidak ada
---

# Referensi

Dokumen referensi menjelaskan **apa yang tersedia dan apa aturannya**. Bentuknya tabel, daftar, dan daftar nilai yang sah — bukan narasi. Pembaca datang ke sini untuk memeriksa satu hal spesifik, bukan untuk belajar dari awal.

## Aturan isi

- Setiap entri harus dapat diverifikasi ke kode: nama endpoint, nama environment variable, kode error, nama field.
- Referensi mendaftar, arsitektur menjelaskan. Bila sebuah entri butuh penjelasan panjang, penjelasannya ada di dokumen arsitektur dan referensi menautkannya.
- Referensi tidak boleh memuat langkah. Langkah adalah panduan.

## Daftar

| # | Dokumen | Cakupan |
|---|---|---|
| 01 | [Peta API](01-peta-api.md) | Seluruh 140 endpoint, prefix mount, peran, dan urutan pencocokan yang mengikat |
| 06 | [Konfigurasi](06-konfigurasi.md) | Seluruh environment variable, wajib/opsional, tempat validasi, dampak bila salah |
| 07 | [Kode error](07-kode-error.md) | Kode mesin, status HTTP, envelope, dan pemetaan error Prisma |
| 08 | [Konvensi kode](08-konvensi-kode.md) | Penamaan, struktur berkas, aturan impor, dan aturan yang lahir dari bug nyata |

## Belum ditulis

Kontrak detail body/validasi per domain belum dipisah ke dokumen sendiri. Nomornya disiapkan agar tidak menggeser tautan yang sudah ada:

| # | Dokumen | Cakupan |
|---|---|---|
| 02 | API publik | Body, query, dan bentuk response endpoint publik |
| 03 | API CMS | Kontrak endpoint CMS: akun, auth, overview |
| 04 | API program & membership | Kontrak program kerja, revisi, media, membership, impor |
| 05 | API berita & konten | Kontrak berita, beranda, FAQ, profil |

Untuk sementara, nama path dan perannya ada di [`01-peta-api.md`](01-peta-api.md); bentuk request dan response dibaca langsung dari controller di `apps/api/src/controllers/`.

## Dokumen terkait

- [`../architecture/06-autentikasi-otorisasi.md`](../architecture/06-autentikasi-otorisasi.md) — aturan di balik status 401/403/409
- [`../architecture/05-model-data.md`](../architecture/05-model-data.md) — model dan enum yang dirujuk kontrak
