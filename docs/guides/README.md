---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Indeks folder panduan
prasyarat: Tidak ada
---

# Panduan

Satu panduan menjawab **satu tujuan**: "bagaimana cara saya melakukan X". Berbeda dari arsitektur (menjelaskan bagaimana sistem disusun) dan referensi (mendaftar apa yang tersedia).

## Aturan isi

- Judul panduan adalah tujuan, bukan topik: "Menjalankan test integrasi", bukan "Tentang testing".
- Setiap panduan dapat diikuti dari awal sampai akhir tanpa membaca dokumen lain, kecuali prasyarat yang disebut di frontmatter.
- Perintah harus dapat disalin apa adanya, termasuk direktori kerjanya.
- Jebakan ditulis **di tempat jebakan itu terjadi**, bukan dikumpulkan di akhir. Pembaca menemukan masalahnya di tengah langkah, dan di situlah peringatannya harus ada.

## Daftar

| # | Dokumen | Tujuan |
|---|---|---|
| 01 | [Setup cold start](01-setup-cold-start.md) | Dari repo baru di-clone sampai API dan web berjalan |
| 02 | [Alur kerja harian](02-alur-kerja-harian.md) | Perintah yang dipakai berulang: dev, build, lint, test, seed |
| 03 | [Menambah endpoint](03-menambah-endpoint.md) | Dari route sampai uji, termasuk gerbang yang wajib dipasang |
| 05 | [Menjalankan test](05-menjalankan-test.md) | Lima lapisan uji, apa yang dibuktikan masing-masing, dan cara memilih |
| 06 | [Jebakan](06-jebakan.md) | Perilaku yang berbeda dari dugaan wajar |

## Belum ditulis

Satu panduan masih dirujuk sebagai rencana dan belum ada isinya. Nomornya sengaja dilewati agar tidak menggeser dokumen yang sudah ditautkan.

| # | Dokumen | Tujuan |
|---|---|---|
| 04 | Menambah halaman | Menambahkan halaman publik atau halaman CMS baru |

Untuk sementara, struktur halaman web dijelaskan di [`../architecture/03-peta-modul.md`](../architecture/03-peta-modul.md) bagian web.

## Dokumen terkait

- [`../reference/08-konvensi-kode.md`](../reference/08-konvensi-kode.md) — aturan kode yang ditegakkan
- [`../../README.md`](../../README.md) — ringkasan proyek dan quick start
- [`../../AGENTS.md`](../../AGENTS.md) — instruksi untuk agen coding
