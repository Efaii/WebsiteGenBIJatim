# Riset Harga Pasar Website & Valuasi Website GenBI Jatim

**Tanggal riset:** 13 Oktober 2026
**Objek:** `WebsiteGenBIJatim` — platform web GenBI Korkom Jawa Timur
**Pertanyaan:** berapa harga pasar yang wajar untuk website ini?

> Dokumen ini menggabungkan (a) inventaris lingkup teknis repo sebagai dasar estimasi
> effort, dan (b) data harga pasar jasa pembuatan website/aplikasi web di Indonesia.
> Semua angka pasar disertai URL sumber. Angka pasar adalah *harga jual jasa*, bukan
> biaya produksi; keduanya dibedakan tegas di Bagian 5.

---

## 1. Ringkasan

**Jawaban singkat: Rp 150 juta** adalah harga pasar wajar untuk website ini bila
dinilai sebagai **aplikasi web custom** — bukan sebagai "paket website organisasi".
Rentang wajarnya **Rp 125 – 250 juta** (software house menengah–besar). Angka itu
turun menjadi **Rp 60 – 90 juta** bila dibeli organisasi nirlaba dengan anggaran
terbatas, dan naik ke **Rp 200 – 350 juta** bila dijual ke instansi/korporat lengkap
dengan garansi dan dukungan satu tahun.

Kenapa bukan harga website biasa:

- Website ini **bukan WordPress/template**. Ia dibangun dari nol: Next.js + Express +
  MySQL, 142 endpoint API, 35 model database, 22 migrasi, 28 halaman CMS,
  77 file tes, dan 20 ADR keputusan arsitektur.
- Ia punya hal yang tidak dijual paket website mana pun di pasar Indonesia:
  **RBAC tiga peran berscope** (admin global / sekretaris umum / sekretaris divisi),
  **workflow approval** untuk tiga jenis data, **audit trail**, **impor Excel
  keanggotaan dengan pratinjau**, **multi-periode kepengurusan**, dan
  **tooling rilis fail-closed** (snapshot, manifest hash, provenance gate, restore drill).
- Pasar yang relevan bukan "company profile Rp 300 ribu – Rp 20 juta", melainkan
  **aplikasi web custom**: butik Rp 8–25 juta, software house menengah
  **Rp 35–100 juta**, software house besar **Rp 125–300 juta**.

Tiga angka yang perlu dipegang:

| Pertanyaan | Jawaban |
|---|---|
| Harga pasar wajar (dijual sebagai jasa ke pihak ketiga) | **Rp 125 – 250 juta** (titik aman: **Rp 150 juta**) |
| Harga yang realistis disepakati dengan organisasi seperti GenBI Jatim | **Rp 60 – 90 juta** |
| Harga komersial penuh (instansi/korporat + garansi & support 1 tahun) | **Rp 200 – 350 juta** |

---

## 2. Lingkup teknis website ini (bukti dari repo)

Semua angka di bawah diambil langsung dari repositori pada 13 Oktober 2026.

| Dimensi | Nilai | Sumber bukti |
|---|---|---|
| Baris kode web (TS/TSX) | ±41.700 | `apps/web` |
| Baris kode API (TS, di luar tes) | ±36.800 | `apps/api/src` |
| **Total kode aplikasi** | **±78.500 baris** | web + API |
| Baris kode tes API | ±18.600 | `apps/api/src/__tests__` |
| Jumlah file tes API | 77 | `apps/api/src/__tests__/*.test.ts` |
| Halaman Next.js (`page.tsx`) | 38 | `apps/web/app` |
| — halaman publik | 10 | beranda, profil ×2, komisariat ×2, program, berita ×2, awardee, kontak |
| — halaman CMS/admin | 28 | `apps/web/app/admin/**` |
| Endpoint API | 142 | `apps/api/src/routes/*.ts` |
| Model Prisma | 35 | `apps/api/prisma/schema.prisma` (1.114 baris) |
| Migrasi database | 22 | `apps/api/prisma/migrations` |
| Skrip operasional (root) | 25 file, ±4.700 baris | `scripts/` |
| ADR (keputusan arsitektur tertulis) | 20 | `docs/adr/` |
| Glosarium domain | 349 baris | `CONTEXT.md` |
| File media program kerja | 661 | `apps/web/public/uploads/proker` |
| Commit | 178 | `git rev-list --count HEAD` |
| Rentang pengerjaan | Des 2025 – Okt 2026 (149 dari 178 commit di Sep–Okt 2026) | `git log` |

### 2.1 Kapabilitas yang benar-benar dibangun

**Permukaan publik**
- Beranda naratif: hero + video, metrik, kartu Pilar GenBI, timeline Sejarah Perjalanan, mitra kampus, slot berita pilihan admin, FAQ.
- Profil **per periode kepengurusan** (multi-periode, dengan fallback periode sebelumnya).
- Daftar + detail komisariat (9 komisariat canonical), struktur organisasi turunan data keanggotaan (BPH lalu per divisi), umpan kegiatan terakhir berbasis tanggal kalender.
- Detail program kerja dengan galeri maksimal 6 gambar + cover.
- Berita: daftar, detail, galeri multi-gambar, byline penerbit + asal komisariat.
- Awardee per komisariat/periode, halaman kontak dengan form.

**Permukaan CMS (28 halaman)**
- Autentikasi sesi + JWT; 3 tipe aktor berscope (admin global lintas komisariat; sekretaris umum per komisariat-periode; sekretaris divisi per komisariat-periode-divisi).
- Workflow persetujuan untuk 3 jenis data: program kerja, berita, awardee (DRAFT → SUBMITTED → APPROVED/PUBLISHED/REJECTED/ARCHIVED).
- Pengelolaan akun bersama: pengajuan akun, penerbitan kredensial, reset password, penonaktifan assignment, audit event.
- Koreksi data periode tertutup dengan alasan tercatat.
- CMS beranda dan CMS profil per periode (pengurutan misi/kegiatan/slide, penggantian media).
- Impor keanggotaan dari Excel: mapping kolom, alias, pratinjau, klasifikasi baris, pelacakan perubahan.
- Rich text tersanitasi (HTML) untuk berita & FAQ.

**Lapisan data & kontrak**
- 35 model, 22 migrasi, kontrak API versioned dengan response envelope seragam, pagination, validation boundary berlapis (transport/application/domain/persistence).
- Revisi konten (ProgramKerjaRevision, NewsRevision), alias slug, audit trail, artefak privat Proposal/LPJ dengan kebijakan approval.
- Pipeline media: konversi ke WebP, hash, cache immutable, pengelolaan aset yatim.

**Operasional & rilis**
- Docker Compose (MySQL, API, Web, Caddy, Cloudflare Tunnel), image production, smoke test runtime.
- Tooling promosi *fail-closed*: snapshot ID, release ID, manifest hash, provenance gate, restore drill, verifikasi trigger, gate approval berbasis frasa.
- CI GitHub dengan paritas Linux + MySQL 8.4.
- 20 ADR + runbook deployment + laporan kesiapan deployment.

### 2.2 Status kematangan

Berdasarkan `docs/deployment-readiness-report.md` (11 Okt 2026) dan
`docs/production-deployment.md`, sistem ini **bukan prototipe atau template**: image
produksi terbangun dan lulus smoke test, 22 migrasi lulus di Linux, restore drill
database lulus, dan verifikasi data produksi (`verify:initial-production`) lulus
dengan 0 selisih.

> 🧠 **From Hindsight memory (Infrastruktur dan deployment)** — Situs sudah **live**
> di `https://genbijatim.codebyreno.my.id` lewat Cloudflare Tunnel + Caddy, di VPS
> Tencent Lighthouse (2 vCPU / 4 GB / 60 GB / 30 Mbps), `IMAGE_TAG=20261011-1`, dengan
> akun admin produksi `genbijatim-admin` dan database produksi `genbi_jatim_initial_production`
> di volume Docker terpisah. Baseline data publik produksi terverifikasi identik
> dengan lokal (home, news, 623 awardee, proker).

Diverifikasi ulang pada 13 Oktober 2026: `GET https://genbijatim.codebyreno.my.id/`
mengembalikan **HTTP 200** dengan judul "GenBI Jatim | Energi Baru untuk Indonesia".

Data nyata yang sudah termuat: 153 program kerja (139 `PUBLISHED` + 14 `ARCHIVED`),
431 foto program kerja, 623 baris keanggotaan periode 2025/2026, 4 berita terbit.

**Implikasi harga:** yang dinilai di sini adalah **sistem yang sudah tayang dengan
data produksi**, bukan janji. Ini menaikkan harga dibanding proyek "greenfield",
karena risiko pembeli mendekati nol.

---

## 3. Estimasi effort (man-day)

Metode: dekomposisi per modul, bukan rasio baris-kode. Rujukan silang: 178 commit,
±78.500 baris kode aplikasi, 77 file tes, 20 ADR.

| Modul | Man-day (rekayasa ulang dari nol) |
|---|---|
| Desain sistem + permukaan publik (10 halaman, design system, animasi, responsif, dark/light) | 25 – 35 |
| CMS + RBAC multi-scope + workflow approval + audit (28 halaman) | 50 – 70 |
| Pipeline impor keanggotaan (Excel, mapping, pratinjau, klasifikasi) | 15 – 20 |
| Pipeline media (WebP, galeri, cover, optimasi video) | 8 – 12 |
| Lapisan domain/data + kontrak API versioned (35 model, 142 endpoint) | 25 – 35 |
| Tooling rilis: Docker, provenance, manifest, restore drill, CI | 15 – 25 |
| Rekonsiliasi & migrasi data nyata (153 proker, 431 foto, 623 membership) | 10 – 15 |
| Tes (77 file) + QA + dokumentasi (20 ADR, glosarium, runbook) | 15 – 22 |
| **Total** | **163 – 234 man-day** |

Setara **±8 – 11 orang-bulan** untuk satu tim kecil (1–2 orang) yang mengerjakan
dengan cara konvensional. Angka ini konsisten dengan kalender proyek: pekerjaan
dimulai Des 2025 dan selesai Okt 2026, dengan 149 dari 178 commit terjadi pada
Sep–Okt 2026 — pola khas pengerjaan intensif berbantuan AI, di mana kalender
pengerjaan lebih pendek daripada effort ekuivalennya.

**Validasi silang dengan patokan pasar Indonesia:**

| Patokan pasar | Angka | Estimasi dokumen ini |
|---|---|---|
| [Badr Interactive](https://badr.co.id/software-development/berapa-harga-pembuatan-website-dan-aplikasi-mobile/) — kategori *custom software development* | 100 – 240 man-day | **163 – 234 man-day** ✔ di dalam rentang |
| [Appdev](https://appdev.co.id/kisaran-biaya-pembuatan-aplikasi-web-skala-kecil-dan-menengah-di-indonesia/) — aplikasi web skala menengah | 3 – 6 bulan | ±8–11 orang-bulan (≈4–6 bulan untuk 2 orang) ✔ |
| [Badr Interactive](https://badr.co.id/software-development/berapa-harga-pembuatan-website-dan-aplikasi-mobile/) — website sederhana (profil perusahaan) | 20 – 30 man-day | jauh di bawah — menegaskan ini bukan website profil |
| [Badr Interactive](https://badr.co.id/software-development/berapa-harga-pembuatan-website-dan-aplikasi-mobile/) — e-commerce/LMS standar | 60 – 80 man-day | di bawah — menegaskan ini bukan e-commerce biasa |

Estimasi 163–234 man-day jatuh persis di kategori *custom software development*
pasar Indonesia. Ini adalah validasi terkuat bahwa lingkup website ini bukan
"website", melainkan **sistem informasi custom**.

---

## 4. Harga pasar jasa pembuatan website di Indonesia

### 4.1 Empat pasar yang berbeda (jangan dicampur)

| Pasar | Isi khas | Rentang harga (satu kali bayar) |
|---|---|---|
| **A. Template / CMS jadi** | WordPress, 1–100 halaman, plugin, tanpa logika bisnis | Rp 300 ribu – Rp 20 juta |
| **B. Custom ringan + CMS** | Desain custom, Laravel/Node, CMS sederhana, sedikit logika | Rp 20 juta – Rp 50 juta |
| **C. Aplikasi web custom / sistem informasi** | Login & role, workflow, database relasional, CRUD kompleks, laporan | Rp 50 juta – Rp 250 juta |
| **D. Pengadaan / enterprise** | Integrasi, audit, SLA, dokumen pengadaan | Rp 250 juta – Rp 1 miliar+ |

Website GenBI Jatim berada di **Pasar C**, dengan beberapa elemen Pasar D (tooling
rilis, provenance, dokumen keputusan). Ini yang membuat patokan "website organisasi
Rp 1 juta" tidak relevan.

### 4.2 Harga per segmen penyedia (Pasar A & B)

**Freelance / mahasiswa:** Rp 99.000 – Rp 1.500.000
- Sribu kategori company profile: [mulai Rp 99.000](https://www.sribu.com/id/website-development/website-company-profile)
- Fastwork company profile: [mulai Rp 200.000](https://fastwork.id/web-development/company-profile); website sekolah: [mulai Rp 200.000](https://fastwork.id/web-development/school)
- Resolusiweb "Custom Statis" 1 halaman tanpa admin panel: [Rp 300.000](https://resolusiweb.com/jasa-pembuatan-website-company-profile)
- Naevaweb paket sekolah 1: [Rp 495.000/tahun](https://naevaweb.com/website-sekolah)

**Freelancer profesional:** Rp 800.000 – Rp 4.000.000
- CodeF Starter (1 halaman): [mulai Rp 800.000](https://codef.id/jasa/jasa-pembuatan-website-company-profile/)
- KUNcreative Paket Hemat (5 halaman, termasuk copywriting): [Rp 1.500.000](https://kunbanun.com/creative/website-company-profile/)
- Resolusiweb WP Hemat (5 halaman): [Rp 1.900.000](https://resolusiweb.com/jasa-pembuatan-website-company-profile)
- Jogja Media Web Medium (9–10 halaman, "cocok untuk Profil LSM"): [Rp 2.000.000](https://jogjamediaweb.com/pembuatan-website-lembaga-organisasi)
- Iniwebsitemu company profile lengkap: [Rp 2.000.000 – Rp 4.000.000](https://iniwebsitemu.com/artikel/harga-jasa-pembuatan-website-company-profile)

**Agensi kecil / studio:** Rp 2.000.000 – Rp 12.000.000
- Resolusiweb WP Advanced (20 halaman): [Rp 3.900.000](https://resolusiweb.com/jasa-pembuatan-website-company-profile)
- KUNcreative Paket Bisnis Pro (30 halaman): [Rp 6.500.000](https://kunbanun.com/creative/website-company-profile/)
- CodeF Custom (full-stack Laravel/Node/React): [Rp 8.000.000](https://codef.id/jasa/jasa-pembuatan-website-company-profile/)
- Resolusiweb WP Supreme (100 halaman): [Rp 19.000.000](https://resolusiweb.com/jasa-pembuatan-website-company-profile)

**Agensi mapan / enterprise (menyentuh Pasar C):** Rp 10.000.000 – Rp 100.000.000+
- Aplikasi Dagang — Website Kampus Premium: [Rp 40.000.000 – Rp 80.000.000+](https://aplikasidagang.co.id/jasa-pembuatan-website-kampus/)
- Aplikasi Dagang — Kampus Kustom (SIAKAD, modul alumni, perpustakaan digital): [mulai Rp 50.000.000](https://aplikasidagang.co.id/jasa-pembuatan-website-kampus/)
- Ngerank — Website Custom / Web App: [Rp 20.000.000 – Rp 100.000.000++](https://ngerank.id/biaya-pembuatan-website/)
- KiosMaya — Website Perusahaan: [Rp 5.000.000 – Rp 35.000.000](https://kiosmaya.com/pasar-industri-jasa-pembuatan-website-di-indonesia-2025/)
- Jogja Software — Custom Web App (e-learning, sistem booking): [Rp 20.000.000 – Rp 100.000.000+](https://jogjasoftware.net/berapa-harga-pembuatan-software-website-aplikasi/)
- Jogja Software — Sistem Menengah (integrasi, analitik, autentikasi): [$10.000 – $50.000](https://jogjasoftware.net/berapa-harga-pembuatan-software-website-aplikasi/) (≈ Rp 160 juta – Rp 800 juta)
- Digisolf — Aplikasi Menengah: [Rp 50.000.000 – Rp 150.000.000](https://www.digisolf.com/blog/odoo-13/harga-jasa-pembuatan-aplikasi-mobile-2025-yang-wajib-kamu-ketahui-103)

**Pola penting:** **CMS/admin panel baru muncul sebagai fitur berbayar mulai
Rp 990.000 – Rp 2.500.000**, dan itu pun CMS WordPress — bukan CMS dengan peran,
scope, dan approval. Tidak ada satu pun vendor Pasar A/B yang menjual apa yang
dimiliki website ini.

**Harga aplikasi web custom per segmen software house** (Pasar C):

| Sumber | Sederhana | Menengah | Kompleks | Enterprise |
|---|---|---|---|---|
| [Jogja Software](https://jogjasoftware.net/berapa-harga-pembuatan-aplikasi-web-ini-faktor-penentunya/) | Rp 8 – 15 juta (form, booking, SI sederhana) | Rp 15 – 35 juta (CRM, inventory, dashboard) | Rp 35 – 70 juta+ (ERP, **multi-role**, integrasi API) | Rp 70 juta+ |
| [Appdev](https://appdev.co.id/kisaran-biaya-pembuatan-aplikasi-web-skala-kecil-dan-menengah-di-indonesia/) | Rp 10 – 30 juta | Rp 30 – 100 juta (dashboard, integrasi API pihak ketiga) | — | — |
| [SoftwareSeni](https://www.softwareseni.co.id/blog/biaya-jasa-pembuatan-aplikasi-berbasis-web) | — | **mulai Rp 125 juta** (statis + unit fungsional + API) | **hingga ~Rp 175 juta** (+ multi-pengguna, high load) | proposal **Rp 200 – 500 juta** |

> **Diskrepansi yang perlu diketahui:** untuk deskripsi fitur yang mirip, band
> SoftwareSeni (Rp 75–175 juta) berada jauh di atas Jogja Software/Appdev
> (Rp 8–100 juta). Ini bukan kontradiksi data, melainkan **segmen pasar yang
> berbeda**: SoftwareSeni melayani klien Australia/enterprise dan bersertifikat
> ISO 27001, sedangkan Jogja Software/Appdev melayani UMKM dan instansi daerah.
> Website GenBI Jatim lebih cocok dibandingkan dengan segmen kedua, tetapi
> kompleksitasnya mendekati segmen pertama.

**Butik/freelancer untuk aplikasi custom:** [Resolusiweb](https://resolusiweb.com/jasa-pembuatan-website-custom)
"Full Custom Web System" mulai Rp 2.000.000 **+ Rp 500.000/modul**;
[Anindyadev](https://anindyadev.com/view/jasa-pembuatan-aplikasi-custom) web app
multi-role (admin/kasir/manajer/gudang, export PDF/Excel, backup DB, garansi 6–12
bulan) mulai Rp 5.500.000; [Harun Studio](https://harunstudio.com/jasa/pembuatan-aplikasi/)
mulai Rp 5.000.000 **per fase modul inti**. Angka-angka ini adalah **lantai**, bukan
harga sistem jadi — Resolusiweb sendiri menulis *"Harga akhir menyesuaikan jumlah
halaman, modul, tingkat kesulitan, integrasi dan fitur."*

### 4.3 Harga untuk klien nirlaba / yayasan / kampus

- **Satu-satunya program nirlaba eksplisit yang ditemukan:** ARPATEAM menggratiskan
  website yayasan non-profit (harga normal [Rp 1.000.000/tahun](https://www.arpateam.com/harga-jasa-pembuatan-web-gratis-organisasi-yayasan-non-profit),
  perpanjangan Rp 750.000/tahun, hosting 50 MB). Ini menunjukkan bahwa di segmen
  *template*, harga nirlaba bisa mendekati nol — tapi isinya pun sebatas website
  profil dinamis 50 MB.
- **Diskon umum yang menyasar organisasi/pendidikan:** Jogja Media Web memotong
  25–33% untuk paket LSM/ormas/lembaga pemerintahan ([Medium Rp 2.000.000](https://jogjamediaweb.com/pembuatan-website-lembaga-organisasi));
  Naevaweb memotong 25% untuk sekolah.
- **Harga kampus:** [Rp 10 juta – Rp 80 juta+](https://aplikasidagang.co.id/jasa-pembuatan-website-kampus/), kustom mulai Rp 50 juta.
- **Tidak ditemukan** harga khusus untuk BEM/organisasi mahasiswa/komunitas di
  sumber mana pun. Tidak ada vendor yang memasang tarif nirlaba sebagai rate card
  terpisah.

**Kesimpulan 4.3:** diskon nirlaba di pasar Indonesia nyata tapi dangkal —
biasanya 25–33%, bukan 80%. Yang gratis adalah template, bukan sistem custom.

### 4.4 Tarif tenaga kerja (dasar konversi man-day → harga)

**Tarif man-day Indonesia — satu-satunya sumber domestik yang mempublikasikan
pemisahan per senioritas.** [Badr Interactive](https://badr.co.id/software-development/berapa-harga-pembuatan-website-dan-aplikasi-mobile/)
(Mar 2025), menyebut "rata-rata di Indonesia":

| Jenis developer | Rate per man-day |
|---|---|
| Junior | **Rp 800.000 – Rp 1.500.000** |
| Mid-level | **Rp 1.500.000 – Rp 2.500.000** |
| Senior | **Rp 2.500.000 – Rp 4.000.000** |

Formula resmi sumber tersebut:
`Budget Proyek = Jumlah Estimasi Mandays × Jumlah Developer × Rate Mandays`.
Contoh dari sumber: e-commerce 80 mandays × 2 developer × Rp 2.000.000 = **Rp 320.000.000**.

**Tarif per jam:**

| Sumber | Segmen | Tarif/jam |
|---|---|---|
| [SoftwareSeni](https://www.softwareseni.co.id/blog/biaya-jasa-pembuatan-aplikasi-berbasis-web) | Freelancer independen Indonesia | Rp 100.000 – Rp 800.000 |
| [Hostinger](https://www.hostinger.com/id/tutorial/estimasi-biaya-pembuatan-website/) | Jasa web developer profesional | Rp 110.000 – Rp 250.000 |
| [Matthews Wong](https://www.matthewswong.com/id/blog/freelance-pricing-indonesia/) | Contoh *floor rate* Jakarta | Rp 195.000 |
| [Solusi Cipta Media](https://solusiciptamedia.com/pod) | Retainer "Programmer on Demand" | ~Rp 47.500 – Rp 50.000 |
| [BuildWithAngga](https://buildwithangga.com/tips/5-strategy-naikin-income-freelance-web-developer-2026) | Contoh productized service | setara Rp 650.000 – Rp 1.250.000/hari |

**Retainer / sewa developer bulanan:**

| Sumber | Skema | Harga |
|---|---|---|
| [Solusi Cipta Media](https://solusiciptamedia.com/pod) | 1 programmer, 40 jam/bulan | Rp 2.000.000/bulan |
| [Solusi Cipta Media](https://solusiciptamedia.com/pod) | 2 programmer, 80 jam/bulan | Rp 3.800.000/bulan |
| [Badr Interactive](https://badr.co.id/software-development/berapa-harga-pembuatan-website-dan-aplikasi-mobile/) | 1 developer dedicated (agile) | Rp 35.000.000/bulan |

**Gaji bulanan (basis biaya, bukan harga jual):** [Dealls](https://dealls.com/pengembangan-karir/gaji-programmer)
menyebut junior Rp 5–8 juta, mid Rp 8–15 juta, senior Rp 15–30 juta+ per bulan;
[Jobstreet](https://id.jobstreet.com/id/career-advice/role/programmer/salary)
menyebut rata-rata nasional programmer Rp 4,25–7 juta/bulan. Rentang ini adalah
**biaya tenaga kerja**, bukan harga jual ke klien.

**Tarif klien internasional (pembanding, bukan tarif domestik):**
[Lemon.io](https://lemon.io/rate-calculator/indonesia/) (snapshot Q3 2026, 182
kontrak): mid $25/jam, senior $35/jam, strong senior $41/jam —
[Upwork](https://www.upwork.com/hire/web-application-freelancers/id/) $9–20/jam.

**Konsekuensi penting untuk estimasi:** rate man-day (harga jual agensi) **tidak
sama** dengan gaji bulanan. Senior man-day Rp 2,5–4 juta/hari setara Rp 50–80
juta/bulan pada 20 hari kerja — jauh di atas gaji senior pasar (Rp 15–30 juta).
Selisih itu adalah margin agensi untuk PM, QA, desain, dan overhead. Jadi:

- untuk **harga jual** ke klien, pakai rate man-day (Rp 800 ribu – 4 juta/hari);
- untuk **biaya membangun sendiri**, pakai gaji bulanan (Rp 5 – 30 juta/bulan).

### 4.5 Harga pengadaan instansi publik (LPSE/SPSE) — pembanding terkuat

Ini satu-satunya kategori data di mana **harga yang benar-benar dianggarkan negara**
dipublikasikan, dan karena itu pembanding paling tidak bias untuk website
berkompleksitas tinggi. HPS bersifat tidak rahasia (Perpres 46/2025 Pasal 26).

| Nama paket | Instansi | Tahun | HPS |
|---|---|---|---|
| Pembuatan Website Gakkum KESDM | Kementerian ESDM, Ditjen Gakkum | 2026 | **Rp 199.995.000** |
| Jasa Pembuatan Website Sistem Manajemen Talenta Nasional Seni Budaya | Kementerian Kebudayaan | 2025 | **Rp 190.143.000** |
| Pengembangan Website Setjen berbasis Microservices | Kementerian Dalam Negeri | 2026 | Rp 473.881.200 |
| Pengembangan Website Kementerian | Kementerian ATR/BPN | 2026 | Rp 374.611.222 |
| Pembuatan Website Program Beasiswa Tangerang Gemilang | Kab. Tangerang, Setda | 2025 | Rp 72.105.000 |
| Tenaga Ahli Website Development | Kementerian Koperasi | 2026 | Rp 96.000.000 |
| Pengembangan Website Jurusan | Politeknik Negeri Malang | 2025 | **Rp 99.829.515** |
| Pembuatan Aplikasi Tracer Study & Career Portal berbasis Website | Politeknik Negeri Malang | 2025 | **Rp 45.000.000** |
| Sistem Informasi dan Website SDGs Center | Universitas Andalas | 2026 | **Rp 42.457.500** |
| Pengembangan Website Kementerian PANRB | Kementerian PANRB | 2026 | Rp 49.950.000 (kontrak Rp 49.499.999) |

Sumber: [spse.inaproc.id](https://spse.inaproc.id/nasional/nontender/10354264000/pengumumanpl)
dan mirror SPSE (lihat daftar sumber). Catatan: HPS ≠ nilai kontrak; kontrak
menang biasanya di bawah HPS.

**Pola:** pengembangan website di level **unit/jurusan/program** dianggarkan
**Rp 42 – 100 juta**; di level **kementerian/portal** **Rp 190 – 475 juta**.
Website GenBI Jatim — platform lintas sembilan komisariat dengan CMS berperan dan
alur approval — berada di antara keduanya, lebih dekat ke kelompok bawah.

### 4.6 Biaya tambahan yang sering muncul

| Jenis | Angka | Sumber |
|---|---|---|
| Penambahan halaman | Rp 150.000 – Rp 400.000/halaman | [Resolusiweb](https://resolusiweb.com/jasa-pembuatan-website-company-profile) |
| Penambahan modul (web system custom) | mulai Rp 500.000/modul | [Resolusiweb](https://resolusiweb.com/jasa-website-organisasi) |
| CMS/admin panel sebagai add-on | Rp 500.000 – Rp 3.000.000 | [Iniwebsitemu](https://iniwebsitemu.com/artikel/harga-jasa-pembuatan-website-company-profile) |
| Animasi & micro-interaction | Rp 1.000.000 – Rp 4.000.000 | [Iniwebsitemu](https://iniwebsitemu.com/artikel/harga-jasa-pembuatan-website-company-profile) |
| Multi-bahasa | Rp 1.000.000 – Rp 3.000.000 | [Iniwebsitemu](https://iniwebsitemu.com/artikel/harga-jasa-pembuatan-website-company-profile) |
| Pelatihan admin | 1–2 sesi, umumnya termasuk di paket tinggi | [CodeF](https://codef.id/jasa/jasa-pembuatan-website-company-profile/), [Resolusiweb](https://resolusiweb.com/jasa-pembuatan-website-company-profile) |
| Upgrade framework versi mayor | biaya terpisah, tidak termasuk maintenance | [Resolusiweb](https://resolusiweb.com/jasa-maintenance-website) |
| Hosting/VPS untuk paket custom | sering **belum termasuk** | [Resolusiweb](https://resolusiweb.com/jasa-website-organisasi) |

---

## 5. Rekomendasi harga

### 5.1 Tiga jalur perhitungan

**Jalur 1 — bottom-up per modul (harga jual jasa, Indonesia):**

| Modul | Harga jual |
|---|---|
| Permukaan publik lengkap (10 halaman + design system + animasi) | Rp 15 – 30 juta |
| CMS 28 halaman + RBAC multi-scope + approval + audit | Rp 40 – 70 juta |
| Impor keanggotaan Excel (mapping, pratinjau, klasifikasi) | Rp 10 – 18 juta |
| Pipeline media (WebP, galeri, cover, video) | Rp 6 – 10 juta |
| API + domain model (142 endpoint, 35 model, kontrak versioned) | Rp 25 – 45 juta |
| Tooling rilis & deployment (Docker, provenance, manifest, restore drill, CI) | Rp 15 – 30 juta |
| Onboarding data nyata (153 proker, 431 foto, 623 anggota, rekonsiliasi) | Rp 10 – 20 juta |
| Tes (77 file) + dokumentasi (20 ADR, runbook) + pelatihan admin | Rp 15 – 30 juta |
| **Total** | **Rp 136 – 223 juta** |

**Jalur 2 — man-day × tarif pasar Indonesia** (rate [Badr Interactive](https://badr.co.id/software-development/berapa-harga-pembuatan-website-dan-aplikasi-mobile/)):

| Rate | 163 man-day | 234 man-day |
|---|---|---|
| Junior Rp 800.000 – 1.500.000 | Rp 130 – 245 juta | Rp 187 – 351 juta |
| Mid Rp 1.500.000 – 2.500.000 | Rp 245 – 408 juta | Rp 351 – 585 juta |
| Senior Rp 2.500.000 – 4.000.000 | Rp 408 – 652 juta | Rp 585 – 936 juta |

Rentang penuh **Rp 130 – 936 juta** — terlalu lebar untuk dipakai langsung, karena
bergantung pada senioritas yang ditugaskan. Angka realistis untuk proyek ini di
segmen software house menengah adalah **Rp 245 – 400 juta** (mid-level, 1–2 orang);
di segmen butik/freelancer senior **Rp 130 – 250 juta** (junior–mid, tarif bawah).

**Jalur 3 — pembanding pasar (top-down):**
- Software house kecil/butik: **Rp 8 – 25 juta**
- Software house menengah: **Rp 35 – 100 juta**
- Software house besar: **Rp 125 – 300 juta** (SoftwareSeni: minimum proyek Rp 125 juta, sangat kompleks ~Rp 175 juta)
- Pengadaan instansi — website unit/jurusan/program: **Rp 42 – 100 juta** (HPS)
- Pengadaan instansi — website kementerian/portal: **Rp 190 – 475 juta** (HPS)
- Man-day Badr untuk kategori custom software: **Rp 80 – 960 juta**

**Titik temu ketiga jalur:**

| Basis | Hasil |
|---|---|
| Bottom-up per modul | Rp 136 – 223 juta |
| Man-day (butik/freelancer senior) | Rp 130 – 250 juta |
| Man-day (software house menengah) | Rp 245 – 400 juta |
| Band software house menengah–besar | Rp 35 – 300 juta |
| HPS pengadaan website instansi | Rp 42 – 475 juta |

**Rentang yang paling banyak didukung bukti: Rp 125 – 250 juta.** Angka tunggal
yang paling dipertahankan dan paling konservatif di dalam rentang itu:
**Rp 150 juta** — setara ±163 man-day × Rp 920.000, yaitu tarif junior–mid pasar
Indonesia, bukan tarif senior.

### 5.2 Harga menurut skenario

| Skenario | Harga wajar | Dasar |
|---|---|---|
| **A.** Dinilai sebagai "paket website organisasi" (template WordPress) | Rp 3 – 20 juta | Pasar A; **bukan apel-ke-apel** — mengabaikan 90% sistem |
| **B.** Butik / freelancer senior, harga khusus organisasi/CSR | **Rp 45 – 90 juta** | man-day junior–mid tarif bawah + diskon nirlaba 30–50% |
| **C.** Software house menengah — **harga pasar wajar** | **Rp 125 – 250 juta** | titik temu jalur 1–3; band software house besar mulai Rp 125 juta |
| **D.** Instansi/korporat + garansi & support 1 tahun | Rp 200 – 350 juta | man-day mid–senior × 163–234 md |
| **E.** Nilai penggantian internal (replacement cost) | Rp 150 – 275 juta | biaya membangun ulang dari nol, termasuk tooling & data |
| **F.** Pembanding pengadaan: HPS website unit/jurusan politeknik & universitas | Rp 42 – 100 juta | [SPSE](https://spse.inaproc.id/nasional/nontender/10336662000/pengumumanpl) |
| **G.** Pembanding pengadaan: HPS website kementerian | Rp 190 – 475 juta | [SPSE](https://spse.inaproc.id/esdm/nontender/10881724000/pengumumanpl) |

**Rekomendasi:** patok **Rp 150 juta** sebagai harga pasar wajar (konservatif, di
batas bawah rentang Rp 125–250 juta). Bila pembelinya adalah organisasi
nirlaba/kepengurusan GenBI dengan anggaran terbatas, angka yang masuk akal adalah
**Rp 60 – 90 juta** — yaitu skenario B di atas. Angka Rp 60–90 juta itu juga persis
berada di rentang HPS pengadaan website unit/jurusan politeknik dan universitas
(Rp 42–100 juta), jadi bukan angka "diskon teman", melainkan harga yang memang
lazim dibayar lembaga pendidikan Indonesia untuk sistem sejenis.

**Angka tunggal yang direkomendasikan: Rp 150 juta** (harga pasar wajar) —
atau **Rp 75 juta** bila konteksnya organisasi nirlaba beranggaran terbatas.

### 5.3 Jika ditanya "harganya berapa?" oleh pihak lain

- **Ke Bank Indonesia / instansi / sponsor CSR:** Rp 150 – 250 juta (pembanding
  pengadaannya jelas: HPS website unit Rp 42–100 juta, website kementerian
  Rp 190–475 juta).
- **Ke korkom/komisariat GenBI lain yang ingin sistem serupa:** **Rp 15 – 40 juta
  per lisensi** + Rp 3 – 6 juta/tahun hosting & dukungan. Alasannya: biaya marginal
  menyalin sistem yang sudah jadi hampir nol, jadi harga tidak boleh dihitung dari
  man-day awal; tapi tetap jauh lebih mahal daripada template karena ini sistem
  siap pakai dengan data dan alur kerja.
- **Ke sesama mahasiswa/organisasi tanpa anggaran:** Rp 0 – 10 juta (biaya
  operasional saja). Ini keputusan sosial, bukan harga pasar.

### 5.4 Yang membuat harga naik / turun

**Menaikkan:** data produksi sudah termuat dan terverifikasi (153 proker, 623
anggota, restore drill lulus); 77 file tes sebagai bukti mutu; 20 ADR dan runbook
sebagai bukti tata kelola; tooling rilis yang mengurangi risiko operasional;
multi-periode sehingga sistem tetap dipakai kepengurusan berikutnya.

**Menurunkan:** pembeli tunggal dan nirlaba; tidak ada SLA/kontrak dukungan;
dependency sudah berumur (Next.js 16/React 19 akan tertinggal); aset brand dan domain
masih di `codebyreno.my.id`, bukan domain resmi organisasi; satu pengembang tunggal
(risiko *bus factor* 1).

---

## 6. Biaya tahunan (operasional)

### 6.1 Komponen nyata

| Komponen | Biaya/tahun | Sumber |
|---|---|---|
| Domain `.my.id` — **yang dipakai sekarang** | Rp 3.000 – 9.900 (promo tahun 1) → **renewal Rp 25.000 – 35.000** | [Rumahweb](https://www.rumahweb.com/domain-murah/), [DomaiNesia](https://www.domainesia.com/domain-id/) |
| Domain `.co.id` (alternatif resmi organisasi) | Rp 270.000 – 300.000 | [Rumahweb](https://www.rumahweb.com/domain-murah/), [IDwebhost](https://idwebhost.com/domain-murah) |
| Domain `.or.id` (yayasan/organisasi sosial) | Rp 48.900 – 55.000 | [DomaiNesia](https://www.domainesia.com/harga-domain/) |
| Domain `.id` | Rp 99.000 (thn 1) → renewal Rp 249.000 | [DomaiNesia](https://www.domainesia.com/domain-id/) |
| **VPS yang benar-benar dipakai** — Tencent Lighthouse 2 vCPU / 4 GB / 60 GB / 30 Mbps / 1.536 GB | ±Rp 460.000 (tahun pertama, promo $28,8) → ±Rp 1.150.000 (tahun ke-2, ±$72) | 🧠 Hindsight memory *Infrastruktur dan deployment* |
| VPS alternatif — Biznet Gio NEO Lite MS 4.2 (2 vCPU / 4 GB / 60 GB) | Rp 1.668.000 (Rp 139.000/bln; Rp 125.100/bln dengan DISKON10) | [Biznet Gio](https://www.biznetgio.com/pricelist) |
| VPS alternatif — IDwebhost 4 GB / Rumahweb VPS KVM L (2 vCPU, 4 GB) | Rp 2.628.000 / Rp 2.940.000 | [IDwebhost](https://idwebhost.com/vps-murah), [Rumahweb](https://www.rumahweb.com/vps-murah/) |
| SSL/TLS | Rp 0 (Cloudflare Tunnel / Let's Encrypt); DV berbayar Rp 99.000–107.333 bila tidak pakai tunnel | [Cloudflare](https://www.cloudflare.com/plans/free/), [Rumahweb](https://www.rumahweb.com/ssl-murah/) |
| Ingress Cloudflare Tunnel + Zero Trust Free | Rp 0 (≤50 pengguna); Cloudflare Pro ~$20/bln bila perlu | [Cloudflare](https://www.cloudflare.com/plans/free/) |
| Email bisnis (opsional) | Rp 287.000 – 1.411.000 per akun (Titan Mail Rp 23.900–99.900/bln) | [Rumahweb](https://www.rumahweb.com/email-bisnis/) |
| Backup off-host terenkripsi (opsional) | Rp 600.000 – 1.440.000 (Rp 50.000–120.000/bln, 5–20 GB) | [Badoystudio](https://badoystudio.com/jasa-backup-wordpress/) |
| **Subtotal infrastruktur** | **Rp 0,5 – 3,0 juta/tahun (konfigurasi sekarang)**, Rp 2,0 – 5,0 juta/tahun bila pakai VPS lokal Indonesia + backup + email | |

Catatan: kuota transfer Tencent 1.536 GB/bulan cukup untuk egress origin ±24 KB
per pageview (HTML saja, dengan Cache Rule Cloudflare untuk `/_next/image`), tetapi
**tanpa** Cache Rule itu egress melonjak ke ratusan Mbps dan paket 30 Mbps tidak
cukup — ini risiko operasional nyata, bukan sekadar biaya.

### 6.2 Maintenance / pemeliharaan

**Apakah benar "10–20% dari biaya pembuatan"?** Konvensinya ada di pasar
Indonesia, tetapi **bukan standar resmi dan rentangnya tidak seragam**:

| Sumber | Persentase | Konteks |
|---|---|---|
| [Badr Interactive](https://badr.co.id/business-insights/biaya-custom-software-enterprise/) | **15 – 20%** | custom software enterprise |
| [Amatek](https://blogs.amatek.co.id/) | 15 – 20% | blog vendor (sekunder) |
| [Beriklan.co.id](https://beriklan.co.id/blog/harga-web-jakarta/) | **10 – 15%** | update keamanan & backup |
| [Cycent](https://www.cycent.co.id/berapa-sih-biaya-membuat-aplikasi-cari-tahu-yuk/) | **20 – 30%** | biaya proyek umum |
| [SoftwareSeni](https://www.softwareseni.co.id/blog/biaya-jasa-pembuatan-aplikasi-berbasis-web) | **10 – 25%** | perbaikan bug pasca-rilis |

Tidak ada asosiasi industri, standar akuntansi, atau regulasi yang menetapkan angka
ini. Perlakukan sebagai **konvensi tidak resmi yang bervariasi (10–30%)**.

**Harga pasar paket maintenance di Indonesia:**

| Penyedia | Paket | Harga |
|---|---|---|
| [Juraganweb](https://juraganweb.com/jasa-maintenance-website-murah/) | Basic / Pro / Advanced | Rp 349.000 / Rp 499.000 / Rp 999.000 per bulan |
| [Budi Haryono](https://budiharyono.id/jasa/jasa-maintenance-website/) | Starter / Bisnis / Profesional / Enterprise | Rp 250.000 / Rp 750.000 / Rp 1.500.000 / Rp 5.000.000 per bulan |
| [Malakatech](https://malakatech.com/kelola-website/) | Basic / Business / Pro Growth | Rp 350.000 / Rp 750.000 / Rp 1.500.000 per bulan |
| [Resolusiweb](https://resolusiweb.com/jasa-maintenance-website) | Newbie / Custom Basic / Custom Advanced | Rp 275.000 / Rp 1.200.000 / Rp 4.400.000 per bulan |
| [Nex-i](https://www.nex-i.com/jasa-pembuatan-website-harga-murah/) | Custom website (tahunan) | Rp 4.500.000 / Rp 6.500.000 / Rp 9.000.000 per tahun |
| [Appdev](https://appdev.co.id/kisaran-biaya-pembuatan-aplikasi-web-skala-kecil-dan-menengah-di-indonesia/) | Paket pemeliharaan aplikasi | Rp 2 – 10 juta per bulan |

Yang **tidak** termasuk dalam maintenance menurut penyedia: fitur/modul baru,
integrasi API, upgrade framework versi mayor, server, domain, dan lisensi pihak
ketiga.

**Patokan wajar untuk sistem ini:** maintenance tahunan = **10–20% dari harga
build**. Untuk harga build Rp 150 juta → **Rp 15 – 30 juta/tahun**. Bila pemilik
hanya butuh monitoring, patch keamanan, dan backup, angkanya bisa ditekan ke
**Rp 6 – 12 juta/tahun** (Rp 500 ribu – 1 juta/bulan, setara paket entry–mid pasar).

### 6.3 Total biaya kepemilikan tahunan

| Tingkat layanan | Biaya/tahun |
|---|---|
| Minimal (infrastruktur saja, tanpa jasa) | **Rp 0,5 – 3,0 juta** (konfigurasi sekarang) |
| Standar (infrastruktur + monitoring, patch, backup) | **Rp 6 – 12 juta** |
| Terkelola penuh (di atas + dukungan konten & perubahan kecil) | **Rp 14 – 24 juta** |

---

## 7. Sumber

### 7.1 Harga paket website, company profile, organisasi

1. Resolusiweb — Jasa Pembuatan Website Company Profile. <https://resolusiweb.com/jasa-pembuatan-website-company-profile>
2. Resolusiweb — Jasa Pembuatan Website Organisasi / Yayasan. <https://resolusiweb.com/jasa-website-organisasi>
3. Resolusiweb — Jasa Pembuatan Website Custom Development. <https://resolusiweb.com/jasa-pembuatan-website-custom>
4. Resolusiweb — Jasa Maintenance Website. <https://resolusiweb.com/jasa-maintenance-website>
5. CodeF — Jasa Pembuatan Website Company Profile. <https://codef.id/jasa/jasa-pembuatan-website-company-profile/>
6. KUNcreative — Website Company Profile. <https://kunbanun.com/creative/website-company-profile/>
7. KUNcreative — Maintenance Website & Optimasi SEO. <https://kunbanun.com/creative/maintenance-website/>
8. Jogja Media Web — Website Lembaga atau Organisasi. <https://jogjamediaweb.com/pembuatan-website-lembaga-organisasi>
9. Naevaweb — Jasa Pembuatan Website Sekolah. <https://naevaweb.com/website-sekolah/>
10. ARPATEAM — Web Gratis Organisasi Yayasan Non-Profit. <https://www.arpateam.com/harga-jasa-pembuatan-web-gratis-organisasi-yayasan-non-profit> *(diverifikasi langsung, 13 Okt 2026)*
11. Iniwebsitemu — Harga Jasa Pembuatan Website Company Profile. <https://iniwebsitemu.com/artikel/harga-jasa-pembuatan-website-company-profile>
12. Ngerank — Biaya Pembuatan Website. <https://ngerank.id/biaya-pembuatan-website/>
13. KiosMaya — Pasar Industri Jasa Pembuatan Website di Indonesia 2025. <https://kiosmaya.com/pasar-industri-jasa-pembuatan-website-di-indonesia-2025/>
14. Aplikasi Dagang — Jasa Pembuatan Website Kampus. <https://aplikasidagang.co.id/jasa-pembuatan-website-kampus/>
15. Jogja Software — Harga Pembuatan Software, Web & Aplikasi. <https://jogjasoftware.net/berapa-harga-pembuatan-software-website-aplikasi/>
16. Digisolf — Harga Jasa Pembuatan Aplikasi 2025. <https://www.digisolf.com/blog/odoo-13/harga-jasa-pembuatan-aplikasi-mobile-2025-yang-wajib-kamu-ketahui-103>
17. Fastwork — Company Profile. <https://fastwork.id/web-development/company-profile>
18. Fastwork — Website Sekolah. <https://fastwork.id/web-development/school>
19. Sribu — Website Company Profile. <https://www.sribu.com/id/website-development/website-company-profile>
20. Vlobs — Jasa Pembuatan Website Yayasan. <https://vlobs.com/jasa-pembuatan-website-yayasan/>

### 7.2 Harga aplikasi web custom, man-day, dan tarif tenaga kerja

21. Badr Interactive — Estimasi Biaya Pembuatan Website dan Aplikasi Mobile (Mar 2025). <https://badr.co.id/software-development/berapa-harga-pembuatan-website-dan-aplikasi-mobile/>
22. Badr Interactive — Biaya Custom Software Enterprise. <https://badr.co.id/business-insights/biaya-custom-software-enterprise/>
23. SoftwareSeni — Biaya Pembuatan Aplikasi Berbasis Web. <https://www.softwareseni.co.id/blog/biaya-jasa-pembuatan-aplikasi-berbasis-web>
24. Appdev — Kisaran Biaya Pembuatan Aplikasi Web Skala Kecil dan Menengah. <https://appdev.co.id/kisaran-biaya-pembuatan-aplikasi-web-skala-kecil-dan-menengah-di-indonesia/>
25. Jogja Software — Harga Pembuatan Aplikasi Web: Estimasi Biaya & Faktor Penentu. <https://jogjasoftware.net/berapa-harga-pembuatan-aplikasi-web-ini-faktor-penentunya/>
26. Anindyadev — Jasa Pembuatan Website, Web App & Aplikasi Mobile. <https://anindyadev.com/view/jasa-pembuatan-aplikasi-custom>
27. Harun Studio — Jasa Pembuatan Aplikasi Web Custom. <https://harunstudio.com/jasa/pembuatan-aplikasi/>
28. Nusacomtech — Website Desa: Biaya Pembuatan. <https://www.nusacomtech.co.id/p/website-desa:-manfaat,-fungsi,-kebutuhan,-dan-biaya-pembuatan>
29. Solusi Cipta Media — Programmer on Demand (retainer). <https://solusiciptamedia.com/pod>
30. Matthews Wong — Penetapan Harga Freelance sebagai Developer Indonesia. <https://www.matthewswong.com/id/blog/freelance-pricing-indonesia/>
31. Dealls — Gaji Programmer di Indonesia 2026. <https://dealls.com/pengembangan-karir/gaji-programmer>
32. Jobstreet Indonesia — Gaji Programmer. <https://id.jobstreet.com/id/career-advice/role/programmer/salary>
33. Robert Walters — Salary Survey Indonesia. <https://www.robertwalters.co.id/our-services/salary-survey.html>
34. Lemon.io — Software Developer Rate Indonesia (Q3 2026). <https://lemon.io/rate-calculator/indonesia/>
35. Upwork — Web Application Developers in Indonesia. <https://www.upwork.com/hire/web-application-freelancers/id/>

### 7.3 Pengadaan instansi publik (LPSE/SPSE) — pembanding terkuat

36. SPSE — Pembuatan Website Gakkum KESDM (HPS Rp 199.995.000). <https://spse.inaproc.id/esdm/nontender/10881724000/pengumumanpl>
37. SPSE — Website Sistem Manajemen Talenta Nasional Seni Budaya, Kem. Kebudayaan (HPS Rp 190.143.000). <https://spse.inaproc.id/nasional/nontender/10354264000/pengumumanpl>
38. SPSE — Pengembangan Website Jurusan Polinema (HPS Rp 99.829.515). <https://spse.inaproc.id/nasional/nontender/10336662000/pengumumanpl>
39. SPSE — Tracer Study & Career Portal Polinema (HPS Rp 45.000.000). <https://spse.inaproc.id/nasional/nontender/10122747000/pengumumanpl>
40. SPSE — Sistem Informasi dan Website SDGs Center Universitas Andalas (HPS Rp 42.457.500). <https://spse.inaproc.id/unand/nontender/10924095000/pengumumanpl>
41. SPSE — Website Program Beasiswa Tangerang Gemilang (HPS Rp 72.105.000). <https://spse.inaproc.id/tangerangkab/nontender/10485588000/pengumumanpl>
42. SPSE — Pengembangan Website Kementerian PANRB (HPS Rp 49.950.000). <https://spse.inaproc.id/menpan/nontender/10921021000/pengumumanpl>
43. SPSE — Tenaga Ahli Website Development, Kementerian Koperasi (HPS Rp 96.000.000). <https://spse.inaproc.id/nasional/nontender/10794607000/pengumumanpl>
44. SPSE — ATS HRIS Universitas Indonesia (HPS Rp 931.937.500). <https://spse.inaproc.id/ui/nontender/1729190/pengumumanpl>
45. Perpres 46/2025 (dasar HPS tidak rahasia, Pasal 26). <https://peraturan.bpk.go.id/Download/380134/Peraturan%20Presiden%20Nomor%2046%20Tahun%202025.pdf>
46. TenderKita — Pengembangan Website Setjen berbasis Microservices, Kemendagri (HPS Rp 473.881.200). <https://tenderkita.com/tender/pengembangan-website-setjen-berbasis-microservices/>

### 7.4 Infrastruktur, domain, maintenance

47. Rumahweb — Daftar Harga Domain. <https://www.rumahweb.com/domain-murah/>
48. Rumahweb — VPS Murah. <https://www.rumahweb.com/vps-murah/>
49. Rumahweb — SSL Murah. <https://www.rumahweb.com/ssl-murah/>
50. Rumahweb — Email Bisnis. <https://www.rumahweb.com/email-bisnis/>
51. DomaiNesia — Domain .ID. <https://www.domainesia.com/domain-id/>
52. DomaiNesia — Daftar Harga Domain. <https://www.domainesia.com/harga-domain/>
53. IDwebhost — Domain Murah. <https://idwebhost.com/domain-murah>
54. IDwebhost — VPS Murah. <https://idwebhost.com/vps-murah>
55. Biznet Gio — Daftar Harga Cloud Server, VPS dan Hosting. <https://www.biznetgio.com/pricelist>
56. Hostinger — Estimasi Biaya Pembuatan Website. <https://www.hostinger.com/id/tutorial/estimasi-biaya-pembuatan-website/>
57. Hostinger — Biaya Maintenance Website. <https://www.hostinger.com/id/tutorial/biaya-maintenance-website/>
58. Cloudflare — Free Plan. <https://www.cloudflare.com/plans/free/>
59. Badoystudio — Jasa Backup WordPress. <https://badoystudio.com/jasa-backup-wordpress/>
60. Juraganweb — Jasa Maintenance Website. <https://juraganweb.com/jasa-maintenance-website-murah/>
61. Budi Haryono — Jasa Maintenance Website. <https://budiharyono.id/jasa/jasa-maintenance-website/>
62. Malakatech — Kelola Website. <https://malakatech.com/kelola-website/>
63. Nex-i — Jasa Pembuatan Website. <https://www.nex-i.com/jasa-pembuatan-website-harga-murah/>
64. Beriklan — Harga Web Jakarta. <https://beriklan.co.id/blog/harga-web-jakarta/>
65. Cycent — Biaya Membuat Aplikasi. <https://www.cycent.co.id/berapa-sih-biaya-membuat-aplikasi-cari-tahu-yuk/>

### 7.5 Sumber internal repo

66. `docs/deployment-readiness-report.md` — laporan kesiapan deployment (11 Okt 2026).
67. `docs/production-deployment.md` — runbook deployment produksi.
68. `CONTEXT.md` — glosarium domain (349 baris).
69. `docs/adr/` — 20 ADR keputusan arsitektur.
70. Hindsight knowledge page *Infrastruktur dan deployment* — VPS Tencent, biaya tahun pertama/kedua, topologi Cloudflare Tunnel, status live.
71. `https://genbijatim.codebyreno.my.id` — verifikasi HTTP 200 (13 Okt 2026).

### Catatan keterbatasan

- Seluruh angka pasar adalah **harga yang dipublikasikan vendor**, bukan data
  transaksi teraudit. Banyak di antaranya harga promo berjalan yang bisa berbeda
  20–100% dari harga normal; untuk biaya operasional, pakai kolom renewal.
- Listing individual marketplace (Fastwork, Sribu, Projects.co.id) tidak dapat
  dibaca karena dirender JavaScript; hanya headline "mulai dari" yang terverifikasi.
- Beberapa sumber adalah blog vendor yang menjual jasa terkait (bias potensi);
  harga paket mereka sendiri relatif dapat dipercaya, klaim "rentang pasar" tidak.
- **Diskrepansi band harga tidak dapat direkonsiliasi.** Untuk deskripsi fitur yang
  mirip, band berkisar dari Rp 8 juta (Jogja Software "sederhana") hingga Rp 125
  juta+ (SoftwareSeni "kompleksitas sedang"). Faktor pembeda yang tidak selalu
  dinyatakan: lokasi vendor, segmen klien, apakah PM/QA/desain termasuk, dan apakah
  angkanya harga jual atau biaya.
- **Metode man-day dan metode band harga berbeda 2–10×.** Man-day menghitung biaya
  tim penuh; band harga adalah harga jual di segmen tertentu. Keduanya disajikan
  terpisah, tidak direkonsiliasi.
- **Angka pengadaan adalah HPS/pagu, bukan nilai kontrak final.** Nilai kontrak
  menang biasanya di bawah HPS.
- **Tidak ada tarif per fitur** yang dipublikasikan di pasar Indonesia (mis.
  "audit log = Rp X"). Estimasi per modul di Bagian 5.1 adalah turunan dari anchor
  yang dipublikasikan, bukan kutipan harga vendor.
- Persentase maintenance **bukan standar resmi**; 10–15%, 15–20%, dan 20–30%
  semuanya ditemukan, semuanya dari blog agensi.
- Tidak ada sumber riset pasar independen (asosiasi industri/lembaga riset) yang
  ditemukan; Robert Walters dan Lemon.io adalah pengecualian sebagian (survei/kontrak).
- Estimasi man-day di Bagian 3 adalah penilaian ahli berbasis inventaris repo,
  bukan hasil pengukuran waktu aktual. Validasi silangnya dengan patokan Badr
  (100–240 man-day untuk custom software) ada di Bagian 3.
