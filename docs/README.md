---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Indeks seluruh dokumentasi teknis repo WebsiteGenBIJatim
prasyarat: Tidak ada
---

# Dokumentasi Teknis GenBI Jatim

Pintu masuk seluruh dokumentasi rekayasa platform GenBI Jatim. Baca halaman ini dulu, lalu ikuti jalur baca sesuai peran Anda.

## Prinsip yang dipakai

Dokumentasi ini mengikuti satu aturan keras: **setiap fakta punya tepat satu dokumen pemilik**. Dokumen lain menautkan ke pemiliknya, tidak menyalin isinya. Kalau Anda menemukan dua tempat menjelaskan hal yang sama, itu bug dokumentasi — perbaiki dengan menautkan, bukan dengan menyelaraskan dua salinan.

Turunan praktisnya:

| Jenis isi | Pemilik |
|---|---|
| Glosarium domain, istilah yang dipakai/dihindari | `CONTEXT.md` di root repo |
| Alasan di balik keputusan arsitektur | `docs/adr/` |
| Struktur sistem, batas modul, alur runtime | `docs/architecture/` |
| Kontrak API, konfigurasi, konvensi kode | `docs/reference/` |
| Langkah kerja (setup, alur harian, resep) | `docs/guides/` |
| Prosedur produksi dan pemulihan | `docs/operations/` |
| Serah-terima proyek, akses server, utang teknis | [`HANDOFF.md`](HANDOFF.md) |
| Instruksi untuk agen AI | `AGENTS.md` di root repo |
| Ringkasan proyek dan quick start | `README.md` di root repo |

## Peta dokumentasi

### Arsitektur — `docs/architecture/`

Menjelaskan **bagaimana sistem disusun**, bukan bagaimana mengubahnya.

| # | Dokumen | Isi |
|---|---|---|
| 01 | [Konteks sistem](architecture/01-konteks-sistem.md) | Aktor, sistem eksternal, dan batas platform |
| 02 | [Container](architecture/02-container.md) | Proses runtime, topologi deployment, jalur permintaan |
| 03 | [Peta modul](architecture/03-peta-modul.md) | Tanggung jawab setiap direktori dan lapisan |
| 04 | [Alur runtime](architecture/04-alur-runtime.md) | Urutan permintaan pada alur yang menentukan |
| 05 | [Model data](architecture/05-model-data.md) | 36 model, relasi, aturan integritas |
| 06 | [Autentikasi & otorisasi](architecture/06-autentikasi-otorisasi.md) | Sesi, peran, scope, lima gerbang penolakan |
| 07 | [Alur bisnis inti](architecture/07-alur-bisnis.md) | Publikasi, revisi, impor, penutupan periode, kredensial |

### Referensi — `docs/reference/`

Menjelaskan **apa yang tersedia dan apa aturannya**. Ditulis sebagai tabel dan daftar, bukan narasi.

| Dokumen | Isi |
|---|---|
| [Peta API](reference/01-peta-api.md) | 140 endpoint, prefix mount, peran, urutan pencocokan |
| [Konfigurasi](reference/06-konfigurasi.md) | Seluruh environment variable dan dampaknya |
| [Kode error](reference/07-kode-error.md) | Kode mesin, status HTTP, pemetaan Prisma |
| [Konvensi kode](reference/08-konvensi-kode.md) | Penamaan, struktur, aturan impor, aturan dari bug nyata |

### Panduan — `docs/guides/`

Menjawab **bagaimana mencapai suatu tujuan**. Satu panduan = satu tujuan.

| Dokumen | Isi |
|---|---|
| [Setup cold start](guides/01-setup-cold-start.md) | Dari clone sampai API dan web berjalan |
| [Alur kerja harian](guides/02-alur-kerja-harian.md) | Dev, build, lint, test, seed |
| [Menambah endpoint](guides/03-menambah-endpoint.md) | Route sampai uji, termasuk gerbang wajib |
| [Jebakan](guides/06-jebakan.md) | Perilaku yang berbeda dari dugaan wajar |

### Operasi — `docs/operations/`

Prosedur yang dijalankan pada sistem hidup. Berbahaya bila salah urutan.

| Dokumen | Isi |
|---|---|
| [Deployment](operations/01-deployment.md) | Rilis, urutan start, media, rollback |
| [Backup & restore](operations/02-backup-restore.md) | Drill pemulihan dan restore produksi |
| [Migrasi & approval](operations/03-migrasi-dan-gerbang-approval.md) | Nilai approval literal, plan hash, urutan |
| [Observability](operations/04-observability.md) | Health vs readiness, log, bukti rilis |
| [Keamanan](operations/05-keamanan.md) | Model ancaman dan batasnya |

### Dokumentasi yang sudah ada sebelumnya

| Folder | Isi | Status |
|---|---|---|
| [`adr/`](adr/) | 21 Architecture Decision Record — alasan keputusan yang sudah diambil | Aktif, otoritatif |
| [`specs/`](specs/) | Spesifikasi fitur sebelum implementasi | Historis |
| [`plans/`](plans/) | Rencana kerja per fitur | Historis |
| [`reports/`](reports/) | Laporan audit | Historis |
| [`optimization/`](optimization/) | Audit performa, keamanan, database, dan bukti terukurnya | Aktif untuk angka acuan |
| [`agents/`](agents/) | Aturan kerja agen AI: issue tracker, triage, domain docs | Aktif |
| [`archive/`](archive/) | Artefak sekali-pakai yang disimpan demi jejak audit | Beku, tidak diperbarui |

### Dokumen tingkat akar

| File | Pemilik isi |
|---|---|
| [`../README.md`](../README.md) | Ringkasan proyek, tech stack, quick start |
| [`../CONTEXT.md`](../CONTEXT.md) | Glosarium domain — istilah resmi dan yang dihindari |
| [`../AGENTS.md`](../AGENTS.md) | Instruksi operasional untuk agen coding |
| [`production-deployment.md`](production-deployment.md) | Runbook deployment produksi |
| [`program-kerja-dengan-dokumentasi.md`](program-kerja-dengan-dokumentasi.md) | Panduan data Program Kerja + dokumentasi foto |

## Jalur baca per peran

**Engineer baru, hari pertama**
`../README.md` (quick start) → [Konteks sistem](architecture/01-konteks-sistem.md) → [Container](architecture/02-container.md) → `../CONTEXT.md` (glosarium) → [Peta modul](architecture/03-peta-modul.md)

**Engineer yang akan mengubah fitur**
[Peta modul](architecture/03-peta-modul.md) → [Alur runtime](architecture/04-alur-runtime.md) → ADR yang menyentuh area tersebut (`adr/`) → dokumen referensi domain terkait

**Operator yang men-deploy atau memulihkan**
[Container](architecture/02-container.md) → `production-deployment.md` → dokumen operasi tahap 4

**Agen AI**
`../AGENTS.md` → [Peta modul](architecture/03-peta-modul.md) → `../CONTEXT.md`. Baca ADR sebelum menyimpulkan "ini seharusnya begini".

## Konvensi penulisan

1. **Bahasa**: Indonesia dengan istilah teknis Inggris dipertahankan apa adanya (`endpoint`, `deployment`, `migration`). Jangan menerjemahkan nama konsep yang sudah punya istilah mapan.
2. **Nama file**: berawalan nomor urut dua digit di dalam folder yang punya urutan baca (`01-`, `02-`). ADR memakai empat digit (`0001-`) karena itu konvensi yang sudah berjalan.
3. **Header wajib**: setiap dokumen di `architecture/`, `reference/`, `guides/`, dan `operations/` diawali frontmatter berikut.

   ```yaml
   ---
   status: aktif
   terakhir-diverifikasi: YYYY-MM-DD
   lingkup: satu kalimat tentang apa yang dicakup dan tidak dicakup
   prasyarat: dokumen yang sebaiknya dibaca lebih dulu
   ---
   ```

   `status` bernilai `aktif`, `draf`, atau `usang`. Dokumen berstatus `usang` tetap disimpan bila masih dirujuk, tetapi wajib menyebut penggantinya di badan dokumen.
4. **Diagram**: Mermaid ditulis inline di dalam blok berkode, bukan sebagai berkas gambar. Alasan: ikut ter-review dalam diff dan dirender langsung oleh GitHub.
5. **Verifikasi**: klaim tentang path, nama endpoint, variabel environment, atau perintah harus sudah diperiksa ke kode saat dokumen ditulis, dan tanggal pemeriksaannya dicatat di frontmatter.

## Menjaga dokumentasi tetap benar

Dokumen yang tidak diperbarui akan berbohong dalam hitungan bulan. Aturan yang berlaku:

- Perubahan yang mengubah struktur, alur, atau kontrak **wajib** memperbarui dokumen pemiliknya pada perubahan yang sama, bukan pada perubahan berikutnya.
- Setiap kali sebuah dokumen diperiksa ulang dan masih benar, perbarui `terakhir-diverifikasi`. Tanggal itu adalah satu-satunya sinyal kesegaran yang dimiliki pembaca.
- Keputusan baru yang punya alternatif nyata dicatat sebagai ADR di `docs/adr/`, bukan diselipkan ke dokumen arsitektur. Dokumen arsitektur menjelaskan keadaan sekarang; ADR menjelaskan mengapa keadaan itu dipilih.
- Jika dokumen bertentangan dengan kode, **kode yang menang** sampai ada yang sengaja memutuskan sebaliknya. Perbaiki dokumen, lalu — bila kontradiksinya menunjukkan keputusan yang belum tercatat — tulis ADR-nya.
