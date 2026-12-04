---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Proses runtime, topologi deployment, jalur permintaan, dan penyimpanan media (C4 level 2)
prasyarat: 01-konteks-sistem.md
---

# 02 — Container

Empat container yang berjalan di produksi, ditambah satu container sekali-jalan dan satu opsional. Dokumen ini menjelaskan apa peran masing-masing, bagaimana permintaan mengalir, dan di mana berkas benar-benar tersimpan.

## Peta container

```mermaid
flowchart TB
    browser["Peramban pengunjung / operator"]
    cf["Cloudflare<br/>TLS berakhir di edge"]
    tunnel["cloudflared<br/>profil opsional"]
    caddy["caddy<br/>gerbang tunggal :80/:443"]

    subgraph vps["VPS — jaringan privat, hanya Caddy membuka port"]
        web["web<br/>Next.js 16 standalone :3000"]
        api["api<br/>Express :5000"]
        db[("db<br/>MySQL 8.4 :3306")]
        preflight["preflight<br/>sekali jalan, lalu keluar"]
        volpub[("api_public<br/>/data/public")]
        volpriv[("api_private<br/>/data/private")]
        voldb[("mysql_data")]
    end

    browser -->|"HTTPS"| cf
    cf -->|"tunnel"| tunnel
    tunnel --> caddy
    caddy -->|"/api/* · /uploads/* · /health · /ready"| api
    caddy -->|"semua path lain"| web
    api --> db
    api --> volpub
    api --> volpriv
    preflight --> db
    db --- voldb
```

Pembagian path yang sebenarnya — termasuk mengapa `/uploads/proker/*` diarahkan ke web, bukan api — ada di tabel [Jalur permintaan](#jalur-permintaan) di bawah. Urutan pencocokannya penting: **aturan pertama yang cocok menang**.

Dua hal di diagram itu mudah terlewat dan keduanya mahal bila salah:

1. **`preflight` bukan layanan yang tetap hidup.** Ia berjalan sekali, memeriksa guard migrasi dan status skema, lalu keluar. Container `api` menunggu `condition: service_completed_successfully`, jadi API tidak akan pernah start bila preflight gagal. Melakukan debug pada `api` yang tidak mau naik berarti membaca log `preflight` lebih dulu.
2. **Web melayani sebagian `/uploads`.** Galeri program kerja lama tersimpan di dalam image web (`apps/web/public`), bukan di volume API. Karena itu Caddy memilah `/uploads/proker/*` ke `web:3000` dan `/uploads/*` sisanya ke `api:5000`. Menambah koleksi media baru tanpa memperbarui aturan Caddy akan menghasilkan 404 yang membingungkan.

## Tanggung jawab tiap container

| Container | Peran | Batas yang perlu diingat |
|---|---|---|
| **caddy** | Satu-satunya gerbang masuk. Routing berdasarkan path, batas ukuran body 55 MB, kompresi | Tidak menangani TLS sendiri di topologi terpilih — TLS berakhir di Cloudflare |
| **web** | Merender halaman publik dan CMS, meneruskan cookie sesi ke API | Tidak pernah menjadi sumber kebenaran sesi; tidak menyimpan data domain |
| **api** | Seluruh logika domain, otorisasi, akses database, penyajian media publik dan privat | Satu-satunya pemilik skema; satu-satunya penulis database |
| **db** | MySQL 8.4, `lower_case_table_names=1` | Wajib `lower_case_table_names=1`; selisih nilai ini membuat skema tidak konsisten |
| **preflight** | Guard migrasi + pemeriksaan kesiapan skema sebelum API naik | Gagal di sini berarti API tidak pernah start |
| **cloudflared** | Ingress tunnel, aktif hanya dengan profil `tunnel` | Bila dipakai, Caddy tidak boleh membuka 80/443 ke host |

## Jalur permintaan

Aturan routing didefinisikan di `Caddyfile` dan berlaku berurutan (aturan pertama yang cocok menang):

| Path | Tujuan | Cache-Control yang dipasang |
|---|---|---|
| `/uploads/proker/*/<64-hex>.webp` | `web:3000` | `public, max-age=31536000, immutable` |
| `/uploads/proker/*` (lainnya) | `web:3000` | `public, max-age=0, must-revalidate` |
| `/uploads/*` | `api:5000` | `public, max-age=86400` |
| `/api/*`, `/health`, `/ready` | `api:5000` | diteruskan apa adanya dari API |
| semua path lain | `web:3000` | diteruskan dari Next.js |

Pemisahan `immutable` pada nama berkas ber-hash versus `must-revalidate` pada nama berkas lain adalah alasan mengapa unggahan lama tetap aman di-cache lama: nama ber-hash dijamin tidak berubah isinya.

## Topologi deployment

Topologi yang dipilih: **Cloudflare Tunnel sebagai ingress**, TLS berakhir di edge Cloudflare, `cloudflared` meneruskan ke `http://caddy:80` di jaringan privat. Caddy berjalan sebagai HTTP biasa dengan `auto_https=off` dan blok situs berawalan `http://`.

Konsekuensi yang harus diingat saat mengubah konfigurasi:

- Blok situs Caddy **wajib** berawalan `http://`. Tanpa itu Caddy menganggap hostname sebagai HTTPS dan hanya mendengarkan di 443, sehingga origin tunnel yang menunjuk ke port 80 mati. Ini pernah mematikan deployment dan tercatat di komentar `Caddyfile`.
- `auto_https` hanya menerima nilai sah (`off`, `disable_redirects`, `disable_certs`, `ignore_loaded_certs`, `prefer_wildcard`). Nilai `on` tidak sah dan membuat Caddy restart-loop.
- `NEXT_PUBLIC_API_URL` di-*bake* saat build image. Mengganti domain berarti membangun ulang image web, bukan sekadar mengubah environment.

Prosedur operasionalnya ada di [`../production-deployment.md`](../production-deployment.md); keputusan topologinya di [`../adr/0019-docker-compose-vps-deployment.md`](../adr/0019-docker-compose-vps-deployment.md).

## Penyimpanan media

Ini bagian sistem yang paling sering disalahpahami, karena ada **lima namespace dan dua root** untuk hal yang di permukaan terlihat sama-sama "gambar".

| Domain | Root | Bentuk path | Dilayani oleh |
|---|---|---|---|
| Galeri program kerja (managed) | `PUBLIC_STORAGE_ROOT` | `/uploads/program/{programId}/{uuid}.webp` | static API |
| Galeri program kerja (staged, belum publish) | `PRIVATE_STORAGE_ROOT` | `program/{programId}/{uuid}.webp` | endpoint API ber-otorisasi |
| Proposal/LPJ program kerja | `PRIVATE_STORAGE_ROOT` | `private/program/{programId}/{uuid}.pdf` | endpoint API ber-otorisasi, dikirim sebagai unduhan |
| Sampul & galeri berita | privat saat staging, publik setelah publish | `staged/news/{uuid}.webp` → `news/{uuid}.webp` | static API |
| Media beranda & profil | `PUBLIC_STORAGE_ROOT` | `/uploads/home/…`, `/uploads/{dir-profil}/{periode}/{uuid}.webp` | static API |
| Foto program kerja lama | **di dalam image web** | `/uploads/proker/{slug}/{id}/fotoN.webp` | `web:3000` lewat Next public |

Aturan yang berlaku untuk semuanya:

- Berkas masuk lewat `multer` dengan `memoryStorage`, divalidasi berdasarkan **magic bytes**, bukan `Content-Type` dari klien, lalu gambar diubah ke WebP dengan `sharp`.
- Setiap path relatif di-resolve lewat `resolveWithin()`, yang menolak path apa pun yang keluar dari root-nya. Jangan menyusun path berkas sendiri tanpa melewati fungsi itu.
- Root penyimpanan default bersifat **relatif terhadap `process.cwd()`**. Menjalankan proses dari direktori berbeda memindahkan root secara diam-diam. Di produksi keduanya diisi eksplisit (`/data/public`, `/data/private`) justru untuk menghindari ini.
- Media tidak ikut ke dalam image API. Saat deploy baru, isi volume `api_public` dan `api_private` harus dipindahkan terpisah; bila tidak, `/ready` gagal.

## Kesehatan dan observabilitas

| Endpoint | Arti | Perilaku gagal |
|---|---|---|
| `GET /health` | Liveness. Proses hidup dan menerima koneksi | Selalu 200 selama proses berjalan |
| `GET /ready` | Readiness. Database, konfigurasi runtime, root penyimpanan dapat ditulis, dan konfigurasi pengiriman kredensial | 503 bila salah satu gagal |

`/ready` adalah yang dipakai healthcheck Docker dan yang harus diperiksa lebih dulu saat situs tampak hidup tetapi tidak melayani data. `/health` yang 200 hanya berarti prosesnya belum mati.

Log keluar ke stdout container; tidak ada berkas log atau agregator. `docker compose logs -f api` adalah satu-satunya cara membacanya. Bukti gate rilis (migrasi, readiness, verifikasi produksi) ditulis sebagai berkas JSON ke `artifacts/` dan ke `MIGRATION_EVIDENCE_DIR` pada host.

## Ketergantungan antar container

Urutan start bukan preferensi, melainkan rantai yang ditegakkan Docker:

```
db (healthy) → preflight (selesai sukses) → api (healthy) → web (healthy) → caddy
```

Konsekuensinya saat men-debug: bila `caddy` tidak naik, penyebabnya hampir selalu berada di hulu rantai ini, bukan pada Caddy.

Lanjutkan ke [03 — Peta modul](03-peta-modul.md) untuk melihat isi di dalam container `web` dan `api`.
