# Materi Presentasi — Angka & Cerita Pengerjaan Website GenBI Jatim

Sumber: repo `WebsiteGenBIJatim` pada commit `e68af55` (16 Oktober 2026).
Semua angka dihitung langsung dari kode, bukan estimasi.
Situs live: <https://genbijatim.codebyreno.my.id>

---

## 1. Skala — angka yang boleh disebut

| Dimensi | Angka |
|---|---|
| **Total kode aplikasi** (web + API) | **±99.800 baris** |
| Kode web (Next.js / React / CSS) | 42.766 baris — 226 berkas |
| Kode API (Express / Prisma / TypeScript) | 57.026 baris — 200 berkas |
| — kode produksi API | 37.795 baris (122 berkas) |
| — kode tes API | 19.231 baris (78 berkas) |
| Halaman aplikasi | **38** — 10 publik + 28 area CMS |
| Endpoint API | **142** pada 22 berkas route |
| Database | **37 model**, 22 enum, **22 migrasi** |
| Modul backend | 21 controller, 22 service, 24 modul domain, 8 middleware |
| Komponen antarmuka | 43 komponen React |
| Berkas tes | 78 berkas, 110 kasus uji |
| Keputusan arsitektur tertulis (ADR) | 20 dokumen |
| Skrip operasional | 50 (25 di root + 25 di API) |
| Commit | 180 commit, 21 Des 2025 – 16 Okt 2026 |
| Peran pengguna | 3 (Admin Global, Sekretaris Umum, Sekretaris Divisi) |
| Alur persetujuan | 3 jenis data (Program Kerja, Berita, Awardee) |

**Konten nyata yang sudah termuat:** 153 program kerja, 431 foto program kerja,
623 baris keanggotaan, 9 komisariat, 4 berita terbit, 5 FAQ, 4 testimoni.
**Media:** 661 berkas foto program kerja (±199 MB, sudah dikonversi WebP) + 112 aset API.

---

## 2. Cerita inti — ini pekerjaan lima orang

| Peran yang seharusnya ada | Yang nyatanya dikerjakan di proyek ini |
|---|---|
| Product manager / analis | Memetakan 9 komisariat, 3 peran berscope, 3 alur persetujuan, kepengurusan lintas periode, koreksi periode tertutup |
| Desainer UI/UX | 38 halaman, 43 komponen, palet GenBI + mode terang, 7 ADR khusus desain |
| Frontend | 42.766 baris Next.js 16 / React 19: 10 halaman publik + 28 halaman CMS |
| Backend | 57.026 baris Express + Prisma: 142 endpoint, 37 model, RBAC 3 peran, workflow persetujuan, impor Excel keanggotaan |
| QA | 78 berkas tes (110 kasus), smoke test runtime, uji tampilan desktop & ponsel |
| DevOps | Docker Compose (MySQL, API, Web, Caddy, Cloudflare Tunnel), 22 migrasi, backup + restore drill, CI |

Dikerjakan **satu orang**, sambil tetap lulus seluruh gerbang rilis.

---

## 3. Tiga hal tersulit — bahan cerita lisan

1. **Tiga peran dengan batas wewenang yang benar-benar ditegakkan di server.**
   Bukan sekadar menyembunyikan menu: setiap permintaan diperiksa berlapis
   (sesi → peran → scope komisariat/periode/divisi). URL yang ditebak tetap ditolak.
2. **Satu pola persetujuan untuk tiga jenis data.**
   Sekretaris hanya bisa mengajukan; Admin Global yang memutuskan dan menerbitkan.
   Penolakan wajib beralasan dan mengembalikan data ke penulisnya, bukan menghapusnya.
3. **Impor keanggotaan dari Excel dengan pratinjau.**
   Pemetaan kolom, alias, klasifikasi tiap baris (baru / berubah / tidak berubah /
   tidak valid / ambigu / duplikat), dan pelacakan perubahan sebelum data masuk.

---

## 4. Diagram siap tampil

Buka berkas HTML berikut di browser (satu berkas mandiri, tanpa internet):

**Gambaran umum**

| Diagram | Berkas | Isi |
|---|---|---|
| Arsitektur | `.archify/architecture-genbi-cms-peran-20261016-231000/sistem-cms-tiga-peran.html` | Peta sistem: tiga peran, gerbang otorisasi, API, database, penyimpanan berkas, situs publik |
| Pola persetujuan bersama | `.archify/workflow-genbi-persetujuan-20261016-231000/alur-persetujuan-konten.html` | Satu pola untuk tiga jenis data: siapa menulis, siapa mengajukan, siapa memutuskan |
| Alur akun & kredensial | `.archify/sequence-genbi-akun-kredensial-20261016-231000/alur-akun-kredensial.html` | Dari permintaan divisi sampai kata sandi diserahkan — 18 langkah lintas tiga peran |

**Detail per jenis konten**

| Konten | Berkas | Yang ditonjolkan |
|---|---|---|
| Program Kerja | `.archify/workflow-program-kerja-20261016-235600/alur-program-kerja.html` | Entri manual tanpa impor, berkas Proposal/LPJ privat, galeri maksimal 6 gambar, revisi yang tidak menimpa versi tayang, dua antrean persetujuan |
| Berita | `.archify/workflow-berita-20261016-235600/alur-berita.html` | Kepemilikan draft per penulis, Berita yang sengaja tidak terikat periode, terbit satu langkah, dan penarikan kembali ke DRAFT |
| Awardee | `.archify/workflow-awardee-20261016-235600/alur-awardee.html` | Dua jalur masuk data (manual dan impor Excel), pratinjau 30 menit, pemetaan divisi tanpa menebak, dan periode yang mengunci penulisan |

Cara pakai saat presentasi: setiap diagram bisa di-zoom (`+`/`−`), diganti mode
terang/gelap (ikon matahari/bulan), dan diekspor lewat tombol **Export**.

---

## 5. Perbandingan cepat antar jenis konten

| | Program Kerja | Berita | Awardee |
|---|---|---|---|
| Siapa yang menulis | Sekretaris divisi, Admin Global | Sekretaris divisi, sekretaris umum, Admin Global | Sekretaris umum, Admin Global (impor) |
| Jalur impor Excel | Tidak ada — entri manual saja | Tidak ada | Ada: template ber-scope, pratinjau, pemetaan divisi |
| Terikat periode | Ya — periode tertutup jadi hanya-baca | Tidak — tetap bisa ditulis meski periode ditutup | Ya — penulisan ditolak saat periode ditutup |
| Siapa yang memutuskan | Hanya Admin Global | Hanya Admin Global | Hanya Admin Global |
| Jalur revisi | Ada, versi lama jadi riwayat | Ada, hanya Admin Global | Ada, berupa usulan perubahan |
| Berkas privat | Proposal & LPJ (PDF, maks 10 MB) | Tidak ada | Tidak ada |
| Galeri | Maksimal 6 gambar termasuk cover | Cover + galeri, beranda 1 utama + 4 | Tidak ada |
| Boleh ditarik dari tayang | Tidak — hanya diarsipkan | Ya — kembali ke DRAFT | Tidak — usulan dibatalkan/diarsipkan |
| Status khas | PLANNED, ONGOING, COMPLETED, CANCELLED (pelaksanaan) | KEGIATAN, WEBINAR, SOSIAL, EDUKASI, PELATIHAN (kategori) | ACTIVE, INACTIVE (keanggotaan) |
| Status usulan | DRAFT → SUBMITTED → APPROVED/PUBLISHED/REJECTED/ARCHIVED | DRAFT → SUBMITTED → PUBLISHED, tayang boleh kembali DRAFT | DRAFT → SUBMITTED → APPROVED/REJECTED, plus batal/arsip |

---

## 6. Catatan akurasi — bacalah sebelum presentasi

- **Kepemilikan commit.** Dari 180 commit: **162 (90%) atas nama Reno**, 18 commit
  (10%) pada fase awal Desember 2025 – Maret 2026 atas nama pemilik repo (Efaii):
  scaffold Next.js, UI awal, dan migrasi ke monorepo. Kalau client memeriksa GitHub,
  sebutkan ini apa adanya — porsi kerja Reno tetap 90% dari riwayat.
- **Cara menghitung baris.** `Get-Content | Measure-Object -Line` pada berkas
  `.ts/.tsx/.css/.js/.prisma`, tidak termasuk `node_modules`, `.next`, `dist`.
- **Angka 99.800 baris** mencakup kode produksi *dan* tes. Tanpa tes: ±80.500 baris.
- **Jumlah halaman CMS (28)** termasuk halaman pratinjau dan subhalaman formulir,
  bukan hanya menu sidebar. Menu sidebar yang benar-benar tampil per peran:
  Admin Global 15, Sekretaris Umum 8, Sekretaris Divisi 5.
