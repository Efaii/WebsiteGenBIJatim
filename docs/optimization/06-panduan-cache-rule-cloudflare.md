# 06 — Panduan memasang Cache Rule `/_next/image` di Cloudflare

**Tanggal:** 2026-10-28
**Domain:** `genbijatim.codebyreno.my.id`
**Zona Cloudflare:** `codebyreno.my.id` (plan **Free**)
**Prasyarat:** membaca `05-uji-bandwidth-cloudflare-cache.md` §5 dan `../../scripts/bandwidth-test/edge/rules.md` §2.
**Sumber:** semua langkah di bawah mengikuti dokumentasi resmi Cloudflare (URL ditulis per langkah).

---

## 1. Ringkasan: satu aturan, satu masalah

Situs ini sudah di-cache Cloudflare **berdasarkan ekstensi berkas**. Yang tidak pernah masuk cache adalah `/_next/image`, karena **path-nya tidak punya ekstensi** (ekstensinya ada di dalam query `?url=...`). Akibatnya setiap permintaan foto dari setiap pengunjung menembus uplink VPS.

Diukur pada produksi:

| | Sebelum | Sesudah (target) |
|---|---|---|
| `cf-cache-status` `/_next/image` | `DYNAMIC` | `HIT` |
| Biaya uplink origin per pageview | **648 KiB** | **~26 KiB** |
| Kapasitas @20 Mbps | 226 pageview/menit | ~5.600 pageview/menit |

> **Koreksi (revisi ini).** Baris "~26 KiB" adalah biaya **kelas `/_next/image` saja** pada cache hangat. Diukur langsung pada batas cloudflared veth di produksi, pageview nyata berbiaya **27,4 KB (pengunjung berulang) sampai ~64 KB (pengunjung baru)** — karena masih ada HTML (~27,4 KB) dan `/favicon.ico` (~33 KB, §14) yang menembus origin. Jadi aturan ini memangkas biaya **dari 648 KiB ke 27–64 KiB (−90% s.d. −96%)**. Rincian dan tabel kapasitasnya di §14 — **jangan** pakai angka tunggal 26 KiB.

**Yang dipasang hanya SATU aturan.** HTML sengaja tidak di-cache (lihat §10).

---

## 2. Peringatan sebelum mulai — baca dulu

> ### ⚠️ Jangan pernah memasang aturan `/_next/image` TANPA setelan Vary di §5.
>
> `/_next/image` **menegosiasikan format** berdasarkan header `Accept`. URL yang sama mengembalikan dua isi berbeda:
>
> ```
> Accept: image/avif,image/webp,...  -> 200  image/webp
> Accept: image/jpeg,image/png,...   -> 200  image/jpeg
> ```
>
> Cloudflare memberitahu hal ini lewat `Vary: Accept`, **tetapi setelan Vary pada Cache Rule mati secara default**. Dokumentasi resminya: *"If the `vary` object is omitted, this Cache Rules Vary setting is turned off."* Dan `accept` **tidak** termasuk dalam 10 header default cache key Cloudflare (`origin`, `x-http-method-override`, `x-http-method`, `x-method-override`, `x-forwarded-host`, `x-host`, `x-forwarded-scheme`, `x-original-url`, `x-rewrite-url`, `forwarded`).
>
> Artinya: kalau Anda memasang aturan eligible-saja, **cache key-nya hanya URL**. Pengunjung pertama menyimpan formatnya, dan **semua pengunjung berikutnya menerima format itu** — termasuk browser yang tidak bisa membaca WebP. Hasilnya gambar rusak, status tetap 200, dan origin tidak pernah ditanya lagi selama TTL. Ini sudah direproduksi di emulator lokal, bukan teori: lihat `rules.md` §2 "Proven, not asserted".

Konsekuensi praktis: **§3 dan §5 adalah satu paket.** Jangan deploy di antara keduanya.

---

## 3. Langkah di dashboard (panduan resmi)

Ikuti dokumentasi **Create a rule in the dashboard** — <https://developers.cloudflare.com/cache/how-to/cache-rules/create-dashboard/>

1. Buka dashboard Cloudflare, pilih zona **`codebyreno.my.id`**.
2. Masuk ke halaman **Cache Rules** (sidebar kiri: *Caching* → *Cache Rules*), atau langsung ke <https://dash.cloudflare.com/?to=/:account/:zone/caching/cache-rules>.
3. Pilih **Create rule**.
4. **Lewati** bagian template. Pilih **Custom filter expression**.
5. Isi **Rule name**: `Cache optimized images (/_next/image)`.
6. Di **When incoming requests match**, isi persis:

   | Field | Operator | Value |
   |---|---|---|
   | `URI Path` | `equals` | `/_next/image` |

   Kalau memakai **Edit expression**, tempel baris ini:

   ```
   http.request.uri.path eq "/_next/image"
   ```

   > **Kenapa `URI Path` dan bukan ekstensi berkas?** Cache Rules mencocokkan **string path**, bukan ekstensi. Justru karena itulah aturan ini bekerja: `/_next/image` tidak akan pernah cocok dengan aturan berbasis ekstensi, dan di sini kita memaksanya menjadi kandidat cache.

7. Di **Then** → **Cache eligibility**, pilih **Eligible for cache**.
8. **Edge TTL** → pilih **Ignore cache-control header and use this TTL**, lalu pilih **1 month**.
   Origin mengirim `Cache-Control: public, max-age=14400, must-revalidate` (4 jam). `override_origin` **mengabaikan** header itu; kalau Anda memilih `respect_origin`, Anda hanya mendapat 4 jam.
9. **Vary** → **lanjut ke §5. Jangan deploy sebelum §5 selesai.**
10. **Place at** / **Order** → kalau opsi ini **tidak muncul**, tidak apa-apa: itu berarti belum ada Cache Rule lain di zona ini, jadi urutan tidak relevan. Kalau muncul, biarkan di urutan paling atas (Order 1) supaya tidak tertimpa aturan lain.
11. Pilih **Deploy**.

> **Jangan deploy sebelum setelan Vary di §5 selesai.** Kalau terlanjur deploy tanpa Vary, jangan panik — ubah rule yang sama (Edit) dan tambahkan Vary-nya; selama belum ada pengunjung yang menerima format salah, tidak ada yang rusak. Kalau sudah terlanjur, ikuti §8 (rollback + purge).

Referensi setelan: <https://developers.cloudflare.com/cache/how-to/cache-rules/settings/>

---

## 4. Verifikasi bahwa ekspresi cocok

Sebelum deploy, pastikan aturan mengenai URL yang benar. Ekspresi di atas cocok untuk **semua** permintaan ke path `/_next/image`, apa pun query string-nya:

```
/_next/image?url=...&w=640&q=75    -> cocok
/_next/image?url=...&w=3840&q=75   -> cocok
/_next/image/foo                   -> TIDAK cocok (path-nya beda)
```

Ini yang diinginkan: `http.request.uri.path` **tidak** menyertakan query string, sehingga satu aturan menangkap seluruh 10 varian lebar × semua foto.

---

## 5. Setelan Vary — bagian yang membuat aturan ini aman

Masih di dalam rule yang sama, buka bagian **Vary**. Dokumentasi: <https://developers.cloudflare.com/cache/concepts/vary/>

Bagian Vary punya **dua tingkat**: satu pilihan utama, lalu daftar **per header**. Keduanya harus diisi.

**Tingkat 1 — pilihan utama (radio).** Pilih **Bypass caching**:

> *"Skip caching when the request has a header listed in the response's Vary header, but does not have a specific configuration (below)."*

Ini persis `default: {action: bypass}` — fail-safe untuk header Vary lain yang mungkin muncul di kemudian hari.

**Tingkat 2 — Per header configuration.** Klik **Add request header**, lalu isi barisnya:

| Kolom | Nilai |
|---|---|
| Request header name | `accept` |
| Behavior | **Normalize values** (disarankan) |

> **Baris ini tidak boleh dibiarkan kosong.** Kalau nama header dibiarkan kosong, dashboard menolak dengan *"Enter a request header name."* dan tombol deploy tetap terkunci.

| Header | Action | Keterangan |
|---|---|---|
| `default` (radio atas) | **Bypass caching** | Fail-safe: header lain apa pun yang muncul di `Vary` origin akan bypass, bukan membuat varian tidak aman |
| `accept` (baris per header) | **Normalize values** | Dengan allowlist media type |

Allowlist `media_types` (maksimal 10 entri):

```
image/webp
image/jpeg
image/avif
```

Bentuk JSON-nya (ini yang dipakai API di §6):

```json
"vary": {
  "default": { "action": "bypass" },
  "headers": {
    "accept": {
      "action": "normalize",
      "media_types": ["image/webp", "image/jpeg", "image/avif"]
    }
  }
}
```

**Kenapa ini benar.** `normalize` mereduksi header `Accept` yang beragam menjadi sejumlah kecil keranjang (huruf kecil → buang spasi → urutkan berdasar `q` → buang parameter → buang media type di luar allowlist). Browser yang mendukung WebP dan browser yang hanya bisa JPEG jatuh ke **keranjang berbeda**, jadi tidak mungkin saling menerima isi yang salah. `default: bypass` menutup sisanya.

**Kenapa `default` wajib.** Dokumentasi: *"If the `vary` object is present, `default` is required. An empty `vary` object is invalid."*

### Kalau Anda tidak ingin berpikir soal semantik normalisasi

Ganti `accept` menjadi **`Passthrough`** dan biarkan `default` = **Bypass**:

```json
"vary": {
  "default": { "action": "bypass" },
  "headers": { "accept": { "action": "passthrough" } }
}
```

`passthrough` memakai nilai header mentah sebagai pemilih versi cache, jadi **mustahil salah** — dua string `Accept` yang berbeda tidak akan pernah bertabrakan. Harganya: entri cache lebih banyak (satu per string `Accept` unik), jadi hit ratio lebih rendah. Di plan Free ini tetap kemenangan besar dan **tidak bisa salah**. Pilih ini kalau Anda menginginkan risiko paling kecil.

> **Catatan penting soal AVIF.** Saat ini Next.js hanya mengirim WebP (tidak ada `images.formats` di `apps/web/next.config.ts`, jadi defaultnya `['image/webp']`). `image/avif` tetap dicantumkan di allowlist supaya aman kalau nanti AVIF diaktifkan. **Kalau format di origin berubah, allowlist ini harus ikut berubah** — inilah kelemahan pendekatan ini, dan alasan Opsi C di §11 tetap relevan.

---

## 6. Alternatif: memasang lewat API

Kalau bagian **Vary** tidak muncul di UI dashboard Anda, pasang lewat API. Ini juga jalur yang lebih dapat diaudit.

Dokumentasi: <https://developers.cloudflare.com/cache/how-to/cache-rules/create-api/>

1. Ambil **Zone ID** (dashboard → zona → *Overview* → sidebar kanan) dan buat **API Token** dengan izin *Zone → Cache Rules → Edit*.
2. Baca ruleset yang ada supaya tidak menimpa aturan lain:

   ```bash
   curl -sS "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/rulesets/phases/http_request_cache_settings/entrypoint" \
     -H "Authorization: Bearer $CF_API_TOKEN"
   ```

3. Tambahkan rule berikut ke array `rules` (pertahankan rule yang sudah ada, dan beri `position` yang sesuai):

   ```json
   {
     "description": "Cache optimized images (/_next/image)",
     "expression": "http.request.uri.path eq \"/_next/image\"",
     "action": "set_cache_settings",
     "action_parameters": {
       "cache": true,
       "edge_ttl": { "mode": "override_origin", "default": 2592000 },
       "vary": {
         "default": { "action": "bypass" },
         "headers": {
           "accept": {
             "action": "normalize",
             "media_types": ["image/webp", "image/jpeg", "image/avif"]
           }
         }
       }
     }
   }
   ```

   `2592000` detik = 30 hari.

4. Kirim dengan `PUT` ke entrypoint yang sama.

> **Belum terverifikasi.** Bentuk `vary` di atas dibaca dari dokumentasi resmi dan ditiru oleh emulator lokal; **belum pernah dijalankan di zona Free ini**. Kalau API menolak `vary`, pakai `passthrough` (§5) atau lanjut ke Opsi C (§11).

> **Catatan purge untuk pemasangan lewat API.** Setelan Vary **bukan** custom cache key, jadi purge by URL dari dashboard tetap bekerja — dokumentasi menyatakan purge per URL menghapus **semua** varian sekaligus: *"Purging varied images instantly purges all content variants for that URL. […] The behavior is true regardless of purge type used, such as single file, tag, or hostname."* (<https://developers.cloudflare.com/cache/how-to/purge-cache/purge-varied-images/>). Yang **tidak** bisa di-purge lewat dashboard adalah cache key yang memuat header/cookie kustom — itulah alasan §5 tidak memakai custom cache key.

---

## 7. Verifikasi sesudah pemasangan

Jalankan skrip verifikasi yang sudah tersedia di repo:

```bash
bash scripts/bandwidth-test/edge/verify-rule.sh
```

Skrip ini keluar dengan **exit code 1** kalau mendeteksi keracunan cache, jadi bisa dipakai di CI atau sebelum/sesudah deploy.

**Kondisi SEBELUM (diukur 2026-10-28, inilah baseline Anda):**

```
--- WebP-capable client (Accept prefers webp) x3 ---
webp  run1  200 | image/webp | DYNAMIC
webp  run2  200 | image/webp | DYNAMIC
webp  run3  200 | image/webp | DYNAMIC

--- JPEG-only client (Accept excludes webp) x3 ---
jpeg  run1  200 | image/jpeg | DYNAMIC
jpeg  run2  200 | image/jpeg | DYNAMIC
jpeg  run3  200 | image/jpeg | DYNAMIC
```

**Yang harus Anda lihat SESUDAH:**

1. `DYNAMIC` → **`HIT`** pada permintaan kedua dan ketiga (yang pertama boleh `MISS`).
2. Baris `jpeg` **tetap** `image/jpeg`. **Kalau ada baris `jpeg` yang menampilkan `image/webp`, aturan Anda TIDAK AMAN — langsung rollback (§8).**

Lalu ukur ulang seluruh halaman:

```bash
node scripts/bandwidth-test/edge/cf-audit.mjs --json scripts/bandwidth-test/edge/after-audit.json
```

Skrip ini memeriksa setiap kelas aset tiga kali (dua kali hangat, sekali dingin dengan cache-buster) dan melaporkan `cf-cache-status`, `Age`, `Cache-Control`, `Vary`, dan ukuran byte. Yang dicari: `/_next/image` berpindah dari kelas "selalu menembus origin" ke kelas "di-cache di edge".

Baseline SEBELUM sudah disimpan di `scripts/bandwidth-test/edge/before-audit.json` supaya bisa dibandingkan langsung.

**Baseline beban realistis (300 pengunjung serentak) sudah diambil dan bersifat sekali-jalan** — begitu aturan terpasang, keadaan "sebelum" tidak bisa dibuat ulang. Angkanya ada di `scripts/bandwidth-test/realistic/README.md` §8 dan JSON mentahnya di `scripts/bandwidth-test/realistic/results/`:

| | hangat | dingin |
|---|---|---|
| Egress origin | 263.327.775 B | 252.505.153 B |
| Laju egress origin | 13,462 Mbps | **19,467 Mbps** (≈97% uplink) |
| **Byte origin / pageview** | **877.759 B (857 KiB)** | **841.684 B (822 KiB)** |
| `/_next/image` HIT | **0** dari 9.300 | **0** dari 9.300 |
| Pageview selesai | 300 / 300 | 300 / 300 |
| Keracunan cache | 0 dari 9.815 | 0 dari 9.837 |

**Sesudah aturan terpasang, ulangi dengan perintah yang identik** (lihat `scripts/bandwidth-test/realistic/README.md` §3 Step 2). Bandingkan **byte origin per pageview** dan **hit rate `/_next/image`** — jangan membandingkan wall clock atau req/s, karena `--duration` adalah batas waktu *mulai*, bukan penghenti paksa (§7 di README itu).

> **Jangan mengukur ulang sisi SEBELUM.** Situs ini produksi dan belum punya aturan cache, jadi uji beban konkurensi tinggi = gangguan nyata bagi pengunjung asli. Angka sebelum sudah terekam.

Terakhir, cek di dashboard **Caching → Cache Analytics**: hit rate zona harus naik dari **38,9%** ke sekitar **94%**.

---

## 8. Rollback

Kalau verifikasi §7 gagal (terutama kalau klien JPEG menerima WebP):

1. Dashboard → **Cache Rules** → rule `Cache optimized images (/_next/image)` → **Delete** (atau ubah Cache eligibility menjadi **Bypass cache** untuk menonaktifkan tanpa menghapus).
2. **Purge cache** agar entri yang sudah terlanjur salah tidak terus disajikan: **Caching → Configuration → Purge Cache → Purge Everything**. Dokumentasi: <https://developers.cloudflare.com/cache/how-to/purge-cache/>
   > Purge per URL sudah cukup kalau Anda tahu URL mana yang tercemar, karena purge menghapus **semua varian Vary** dari URL itu sekaligus: *"Purging varied images instantly purges all content variants for that URL. […] The behavior is true regardless of purge type used, such as single file, tag, or hostname."* (<https://developers.cloudflare.com/cache/how-to/purge-cache/purge-varied-images/>). Purge Everything dipakai kalau Anda tidak yakin URL mana yang tercemar.
3. Jalankan ulang `verify-rule.sh` dan pastikan kembali ke `DYNAMIC`.

Rollback ini aman dan tidak menyentuh VPS sama sekali.

---

## 9. Pre-warm sebelum acara trafik tinggi

Cache **dingin** jauh lebih mahal daripada cache hangat. Pada 500 pengunjung serentak, cache dingin memuncak **24 Mbps** sedangkan cache hangat **14 Mbps** (rata-rata 1 detik). Selisih itu belum menghitung efek trombone di §13.

Setelah aturan terpasang, hangatkan lebih dulu dengan meminta setiap URL `/_next/image` satu kali. Cara paling sederhana adalah membuka halaman utama sekali di browser setelah aturan aktif — permintaan pertama akan `MISS`, permintaan berikutnya `HIT`. Untuk memastikan seluruh 10 varian lebar ikut hangat, jalankan audit dua kali:

```bash
node scripts/bandwidth-test/edge/cf-audit.mjs --quiet --json /tmp/warm.json
```

Audit ini sudah melakukan probe hangat berurutan, jadi sekali jalan sudah menghangatkan kelas `/_next/image`. Lakukan sebelum momen ramai (pembukaan pendaftaran, pengumuman, dsb).

> **Catatan penting tentang arti "hangat".** Cloudflare punya banyak POP dan **masing-masing punya cache sendiri**. Menghangatkan dari satu lokasi hanya menghangatkan POP yang Anda lewati. Probe berulang dari mesin yang sama sering mendarat di colo berbeda (`CDG`, `HKG`, `MRS`, `SIN`, `NRT`, `FRA`), dan permintaan yang mendarat di POP yang belum pernah melihat URL itu akan tetap `MISS` — itu wajar, bukan tanda aturan gagal. Kalau Anda butuh angka hit rate yang bersih, catat akhiran `cf-ray` (kode colo) per permintaan dan hitung per colo, jangan campur.

---

## 10. Yang **TIDAK** boleh di-cache

> ### ⚠️ Jangan cache HTML.
>
> Next.js App Router mengirim `Vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch`. **Satu URL mengembalikan dua isi berbeda**: HTML penuh untuk kunjungan pertama, dan payload RSC untuk navigasi client-side.
>
> Bukti dari pengukuran: permintaan dengan header `RSC: 1` mengembalikan **175.907 B**, tanpa header itu **36.417 B**. Kalau HTML di-cache tanpa bypass `RSC` yang teruji, navigasi client-side bisa menerima HTML penuh (atau sebaliknya) dan **rusak**.
>
> Kalau nanti Anda tetap ingin mengejar HTML, aturannya harus **bypass ketika header `RSC` ada**. Untuk sekarang: **jangan.**

Halaman dinamis lain juga belum tertutup aturan ini, dan itu memang disengaja:

| Halaman | `Cache-Control` | Status |
|---|---|---|
| `/` | `s-maxage=60, stale-while-revalidate=...` | `DYNAMIC` (tapi prerendered) |
| `/commissariat` | `private, no-cache, no-store` | `DYNAMIC` |
| `/program/8` | `private, no-cache, no-store` | `DYNAMIC` |
| `/profil` | `private, no-cache, no-store` | `DYNAMIC` |

Catatan terpisah yang perlu Anda ketahui: **API memuncak di ~37–39 rps** apa pun konkurensinya (diukur sampai 100 konkuren: p99 15.301 ms). MySQL bukan penyebabnya (`Max_used_connections` hanya 12 dari 30). Jadi 500 orang membuka `/commissariat` serentak **tidak** ditolong aturan `/_next/image` — itu masalah terpisah. Homepage aman karena sepenuhnya prerendered (0 permintaan `/api`).

### `hero.mp4` bukan masalah uplink — jangan tertukar dengan masalah bandwidth

Pada pengukuran 300 pengunjung, tabel byte sisi klien terlihat mencurigakan: `REVALIDATED` = **752,446 MB dari 1.031,44 MB** (73%), dan `video-source` = **747,027 MB** untuk 300 pageview. Angka itu mudah disalahartikan sebagai biaya uplink kedua.

**Tidak demikian.** Diukur langsung pada batas cloudflared veth RX, 20 permintaan berturut-turut ke `/assets/videos/hero.mp4`:

| | Nilai |
|---|---|
| Byte sampai ke **klien** | **50.304.840 B** (20 × 2.515.242) |
| Byte menembus **uplink origin** | **31.299 B** (≈1,5 KB per permintaan) |

`hero.mp4` memang mengembalikan `cf-cache-status: REVALIDATED` dengan `Content-Length: 2515242` dan **tanpa header `Age`**, tetapi bodi 2,5 MB-nya dilayani dari cache edge; yang menembus origin hanya **revalidasi 304**. Permintaan `Range` juga bekerja (`206`, `content-range: bytes 0-1023/2515242`) dan juga `REVALIDATED`.

**Kesimpulan:** `hero.mp4` adalah masalah **byte klien**, bukan masalah **uplink origin**. Profil uplink origin tetap didominasi `/_next/image` (~545 KB dari 857 KB per pageview). Kalau nanti Anda ingin menekan kuota pengunjung, video hero adalah sasaran pertama — tetapi itu **tidak** akan mengubah angka uplink VPS di §1.

---

## 11. Opsi C — alternatif yang tidak butuh Cloudflare sama sekali

Kalau Anda ingin menghapus seluruh kelas risiko di atas, ada jalur yang tidak menyentuh konfigurasi Cloudflare: **pra-generate varian ukuran tetap, lalu sajikan sebagai berkas statis `.webp`.** Berkas `.webp` **sudah** di-cache Cloudflare berdasarkan ekstensi **hari ini** (`cf-cache-status: HIT`, tanpa aturan apa pun).

Diukur pada viewport 1920px, 31 gambar `/_next/image` sebenarnya hanya meminta lebar kecil:

| Lebar yang dipilih browser | Jumlah gambar |
|---|---|
| w=96 | 9 |
| w=256 | 12 |
| w=640 | 10 |
| **total** | **31 gambar = 558.360 B** |

Simulasi `sizes`/srcset ini cocok dengan browser Chrome asli (**577.542 B**, selisih 3,3%). Tidak ada satu pun gambar yang memilih w=1920 pada viewport 1920px — karena `sizes` mendeskripsikan lebar slot, bukan lebar layar.

Biaya disk untuk 7 foto homepage: **1.070 KiB** (0,47× ukuran sumber). Ekstrapolasi ke seluruh 767 gambar di disk: **~115 MiB**, sedangkan disk masih menyisakan ~13 GB.

**Untung:** tidak ada ketergantungan pada fitur Cloudflare yang belum terverifikasi, dan hasil uplink setara.
**Rugi:** ada pekerjaan kode (pipeline gambar + komponen gambar), dan foto baru dari CMS harus ikut membuat variannya.

Opsi A/B (§5) dan Opsi C tidak saling meniadakan — C boleh dikerjakan nanti sebagai lapis kedua.

---

## 12. Urutan kerja yang disarankan

1. Pasang rule (§3) **beserta** setelan Vary (§5) dalam satu kali deploy.
2. Verifikasi (§7). **Kalau klien JPEG menerima WebP → rollback (§8).**
3. Ukur ulang halaman dan Cache Analytics.
4. Perbaiki `/favicon.ico` (§14) — ini sisa biaya origin terbesar yang masih menembus uplink setiap pageview.
5. Baru putuskan soal upgrade VPS.

> **Koreksi (revisi ini).** Rekomendasi lama di langkah 4 menyebut "300 pengunjung butuh 6,5 Mbps". Angka itu berasal dari emulator dan **tidak** memuat biaya `/favicon.ico` yang selalu menembus origin. Pengukuran langsung pada batas cloudflared veth di produksi memberi **27,4 KB per pageview untuk pengunjung berulang** dan **~64 KB untuk pengunjung baru** (§14). Kapasitas @20 Mbps karena itu dihitung dari rentang itu, bukan dari 26 KiB. Lihat §14 untuk rinciannya.

---

## 13. Temuan: optimizer "trombone" — sumber gambar API diambil ulang lewat hostname publik

Ini temuan yang **belum** masuk ke perhitungan §1, dan menjelaskan kenapa cache dingin jauh lebih mahal daripada yang terlihat dari ukuran turunan.

### Mekanismenya

`apps/web/lib/utils.ts:18-20` membekukan origin media dari env:

```ts
const API_ORIGIN = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api").replace(/\/api\/?$/, "");
```

`API_MEDIA_PREFIXES` (`apps/web/lib/utils.ts:31-42`) berisi `["/uploads/profil/", "/uploads/home/", "/uploads/program/", "/api/v1/programs/"]`, dan `profileMediaSrc()` (`apps/web/lib/utils.ts:50-56`) mengubah path berprefiks itu menjadi **absolut**. Di produksi `docker-compose.yml:101` menyetel `NEXT_PUBLIC_API_URL: https://${SITE_DOMAIN}/api`, sehingga `API_ORIGIN` menjadi **hostname publik** — terbukti tertanam di build (`/workspace/apps/web/.next/server` memuat `https://genbijatim.codebyreno.my.id/uploads/home/2c86e48e-…webp`).

Akibatnya, ketika optimizer Next mengambil sumber untuk `/_next/image`, ia melakukannya lewat **HTTP ke hostname publik** — keluar dari container `web`, melewati Cloudflare, kembali ke `caddy` → `api`. Container `web` memang tidak bisa membacanya dari disk: `/workspace/apps/web/public/uploads/` hanya berisi `proker` (655 webp), sedangkan `home`/`news`/`profil`/`testimonials` ada di volume `genbi-jatim_api_public` milik container `api`.

### Buktinya (bukan asumsi)

Metode: kirim permintaan **masuk** ke `http://127.0.0.1:80` di VPS (jadi tidak pernah melewati terowongan), lalu pantau cloudflared veth — setiap byte yang keluar pasti self-fetch oleh container `web`.

| Skenario | Egress origin |
|---|---|
| Sumber 397.204 B masih dingin, `w=640` | **418.175 B** |
| Sumber sama, sudah hangat di edge | **374 B**, lalu **90 B** |
| Kontrol `GET /` (loopback) | 0 B |

Perbandingan relatif vs absolut:

| Sumber | Egress | `cf-cache-status` |
|---|---|---|
| `/assets/logos/unair.webp` (relatif, 46.900 B) | 49.634 B untuk turunan 45.880 B, lalu **0 B** | `MISS` → `HIT` |
| `/uploads/home/2c86e48e…webp` (absolut, 773.698 B) | 93.750 B lalu **94.471 B** (membayar sumber lagi) | `MISS` → `MISS` |

Jadi sumber **relatif** (berkas yang ada di disk `web`) tidak trombone; sumber **absolut** (milik API) trombone dan **membayar ulang setiap kali cache sumbernya tidak hit**.

### Kenapa ini penting untuk cache dingin

Satu pass atas 31 URL `/_next/image` halaman utama dengan `url=` bagian dalam di-cache-bust (sumber **dan** turunan dingin):

| | Nilai |
|---|---|
| Egress origin | **5.576.351 B** (run kedua 5.561.795 B) |
| Byte sampai ke klien (turunan gambar saja) | 511.388 B (run kedua 500.242 B) |
| Byte sampai ke klien (seluruh halaman) | 1.676.658 B |
| **Amplifikasi vs byte gambar** | 10,9–11,1× |
| **Amplifikasi vs byte seluruh halaman** | **3,36×** |

> **Amplifikasi mana yang dipakai?** Yang **3,36×** (terhadap seluruh byte halaman), karena amplifikasi adalah sifat satu pageview penuh, bukan sifat kelas gambar saja. Pembanding hangatnya: **105.196 B uplink untuk 1.140.894 B byte klien = 0,09×**. Kedua run dikonfirmasi ulang oleh pengukuran independen (5.641.353 B dan 5.636.155 B — selisih 1,2% dari run Lead).

Rekonsiliasi yang membuktikan mekanismenya: 31 URL itu terbagi menjadi **22 bersumber absolut** (total 4.687.466 B) dan **9 bersumber relatif** (194.044 B); total sumber 4.881.510 B, turunan ke klien 558.360 B → prediksi 5.439.870 B vs terukur 5.576.351 B, **rasio 1,025**. Artinya satu pageview dingin = **semua sumber + semua turunan**.

**Cloudflare tidak menggabungkan MISS dingin yang bersamaan:** 30 permintaan serentak untuk satu turunan dingin berbiaya **2.278.395 B** total (75.946 B masing-masing) — bukan satu kali biaya sumber. Enam sumber berbeda yang serentak: 2.207.028 B.

**Implikasi praktis:** pre-warm (§9) harus menghangatkan **sumber** `/uploads/*` lebih dulu, bukan hanya turunan `/_next/image`. Kalau hanya turunannya yang hangat dan sumbernya dingin, setiap turunan baru masih menarik sumber penuh.

---

## 14. Temuan: `/favicon.ico` tidak pernah di-cache edge dan menembus origin pada setiap pengunjung baru

Ini **sisa biaya origin terbesar** setelah aturan `/_next/image` terpasang, dan sampai revisi ini belum diperhitungkan di §1. Perhatikan dulu kotak koreksi di bawah tabel: satuannya **per pengunjung baru**, bukan per pageview.

### Angkanya

| Pengukuran | Hasil |
|---|---|
| 50 permintaan `/favicon.ico` | **1.651.298 B** egress origin = **33.025 B/permintaan** |
| 20 permintaan URL browser asli `/favicon.ico?favicon.008be72t76edd.ico` | **676.650 B** = **33.832 B/permintaan** |
| `cf-cache-status` | **selalu `EXPIRED`** (kadang `MISS`), di colo MRS/SIN/CDG/HKG — **tidak pernah `HIT`** |
| Kontrol `/assets/logos/genbi.svg` | 70.265 B untuk 50 permintaan = **1.405 B/permintaan**, `REVALIDATED` |

Kontribusi ke **pengunjung baru**: 33.025 B × 297 pengunjung = **9.808.425 B = 51,6%** dari egress origin run AFTER-300-warm (19.011.443 B). Komposisi 64.012 B tersebut: favicon 33.025 + HTML 27.540 + `/_next/image` 1.103 = 61.668 B (terukur 64.012 B).

> ### ⚠️ Koreksi penting: "per pageview" itu keliru — ini **per pengunjung baru**
>
> Harness uji memutar ulang **seluruh 54 aset pada setiap pageview** (`realistic-load.mjs:588`) dan **tidak** meniru cache HTTP browser. Jadi ia memodelkan pengunjung yang cache browsernya **kosong di setiap pageview**.
>
> Browser asli tidak begitu. `/favicon.ico` membawa `max-age=14400`, sehingga Chrome mengambilnya **sekali per ~4 jam** lalu melayaninya dari cache lokal — permintaan itu **tidak pernah sampai ke Cloudflare**, jadi origin tidak membayarnya. Hal yang sama berlaku untuk seluruh aset berumur panjang di graf (`/_next/static/*` content-hashed dan immutable; turunan `/uploads/*` dan `/_next/image` membawa `max-age=14400`–`86400`).
>
> Diukur langsung, HTML saja menembus origin **27.540 B/permintaan** (stabil di 27.230–27.540 B untuk berbagai variasi header browser):
>
> | Keadaan pengunjung | Yang menembus origin | Uplink origin / pageview |
> |---|---|---|
> | **Pengunjung baru** (cache browser kosong) | HTML + favicon + gambar | **~61–64 KB** |
> | **Pengunjung berulang** (cache browser hangat) | dokumen HTML saja | **~27,4 KB** |
>
> Jadi "64.012 B/pageview" adalah **kasus terburuk di mana semua pengunjung baru**. Arti praktisnya untuk kapasitas @20 Mbps:
>
> | Asumsi | pageview/menit |
> |---|---|
> | semua pengunjung baru (64 KB) | **~2.343** |
> | semua pengunjung berulang (27,4 KB) | **~5.474** |
> | SEBELUM (tanpa aturan, 648 KiB) | 226 |
>
> Kesimpulan utamanya tidak berubah — aturan ini tetap memberi **~10–24× kapasitas** — tetapi angka "~26 KiB" maupun "64 KiB" **keduanya tidak tepat** sebagai angka tunggal. Yang jujur adalah rentang yang bergantung pada campuran pengunjung.

### Penyebabnya

Response membawa `cache-control: public, max-age=14400, must-revalidate` **dan `x-nextjs-cache: HIT`**, tetapi **tanpa `ETag`, tanpa `Age`, tanpa `Expires`**, dengan `last-modified` yang **mengikuti jam dinding**:

```
date now 14:24:12  ->  last-modified 14:24:15
date now 14:24:16  ->  last-modified 14:24:16
date now 14:24:17  ->  last-modified 14:24:19
```

Next meregenerasi `last-modified` sebagai "sekarang" pada setiap respons, sehingga validator tidak pernah bisa cocok. Diukur langsung ke origin (tanpa Cloudflare), responsnya bahkan **tidak punya `Last-Modified` maupun `ETag`** — hanya `Cache-Control: public, max-age=0, must-revalidate`. Permintaan kondisional dengan `If-Modified-Since` mengembalikan **200 dengan bodi penuh 30.481 B**, tidak pernah 304. Karena itu Cloudflare selalu menyimpulkan entri sudah kedaluwarsa dan mengambil ulang seluruh 30 KB.

Berkasnya adalah `apps/web/app/favicon.ico` (30.481 B). **Tidak ada** `apps/web/public/favicon.ico`. `/icon.svg` dan `/apple-icon.png` keduanya 404.

### Catatan

Ini **bukan** masalah aturan `/_next/image` dan tidak diperbaiki olehnya — `favicon.ico` punya ekstensi, jadi ia sudah "kandidat cache" sejak awal, tetapi origin tidak pernah memberi validator yang bisa dipakai.

> **Status verifikasi.** Temuan §13 dan §14 diukur oleh Lead setelah laporan AFTER diterbitkan, lalu **diverifikasi ulang secara adversarial** (`task-8`, laporan di `.scratch/verify/findings-verification.md`). Hasilnya: seluruh angka pengukuran **CONFIRMED** (dua operator, empat pass cold, selisih 1,2%), tetapi **dua hal dikoreksi**:
>
> 1. Unit favicon salah — itu **per pengunjung baru**, bukan per pageview (lihat kotak koreksi di §14). HTML saja = **27,4 KB/permintaan**.
> 2. Amplifikasi lebih tepat **3,36×** terhadap seluruh byte halaman, bukan 10,9× terhadap byte gambar saja.
>
> Tabel kapasitas di §1 karena itu **tidak boleh** dipakai dengan angka tunggal 26 KiB; pakai rentang di §14.

---

## 15. Uji burst 300 pengunjung BARU dengan edge benar-benar dingin

Ini uji yang paling dekat dengan pertanyaan "kalau 300 orang baru datang bersamaan". Semua URL `/_next/image` di-cache-bust (22 sumber absolut di-bust di `url=` dalam sehingga **sumber dan turunan keduanya dingin**; 9 sumber relatif di-bust di query luar), lalu 300 pengunjung serentak dijalankan terhadap produksi.

### Hasil

| | 300 pengunjung BARU (semua dingin) | 300 pengunjung (hangat) |
|---|---|---|
| Egress origin | **55,4–70,1 MB** | **14,8 MB** |
| Per pageview | 185–234 KB | 48 KB |
| Puncak rata-rata 1 detik | **22,5 Mbps** | 20,5 Mbps (dari pass warm-up) |
| Hit rate `/_next/image` | 70–72% | 100% |
| **HTTP 504** | **939–1.124 (5,7–6,8%)** | **0** |
| Pageview selesai | 300 / 300 (1 gagal) | 309 / 309 |
| Keracunan cache | 0 (PASS) | 0 (PASS) |
| CPU puncak `web` / `caddy` / `cloudflared` | 67% / 26% / 22% | — |

Pada 20 Mbps, 55,4 MB butuh **22,2 detik** untuk dikuras; 70,1 MB butuh **28,0 detik**. Puncak 1 detik **22,5 Mbps melewati uplink 20 Mbps**.

### ⚠️ Kegagalan yang sebenarnya bukan bandwidth — tapi timeout optimizer

939–1.124 permintaan mengembalikan **504**, dan log `web` menjelaskan sebabnya:

```
⨯ upstream image response timed out for https://genbijatim.codebyreno.my.id/uploads/home/2c86e48e-…webp?cb=…
```

Perhatikan URL-nya: optimizer mencoba mengambil sumber **lewat hostname publik** — persis mekanisme trombone di §13. Setiap turunan dingin memaksa satu putaran penuh `web → Cloudflare → caddy → api` sebelum gambar bisa dirender. Ketika 300 pengunjung meminta 31 URL yang sama secara bersamaan, **Cloudflare tidak menggabungkan MISS dingin** (§13), jadi ratusan permintaan melakukan putaran itu sekaligus dan sebagian habis waktunya.

Ini juga menjelaskan kenapa hit rate hanya 70–72% padahal turunan seharusnya cepat menghangat: permintaan yang **gagal 504 tidak pernah menyimpan entri cache**, sehingga URL yang sama tetap `MISS` untuk pengunjung berikutnya. Kegagalan itu **memperpanjang** keadaan dingin, bukan sekadar menjadi korban.

### Rantai sebab yang tepat (dua faktor, bukan satu)

Trombone dan uplink yang jenuh **bekerja bersama**, jadi jangan salah menyalahkan salah satunya:

1. **Trombone menciptakan kerentanan.** Setiap turunan dingin memaksa satu putaran `web → Cloudflare → caddy → api`. Tanpa putaran itu, tidak ada yang bisa habis waktunya.
2. **Uplink yang jenuh memicu kegagalannya.** Puncak 22,5 Mbps melewati langit-langit 20 Mbps, sehingga putaran itu melambat melewati batas waktu optimizer dan Next mengembalikan 504.

Konsekuensinya untuk keputusan Anda:

- Naik ke 30 Mbps **akan mengurangi** 504, karena putaran trombone tidak lagi berebut uplink yang jenuh.
- Tetapi 30 Mbps **tidak menghilangkan akar masalahnya** — putaran `web → Cloudflare → caddy → api` tetap ada, dan tetap bisa habis waktu kalau trafik cukup padat. Memperbaiki trombone (membaca sumber dari disk lokal) menghilangkan penyebabnya, bukan hanya gejalanya.
- Karena itu urutannya: perbaiki trombone dan favicon **dulu**, lalu ukur ulang. Kalau setelah itu puncaknya masih di atas 20 Mbps, baru upgrade punya alasan kuat.

**Kesimpulan:** pada 300 pengunjung baru, 20 Mbps memang terlampaui (22,5 vs 20 Mbps), tetapi penyebab kegagalan yang dominan adalah **timeout optimizer akibat trombone**, bukan semata kehabisan uplink.

### Urutan perbaikan yang benar

1. **Perbaiki `/favicon.ico`** (§14) — 33 KB per pengunjung baru, tidak perlu Cloudflare sama sekali.
2. **Hentikan trombone** (§13) — buat optimizer membaca sumber dari disk lokal, bukan lewat hostname publik. Ini yang menghilangkan akar 504.
3. Pre-warm sebelum acara trafik.
4. Ukur ulang burst dingin. Kalau puncaknya masih di atas 20 Mbps, baru upgrade uplink punya dasar.

> **Catatan kejujuran metodologis.** Uji ini sengaja memakai kasus **terburuk**: semua sumber dan semua turunan dingin sekaligus. Trafik nyata tersebar dalam waktu, sehingga hanya gelombang pertama yang membayar harga dingin. Angka 55–70 MB adalah batas atas untuk 300 pengunjung yang datang dalam satu gelombang pada POP yang belum pernah melihat gambar itu.

---

## 16. Uji 800 pengunjung serentak (skenario 800 anggota GenBI)

Skenario yang diminta: **800 orang mengakses pada satu waktu**. Diuji langsung terhadap produksi, dua kali (hangat dan dingin), dengan sampler 1 detik pada veth cloudflared + sampler CPU host.

### Hasil

| | 800 pengunjung, **hangat** | 800 pengunjung, **dingin** |
|---|---|---|
| Egress origin | **31,3 MB** | **59,2 MB** |
| Per pageview | 39 KB | 74 KB |
| Puncak rata-rata 1 detik | **19,4 Mbps** | **27,3 Mbps** |
| Rata-rata selama run | 0,51 Mbps | 1,16 Mbps |
| Hit rate `/_next/image` | **100,0%** (1 permintaan menembus origin) | 97,2% (558 permintaan) |
| **HTTP 504** | **0** | **1.788 (4,1%)** |
| Pageview selesai | 805 / 806 | 800 / 800 |
| Keracunan cache | 0 (PASS) | 0 (PASS) |
| p95 latency | 34,1 s | 37,4 s |
| CPU host puncak | — | **100%** (30 detik ≥90%) |
| CPU `web` puncak | 68,7% | — |

Kuras 31,3 MB @20 Mbps = **12,5 s**; 59,2 MB = **23,7 s**. Puncak 1 detik **27,3 Mbps melewati 20 Mbps** pada kasus dingin, dan **19,4 Mbps** pada kasus hangat — persis di batas.

### Dua hal yang membedakan 800 dari 300

**1. Bandwidth bukan lagi satu-satunya batas — CPU ikut habis.** Pada kasus dingin, CPU host menyentuh **100% selama 30 detik** dan ≥90% selama bagian yang signifikan dari run. Dengan hanya 2 vCPU, 800 pengunjung serentak menghabiskan CPU sebelum uplink benar-benar habis. Ini penting untuk keputusan upgrade: **menaikkan bandwidth ke 30 Mbps tidak menambah CPU.** Kalau CPU yang menyerah lebih dulu, uplink yang lebih besar tidak menolong.

**2. 504 tetap berasal dari trombone optimizer, bukan dari uplink.** Log `web` kembali menunjukkan pola yang sama seperti §15:

```
⨯ upstream image response timed out for https://genbijatim.codebyreno.my.id/uploads/home/2c86e48e-…webp?cb=…
```

31 timeout optimizer tercatat, terpusat pada sumber gambar terbesar (`2c86e48e` 773 KB, `6f8dbd23` 223 KB, `ba05f9d8` 329 KB). **Ini akar masalah yang sama** — memperbaiki trombone menghilangkan 504 di 300 *dan* 800.

### ⚠️ Batas kejujuran pengukuran ini

p95 latency 34–37 s pada uji 800 **tidak boleh** dibaca sebagai latency yang akan dialami pengguna. Penyebabnya sebagian besar adalah **generator beban itu sendiri**: satu proses Node di VPS yang sama dengan 2 vCPU, membuka 4.800 socket (800 × 6) dan mencapai **99% satu core** (rata-rata 51%), sementara seluruh container hanya memakai **8% rata-rata**. Jadi angka latency ini mencampur antrean generator dengan antrean server. Yang **tidak** terpengaruh adalah angka **egress origin**, karena itu diukur di veth cloudflared (di luar generator), dan **504**, karena itu dihasilkan server.

### Artinya untuk keputusan Anda

| Pertanyaan | Jawaban terukur |
|---|---|
| Apakah 20 Mbps cukup untuk 800 serentak? | **Kasus hangat: hampir** (puncak 19,4 Mbps). **Kasus dingin: tidak** (puncak 27,3 Mbps). |
| Apakah 30 Mbps cukup? | Ya untuk bandwidth — 27,3 Mbps muat. Tetapi **CPU 2 vCPU tetap 100%**, jadi 30 Mbps bukan jaminan. |
| Apakah upgrade menyelesaikan 504? | **Tidak sepenuhnya.** 504 berasal dari timeout trombone; uplink lebih lega hanya menurunkan peluangnya. |
| Yang paling menentukan? | Perbaiki **trombone** + **favicon** dulu. Keduanya gratis dan menghilangkan akar 504. |

> **Kesimpulan §16.** Untuk 800 pengunjung serentak, 20 Mbps **tidak cukup** pada gelombang dingin pertama, dan 30 Mbps cukup secara bandwidth tetapi **tidak menyelesaikan** penyebab 504 maupun keterbatasan CPU 2 vCPU. Urutan yang benar tetap: trombone → favicon → pre-warm → ukur ulang → baru putuskan upgrade.
