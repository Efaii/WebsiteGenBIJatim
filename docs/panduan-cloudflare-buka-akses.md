# Panduan pemilik — bagian Cloudflare saat membuka `genbijatim.com`

Dokumen ini melanjutkan `docs/panduan-domain-dan-tunnel.md` (yang mengurus nameserver, pembuatan
tunnel, dan pemasangan penutup Access). **Di sini bagian yang tersisa**: apa yang harus diklik di
dasbor Cloudflare agar situs boleh diakses publik, apa yang harus diverifikasi sesudahnya, dan apa
yang harus dilakukan bila harus ditutup lagi.

> **Pagar.** Dokumen ini panduan, **bukan izin**. Pembukaan akses publik adalah langkah 12 dari
> `.scratch/spec/tickets/T08-cutover-produksi.md` dan hanya dijalankan setelah persetujuan tertulis
> pemilik. Jangan menulis token, passphrase, atau kata sandi apa pun ke dokumen ini.

## Cara membaca

| Tanda | Artinya |
|---|---|
| **[PEMILIK]** | Hanya bisa dilakukan pemilik di dasbor Cloudflare. Operator tidak punya kredensial API Cloudflare. |
| **[OPERATOR]** | Dilakukan operator di VPS/repo. |

**Penting soal penamaan menu.** Label menu di bawah diambil dari dokumentasi resmi Cloudflare per
November 2026. Cloudflare cukup sering mengganti nama menu, jadi kalau labelnya tidak persis sama,
cari yang paling mirip. Yang tidak boleh berubah adalah **urutannya**.

---

## 1. Keadaan sekarang (terukur 6 November 2026)

Semua angka di bawah diambil langsung dari mesin ini, bukan dari ingatan.

| Hal | Keadaan | Cara saya tahu |
|---|---|---|
| Nameserver | `luciana.ns.cloudflare.com`, `lynn.ns.cloudflare.com` | kueri DNS |
| Zona | aktif, DNS diproksikan Cloudflare (`104.21.5.197`, `172.67.133.204`) | kueri DNS |
| Tunnel | 4 koneksi QUIC hidup di `sin02/sin08/sin14/sin20` | log `cloudflared` |
| Rute tunnel | `genbijatim.com` → `http://caddy:80`, fallback `http_status:404` | log `cloudflared` |
| Penutup akses | **masih menutup seluruh hostname** — `/`, `/health`, `/robots.txt`, `/admin`, `/api/v1/periods`, bahkan path yang tidak ada, semuanya 302 ke halaman login Access | `curl` |
| `www.genbijatim.com` | **tidak ada record** (`ENOTFOUND`) | kueri DNS |
| Origin dari dalam | `/` → 200, 172 032 byte; `/health` → 200; `/ready` → 200 | lewat loopback + `Host: genbijatim.com` |
| Versi `cloudflared` | 2026.10.0, Cloudflare menyarankan 2026.10.7 | log peringatan harian |

Artinya: **sisi origin sudah sehat**. Yang tersisa murni keputusan dan klik di Cloudflare.

---

## 2. Ringkasan langkah

```
[PEMILIK] 1. Periksa 4 setelan sebelum membuka                          (§3)
[PEMILIK] 2. Buka akses: hapus aplikasi Access  ← rekomendasi           (§4)
[PEMILIK] 3. Putuskan soal www (Redirect Rule, JANGAN ke tunnel)        (§5)
[PEMILIK] 4. (opsional) Cache Rule /_next/image + Vary                   (§6)
[PEMILIK] 5. (opsional) Rate limiting di tepi                            (§7)
[OPERATOR] 6. Verifikasi setelah dibuka                                  (§8)
[PEMILIK] 7. Bila perlu ditutup lagi                                     (§9)
```

Langkah 1 dan 2 wajib. Langkah 3 hanya kalau `www` mau dipakai. Langkah 4–5 menaikkan performa dan
tidak boleh dikerjakan sebelum langkah 6 lulus.

---

## 3. [PEMILIK] Empat setelan yang diperiksa sebelum membuka

Buka dasbor Cloudflare → pilih zona `genbijatim.com`.

### 3.1 SSL/TLS → Overview

Mode harus **Full (strict)** (atau **Automatic**). **Jangan Flexible.**

Alasannya bukan selera: pada tunnel, kaki Cloudflare→`cloudflared` sudah terenkripsi sendiri, dan
dokumentasi resminya menyatakan *"The connection between Cloudflare and `cloudflared` is encrypted
independently of the zone SSL/TLS mode"* serta *"Do not switch to Flexible"*
([troubleshooting HTTPS origins](https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/)).
Zona ini sebelumnya dilaporkan berada di **Full**; `Full (strict)` lebih ketat dan disarankan.

### 3.2 DNS → Records

- Record untuk `@` (apex) harus ada, bertarget `<UUID>.cfargotunnel.com`, dan **Proxied** (awan oranye).
- **Jangan** mengubahnya menjadi "DNS only" (awan abu-abu). Kalau proxy dimatikan, Cloudflare berhenti
  meneruskan trafik ke tunnel dan situs langsung mati.

### 3.3 Speed → Optimization

- **Rocket Loader: Off.** Sebaiknya tetap mati. Dokumentasi resminya sendiri memuat caveat ini:
  *"If you observe JavaScript or jQuery issues for your website, disable Rocket Loader and retest your
  website"*, dan alat ini menyuntikkan tag non-standar yang gagal validasi HTML ketat serta menuntut
  penyesuaian header bila situs punya CSP
  ([Rocket Loader](https://developers.cloudflare.com/speed/optimization/content/rocket-loader/)).
  Situs ini aplikasi React yang sangat bergantung pada urutan eksekusi skrip. Saya **tidak** menemukan
  pernyataan resmi bahwa Rocket Loader merusak Next.js — jadi ini rekomendasi kehati-hatian, bukan
  klaim bahwa pasti rusak.
- **Development Mode: Off** (kecuali sedang mendiagnosis; mode ini mematikan cache tepi).

### 3.4 Security → Bots

- **Bot Fight Mode: biarkan Off.** Dokumentasi Cloudflare menyatakan fitur ini *"may challenge API or
  mobile app traffic"*, dan pada mode ini tidak tersedia skip/exception rule
  ([Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)). Kalau
  dinyalakan, formulir kontak dan login CMS bisa ditantang.
- **Under Attack Mode: jangan dinyalakan** sebagai "pengaman tambahan" — ia memasang interstitial
  untuk semua pengunjung.

---

## 4. [PEMILIK] Membuka akses — tiga pilihan, satu yang saya sarankan

Sekarang hostname `genbijatim.com` ditutup oleh **satu aplikasi Cloudflare Access**. Selama aplikasi
itu ada dan kebijakannya menolak, semua permintaan berakhir di halaman login Access — itulah 302 yang
terlihat di §1.

Dasbor: **Zero Trust → Access controls → Applications**
([dokumentasi](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)).
Catatan: dokumentasi terbaru menyebut menunya **Access controls**, bukan sekadar *Access*.

| Pilihan | Yang terjadi | Penilaian |
|---|---|---|
| **A. Hapus aplikasi Access** | Penutup hilang sepenuhnya; pengunjung langsung sampai ke situs | **Disarankan.** CMS sudah punya login sendiri (`/admin/login`, cookie sesi, peran, audit) — lihat §4.1 |
| **B. Ubah kebijakan jadi `Bypass` + `Everyone`** | Penutup dilewati, aplikasi tetap ada | Tidak disarankan. Dokumentasi: *"Bypass does not enforce any Access security controls and requests are not logged"* ([Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)) — jadi tampak aman padahal tidak tercatat |
| **C. Ubah kebijakan jadi `Allow` + `Everyone`** | Semua orang tetap harus login lewat IdP dulu | Hanya untuk situs internal. Untuk situs publik ini bukan "membuka", melainkan menambah login kedua |

### 4.1 Kenapa A cukup aman

- `/admin/*` **sudah** dilindungi aplikasi sendiri: `POST /api/v1/auth/login` berlimit 10 percobaan /
  15 menit / IP, sesi berupa cookie `HttpOnly` + `Secure`, ada peran (ADMIN_GLOBAL / SEKRETARIS_UMUM /
  SEKRETARIS_DIVISI) dan jejak audit di tabel `auditevent`.
- `apps/web/app/robots.ts` sudah melarang `/admin` bagi perayap.
- Access di atas `/admin` hanya akan menjadi **lapis kedua**; kalau pemilik menginginkannya, itu
  keputusan sah — tetapi konsekuensinya operator CMS harus login Access dulu setiap kali, dan
  `CMS_LOGIN_URL` harus tetap `https://genbijatim.com/admin/login`.

### 4.2 Urutan klik (pilihan A)

1. Buka **Zero Trust → Access controls → Applications**.
2. Cari aplikasi yang domainnya `genbijatim.com` (bukan `www`).
3. Buka aplikasi itu, catat dulu **isinya** (nama, domain, daftar kebijakan, IdP, Session Duration)
   ke catatan pemilik. **Ini penting**: aplikasi yang dihapus tidak bisa dipulihkan otomatis (§9).
4. Pilih **Delete** dan konfirmasi.
5. Jangan menyentuh rute tunnel. Tunnel tetap seperti sekarang.

### 4.3 Kalau ternyata ada lebih dari satu aplikasi

Periksa juga aplikasi berdomain `www.genbijatim.com` atau berpola wildcard `*.genbijatim.com`. Yang
wildcard ikut menutup apex; ia harus dihapus atau diubah juga, kalau tidak situs tetap 302.

**Bukti berhasil (30–60 detik setelah disimpan):**

```sh
curl -sS -o /dev/null -w '%{http_code}\n' https://genbijatim.com/
```

- **200** → penutup sudah hilang.
- **302 ke `cloudflareaccess.com`** → masih ada aplikasi Access yang berlaku (ulangi §4.3).
- **1033 / 530 / 502** → ini galat tunnel, bukan Access. Lihat §11 dokumen
  `docs/panduan-domain-dan-tunnel.md`.

---

## 5. [PEMILIK] `www.genbijatim.com` — pakai Redirect Rule, jangan diteruskan ke tunnel

Sekarang `www` **tidak punya record sama sekali**. Kalau nanti mau dipakai, ada dua cara, dan satu di
antaranya salah untuk konfigurasi repo ini.

**Jangan** menambahkan rute tunnel untuk `www` tanpa mengubah Caddyfile. Alasannya konkret: blok situs
di `Caddyfile` adalah `http://{$SITE_DOMAIN}` — hanya apex. Saya sudah menguji perilaku Host yang tidak
cocok: `curl -H "Host: 127.0.0.1:18099" http://127.0.0.1:18099/` menjawab **200 dengan badan 0 byte**,
bukan situs. Jadi pengunjung `www` akan mendapat halaman kosong, dan itu lebih membingungkan daripada
tidak ada `www` sama sekali.

**Cara yang benar (tanpa menyentuh origin):** buat **Redirect Rule** di zona.

1. **Rules → Redirect Rules → Create rule**.
2. Nama: `www ke apex`.
3. Expression: `http.host eq "www.genbijatim.com"`.
4. Target: **Dynamic** → `concat("https://genbijatim.com", http.request.uri.path)` dengan
   *Preserve query string* **On**. Status **301**.
5. Simpan.
6. Baru tambahkan record `www` (CNAME ke `<UUID>.cfargotunnel.com`, **Proxied**). Record-nya perlu ada
   supaya hostname itu sampai ke Cloudflare, tetapi karena Redirect Rule sudah menangkap lebih dulu,
   trafik `www` tidak pernah benar-benar sampai ke Caddy. (Ada juga fitur **Bulk Redirects** yang
   barangkali bisa menghindari record sama sekali; saya belum memverifikasinya untuk zona ini, jadi
   jangan diandalkan tanpa dicoba.)

Catatan: mengarahkan `www` ke apex juga bisa dilakukan di aplikasi (`apps/web/next.config.ts`), tetapi
di sana belum ada aturannya, dan menambahkannya berarti menunggu build + tag rilis baru. Redirect Rule
di Cloudflare selesai dalam satu menit.

**Bukti berhasil:**

```sh
curl -sSI https://www.genbijatim.com/ | head -3      # harus 301, Location: https://genbijatim.com/
```

---

## 6. [PEMILIK, opsional] Cache Rule untuk `/_next/image`

Ini bukan syarat pembukaan. Ini penghemat bandwidth terbesar yang tersedia: pengukuran sebelumnya
menunjukkan origin 648 KiB → 25,9 KiB per pageview (−96%) setelah aturan ini terpasang benar.

Panduan langkah-demi-langkahnya **sudah ada**: `docs/optimization/06-panduan-cache-rule-cloudflare.md`,
dengan alasan teknis di `docs/adr/0021-cache-rule-next-image-dan-html-tidak-di-cache.md`. Dua penyesuaian
karena zona baru:

1. Abaikan semua contoh perintah di sana yang memakai `genbijatim.codebyreno.my.id`; itu domain lama.
   Ekspresi aturannya sendiri (`http.request.uri.path eq "/_next/image"`) **netral domain**, jadi bisa
   dibuat apa adanya di zona `genbijatim.com`.
2. Verifikasi dengan host baru:

   ```sh
   bash scripts/bandwidth-test/edge/verify-rule.sh --host https://genbijatim.com
   ```

   Exit **0** = aman. Exit **1** = ada keracunan cache, **cabut aturannya**.

**Kenapa `Vary` wajib.** `/_next/image` menghasilkan `image/webp` **atau** `image/jpeg` untuk URL yang
sama, tergantung header `Accept` pengunjung. Tanpa blok `vary` (`default: bypass` + `accept: normalize`),
format pengunjung pertama tersimpan dan disajikan ke semua orang. Dokumentasi Cloudflare:
*"If the `vary` object is present, `default` is required."*

**Jangan pasang aturan ini sebelum §8 lulus.** Selama Access masih menutup, gambar yang dilayani API
masih gagal (beranda: 4 dari 34 gambar, `/profil`: 5 dari 31). Verifikasi dulu bahwa gambar itu sudah
200, baru pasang cache.

**Jangan** membuat aturan cache untuk HTML. Header origin memuat
`Vary: rsc, next-router-state-tree, …`, sehingga satu URL punya dua isi berbeda (HTML ±172 KB vs RSC
±176 KB); men-cache HTML akan menyajikan potongan yang salah. Ini sudah diputuskan di ADR 0021.

---

## 7. [PEMILIK, opsional] Rate limiting di tepi

Aplikasi **sudah** membatasi login: 10 percobaan per 15 menit per IP pengunjung, memakai header
`CF-Connecting-IP` yang divalidasi. Jadi ini lapis tambahan, bukan pengganti.

Kalau ingin menambah, buka **Security → WAF → Rate limiting rules**. Parameter yang tersedia:
*expression*, *action*, *characteristics*, *period*, *requests per period*, *mitigation timeout*
([Rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/)).

- **Ketersediaan di paket Free:** periksa sendiri di dasbor. Saya **tidak** memverifikasi batas paket
  untuk fitur ini, jadi jangan mengasumsikannya.
- Jangan menaruh aturan pada `/_next/image` atau `/uploads/*` — itu justru lalu lintas yang ingin
  di-cache.
- Dokumentasi memperingatkan aturan ini *"not designed to allow a precise number of requests to reach
  your origin server"* dan bisa tertunda beberapa detik. Jangan dipakai untuk menegakkan batas presisi.

---

## 8. [OPERATOR] Verifikasi setelah dibuka

Dijalankan dari mesin operator, berurutan. Semua harus sesuai harapan sebelum langkah 12 dinyatakan
selesai.

### 8.1 Permukaan publik

```sh
for p in / /profil /awardee /commissariat /news /admin/login /health /ready; do
  printf '%-16s %s\n' "$p" "$(curl -sS -o /dev/null -w '%{http_code}' https://genbijatim.com$p)"
done
```

Harapan: semuanya **200** (bukan 302). `/program` harus **308** ke `/commissariat`, `/about` **308** ke
`/profil`, `/contact` **307** ke `/#hubungi-kami`.

```sh
curl -sS -o /dev/null -w '%{http_code}\n' https://genbijatim.com/api/v1/programs   # 401 (memang begitu: permukaan CMS)
curl -sS -o /dev/null -w '%{http_code}\n' 'https://genbijatim.com/api/v1/news?limit=2'  # 200
```

### 8.2 Gambar yang dilayani API — **pemeriksaan yang paling mudah terlewat**

Selama ini Access-lah yang membuat pratinjau gambar gagal. Setelah dibuka, pastikan benar-benar sembuh:

```sh
curl -sS -o /dev/null -w '%{http_code} %{content_type} %{size_download}\n' \
  "https://genbijatim.com/_next/image?url=https%3A%2F%2Fgenbijatim.com%2Fuploads%2Fhome%2Fe1fe7149-c8b2-4ca1-b588-941ba025f338.webp&w=384&q=75"
```

Harapan: **200** dengan `content_type` gambar dan ukuran > 0.

Untuk pembanding, keadaan sebelum dibuka: dipanggil **langsung ke publik**, URL ini menjawab **302**
(Access yang memotong lebih dulu). Dipanggil lewat loopback dengan `Host: genbijatim.com` — yaitu
sesudah melewati Access — jawabannya **400** `"The requested resource isn't a valid image."`, karena
optimizer di dalam container mengambil gambar lewat domain publik dan menerima halaman login Access
alih-alih berkas gambar.

Kalau **sesudah** dibuka masih 400, itu bug rilis, bukan Access — laporkan, jangan diakali dengan
mematikan optimizer.

### 8.3 Peramban sungguhan

```sh
SADAP=0 node .scratch/migrasi/cutover/cek-peramban-produksi.mjs
```

`SADAP=0` penting: skrip ini punya penyadapan permintaan API yang hanya diperlukan **selagi** Access
menutup. Kalau penyadapan dibiarkan menyala setelah Access dibuka, hasilnya tidak sah.

Yang harus terlihat: beranda dan `/profil` **0 gambar rusak** (sebelumnya 4 dan 5), navigasi klien tanpa
muat ulang penuh, lightbox terbuka dan termuat, modal "Hubungi Kami" terbuka, **0 exception JS**.

### 8.4 Yang tidak boleh diklaim

- "Situs sudah publik" — hanya setelah §8.1 mengembalikan 200.
- "Semua gambar tampil" — hanya setelah §8.2 **dan** §8.3 bersih.
- "T08 selesai 13/13" — hanya setelah semua di atas dicatat sebagai bukti.

---

## 9. [PEMILIK] Bila harus ditutup lagi

**Aplikasi Access yang sudah dihapus tidak kembali sendiri.** Ini sudah dicatat di
`.scratch/migrasi/cutover/ROLLBACK.md`. Karena itu §4.2 langkah 3 meminta Anda mencatat isinya lebih
dulu.

Untuk menutup ulang:

1. **Zero Trust → Access controls → Applications → Create new application**.
2. **Self-hosted and private** → **Add public hostname** → domain `genbijatim.com`.
3. Tambahkan satu kebijakan **Allow** berisi email operator yang berhak. Ingat: *"All Access applications
   are deny by default"* — tanpa kebijakan Allow, tidak ada yang bisa masuk, termasuk Anda.
4. Pilih IdP (One-time PIN adalah yang paling tidak merepotkan bila belum ada IdP).
5. Simpan, lalu buktikan dengan `curl -sSI https://genbijatim.com/ | head -1` → **302**.

Origin tidak perlu disentuh sama sekali: Caddy, api, web, db, dan tunnel tetap berjalan.

---

## 10. Jangan dilakukan (ringkas)

| Jangan | Kenapa |
|---|---|
| Mengubah SSL/TLS ke **Flexible** | Tidak memperbaiki apa pun pada tunnel; hanya menurunkan keamanan. Bisa memicu redirect loop. |
| Mematikan proxy pada record DNS (awan abu-abu) | Trafik berhenti ke tunnel; situs mati total. |
| Menambah rute tunnel untuk `www` tanpa mengubah Caddyfile | Caddy menjawab 200 dengan badan kosong (terbukti). Pakai Redirect Rule. |
| Menyalakan **Bot Fight Mode** | Dapat menantang API dan formulir; tidak ada skip rule di mode ini. |
| Menyalakan **Rocket Loader** | Menunda semua JavaScript; dokumentasi Cloudflare sendiri menyuruh mematikannya bila muncul masalah JS. Tidak ada manfaat yang sepadan untuk aplikasi React. |
| Men-cache HTML | `Vary: rsc,…` membuat satu URL dua isi; cache akan menyajikan potongan salah. |
| Memasang Cache Rule `/_next/image` sebelum §8 lulus | Mengunci keadaan yang belum terbukti benar. |
| Memakai **Bypass + Everyone** sebagai cara "membuka" | Tidak menegakkan apa pun **dan** tidak tercatat di log. |
| Menganggap "tunnel **Healthy**" berarti situs hidup | Dokumentasi: *"A tunnel can appear Healthy while users are unable to connect to an application"* ([observability](https://developers.cloudflare.com/tunnel/observability/)). |

---

## 11. Catatan operator (bukan tugas pemilik)

- **`cloudflared` 2026.10.0 sudah ditandai usang** oleh Cloudflare (saran: 2026.10.7). Versi dipatok di
  `docker-compose.yml:162`. Menaikkannya = ubah tag → `docker compose pull cloudflared` →
  `up -d cloudflared`. Belum dikerjakan; bukan penghalang pembukaan. Jangan dikerjakan bersamaan dengan
  pembukaan akses, supaya kalau ada masalah penyebabnya tunggal.
- Token tunnel hanya ada di `/opt/genbijatim/.env.production` (mode 600). Tidak pernah di repo.
- Setelah pembukaan, `cloudflared` akan menerima `CF-Connecting-IP` untuk setiap pengunjung; itulah yang
  dipakai API untuk membatasi login per IP. Kalau nanti ada proxy lain di depan, nilai itu bisa berubah
  dan batasnya perlu ditinjau.

---

## 12. Yang belum bisa saya verifikasi dari sini

Daftar ini sengaja eksplisit. Jangan diperlakukan sebagai benar sebelum dilihat langsung di dasbor.

1. **Label menu persis di dasbor Anda.** Tidak ada kredensial API Cloudflare di mesin ini
   (`TIDAK_ADA_ENV`), jadi seluruh §3–§5 disusun dari dokumentasi resmi + keadaan yang terukur lewat
   DNS/HTTP. Nama menu bisa berbeda sedikit.
2. **Isi aplikasi Access saat ini** (nama, IdP, Session Duration, jumlah kebijakan). Yang terukur hanya
   *efeknya*: semua path → 302. Karena itu §4.2 meminta Anda mencatatnya sebelum menghapus.
3. **Apakah ada aplikasi Access kedua** (mis. `www` atau wildcard). Yang terukur: `www` tidak punya
   record, jadi kemungkinan besar tidak ada — tetapi daftar aplikasi hanya terlihat di dasbor.
4. **Ketersediaan Rate limiting rules di paket Free** untuk zona ini.
5. **Mode SSL/TLS saat ini.** Terakhir dilaporkan **Full** (2 Nov 2026), bukan `Full (strict)`. Periksa
   ulang di §3.1.

---

## Sumber

1. https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/
2. https://developers.cloudflare.com/cloudflare-one/access-controls/policies/
3. https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/
4. https://developers.cloudflare.com/tunnel/observability/
5. https://developers.cloudflare.com/bots/get-started/bot-fight-mode/
6. https://developers.cloudflare.com/waf/rate-limiting-rules/
7. https://developers.cloudflare.com/cache/concepts/default-cache-behavior/
8. https://developers.cloudflare.com/dns/cname-flattening/
