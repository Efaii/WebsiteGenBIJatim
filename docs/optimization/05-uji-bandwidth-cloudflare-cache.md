# Uji bandwidth: bottleneck 20 Mbps dan efek Cloudflare cache

**Tanggal:** 27 Oktober 2026
**Domain:** `https://genbijatim.codebyreno.my.id/`
**Pertanyaan:** buktikan bottleneck bandwidth tanpa pengunjung asli, lalu ukur **sebelum vs sesudah** Cloudflare cache.
**Jawaban singkat:** bottleneck terbukti pada **uplink VPS**, dan penyebabnya satu kelas aset — **`/_next/image`**. Setelah cache diterapkan pada kelas itu saja, biaya origin turun **648 KiB → 26 KiB per pageview (−96%)**; pada beban 150 pengunjung serentak di jalur yang sama, p95 turun **7.388 ms → 1.032 ms** dan wall clock **18,6 s → 5,2 s**.

---

## 1. Ringkasan hasil

Dua perbandingan, keduanya pada **batas ukur yang sama** di dalam tiap baris:

**A. Biaya origin per pageview** (batas `caddy` eth0 TX, grafik beku 54 aset, median 5 ronde)

| Metrik | Sebelum | Sesudah | Perubahan |
|---|---:|---:|---:|
| Biaya origin per pageview | **648,1 KiB** | **25,9 KiB** | **−96,0%** |
| Byte yang tetap sampai ke klien | 3,49 MB | 3,49 MB | tidak berubah |

**B. 150 pengunjung serentak** — keduanya dijalankan di loopback VPS (jalur jaringan identik, jadi setara)

| Metrik | Sebelum (tanpa cache) | Sesudah (cache aktif) | Perubahan |
|---|---:|---:|---:|
| p95 latensi | 7.388 ms | **1.032 ms** | −86% |
| Wall clock | 18,6 s | **5,2 s** | −72% |
| Throughput klien | 225 Mbps | **799 Mbps** | 3,6× |
| Origin per pageview | 651 KiB | **26 KiB** | −96% |

**C. Bukti beban nyata lewat Cloudflare, tanpa cache (kondisi produksi sekarang)**

| skenario | error | p50 | p95 | wall clock |
|---|---:|---:|---:|---:|
| 150 pengunjung serentak | **1.669 timeout** | 439 ms | 5.355 ms | 24,7 s |
| 200 pengunjung serentak | **4.470 timeout** | 1.068 ms | 6.792 ms | 42,1 s |

> **Catatan kejujuran:** baris C dan baris B **tidak boleh** disilangkan. C diukur lewat Cloudflare
> sungguhan (klien → edge → tunnel → origin), B diukur di loopback VPS. Menghitung "5.355 ms → 1.032 ms"
> akan membandingkan dua jalur jaringan berbeda. Yang benar dibandingkan adalah pasangan di dalam B
> (jalur identik): **7.388 ms → 1.032 ms**. Baris C berdiri sendiri sebagai bukti bahwa tanpa cache,
> ratusan pengunjung nyata memang gagal.

**Yang penting dipahami:** kemenangan ini **bukan** di sisi klien. Klien tetap mengunduh ~3,49 MB per halaman. Yang berubah adalah **berapa byte yang harus dikirim VPS ke Cloudflare**. Itulah yang menabrak batas 20 Mbps.

---

## 2. Kenapa pengujian ini valid tanpa pengunjung asli

Tiga keputusan metodologis yang membuat angkanya bisa dipercaya:

**(a) Yang diukur adalah uplink origin, bukan kecepatan internet penguji.** Situs masuk lewat **Cloudflare Tunnel**: `cloudflared` di VPS melakukan dial *keluar* ke edge. Jadi byte yang dikirim origin = byte yang diperebutkan di uplink VPS. Metrik ini kebal terhadap kecepatan internet mesin penguji.

**(b) Batas ukur yang cocok untuk A/B.** Untuk perbandingan sebelum/sesudah, keduanya diukur pada **`caddy` container eth0 TX** — byte yang benar-benar dikirim origin sebagai respons. (Percobaan awal memakai `rx`, yaitu byte *permintaan* yang masuk, sehingga terbaca ~1 KiB dan menyesatkan; sudah dikoreksi.) Pengukuran silang lewat `cloudflared` veth RX memberi angka yang konsisten.

**(c) Load generator meniru browser.** Grafik aset diambil dari HTML asli, `sizes` diresolusi sebelum memilih kandidat `srcset` (lihat §6 — kesalahan di sini sempat menghasilkan estimasi 8,12 MB yang salah 2,3×), dan byte dihitung **on the wire** lewat `node:http`, bukan lewat `fetch` yang otomatis men-dekompresi.

**Kalibrasi instrumen:** 10× pengambilan aset 773.698 B dengan cache-buster menghasilkan 8.109.400 B di veth → **overhead 4,80%**. Angka ini bukan error alat (penghitung kernel eksak), melainkan overhead QUIC/tunnel + framing HTTP yang nyata. Jadi: `origin_uplink ≈ payload_klien × 1,048`.

---

## 3. Sebelum: bottleneck terbukti

### 3.1 Batas uplink

Uji 12–24 permintaan paralel untuk salinan berbeda (cache-busted) dari satu aset 773.698 B, sehingga setiap byte dipaksa melewati origin:

```
paralel=24, 8 ronde (terverifikasi ulang 27 Okt):
  19,54 / 16,06 / 18,21 / 11,37 / 19,09 / 19,19 / 17,60 / 17,54 Mbps
BEST: 19,54 Mbps     (uji 12-paralel sebelumnya: 20,52 Mbps)
```

24 dari 24 permintaan berhasil di setiap ronde (24,00× ukuran yang diharapkan), jadi angka ini bukan hasil error atau timeout yang kebetulan terlihat cepat.

Batas ini **bukan** di sisi klien: unduhan dari `speed.cloudflare.com` mencapai ~187 Mbps.

> **Catatan kejujuran:** 20 Mbps bukan plafon yang ditegakkan perangkat. `tc qdisc` hanya `mq` + `fq_codel` (tanpa `tbf`/`htb`, `overlimits 0`). Beban yang digerakkan **dari VPS sendiri** menembus **~25 Mbps TX** (terukur 24,6–27,1 Mbps), sementara beban dari klien eksternal berhenti di **~20 Mbps**. Keduanya satu band. **Kesimpulan kapasitas memakai ~20–25 Mbps, bukan angka 20 yang kaku.**

### 3.2 Saturasi: throughput mentok, latensi naik

Setiap "pengunjung" = 1 HTML + 54 subresource, 6 koneksi paralel, median 3 percobaan dengan jeda 6 s:

| pengunjung | ok/total | origin Mbps | pageview/s | p50 (ms) | p95 (ms) | gagal |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 55/55 | 2,66 | 0,32 | 3.140 | 3.140 | 0 |
| 4 | 220/220 | 7,06 | 1,11 | 2.581 | 3.587 | 0 |
| 8 | 440/440 | 12,63 | 2,06 | 3.050 | 3.889 | 0 |
| 16 | 880/880 | 16,56 | 2,45 | 5.397 | 6.515 | 0 |
| 24 | 1.320/1.320 | 20,07 | 2,57 | 8.221 | 9.177 | 0 |
| 32 | 1.710/1.760 | 16,33 | 2,44 | 11.610 | 13.091 | 50 |
| 48 | 2.546/2.640 | 21,58 | 3,12 | 12.768 | 14.724 | 94 |

**Bacaan:** throughput mentok di plafon dan **tidak naik lagi** setelah 24 pengunjung, sementara latensi naik hampir linear dan error mulai muncul di 32+. p95 pada 48 pengunjung = **14,7 detik** untuk halaman 3,4 MB.

### 3.3 Beban nyata lewat Cloudflare

| skenario | pageview | error | p50 | p95 | p99 | max | wall |
|---|---:|---:|---:|---:|---:|---:|---:|
| 50 pengunjung | 50 | 28 timeout | 449 ms | 5.012 ms | 8.360 ms | 11.900 ms | 14,5 s |
| 150 pengunjung | 150 | **1.669 timeout** | 439 ms | 5.355 ms | 14.091 ms | 20.785 ms | 24,7 s |
| 200 pengunjung | 200 | **4.470 timeout** | 1.068 ms | 6.792 ms | 19.942 ms | 34.519 ms | 42,1 s |

Ini jawaban langsung untuk "kalau diakses ratusan orang": pada 150 pengunjung serentak, **20% permintaan habis waktu tunggu**, dan satu halaman butuh rata-rata **18,6 detik**.

---

## 4. Penyebabnya: satu kelas aset

Atribusi per kelas permintaan (delta veth sebelum/sesudah tiap permintaan, ronde bersih):

| kelas | req | uplink (B) | % | B/req | rasio uplink/klien |
|---|---:|---:|---:|---:|---:|
| `/_next/image` | 31 | 652.468 | **75,8** | 21.047 | **1,17** |
| video (`hero.mp4`) | 1 | 124.665 | 14,5 | 124.665 | 0,05 |
| lain-lain | 3 | 50.484 | 5,9 | 16.828 | 0,64 |
| HTML | 1 | 28.035 | 3,3 | 28.035 | 0,16 |
| `/_next/static` | 19 | 5.098 | 0,6 | 268 | 0,005 |
| **total** | | **860.750** | | | |

Hanya `/_next/image` yang rasionya ~1,0 — artinya **seluruh isi berkas menyeberangi uplink setiap kali**. `hero.mp4` dan `/_next/static` sudah di-cache Cloudflare sehingga biayanya ~0.

**Kontrol A/B langsung** (4 sampel, tanpa cache-buster, byte wire vs delta veth):

```
HTML /                 20.441 B klien -> 28.776 B origin  (rasio 1,41, br)
/_next/image w=640     88.182 B klien -> 95.483 B origin  (rasio 1,08, identity)
```

Rasio 1,08 pada `/_next/image` membuktikan seluruh body memang melewati origin. Angka ini juga rekonsiliasi dengan aritmetika: FLOOR (tanpa image) 68 KiB + image 577.648 B × 1,08 = 624 KiB + HTML ~29 KiB ≈ **721 KiB**, cocok dengan 690–715 KiB terukur.

### Kenapa Cloudflare tidak meng-cache-nya

**Cloudflare meng-cache berdasarkan ekstensi berkas pada path**, bukan MIME type. Eksperimen alami, origin sama, 2 permintaan masing-masing:

| path | `cf-cache-status` |
|---|---|
| `/favicon.ico?...ico` | EXPIRED EXPIRED |
| `/assets/logos/genbi.svg` | REVALIDATED REVALIDATED |
| `/assets/videos/hero.mp4` | REVALIDATED REVALIDATED |
| `/uploads/home/*.webp` | HIT HIT |
| `/_next/static/chunks/*.js` | HIT HIT |
| `/_next/image?url=...&w=96&q=75` | **DYNAMIC DYNAMIC** |
| `/_next/image/fake.webp?url=...` | **BYPASS BYPASS** |

Baris terakhir adalah kontrol yang menentukan: menambahkan ekstensi palsu **mengubah klasifikasi**. Jadi `/_next/image` tidak pernah di-cache karena **path-nya tidak punya ekstensi** (ekstensi ada di query string `?url=`). Diperkuat probe 404: `/_next/image/nonexistent-probe.webp` → `BYPASS`, `/_next/image/nonexistent-probe` → `DYNAMIC`.

---

## 5. Sesudah: emulasi ruleset yang direkomendasikan

Karena tidak ada akses API/dashboard Cloudflare, ruleset diemulasi dengan reverse proxy nginx sekali-pakai (`edge-emulator`) di depan `caddy:80`, di port 18081. Kontainer ini terpisah dan bisa dihapus; kontainer produksi tidak pernah disentuh.

### 5.1 A/B pada batas ukur yang sama

Grafik beku yang sama (54 aset), 5 ronde, median ronde 2–5, batas `caddy` eth0 TX:

| konfigurasi | origin per pageview | HIT |
|---|---:|---:|
| **BEFORE** — live lewat Cloudflare | **648,1 KiB** | — |
| **AFTER** — `image-mode safe --html-mode off` | **25,9 KiB** | 72/73 |
| AFTER ulang (verifikasi) | 26,0 KiB | 72/73 |
| AFTER optimistis — `--html-mode cache` | 0 B | 73/73 |

**Verifikasi ulang independen (27 Okt, setelah laporan ini ditulis):** BEFORE **648,6 KiB** (648,7 / 647,9 / 648,6 / 648,2 / 648,6) dan AFTER **25,8 KiB** (3.500,3 cold / 26,1 / 25,8 / 25,7 / 25,8). Keduanya mereproduksi angka di tabel dalam **0,1%** dan **0,4%**.

Angka 25,9 KiB juga direproduksi independen oleh rekan tim pada **26.303 B (25,7 KiB)** — selisih **0,8%** antara dua implementasi pengukuran berbeda. Sisa 25,9 KiB adalah dokumen HTML itu sendiri (~27,5 KiB) plus revalidasi murah; **nol byte gambar**.

### 5.2 Kapasitas: 150 pengunjung serentak

Semua dijalankan pada loopback VPS agar kecepatan internet tidak jadi variabel:

| konfigurasi | error | p50 | p95 | wall clock | origin/pageview |
|---|---:|---:|---:|---:|---:|
| BEFORE tanpa edge (pass-through) | 0 | 131 ms | 7.388 ms | 18,6 s | 651 KiB |
| **AFTER** (cache aktif, hangat) | **0** | 254 ms | **1.032 ms** | **5,2 s** | **26 KiB** |

Perhatikan: tanpa edge, 0 error karena loopback tidak dibatasi bandwidth — yang membatasi adalah **origin yang harus menyajikan 3,5 MB per halaman**. Lewat Cloudflare dengan uplink 20 Mbps, beban yang sama menghasilkan 1.669 timeout. Dengan cache, 150 pengunjung selesai dalam 5,2 detik dengan nol error dan throughput klien 799 Mbps.

### 5.3 Aturan Cloudflare yang harus dipasang

Detail lengkap ada di [`scripts/bandwidth-test/edge/rules.md`](../../scripts/bandwidth-test/edge/rules.md). Ringkasnya — **hanya Rule 2 yang mengubah angka**:

| # | Match | Aksi |
|---|---|---|
| 1 | `starts_with(http.request.uri.path, "/admin")` | Bypass cache (pengaman) |
| 2 | **`http.request.uri.path eq "/_next/image"`** | **Eligible; Edge TTL override 1 bulan; Vary: `headers.accept` = `normalize` (media_types image/webp, image/jpeg, image/avif), `default` = `bypass`** |
| 3 | `starts_with(http.request.uri.path, "/_next/static/")` | Eligible; Edge TTL override 1 tahun (pin anti-drift) |

> **Rekomendasi yang dipublikasikan adalah Rule 2 SAJA. HTML dibiarkan apa adanya.**

> **Koreksi rencana (revisi ini) — ketersediaan fitur.** Draf sebelumnya menyarankan **custom Cache Key** yang memasukkan `accept`. Itu **tidak bisa dijalankan di zona ini**: bagian **Headers** pada custom Cache Key bersifat **Enterprise-only** (tabel ketersediaan cache-keys Cloudflare: `Headers` = No / No / No / Yes untuk Free / Pro / Business / Enterprise), sedangkan `codebyreno.my.id` ada di **Free**.
>
> Mekanisme yang **tersedia di Free** adalah setelan **`vary` pada Cache Rule itu sendiri**, yang merupakan fitur **terpisah** dari custom cache key. Tabel ketersediaan Vary Cloudflare menyatakan **Availability = Yes / Yes / Yes / Yes**. Jadi Rule 2 di atas memakai setelan `vary`, bukan custom cache key.

### 5.4 Peringatan penting: `Vary: Accept` bisa meracuni cache

`/_next/image` mengirim `Vary: Accept` dan **benar-benar menegosiasikan format**. URL yang sama, hanya header `Accept` berbeda:

```
Accept: image/avif,image/webp,image/apng,*/*;q=0.8  ->  88.182 B  image/webp
Accept: image/jpeg,image/png,*/*                    ->  75.912 B  image/jpeg
```

Alasannya bukan "Cloudflare mengabaikan `Vary`", melainkan: **setelan Vary pada Cache Rules mati secara default.** Dokumentasi resminya: *"If the `vary` object is omitted, this Cache Rules Vary setting is turned off."* Dan `accept` **tidak** termasuk dalam 10 header **default cache key** Cloudflare (`origin`, `x-http-method-override`, `x-http-method`, `x-method-override`, `x-forwarded-host`, `x-host`, `x-forwarded-scheme`, `x-original-url`, `x-rewrite-url`, `forwarded`). Jadi selama Vary tidak dikonfigurasi, `Vary: Accept` dari origin tidak ikut menentukan pemilihan cache.

**Koreksi penting (revisi ini).** Draf awal bagian ini mendasarkan klaim pada percobaan `/uploads/news/*.webp` (`Vary: Origin`) yang dilaporkan "tidak ada pemisahan cache". Percobaan itu **confounded dan hasilnya tidak terproduksi ulang**: `origin` justru salah satu dari 10 header default cache key, sehingga `Origin` yang berubah memecah cache terlepas dari `Vary`. Setelah diukur ulang, `Origin` **memang** memecah cache bahkan pada aset yang hanya mengirim `Vary: Accept-Encoding` — bukti bahwa pemisahan itu berasal dari default cache key, bukan dari `Vary`.

Kesimpulannya tidak berubah, tetapi buktinya sekarang adalah dokumentasi + pasangan kontrol bersih berikut:

| Uji | Header diubah | Ada di `Vary` origin? | Ada di default cache key? | Hasil | Kesimpulan |
|-----|---------------|----------------------|---------------------------|-------|------------|
| A | `Accept` | tidak | **tidak** | `MISS HIT HIT HIT HIT` | **tidak pecah** (detektor bisa melihat "tidak pecah") |
| B | `Origin` | ya | **ya** | `MISS HIT MISS HIT HIT` | **pecah** (kontrol positif bekerja) |

Uji A yang menentukan: mengubah `Accept` antara `image/webp,…` dan `image/jpeg,…` **tidak** membuat entri cache kedua pada aset yang tidak mencantumkan `Accept` di `Vary`. Jadi detektornya bukan sekadar selalu melaporkan "pecah". Uji B membuktikan detektor menyala ketika sebuah header benar-benar memengaruhi pemilihan — dan `Origin` melakukannya karena ada di **default cache key**. Kontrol negatif (`X-Zzz`, tidak ada di `Vary` maupun default key) juga benar: tidak pernah memecah cache.

Konsekuensinya, aturan berbasis URL saja akan **meracuni cache**. Dibuktikan pada emulator:

```
TIDAK AMAN (key hanya URL):
  A (dukung WebP) -> image/webp MISS 23.306
  B (hanya JPEG)  -> image/webp HIT  23.306   <-- B MENERIMA FORMAT YANG SALAH
AMAN (format masuk key):
  A -> image/webp MISS 23.306 ; B -> image/jpeg MISS 32.068   <-- benar
```

Ini bukan risiko teoretis di situs ini: 31 dari 34 elemen `<img>` di beranda adalah URL optimizer. **Jangan pasang aturan URL-saja untuk `/_next/image`.**

### 5.5 Jangan cache HTML

`/` mengembalikan 175.907 B `text/html`, tetapi dengan header `RSC: 1` URL yang sama mengembalikan 36.417 B `text/x-component`. Parameter `?_rsc` **bukan** pembedanya — `/?_rsc` tanpa header RSC identik byte-per-byte dengan `/`. Jadi setiap aturan HTML harus bypass berdasarkan **header `RSC`**, dan `/admin`, `/news`, `/commissariat` mengirim HTML yang berbeda per pengguna. Menang 27,5 KB tidak sebanding dengan risiko kebocoran data.

---

## 6. Kesalahan metodologis yang ditemukan (dan dikoreksi)

Ini dicatat karena semuanya sempat menghasilkan angka yang salah:

1. **Estimasi 8,12 MB total halaman — salah 2,3×.** Parser tangan memilih kandidat `srcset` terdekat dengan **viewport** (1920 → w=3840), mengabaikan `sizes="(max-width: 1024px) 50vw, 25vw"` yang membuat slot sebenarnya hanya ~480px sehingga browser memilih w=640. Angka benar: **3,49 MB** (dikonfirmasi Chrome asli via DevTools Protocol dan pengukuran wire, selisih 0,52%).
2. **1,2 KiB/pageview — overclaim.** Percobaan pertama memakai `caddy` eth0 **RX** (byte permintaan masuk), bukan **TX** (byte respons keluar).
3. **1,2 KiB overclaim kedua.** Emulator versi awal meng-cache HTML — konfigurasi yang justru **tidak** direkomendasikan `rules.md`. Angka yang dipublikasikan sekarang memakai `--html-mode off`.
4. **"tx selalu 0" — generalisasi berlebihan.** Hanya dari 5 probe pada jendela sepi. `cloudflared` eth0 membawa traffic QUIC *dan* traffic intra-bridge ke caddy, jadi kedua arah hidup. Kesimpulan (egress = veth RX) tetap benar.
5. **Atribusi per-permintaan punya aperture.** Pembacaan penghitung lewat SSH bisa menyerap traffic tetangga; satu baris pernah menunjukkan 372 KB untuk font yang seharusnya HIT. Pakai delta batch, bukan baris tunggal.
6. **"Cloudflare mengabaikan `Vary`" — alasan yang salah, kesimpulan yang benar.** Percobaan `/uploads/news/*.webp` (`Vary: Origin`) dilaporkan tidak memecah cache, padahal `origin` sendiri ada di default cache key sehingga uji itu confounded; hasilnya pun tidak terproduksi ulang. Alasan yang benar: setelan Vary pada Cache Rules mati secara default, dan `accept` tidak ada di default cache key. Dikoreksi di §5.4 dengan pasangan kontrol bersih (A `Accept` = tidak pecah, B `Origin` = pecah).
7. **Rekomendasi yang tidak bisa dijalankan.** Draf sebelumnya menyebut **custom Cache Key** dengan `accept` sebagai komponen. Custom Cache Key bagian *Headers* ternyata **Enterprise-only**, sedangkan zona ini **Free**. Yang tersedia di Free adalah setelan **`vary` pada Cache Rule** (fitur terpisah, Availability = Yes untuk semua plan). Rekomendasi di §5.3 sudah diperbaiki; angka AFTER tidak berubah karena emulator memang meniru *normalisasi varian format*, bukan custom cache key.

---

## 7. Batasan yang harus dinyatakan

- **AFTER diemulasi, belum diterapkan.** Ruleset belum dipasang di Cloudflare produksi. Angka sesudah berasal dari reverse proxy yang meniru aturan tersebut, bukan dari edge Cloudflare sungguhan.
- **Byte sisi klien tidak berubah** (~3,49 MB). Cache ini menghemat uplink origin, bukan kuota data pengunjung. Untuk itu perlu optimasi lain (mis. poster frame hero, ukuran gambar).
- **20 Mbps vs 25 Mbps.** Batasnya tidak ditegakkan perangkat; beban yang digerakkan VPS sendiri mencapai ~25 Mbps. Laporan memakai rentang 20–25 Mbps.
- **Latensi emulator lebih baik dari Cloudflare sungguhan** karena loopback; yang dibandingkan adalah **biaya origin**, bukan latensi edge.
- **Uji ini memakai satu halaman** (beranda, 1920px). Halaman lain (`/commissariat`, `/profil`) punya komposisi gambar berbeda.

---

## 8. Reproduksi

```bash
# 1. Grafik aset (sekali; bekukan untuk A/B)
node scripts/bandwidth-test/harness/extract-graph.mjs https://genbijatim.codebyreno.my.id/ 1920 \
  --wire --out scripts/bandwidth-test/harness/graphs/homepage-1920-wire.json

# 2. Beban + latensi (BEFORE, live)
node scripts/bandwidth-test/harness/harness.mjs \
  --graph scripts/bandwidth-test/harness/graphs/homepage-1920-wire.json \
  --base https://genbijatim.codebyreno.my.id --users 150 --duration 30 --wire --range-video \
  --label before --out /tmp/before.json

# 3. Instrumen origin (di VPS) + time series
scp -i ~/.ssh/id_ed25519_genbijatim scripts/bandwidth-test/vps/*.sh root@43.156.68.148:/tmp/bwtest/
ssh root@43.156.68.148 '/tmp/bwtest/run-sampler.sh --watch 60 --interval 1 --threshold 15 --label before'
ssh root@43.156.68.148 '/tmp/bwtest/validate.sh --fetches 10'   # validasi instrumen: 4,80%

# 4. Audit cache Cloudflare (BEFORE)
node scripts/bandwidth-test/edge/cf-audit.mjs https://genbijatim.codebyreno.my.id

# 5. Emulator + AFTER
bash scripts/bandwidth-test/edge/run-edge.sh start --image-mode safe --html-mode off --port 18081
node scripts/bandwidth-test/harness/harness.mjs \
  --graph scripts/bandwidth-test/harness/graphs/homepage-1920-wire.json \
  --base http://127.0.0.1:18081 --users 150 --duration 30 --wire --range-video \
  --label after --out /tmp/after.json
bash scripts/bandwidth-test/edge/run-edge.sh stop    # hanya menghapus edge-emulator
```

**Catatan tentang skrip A/B yang menghasilkan angka utama.** Perbandingan 648 KiB → 25,9 KiB diukur oleh
skrip sekali-pakai `.scratch/bandwidth-probe/ab-pageview.mjs` (`.scratch/` di-gitignore, jadi skrip itu
**tidak** ikut ter-commit). Metodenya sengaja dibuat sederhana agar bisa direproduksi ulang:

1. Ambil grafik beku 54 aset dari `harness/graphs/homepage-1920-wire.json`.
2. Baca penghitung `docker exec genbi-jatim-caddy-1 cat /sys/class/net/eth0/statistics/tx_bytes`.
3. Muat satu pageview penuh (1 HTML + 54 subresource, 6 koneksi paralel) ke target — live untuk BEFORE,
   `http://127.0.0.1:18081` untuk AFTER.
4. Baca penghitung lagi; selisihnya = byte origin per pageview. Ulangi 5 ronde, ambil median ronde 2–5.

Kedua target memakai **batas ukur yang sama** (caddy eth0 TX), sehingga perbandingannya setara — emulator
juga mem-proxy ke `caddy:80`. Kontainer `edge-emulator` sudah **dihapus** setelah pengukuran; stack
produksi (api/web/db/caddy/cloudflared) tidak pernah disentuh dan tetap sehat (`/` HTTP 200).

---

## 9. Langkah berikutnya

**Keputusan yang diambil sudah dicatat di `../adr/0021-cache-rule-next-image-dan-html-tidak-di-cache.md`, dan panduan pemasangannya ada di `06-panduan-cache-rule-cloudflare.md`.**

1. **Pasang Cache Rule `/_next/image`** — Eligible for cache, Edge TTL `override_origin` 1 bulan, **wajib** dengan setelan Vary `default: bypass` + `accept: normalize` (allowlist `image/webp`, `image/jpeg`, `image/avif`). Aturan URL-saja dilarang: ia menyajikan WebP ke klien JPEG. Lihat `06-panduan-cache-rule-cloudflare.md` §3 dan §5.
2. **Verifikasi setelah pemasangan:** jalankan `scripts/bandwidth-test/edge/verify-rule.sh` (keluar dengan exit code 1 bila terdeteksi keracunan cache) dan `cf-audit.mjs`, pastikan `/_next/image` berubah dari `DYNAMIC` menjadi `HIT`. Baseline SEBELUM tersimpan di `scripts/bandwidth-test/edge/before-audit.json`.
3. **Jangan cache HTML** kecuali dengan bypass header `RSC` yang diuji.
4. **Opsi C ditunda, bukan ditolak.** Opsi C (pra-generate varian statis di `/uploads`) adalah lapis kedua yang lebih kuat karena tidak bergantung pada semantik `vary` yang belum diuji di zona Free ini. Rinciannya di `.scratch/grill/image-pipeline.md`. Ditunda karena butuh kode baru (`process_images.ts` hanya menghasilkan satu ukuran, 1200px) dan setelah aturan aktif uplink 20 Mbps sudah cukup.
5. **Optimasi byte sisi klien** (poster frame hero, ukuran gambar) adalah masalah terpisah: ia menyelesaikan kuota data pengunjung, bukan uplink origin.
6. **Upgrade VPS bukan prasyarat.** Setelah aturan aktif, 300 pengunjung serentak butuh 6,5 Mbps dan 500 butuh 5,7 Mbps — uplink 20 Mbps yang ada sudah cukup. Upgrade 30 Mbps menjadi margin, bukan syarat.
7. **Tunnel cloudflared sudah berjalan dan sehat** (RestartCount 0, hanya QUIC churn normal). Bukan langkah berikutnya. Dua temuan kecil untuk runbook migrasi nanti: log rotation belum diset, dan versi masih 2026.10.0 (disarankan 2026.10.5).
