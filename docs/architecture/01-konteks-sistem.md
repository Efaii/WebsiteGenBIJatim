---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Aktor, sistem eksternal, dan batas platform GenBI Jatim (C4 level 1)
prasyarat: Tidak ada
---

# 01 — Konteks sistem

Platform web GenBI (Generasi Baru Indonesia) Koordinator Komisariat Jawa Timur. Satu situs publik dan satu CMS di belakangnya, dipakai sembilan komisariat untuk mempublikasikan program kerja, berita, profil kepengurusan, dan data awardee.

## Masalah yang diselesaikan

Sebelum platform ini, data sembilan komisariat tersebar di spreadsheet dan folder foto yang tidak saling terhubung. Situs ini menyatukannya menjadi satu sumber publik, dengan satu aturan penting: data yang tampil di halaman publik harus sudah melewati approval, sementara data yang belum disetujui tetap tersimpan dan dapat direview.

Konsekuensi arsitekturalnya — dan ini yang menjelaskan sebagian besar kompleksitas sistem:

1. **Dua audiens dengan kebutuhan berlawanan.** Pengunjung publik hanya boleh melihat konten `PUBLISHED`; operator CMS harus bisa melihat draf, revisi, dan data yang masih ditinjau. Karena itu setiap entitas punya status publikasi terpisah dari status pelaksanaannya, dan setiap endpoint punya dua bentuk: publik dan CMS.
2. **Scope akses berlapis tiga.** Komisariat, periode kepengurusan, dan divisi. Satu akun terikat pada kombinasinya, dan sebagian besar bug yang mahal di sistem ini berbentuk "data periode lain bocor ke halaman yang salah". Karena itu scope tidak diperiksa di satu tempat saja.
3. **Histori tidak boleh hilang.** Periode yang sudah selesai tetap dapat dibaca, dan koreksi terhadapnya hanya boleh dilakukan admin global dengan alasan tercatat. Ini menghasilkan konsep "periode ditutup" sebagai gerbang terpisah dari hak akses.

## Aktor

| Aktor | Siapa | Yang dilakukan di sistem |
|---|---|---|
| **Pengunjung publik** | Siapa saja, tanpa login | Membaca beranda, profil, berita, daftar komisariat, program kerja, awardee, mengirim pesan kontak |
| **Admin global** | Pengelola tingkat Korkom | Semua approval lintas komisariat, konten beranda & profil, akun operator, koreksi periode tertutup, daftar program kerja lintas komisariat beserta Proposal/LPJ |
| **Sekretaris umum** | Akun bersama per komisariat-periode | Menulis/mengajukan berita komisariatnya, mengelola data awardee untuk disetujui, menelusuri program kerja lintas komisariat |
| **Sekretaris divisi** | Akun bersama per komisariat-periode-divisi | Membuat program kerja baru untuk divisinya, menulis berita, menelusuri program kerja lintas komisariat |

Ketiga peran CMS memakai permukaan aplikasi yang sama; yang berbeda adalah **scope** dan **daftar transisi status** yang boleh mereka picu. Rincian matriks izin ada di `reference/` (tahap 3) — dokumen ini hanya menetapkan siapa aktornya.

Istilah di atas didefinisikan formal di [`../../CONTEXT.md`](../../CONTEXT.md). Gunakan istilah dari sana, jangan sinonim.

## Sistem eksternal

| Sistem | Ketergantungan | Sifat |
|---|---|---|
| **MySQL 8.4** | Penyimpanan seluruh data domain | Wajib. Aplikasi menolak siap (`/ready` gagal) tanpa koneksi |
| **Cloudflare** | TLS, cache edge, dan ingress lewat tunnel | Wajib di topologi produksi terpilih |
| **Penyimpanan berkas lokal** | Foto program kerja, sampul berita, Proposal/LPJ | Wajib. Volume Docker, bukan object storage |
| **Sumber Excel Program Kerja** | Impor data awal program kerja dari workbook | Hanya saat bootstrap, bukan ketergantungan runtime |
| **Sumber Excel Membership/Awardee** | Impor data awardee per periode | Berkala, dijalankan operator |

Tidak ada queue, message broker, cache store terpisah, maupun layanan email transaksional. Pengiriman kredensial akun dilakukan dengan menampilkan tautan sekali pakai yang dienkripsi, bukan lewat email — keputusan ini tercatat di ADR terkait akun operator.

## Diagram konteks

```mermaid
flowchart TB
    publik["Pengunjung publik"]
    admin["Admin global<br/>Korkom"]
    sekum["Sekretaris umum<br/>komisariat-periode"]
    sekdiv["Sekretaris divisi<br/>komisariat-periode-divisi"]

    subgraph platform["Platform GenBI Jatim"]
        web["Web publik + CMS"]
        api["API"]
        db[("MySQL 8.4")]
        files[("Berkas media<br/>lokal / volume")]
        web --> api
        api --> db
        api --> files
    end

    cf["Cloudflare<br/>TLS, cache, tunnel"]
    excel["Workbook Excel<br/>program kerja & awardee"]

    publik -->|"HTTPS"| cf
    admin -->|"HTTPS"| cf
    sekum -->|"HTTPS"| cf
    sekdiv -->|"HTTPS"| cf
    cf --> web
    excel -.->|"impor saat bootstrap"| api
```

Garis putus-putus menandakan ketergantungan yang hanya terjadi pada saat operator menjalankan impor, bukan selama sistem melayani permintaan.

## Batas platform

**Di dalam cakupan** — berlaku sebagai batas saat menilai sebuah perubahan:

- Situs publik: beranda, profil korwil per periode, berita, daftar & detail komisariat, program kerja, awardee, kontak.
- CMS: approval seluruh entitas, penulisan berita, pengelolaan program kerja dan revisinya, impor membership, pengelolaan akun operator beserta kredensialnya, koreksi periode tertutup.
- Media: unggah, pemrosesan gambar, penyajian publik versus privat.
- Seluruh gate rilis: migrasi skema, verifikasi backup, bukti readiness.

**Di luar cakupan** — jangan diasumsikan ada:

- Pendaftaran publik. Akun CMS dibuatkan, tidak dibuat sendiri.
- Login individual. Semua akun CMS adalah akun bersama berbasis jabatan, sehingga audit hanya dapat mengidentifikasi scope akun, bukan orang.
- Object storage atau CDN media. Berkas dilayani dari disk VPS.
- Pencarian lintas entitas. Pencarian yang ada bersifat per-daftar.
- Notifikasi (email/push) untuk perubahan status. Status hanya terlihat saat membuka CMS.

## Keputusan terkait

Konteks di atas menjelaskan mengapa sejumlah keputusan diambil. Yang paling sering relevan saat bekerja di sistem ini:

- [`../adr/0019-docker-compose-vps-deployment.md`](../adr/0019-docker-compose-vps-deployment.md) — topologi deployment yang dipilih.
- [`../adr/0015-satu-area-admin-kanonik-di-admin.md`](../adr/0015-satu-area-admin-kanonik-di-admin.md) — mengapa CMS berada di satu area, bukan tersebar.
- [`../adr/0016-berita-ditulis-sekretaris-komisariat.md`](../adr/0016-berita-ditulis-sekretaris-komisariat.md) — mengapa penulisan berita melekat pada sekretaris.
- [`../adr/0020-konten-profil-cms-per-periode.md`](../adr/0020-konten-profil-cms-per-periode.md) — mengapa profil dikelola per periode.
- [`../adr/0018-konten-profil-korwil-statis-disengaja.md`](../adr/0018-konten-profil-korwil-statis-disengaja.md) — bagian profil yang sengaja tidak dapat diedit.

Lanjutkan ke [02 — Container](02-container.md) untuk melihat bagaimana konteks ini diwujudkan sebagai proses yang berjalan.
