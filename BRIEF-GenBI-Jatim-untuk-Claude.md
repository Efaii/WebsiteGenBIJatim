# BRIEF VISUAL — GenBI Jawa Timur

**Dokumen ini untuk Claude.** Isinya bukan skrip video, melainkan bahan mentah yang sudah diverifikasi: fakta organisasi, isi tiap halaman, angka yang benar, sistem visual terukur, inventaris aset, dan amplop teknis render. Tugas Claude ada di §13.

**Semua angka, teks, dan warna di dokumen ini sudah dicek langsung dari database, CSS, dan halaman hidup. Jangan mengarang yang tidak ada di sini.**

---

## 1. Ringkasan satu paragraf

GenBI (Generasi Baru Indonesia) adalah komunitas penerima Beasiswa Bank Indonesia. Di Jawa Timur ada sembilan komisariat kampus, 623 awardee aktif periode 2025/2026, dan 139 program kerja yang sudah terpublikasi. Website GenBI Jatim adalah tempat semua itu disimpan: profil tiap komisariat, kepengurusan, dokumentasi program kerja, database awardee yang bisa dicari, dan berita yang diperiksa sebelum terbit. Filmnya harus terasa seperti **arsip yang hidup** — bukan brosur, bukan slide company profile.

---

## 2. Organisasi: apa yang sebenarnya GenBI Jatim

GenBI adalah komunitas, bukan lembaga. Anggotanya mahasiswa yang menerima Beasiswa Bank Indonesia, dan mereka diikat oleh tiga peran yang disebut **Pilar GenBI**:

| Pilar | Kalimat resmi (dari `apps/web/content/home.ts`) |
|---|---|
| **Front-liners** | "Menjadi garda terdepan dalam menyampaikan informasi dan edukasi Bank Indonesia kepada masyarakat secara komunikatif dan mudah dipahami." |
| **Agent of Change** | "Menjadi agen perubahan yang menghadirkan gagasan, inovasi, dan aksi nyata untuk menjawab berbagai tantangan sosial di sekitar." |
| **Future Leaders** | "Mempersiapkan generasi muda yang memiliki integritas, kapasitas, dan semangat kolaborasi untuk memberikan kontribusi bagi negeri." |

Pendahuluan resmi pilar: *"Tiga pilar peran utama GenBI sebagai komunitas awardee Beasiswa Bank Indonesia untuk berkembang dan berkontribusi."*

### Struktur

- **Korkom** = Koordinator Komisariat, tingkat provinsi. Ini yang mengelola website.
- **Komisariat** = unit di tiap kampus, punya BPH + divisi + anggota sendiri.
- **Divisi** di tingkat komisariat (contoh UPN Veteran Jatim): BPH, Pendidikan, Pengembangan Sumber Daya Mahasiswa, Sosial Lingkungan, Ekonomi Kreatif, Hubungan Eksternal, Media Komunikasi.
- **Periode** kepengurusan: 2025/2026 (aktif). Ada juga 2026/2027 yang sudah dibuat tapi masih kosong.

### Sejarah (empat tonggak, dipakai apa adanya)

| Tahun | Tonggak |
|---|---|
| 2011 | Inisiasi Nasional |
| 2022 | GenBI Surabaya |
| 2023 | GenBI Korkom Suramadu–Bojonegoro |
| 2024 | GenBI Korkom Jawa Timur |

### Alamat & kanal

- Kantor: **Perpustakaan Bank Indonesia, Jl. Taman Mayangkara No. 6, Surabaya**
- Alamat institusional (dipakai di halaman login admin): Kantor Perwakilan Bank Indonesia Provinsi Jawa Timur, Jl. Pahlawan No. 105, Surabaya
- Instagram: **@genbijatim** (`https://instagram.com/genbijatim`)
- Tagline resmi di `config/site.ts`: **"Energi Baru untuk Indonesia"**
- Kalimat komunitas di footer: *"Komunitas penerima Beasiswa Bank Indonesia yang berdedikasi sebagai Energi Untuk Negeri."*

> Catatan: dua frasa itu sama-sama ada di repo. "Energi Baru untuk Indonesia" adalah tagline situs; "Energi Untuk Negeri" dipakai di footer dan deskripsi komunitas. Jangan mencampur keduanya dalam satu kalimat.

---

## 3. Siapa penontonnya

Ada empat, dan mereka butuh hal yang berbeda dari film yang sama:

1. **Calon awardee** (mahasiswa yang belum menerima beasiswa). Yang mereka cari: "kalau saya masuk, saya jadi bagian dari apa?" Mereka butuh bukti bahwa komunitas ini nyata dan punya karya.
2. **Bank Indonesia** (pembina, pemegang anggaran). Yang mereka cari: akuntabilitas. Apakah program kerja benar-benar terlaksana, terdokumentasi, dan bisa diaudit?
3. **Awardee aktif**. Yang mereka cari: "karya saya tercatat di sini." Ini soal kebanggaan dan rasa dimiliki.
4. **Alumni**. Yang mereka cari: jejak. Apakah periode mereka masih bisa dilihat?

**Satu kalimat yang menyatukan keempatnya:** website ini adalah tempat semua yang pernah dikerjakan tidak hilang.

---

## 4. Website: apa, untuk siapa, halaman per halaman

| Route | Nama di navigasi | Isi nyata |
|---|---|---|
| `/` | Beranda | Hero video, pilar, 9 kampus, sejarah, portal digital, berita, FAQ |
| `/profil` | Profil ▾ | Visi & misi, program Korkom, struktur organisasi, "Cerita Kami" |
| `/commissariat` | Komisariat | Ringkasan 9 komisariat + kartu kampus |
| `/commissariat/[slug]` | — | Profil komisariat: 3 tab (Profil & Kepengurusan / Program Kerja / Data Awardee) |
| `/awardee` | Awardee | Database penerima beasiswa, pencarian, sebaran per komisariat |
| `/news` | Berita | Berita & kegiatan |
| `/program/[id]` | — | Detail program kerja: deskripsi, galeri, KPI, dampak, evaluasi |

Navigasi lengkap: **Beranda · Profil ▾ · Komisariat · Awardee · Berita · Hubungi Kami**

> "Hubungi Kami" bukan halaman — ia membuka **popup kontak** di halaman mana pun. Route `/contact` masih ada sebagai identitas item menu, tapi jangan pernah menampilkannya sebagai halaman.

### 4.1 Beranda — tinggi total 7406 px pada viewport 1920

Urutan section dan offset Y aslinya:

| Section | Y | Tinggi |
|---|---|---|
| Hero | 0 | 1080 |
| "Bukan Sekadar Beasiswa, Tapi Transformasi Diri" | 1080 | 718 |
| "9 Kampus Mitra GenBI" | 1798 | 565 |
| "Peran Utama GenBI" | 2363 | 1063 |
| "Sejarah Perjalanan" | 3426 | 1204 |
| "Akses Platform Digital" | 4630 | 678 |
| "Berita Kegiatan" | 5308 | 918 |
| FAQ "Punya Pertanyaan?" | 6226 | 722 |

**Teks hero yang persis:**
- H1 dua baris: `Generasi Baru` / `untuk Indonesia` (baris kedua berwarna biru muda)
- Deskripsi: *"Komunitas penerima Beasiswa Bank Indonesia di Jawa Timur, garda terdepan transformasi bangsa sebagai **Front-liner, Agent of Change** dan **Future Leaders**."*
- Tiga statistik: `500+` **Awardee** · `100+` **Program Kerja** · `15` **Tahun Berkarya**

> **PENTING soal angka statistik.** Angka asli di database adalah 623 awardee, 139 program kerja, dan GenBI berdiri sejak 2011 (= 15 tahun pada 2026). Tiga angka yang tampil di situs (500+/100+/15) adalah **batas bawah yang sengaja dibulatkan**, dan itu keputusan pemilik produk. Di film, pakai `500+ / 100+ / 15` kalau mengacu ke hero. Pakai angka presisi (`623`, `139`, `9`) kalau mengacu ke halaman Komisariat atau Awardee. Jangan pernah menampilkan `498+ / 99+ / 14` — itu frame antara dari animasi count-up, bukan nilai.

**"Akses Platform Digital"** — empat kartu, ini satu-satunya tempat keempat fitur utama dinamai berurutan:
1. **Profil Komisariat** — "Pantau profil dan kinerja 9 Komisariat." → `/commissariat`
2. **Database Program Kerja** — "Jelajahi program kerja GenBI se-Jatim." → `/commissariat`
3. **Database Awardee** — "Cari data penerima beasiswa se-Jatim." → `/awardee`
4. **Pengumuman & Berita** — "Informasi kegiatan terbaru GenBI Jatim." → `/news`

Deskripsi section: *"Semua fitur dan informasi yang Anda butuhkan, ada di sini."*

### 4.2 Komisariat — tinggi 1961 px

- Hero band biru penuh, judul `Pusat Data Komisariat` (kata "Komisariat" kuning)
- Subjudul: *"Ringkasan 9 Komisariat GenBI di Jawa Timur beserta jumlah anggota dan program kerjanya."*
- Tiga kartu statistik besar: **TOTAL ANGGOTA 623** (badge "Suramadu - Bojonegoro") · **KOMISARIAT AKTIF 9** (badge "Perguruan tinggi") · **TOTAL PROGRAM KERJA 139** (badge "Telah Dilaksanakan")
- Grid kartu kampus, 4 kolom, tiap kartu: lambang, nama, nama universitas lengkap, `NN Anggota | NN Proker`, tombol `Kunjungi Profil →`
- Rail kanan **"Kegiatan Terakhir"** berisi baris thumbnail: GenStory (15 Februari–18 Mei 2026), GenBI Farewell Party ("Sabtu, 9 Mei 2026"), Makrab Anggota GenBI Komisariat UNUGIRI

### 4.3 Halaman komisariat (contoh: UPN Veteran Jatim) — tinggi 2571 px

Ini komisariat yang dipakai sebagai contoh di film.

- Breadcrumb: `← Kembali ke Komisariat`
- Kartu hero biru: lambang 50×50, judul **"Komisariat UPN Veteran Jatim"**, subjudul "UPN Veteran Jawa Timur", "GenBI Komisariat UPN Veteran Jatim."
- Baris meta: `50 Anggota · 22 Program Kerja · 6 Divisi`
- Tiga tab pil: **Profil & Kepengurusan** (aktif) · Program Kerja · Data Awardee
- Section **"Struktur Pengurus"** (Y 429, tinggi 1603)
  - **Badan Pengurus Harian** — kartu orang berisi: Maisyaroh Umdzatul Khoirot (Ketua Umum), Titis Fajar Nurdansyah (Wakil Ketua), Nataeya Maura Amanca Febrianti (Sekretaris Umum), Theressa Marry Christianty (Wakil Sekretaris), Verdiansyah Ayus Aprilyan (Bendahara Umum)
  - **Divisi** — kartu 2 kolom, tiap kartu memuat Ketua Divisi / Wakil Ketua / Bendahara / Staff. Contoh nyata: *Ekonomi Kreatif (7)* — Chelya Indi Kholilah, Abel Dwi Pratiwi, Noviyanti Puspita. *Hubungan Eksternal (7)* — Rikza Haikal Siraji, Berliana Mohamad Maqin, Senja Nurmala.

**Komposisi anggota UPN per divisi** (jumlah jiwa): Pendidikan 8 · Pengembangan Sumber Daya Mahasiswa 8 · Sosial Lingkungan 8 · Ekonomi Kreatif 7 · Hubungan Eksternal 7 · Media Komunikasi 7 · BPH 5. Total 50.

### 4.4 Tab Program Kerja — tinggi 3482 px

- Filter chip: **Semua 22** (aktif) · BPH 3 · Media dan Komunikasi 5 · PSDM 3 · Sosial dan Lingkungan 2 · Pendidikan 4 · Hubungan Eksternal 3 · Ekonomi Kreatif 2
- Grid kartu program kerja 3 kolom (`424px`, gap 20), tiap kartu: foto, chip divisi, badge `Completed`, judul, potongan deskripsi
- 22 program kerja UPN, semuanya `COMPLETED`. Yang punya galeri 6 foto lengkap: **Biventure 2025** (Hubungan Eksternal), **FunPost** (Media dan Komunikasi), **Genbi Connect** (Hubungan Eksternal), **Genbi Little Planters** (Sosial dan Lingkungan), **Welcoming Party dan Rapat Kerja** (BPH)

### 4.5 Detail program kerja (contoh: Biventure 2025) — tinggi 1819 px

Ini halaman paling kaya di seluruh situs, dan bukti terkuat untuk Bank Indonesia.

- Band biru penuh setinggi 461 px: breadcrumb `← Kembali`, H1 **"Biventure 2025"** (44 px putih), pil teal **"TERLAKSANA"**
- Baris meta tiga kolom dipisah garis: **TANGGAL** 25 Nov 2025 · **FORMAT** Offline · **DIVISI** Hubungan Eksternal
- Kolom kiri **"Deskripsi Kegiatan"**: *"Edukasi literasi kebanksentralan dan sejarah moneter melalui kunjungan ke De Javache Bank."*
- **"Galeri Kegiatan"** dengan pil "6 foto" di kanan atas, grid 3×2 berisi enam foto asli (audiens di aula, pembicara dengan mikrofon, seseorang presentasi, foto kelompok, interior bernuansa emas)
- Rail kanan tiga kartu bertumpuk:
  - **KPI / Target** — "Jumlah peserta hadir minimal 52 dari 75 peserta (≥ 70% kehadiran)." / "Minimal 80% peserta mengisi presensi & daftar evaluasi."
  - **Dampak** — "mengenal sejarah uang & kebijakan moneter Indonesia; memahami evolusi peran Bank Indonesia dari masa ke masa; mendalami fungsi dan peranan Bank Indonesia dalam menjaga stabilitas ekonomi nasional."
  - **Evaluasi** — "kegiatan terlaksana lancar namun waktu sedikit tidak sesuai rundown dikarenakan keterlambatan kedatangan pemateri."

> Kartu **Evaluasi** itu penting untuk film: itu tanda organisasi yang jujur, bukan brosur. Kalau ada satu detail yang membuat Bank Indonesia percaya, itu ini.

### 4.6 Awardee — tinggi 3857 px

- Hero band biru, judul `Penerima Beasiswa GenBI Jatim` (kata "GenBI Jatim" kuning)
- Subjudul: *"Data penerima beasiswa Bank Indonesia periode 2025/2026 dari sembilan komisariat GenBI Jawa Timur."*
- Kartu ringkasan putih `1312×192`: label **JUMLAH AWARDEE**, angka **623** besar, pil "Periode 2025/2026"
- Blok **SEBARAN PER KOMISARIAT**, sembilan chip: UNAIR 114 · ITS 87 · UINSA 83 · UTM 75 · UNESA 66 · UIN Madura 50 · UNUGIRI 50 · UPN Veteran Jatim 50 · PENS 48
- Toolbar: dropdown `Periode: 2025/2026`, dropdown `Komisariat: Semua`, kolom cari `Cari nama atau program studi...`, tombol submit biru bulat
- Tabel: header biru solid `#1e63ff`, tiga kolom **NAMA · KOMISARIAT · PROGRAM STUDI**, tinggi baris 49 px
- Baris nyata contoh: `Abror Isa Mustakim · ITS · D4 Statistika Bisnis` · `Abel Dwi Pratiwi · UPN Veteran Jatim · Akuntansi` · `Adelia Yuandhika · UPN Veteran Jatim · Ilmu Komputer-Informatika`

> Pencarian itu nyata dan bekerja. Mengetik `UPN` lalu menekan tombol submit menyaring 623 baris menjadi deretan nama UPN Veteran Jatim dan memunculkan tautan "Reset filter". Ini bisa direkam.

### 4.7 Berita — tinggi 1521 px

- Hero band biru, judul `Berita & Kegiatan GenBI Jawa Timur`
- Subjudul: *"Informasi terkini, artikel, dan highlight kegiatan GenBI tingkat provinsi Jawa Timur."*
- Filter chip: Semua · Kegiatan · Sosial · Pelatihan, plus kolom `Cari berita…`
- Penghitung: `3 berita.`
- Grid tiga kartu `421×437` radius 16. Tiga berita yang terbit:

| Tanggal | Kategori | Judul | Penulis |
|---|---|---|---|
| 08 Mei 2026 | Kegiatan | "Resmi Dikukuhkan, Ratusan Awardee GenBI Jatim 2026 Siap Jadi Garda Terdepan" | Fathir Ainur Rochim |
| 18 April 2026 | Sosial | "Lebih dari Sekadar Bersih Pantai, GenBI MANCING Satukan Semangat Cinta Laut" | Fathir Ainur Rochim |
| 02 Nov 2025 | Pelatihan | "Lebih dari Sekadar Beasiswa, Leadership Practice & Capacity Building 2025" | Fathir Ainur Rochim |

**Alur persetujuan berita** (ini nilai jual utama ke Bank Indonesia, dan bisa diceritakan tanpa menampilkan layar admin): sekretaris komisariat menulis berita → status `SUBMITTED` → admin global memeriksa dan menyetujui → status `PUBLISHED` → berita muncul di halaman publik. Ada juga jalur `REJECTED` dengan catatan untuk pengaju. Ini **satu-satunya** alasan orang percaya pada isi situs.

### 4.8 Profil — tinggi 4624 px

- Hero 389 px
- **Visi**: *"Mewujudkan GenBI Jawa Timur sebagai wadah kolaborasi sinergis antar komisariat yang berdampak nyata bagi masyarakat dan lingkungan."*
- **Misi** (4 butir):
  1. "Memperkuat solidaritas dan komunikasi lintas komisariat melalui kegiatan kolaboratif"
  2. "Menghadirkan program berdampak yang selaras dengan pilar utama Bank Indonesia (Pendidikan, Sosial, Lingkungan, dan Ekonomi)"
  3. "Mempererat hubungan serta membangun jejaring strategis antara anggota aktif dan alumni"
  4. "Mewujudkan sistem dokumentasi dan pelaporan kinerja yang terukur, transparan, dan berkelanjutan"
- **"Apa saja yang telah kami lakukan?"** (Y 1023, tinggi 1002) — akordeon program Korkom: GenBI Mancing, GenBI Sowan, Database Proker Komisariat, GenBI PKOMS, GenBI Performance Radar, Website GenBI Jatim, GenBI Ambasador, GenBI Networking of Inspiring Success (GENIUS)
- **"Struktur Organisasi"** (Y 2024) — kartu per divisi Korkom: Badan Pengurus Harian, Pengembangan & Pendidikan, Sinergi Komisariat, Public Relation & Media Komunikasi
- **"Cerita Kami"** (Y 2856, tinggi 1310) — kolase foto kegiatan asli, dua paragraf:
  - *"Sepanjang periode 2025/2026, pengurus GenBI Jawa Timur bergerak bersama sembilan komisariat mitra untuk memperkuat solidaritas dan menghadirkan program yang berdampak."*
  - *"Dari sosialisasi beasiswa, bakti sosial, sampai malam keakraban pengurus, setiap kegiatan dirancang untuk membawa manfaat nyata bagi kampus dan masyarakat sekitar."*

Satu kalimat program Website GenBI Jatim di akordeon itu layak dikutip di film: *"Pengembangan Website Resmi GenBI Jatim sebagai pusat informasi dan sentralisasi data digital untuk memudahkan akses data, meningkatkan efisiensi, serta mendukung transparansi dan akuntabilitas organisasi."*

---

## 5. Angka — yang benar dan cara memakainya

Sembilan komisariat, dengan jumlah awardee dan program kerja terpublikasi:

| Slug | Nama | Awardee | Program kerja |
|---|---|---|---|
| `unair` | UNAIR | 114 | 14 |
| `its` | ITS | 87 | 13 |
| `uinsa` | UINSA | 83 | 22 |
| `utm` | UTM | 75 | 19 |
| `unesa` | UNESA | 66 | 13 |
| `upnvjt` | UPN Veteran Jatim | 50 | 22 |
| `uin-madura` | UIN Madura | 50 | 18 |
| `unugiri` | UNUGIRI | 50 | 11 |
| `pens` | PENS | 48 | 7 |

Total: **623** awardee · **139** program kerja terpublikasi · **9** komisariat.

Aturan pemakaian:
- `623` dan `139` boleh dipakai persis sebagai bukti data.
- `500+` / `100+` / `15` hanya kalau mengutip hero beranda.
- Jangan membulatkan 623 jadi "600+" di satu tempat dan 623 di tempat lain — pilih satu per kalimat, dan jangan pernah dua angka berbeda untuk hal yang sama dalam satu shot.
- Jangan menambah total (misal "1.200 kegiatan") — tidak ada sumbernya.

---

## 6. Sistem visual terukur

### 6.1 Warna (dari `apps/web/app/globals.css`)

| Variabel | Hex | Peran |
|---|---|---|
| `--genbi-blue` | **`#1e63ff`** | Biru utama. Band hero, header tabel, tombol primer, aksen |
| `--genbi-blue-hover` | `#1a56e6` | Hanya state hover |
| `--genbi-ink` | **`#102a5c`** | Tinta utama. Semua judul dan teks gelap |
| `--genbi-bright` | `#2e8bff` | Gradien hero |
| `--genbi-cyan` | **`#35c7f3`** | Aksen dingin, garis |
| `--genbi-yellow` | **`#ffd21a`** | Sorotan kata kunci di judul band biru |
| `--genbi-soft` | **`#f8faff`** | Latar halaman |
| `--genbi-light` | `#eef5ff` | Kartu lembut, latar sekunder |
| `--genbi-haze` | `#dceaff` | Blob dekoratif di kartu |
| `--genbi-line` | **`#dce6ef`** | Garis rambut, border kartu |
| `--genbi-brand-red` | **`#ef1c23`** | Merah logo GenBI. Hanya di logo |
| `--genbi-navy` | `#172554` | Panel gelap (login admin) |
| `--genbi-gold` | `#eab308` | Tidak dipakai di halaman publik |
| `--genbi-red` | `#ef4444` | Status bahaya |

**Disiplin warna:** biru `#1e63ff` adalah warna sistem, bukan hiasan. Di setiap shot hanya boleh ada **satu** elemen biru yang menjadi fokus. Konten tetap putih dan tinta. Kuning `#ffd21a` hanya muncul di tempat situs sendiri memakainya (kata kunci di judul band biru).

### 6.2 Tipografi (diukur dari halaman hidup, viewport 1920)

Font: **Geist**. Stack: `Geist, "Geist Fallback", system-ui, sans-serif`. Berkas self-host: `assets/fonts/geist-latin.woff2` (29.400 B, variabel 100–900).

| Halaman | Elemen | Size | Weight | Line-height | Letter-spacing | Warna |
|---|---|---|---|---|---|---|
| Beranda | h1 | **68 px** | 700 | 72,08 px | **−1,7 px** | `#fff` |
| Beranda | h2 | **52 px** | 700 | 58,24 px | −1,3 px | ink |
| Beranda | h3 | 22 px | 700 | 30,8 px | normal | `#1e63ff` |
| Beranda | nav a | 16 px | 400 | 24 px | normal | `#0f172a` |
| Komisariat / Awardee / Berita | h1 | **44 px** | 700 | 49,28 px | −1,1 px | `#fff` |
| Komisariat | h2 | 16 px | 700 | 24 px | −0,4 px | ink |
| Komisariat | h3 | 18 px | 700 | 24,75 px | −0,45 px | ink |
| Halaman komisariat | h1 | 30 px | 700 | 36 px | −0,75 px | `#fff` |
| Halaman komisariat | h2 | 24 px | 700 | 32 px | −0,6 px | ink |
| Halaman komisariat | h3 | 16 px | 700 | 24 px | normal | ink |
| Awardee | `thead th` | **12 px** | 700 | 16 px | **+1,2 px** HURUF BESAR | `#fff` |
| Awardee | `tbody td` | 14 px | 600 | 20 px | normal | ink |
| Awardee | input cari | 14 px | 400 | 20 px | normal | ink |
| Berita | h2 kartu | 18 px | 700 | 24,75 px | normal | ink |

**Ciri khas tipografi ini:** tracking negatif kuat di judul besar (−1,7 px pada 68 px ≈ −0,025 em), dan tracking positif pada label kecil huruf besar (+1,2 px pada 12 px). Itu pasangan yang membuat situs ini terasa rapat dan presisi. Tiru keduanya, jangan campur.

### 6.3 Geometri layout

- **Radius kartu: 16 px** (`rounded-2xl`) hampir di mana-mana. Tile ikon 44×44 pakai 20 px.
- **`box-shadow: none` di seluruh kartu.** Situs ini memakai border rambut `#dce6ef` + latar `#f8faff`, bukan bayangan. Ini penting: bayangan tebal pada panel adalah bahasa template lain, bukan bahasa GenBI.
- Grid beranda: statistik/portal `298 px × 4`, gap 40 px. Grid bersebelahan nav: `220 px | 986 px`, gap 40 px.
- Grid komisariat: 4 kolom × 298 px, gap 40 px.
- Grid berita: 3 kolom × 421,3 px, gap 24 px. Kartu 421×437.
- Awardee: kartu ringkasan 1312×192; kolom kanan `220 | 986`, gap 40.
- Halaman komisariat: grid kartu orang `319 px × 4`, gap 12. Grid divisi `648 px × 2`, gap 16.
- Tab program kerja: grid `424 px × 3`, gap 20.
- Detail program: `864 px | 320 px`, gap 48. Galeri `277,3 px × 3`, gap 16.
- Profil: dua kolom `628 px × 2` lalu `572 px × 2`, gap 56. Mosaik visi/misi memakai grid 12 kolom × 33 px, gap 16.
- `nav` adalah elemen 1920×96 di posisi 0,0 dengan latar transparan; pil putih yang terlihat adalah anak elemennya.

---

## 7. Inventaris aset (semua sudah ada di disk)

### Lambang dan logo — `apps/web/public/assets/logos/`

| Berkas | Ukuran | Isi |
|---|---|---|
| `genbi.svg` | 14.909 B | Emblem GenBI, `viewBox 0 0 5000 5000`, biru + merah `#EF1C23` |
| `bankIndonesiaBlue.svg` | 33.932 B | Wordmark "BANK INDONESIA" horizontal, `28127×5000` (5,6:1) |
| `its.webp` | 12.710 B | Lambang ITS |
| `pens.webp` | 8.084 B | Lambang PENS |
| `uinMadura.webp` | 13.012 B | Lambang UIN Madura |
| `uinsa.webp` | 11.870 B | Lambang UINSA |
| `unair.webp` | 46.900 B | Lambang UNAIR |
| `unesa.webp` | 17.522 B | Lambang UNESA |
| `unugiri.webp` | 21.512 B | Lambang UNUGIRI |
| `upnvjt.webp` | 33.204 B | Lambang UPN Veteran Jatim |
| `utm.webp` | 29.230 B | Lambang UTM |

Kesembilan lambang kampus adalah **RGBA WebP, tinggi 288 px, sudut transparan penuh** — bisa ditempel di latar apa pun tanpa halo putih.

### Foto kegiatan — `apps/web/public/uploads/proker/`

**448 berkas `foto*.webp`** di 69 folder program kerja, tersusun `uploads/proker/<slug-kampus>/<uuid>/fotoN.webp`. Sebaran per kampus: uinsa 122 · upnvjt 98 · unair 62 · utm 52 · unesa 42 · its 34 · unugiri 26 · uin-madura 12 · pens 0.

Foto terberat sekitar 404 KB (unesa). Semua foto asli kegiatan: upacara, seminar, kunjungan industri, bakti sosial, rapat kerja, foto kelompok.

Galat 6 foto lengkap untuk UPN: `uploads/proker/upnvjt/f25baa22-83e7-4561-b69a-7894e0d34607/foto1..6.webp` (Biventure 2025), dan seterusnya untuk FunPost, Genbi Connect, Genbi Little Planters, Welcoming Party.

### Foto pendukung — `apps/web/public/assets/images/`

`background.jpg` 424 KB · `bnsp.JPG` 426 KB · `hero.JPG` 605 KB · `individu.jpg` 154 KB · `raker.jpg` 329 KB · `pilar-frontliners.webp` 78 KB · `pilar-agent-of-change.webp` 36 KB · `pilar-future-leaders.webp` 93 KB · `news/sample-1..7.webp`

### Foto struktur Korkom — `apps/web/public/assets/struktur/`

13 berkas WebP 120–194 KB: `bph.webp` + `bph-1..3`, `pengembangan-pendidikan.webp` + `-1..2`, `sinerkom.webp` + `-1..2`, `pr-media-komunikasi.webp` + `-1..2`. Nama dan jabatan sudah tercetak di dalam foto.

### Video — `apps/web/public/assets/videos/hero.mp4`

H.264, **1920×1080, 17,03 detik, tanpa audio**, 2,5 MB. Isinya, per detik:

| Waktu | Isi |
|---|---|
| 0–2 s | Aerial tegak lurus: blok kain biru-putih-merah di rumput membentuk emblem GenBI |
| 3–4 s | Huruf emas "BANK INDONESIA" di fasad gedung Surabaya |
| 5 s | Petugas berseragam keluar dari gedung BI |
| 6–7 s | Foto kelompok dalam ruangan, spanduk "BIVENTURE 2025" |
| 8–9 s | Aerial sangat lebar: formasi siswa berseragam putih di halaman sekolah |
| 10–12 s | Aerial formasi yang sama dengan truk zaitun berjajar |
| 13–14 s | Foto kelompok di podium kayu |
| 15–17 s | Foto kelompok aula perjamuan berkarpet merah, ratusan orang |

> Dua detik pertama adalah aset terkuat yang dimiliki proyek ini: brand secara harfiah mengeja dirinya sendiri di atas rumput. Film yang baik akan **memotong masuk** ke rekaman ini, bukan menggambar logo palsu.

---

## 8. Suara

- **Belum ada musik.** Soundtrack template aslinya adalah musik komersial Glean dan sudah dihapus — tidak boleh dipakai. Tidak ada pustaka musik berlisensi di mesin ini.
- **Narasi Indonesia akan datang dari ElevenLabs**, pemasoknya pengguna. Rencana: tujuh berkas `line_01.mp3` … `line_07.mp3`.
- Sementara ini ada narasi sementara (edge-tts, suara `id-ID-ArdiNeural`, rate −6%, pitch −2 Hz) yang **hanya untuk mengukur waktu**, bukan untuk rilis.
- Efek suara yang tersedia dan sudah dipakai: `whoosh-short.mp3` (0,575 s), `click-soft.mp3` (0,366 s), `impact-bass-1.mp3` (2,116 s).
- Arahan penulisan narasi: tulis "GenBI" sebagai **"Gen BI"** agar dibaca Gen-Be-I. Daftar larangan kata: unlock, seamless, supercharge, game-changer, revolutionize, effortless, "in seconds".

---

## 9. Batasan akurasi — jangan pernah tampil

Ini bukan preferensi gaya. Melanggar satu saja membuat filmnya berbohong.

1. **Jangan tampilkan layar admin.** Pengguna memutuskan film hanya berisi halaman publik. Alur persetujuan berita diceritakan lewat konsekuensinya (berita muncul di `/news`), bukan lewat tangkapan layar CMS.
2. **Jangan tampilkan URL apa pun.** Repo tidak punya domain produksi; `metadataBase` masih jatuh ke `http://localhost:3000`. Satu-satunya alamat yang boleh muncul adalah `@genbijatim`.
3. **Jangan tampilkan `/program` sebagai daftar.** Route itu sudah dihapus dan dialihkan 308 ke `/commissariat`. Detail `/program/{id}` masih sah.
4. **Jangan tampilkan "Hubungi Kami" sebagai halaman.** Ia popup.
5. **Jangan menggambar UI karangan.** Semua layar di film harus berasal dari tangkapan nyata. Kalau sebuah layar belum ada, jangan diciptakan.
6. **Jangan mengarang angka atau nama orang.**
7. **Jangan pakai `498+` / `99+` / `14`.** Itu frame antara animasi count-up.
8. **Jangan tampilkan data yang belum ada.** Contoh: komisariat PENS tidak punya satu pun folder foto program kerja; UPN punya 22 program kerja tapi hanya 5 yang galerinya lengkap.
9. **Jangan sebut GenBI sebagai "organisasi Bank Indonesia".** GenBI adalah komunitas penerima beasiswa BI, dibina BI. Bedanya penting bagi kedua pihak.
10. **Jangan pakai em-dash di teks yang tampil** — konvensi penulisan repo ini melarangnya.

---

## 10. Amplop teknis render

Agar Claude mendesain sesuatu yang bisa benar-benar dibuat, ini batas nyatanya.

- **Kanvas:** 1280×720, 30 fps, MP4 H.264 + AAC. Durasi target 45–60 detik.
- **Mesin:** HyperFrames. Setiap adegan adalah `<section class="clip scene" data-start data-duration>`. Animasi dijalankan oleh satu fungsi `draw(t)` yang menghitung **semua** keadaan dari detik absolut — bukan tumpukan tween. Ini membuat hasilnya tahan digeser (scrub) dan deterministik saat render.
- **Yang tersedia dan sudah diuji:**
  - **WebGL penuh.** `canvas.getContext('webgl',{preserveDrawingBuffer:true})` dengan shader fragmen. Sudah diverifikasi bisa merender noise fbm multi-oktaf yang berubah benar terhadap waktu, dan hasilnya cocok saat di-seek ke waktu tertentu. Artinya: shader prosedural — logam cair, cahaya volumetrik, medan partikel, displacement, grain filmis, kaustik — **semuanya bisa**.
  - **Canvas 2D** untuk partikel, garis, teks yang digambar dinamis.
  - **GSAP** untuk timeline, dan transformasi CSS untuk elemen DOM.
  - **Kamera ke dalam tangkapan layar nyata.** Teknik yang sudah terbukti: tangkapan 2× (3840×2160) dari halaman asli, lalu di-transform `translate()` + `scale()` sehingga satu titik di halaman asli jatuh di tengah frame pada perbesaran tertentu. Ini memberi gerak kamera sungguhan ke dalam UI asli.
  - **Perekaman interaksi nyata.** Layar bisa direkam sebagai rangkaian frame saat situs benar-benar diklik (misalnya mengetik "UPN" lalu menekan tombol cari), lalu diputar sebagai klip di dalam film.
- **Yang tidak tersedia:** musik berlisensi, footage tambahan selain `hero.mp4`, model 3D, aset AI generatif (semua penyedia media nonaktif).

---

## 11. Diagnosa: kenapa versi sebelumnya terasa "kurang wah"

Dua versi sudah dibuat dan keduanya ditolak. Mengetahui persis kenapa akan menyelamatkan versi ketiga.

**Versi 1 (45 detik, 1920×1080).** Enam shot berisi tangkapan layar asli dengan kamera pelan, teks kecil, dan satu tarikan kamera besar di akhir. Masalahnya: hampir setiap shot adalah **satu gambar diam yang bergerak sedikit**. Tidak ada objek yang berubah wujud, tidak ada skala yang meledak, tidak ada momen di mana sesuatu yang tadinya kecil menjadi besar atau sebaliknya.

**Versi 2 (55 detik, 1280×720, meminjam bahasa gerak template Glean).** Opening dengan orbit partikel mengelilingi emblem, diagonal wipe antar-beat, payoff sembilan lambang menyatu jadi matriks lalu menyusut jadi emblem. Lebih baik, tapi tetap ditolak.

**Penyebab sebenarnya, dan ini yang harus dipecahkan:**

1. **Halaman web bukan subjek, hanya latar.** Kamera yang mendorong pelan ke tangkapan layar tetap terbaca sebagai rekaman layar, bukan film. Subjek yang benar adalah **data dan manusia di belakangnya** — 623 nama, 139 dokumentasi, sembilan kampus — dan data itu harus punya bentuk fisik yang bisa bergerak.
2. **Tidak ada transformasi.** Gerak yang dipakai semuanya jenis "masuk lalu berhenti" (fade, slide, wipe, push). Tidak ada satu pun momen di mana sebuah objek **berubah menjadi objek lain**.
3. **Tidak ada skala yang mengejutkan.** Semua elemen bergerak dalam rentang 1×–1,5×. Tidak ada yang meledak dari 0,02× ke 1×, tidak ada yang jatuh dari luar frame.
4. **Tidak ada tekstur.** Latar selalu bersih `#f8faff`. Tidak ada grain, tidak ada cahaya, tidak ada kedalaman. Film terasa datar karena memang datar.
5. **Tidak ada satu pun momen "satu kali".** Film yang bagus punya satu gambar yang orang ingat. Dua versi sebelumnya tidak punya itu.
6. **Irama rata.** Durasi tiap beat mirip (6–8 detik), easing mirip. Tidak ada percepatan, tidak ada jeda yang menahan napas.

**Yang sekarang mungkin dan sebelumnya tidak:** WebGL. Getaran permukaan, distorsi kaca, partikel 100.000 titik, cahaya yang menyapu, teks yang meleleh jadi pasir lalu menyusun diri jadi nama — semua itu sekarang bisa dirender.

---

## 12. Bahan cerita yang belum pernah dipakai

Ide-ide ini berasal dari data nyata dan belum muncul di versi mana pun:

- **43 label tanggal bebas** di database. Isinya benar-benar beragam: `Setiap hari Senin`, `Berkala`, `Menyusul`, `Kondisional  (Tiap bulan)` (dua spasi), `Selama masa kepengurusan`, `Oktober 2025 - Maret 2025` (rentang terbalik), `Jum'at, 14 November 2025. Kamis, 18 Desember 2026. Kamis, 15 Januari 2026.  Minggu, 15 Februari 2026. Minggu, 15 Maret 2026.` Ini bukan aib — ini bukti bahwa organisasi ini nyata dan manusiawi. Tapi harus ditampilkan dengan hormat: sebagai "sebelum", bukan sebagai lelucon.
- **Dua program kerja yang namanya hampir sama**: `Genbi Shine: Sharing Health, Inspiring New Education` dan `GenBI SHINE: Sharing Health, Inspiring New Education` — beda kapitalisasi dan divisi. Duplikasi manusiawi.
- **`Pelita (Bucket Bunga X PSDM)` dan `Pelita: Pelatihan Seni Merangkai Bunga Tangan`** — dua entri untuk kegiatan yang sama.
- **Evaluasi Biventure** yang mengakui pemateri datang terlambat. Satu kalimat jujur yang lebih meyakinkan daripada sepuluh klaim.
- **Kartu "Kegiatan Terakhir"** di halaman komisariat, yang hanya menampilkan program dengan tanggal kalender valid — keputusan desain yang menghormati jadwal kondisional.
- **Pencarian awardee yang benar-benar menyaring** 623 baris. Ini gerak: angka besar menyusut jadi daftar pendek.
- **Lambang sembilan kampus** yang semuanya transparan dan bisa disusun jadi apa pun.
- **Rekaman hero 2 detik pertama**: blok kain membentuk emblem. Bisa dijadikan titik masuk kamera.

---

## 13. Yang saya minta Claude kembalikan

Tolong balas dengan dokumen yang berisi empat bagian, sedetail mungkin:

### A. Skrip narasi
Tujuh sampai sembilan baris bahasa Indonesia, sopan dan elegan, register institusional tapi tidak kaku. Tiap baris diberi: nomor, perkiraan durasi baca (hitung 2,6 kata per detik), dan waktu mulai dalam detik. Total bicara maksimal 70% dari durasi film — sisanya ruang untuk gambar bernapas. Jangan ada satu pun baris yang kalimatnya diulang kata per kata di layar.

### B. Peta per detik
Tabel dari detik 0 sampai detik terakhir, dengan kolom:
- `detik` (rentang, misal 12,4–18,0)
- `yang terlihat` (objek apa, di posisi mana, sebesar apa terhadap frame)
- `yang bergerak` (apa yang berubah, dari keadaan A ke keadaan B)
- `yang dibaca` (teks apa yang harus terbaca, ukuran px di kanvas 1280×720 — minimum 19 px untuk label, 26 px untuk kalimat)
- `suara` (narasi baris ke berapa, atau efek suara, atau senyap)
- `teknik` (nama teknik: shader apa, transformasi apa, easing apa dengan angka)

### C. Desain animasi per beat
Untuk setiap beat, jelaskan:
- **Objek subjeknya apa** — bukan "halaman komisariat", tapi "sembilan lambang", "623 baris nama", "enam foto", "satu garis biru".
- **Transformasi apa** yang terjadi padanya — dari bentuk/ukuran/posisi apa ke apa.
- **Teknik render** yang dipakai: DOM + GSAP, Canvas 2D, atau WebGL shader (sebutkan uniform dan rumusnya kalau shader).
- **Easing dan durasi** dalam angka.
- **Kenapa gerak ini**, satu kalimat.

### D. Satu momen "wow"
Pilih **satu** gambar di film yang akan orang ingat, letakkan di 60–80% durasi, dan jelaskan sampai ke detail teknis bagaimana mencapainya. Hanya boleh satu. Kalau semua beat terasa wah, tidak ada yang wah.

### Batasan yang harus dipatuhi saat mendesain
- Kanvas 1280×720. Teks terkecil yang boleh tampil 19 px; kalimat 26 px ke atas.
- Palet di §6.1. Satu elemen biru per shot sebagai fokus.
- Angka hanya dari §5. Tidak ada angka karangan.
- Tidak ada layar admin, tidak ada URL, tidak ada UI karangan (§9).
- Tidak ada musik; rencanakan ruang untuk narasi dan efek suara saja.
- Setiap gerak harus bisa dihitung dari detik absolut (agar bisa di-scrub dan dirender deterministik).

---

## Lampiran — teks mentah siap pakai

**Judul dan klaim yang sudah ada di situs, boleh dikutip:**
- "Generasi Baru untuk Indonesia"
- "Bukan Sekadar Beasiswa, Tapi Transformasi Diri"
- "Energi Baru untuk Indonesia"
- "9 Kampus Mitra GenBI"
- "Peran Utama GenBI"
- "Akses Platform Digital"
- "Pusat Data Komisariat"
- "Penerima Beasiswa GenBI Jatim"
- "Berita & Kegiatan GenBI Jawa Timur"
- "Cerita Kami"

**Kalimat penutup yang sudah dipakai di versi sebelumnya (boleh dipakai lagi atau diganti):**
`Tercatat. Terverifikasi. Berdampak.`

**Kata yang harus dihindari** (klise dan dilarang di repo ini): unlock, seamless, supercharge, game-changer, revolutionize, effortless, "in seconds", "solusi terbaik", "one-stop", "di era digital".

**Catatan penulisan:** "GenBI" selalu kapital G-B-I. "Jatim" adalah singkatan Jawa Timur dan boleh dipakai di teks berjalan. Jangan pakai em-dash; pakai titik, koma, atau titik dua.
