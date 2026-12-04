---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Rilis ke VPS — build image, urutan start, pemindahan media, verifikasi pasca-deploy, dan rollback
prasyarat: ../architecture/02-container.md
---

# 01 — Deployment

Ringkasan prosedur rilis. Runbook lengkap dengan perintah spesifik ada di [`../production-deployment.md`](../production-deployment.md) — dokumen itu pemilik urutan detailnya; halaman ini menjelaskan **mengapa** urutannya demikian dan apa yang gagal bila dilewati.

## Topologi yang dipilih

Cloudflare Tunnel sebagai ingress, TLS berakhir di edge Cloudflare, `cloudflared` meneruskan ke `http://caddy:80` di jaringan privat. Caddy berjalan sebagai HTTP biasa dengan `auto_https=off`.

Konsekuensinya, dan ini bukan detail kosmetik:

- Blok situs Caddy **wajib** berawalan `http://`. Tanpa itu Caddy menganggap hostname sebagai HTTPS dan hanya mendengarkan di 443, sehingga origin tunnel yang menunjuk ke port 80 mati. Ini pernah mematikan deployment.
- `auto_https` hanya menerima nilai sah (`off`, `disable_redirects`, `disable_certs`, `ignore_loaded_certs`, `prefer_wildcard`). Nilai `on` tidak sah dan membuat Caddy restart-loop.
- `docker-compose.yml` **wajib** meneruskan `CADDY_AUTO_HTTPS` ke container. Tanpa itu Caddy memakai nilai cadangan di `Caddyfile`.
- API tidak mempublikasikan port apa pun. Sifat ini dijaga `scripts/deployment-config.test.mjs`, dan menjadi dasar kepercayaan pada header `CF-Connecting-IP` untuk rate limit.

## Rantai start

```
db (healthy) → preflight (selesai sukses) → api (healthy) → web (healthy) → caddy
```

`preflight` bukan layanan tetap. Ia berjalan sekali, menjalankan tiga pemeriksaan, lalu keluar:

```sh
node scripts/check-migration-mode.mjs \
  && node scripts/check-schema-readiness.mjs \
  && prisma migrate status
```

`api` menunggu `condition: service_completed_successfully`. Artinya **API tidak akan pernah start bila preflight gagal**, dan `caddy` tidak akan naik bila api atau web belum sehat.

Saat mendiagnosis stack yang tidak naik, baca dari hulu: `docker compose logs preflight` lebih dulu, bukan `caddy`.

## Langkah rilis

Urutannya mengikat karena beberapa langkah memeriksa hasil langkah sebelumnya.

### 1. Siapkan konfigurasi

```powershell
Copy-Item .env.production.example .env.production
# isi seluruh nilai; jangan ada placeholder yang tersisa
npm run verify:production-env
```

Validator menolak template yang masih berisi placeholder. CI melakukan hal yang sama dengan mengisi salinan sekali-pakai.

### 2. Bangun image

```powershell
docker compose --env-file .env.production build
```

`NEXT_PUBLIC_API_URL` di-*bake* saat langkah ini sebagai `https://${SITE_DOMAIN}/api`. **Mengganti domain berarti membangun ulang image web**, bukan sekadar restart.

### 3. Pindahkan media

**Langkah yang paling sering terlupakan.** Media tidak ikut ke dalam image.

Isi `api_public` (setara `apps/api/public/uploads`) dan `api_private` (`apps/api/private/uploads`) harus disalin ke volume masing-masing, lalu kepemilikannya diselaraskan dengan uid container API:

```sh
docker run --rm -v genbi-jatim_api_public:/data alpine chown -R 1000:1000 /data
```

Bila dilewati, `/ready` mengembalikan 503 dan gambar 404. Gejalanya khas: **situs tampak hidup, data teks benar, semua gambar hilang**.

### 4. Jalankan dengan urutan ketergantungan

```powershell
docker compose --env-file .env.production up -d
```

Jangan memaksa `api` naik lebih dulu. Bila `preflight` gagal, membiarkannya gagal adalah hasil yang benar.

### 5. Verifikasi

| Pemeriksaan | Perintah | Harapan |
|---|---|---|
| Readiness | `curl https://<domain>/ready` | 200 |
| Liveness | `curl https://<domain>/health` | 200 |
| Data publik | `curl https://<domain>/api/v1/commissariats` | Ada isi |
| Halaman utama | buka di peramban | Render, gambar tampil |
| CMS | login | Berhasil masuk |

Tambahkan smoke HTTP menyeluruh bila tersedia kredensial:

```powershell
$env:API_URL="https://<domain>"; npm run test:e2e
```

`/health` 200 hanya berarti proses hidup. **`/ready` adalah pemeriksaan yang sesungguhnya** — ia memeriksa database, konfigurasi runtime, kemampuan menulis kedua root, dan konfigurasi pengiriman kredensial.

## Peringatan memori

Ketiga layanan punya plafon memori eksplisit karena host produksi 1,9 GB:

| Layanan | `mem_limit` |
|---|---|
| `db` | 768m |
| `api` | 448m |
| `web` | 512m |

Tujuannya agar proses yang kabur dibunuh di cgroup-nya sendiri, bukan memicu OOM seluruh host yang akan ikut mematikan MySQL dan situs.

Gejala plafon tercapai: container restart berulang tanpa pesan aplikasi yang jelas (killed, bukan crash). Periksa `docker stats` sebelum menaikkan plafon — menaikkannya tanpa mengukur hanya memindahkan OOM ke tetangga.

## Rollback

| Yang dirilis ulang | Perlu rebuild? | Catatan |
|---|---|---|
| Kode api/web | Ya | `IMAGE_TAG` baru |
| Konfigurasi env | Tidak | `docker compose up -d` cukup, kecuali `NEXT_PUBLIC_*` |
| `NEXT_PUBLIC_API_URL` / `SITE_URL` | **Ya** | Di-bake saat build |
| Migrasi database | — | **Rollback aplikasi tidak membatalkan migrasi.** Migrasi yang sudah diterapkan harus dibatalkan dengan migrasi baru |

Poin terakhir yang paling penting: repo ini memakai migrasi forward-only. Tidak ada `migrate down`. Sebelum menerapkan migrasi ke produksi, pastikan backup database ada dan drill pemulihannya sudah dibuktikan — lihat [`02-backup-restore.md`](02-backup-restore.md).

## Yang tidak boleh dilakukan

- **Jangan `docker compose down -v`.** Flag `-v` menghapus volume, termasuk `mysql_data` dan kedua volume media.
- **Jangan merilis tanpa `verify:production-env`.** API gagal-tertutup saat boot bila konfigurasi tidak sah, dan gejalanya adalah container yang berulang kali restart.
- **Jangan menyalakan profil `tunnel` dan mempublikasikan 80/443 sekaligus.** Topologi tunnel mengasumsikan Caddy tidak terbuka ke host.
- **Jangan mengubah domain di `.env.production` lalu hanya me-restart.** Image web masih memegang domain lama di bundelnya.
