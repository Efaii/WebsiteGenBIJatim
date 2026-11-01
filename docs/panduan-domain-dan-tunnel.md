# Panduan operator — domain `genbijatim.com` dan Cloudflare Tunnel

Panduan ini untuk **pemilik produk** dan **operator** yang menyiapkan alamat publik `genbijatim.com`: mulai dari delegasi nameserver di registrar Rumahweb, pembuatan tunnel di dasbor Cloudflare, penutupan akses sebelum situs dibuka, sampai verifikasi dan pembacaan galat yang lazim.

Disusun dari dokumentasi resmi Cloudflare dan KB Rumahweb. Setiap klaim teknis di bawah membawa nomor rujukan ke daftar **Sumber** di akhir dokumen. Klaim yang **tidak dapat diverifikasi** ditandai `UNVERIFIED` — jangan memperlakukannya sebagai benar.

> **Pagar.** Dokumen ini panduan penyiapan, **bukan izin menjalankan deploy**. Lihat `docs/production-deployment.md` untuk urutan rilis. Jangan menulis token, passphrase, atau kata sandi apa pun ke dalam dokumen ini, tiket, atau riwayat shell bersama; seluruh nilai rahasia di bawah ditulis sebagai placeholder `<...>`.

## Cara membaca

Setiap langkah ditandai siapa yang menjalankannya:

| Tanda | Artinya |
|---|---|
| **[PEMILIK]** | Tindakan di konsol pihak ketiga (registrar Rumahweb, dasbor Cloudflare, akun pembayaran). Operator tidak dapat mewakilkannya. |
| **[OPERATOR]** | Tindakan di VPS/repo oleh operator teknis. |

---

## 1. Ringkasan alur (urutan mengikat)

```
[PEMILIK]  Tambah zona genbijatim.com ke Cloudflare, pilih paket Free      (§3)
[PEMILIK]  Ganti nameserver domain di ClientZone Rumahweb                   (§4)
           ── tunggu zona berstatus Active ──
[OPERATOR] Buat tunnel remote-managed + simpan token di .env.production     (§5)
[PEMILIK]  Buat aplikasi Cloudflare Access (deny by default)  ← HARUS DULU   (§6)
[OPERATOR] Tambah public hostname: apex -> http://caddy:80                  (§7)
[PEMILIK]  Tetapkan mode SSL/TLS: Full (strict) atau Automatic              (§8)
[OPERATOR] Buka egress 7844 TCP+UDP, jangan buka ingress 80/443             (§9)
[OPERATOR] Verifikasi + baca galat bila gagal                               (§10–§11)
```

**Urutan §6 sebelum §7 itu wajib, bukan preferensi.** Semua aplikasi Access bersifat *deny by default* — pengguna harus cocok dengan kebijakan Allow baru diberi akses [23]. Karena itu, membuat route tunnel lebih dulu berarti hostname sudah terbit dan dapat dijangkau sebelum aplikasi Access yang menutupnya ada.

---

## 2. Prasyarat dan realitas paket Free

- Zona harus memakai **full setup** (delegasi nameserver penuh): *"A primary setup (also known as full) is the most common and the only one available for Free or Pro plans"* [1]. Artinya nameserver Rumahweb **diganti seluruhnya**, bukan ditambah record.
- **CNAME setup (partial) tidak tersedia di paket Free** — hanya Business/Enterprise [2]. Jadi tidak ada opsi "cukup tambah CNAME di DNS Rumahweb".
- Butuh akun Cloudflare dan server dengan akses internet [3].
- Tunnel tersedia di semua paket; halaman produknya menyatakan *"Available on all plans"* [32].

**Verifikasi §2** — nameserver domain masih di Rumahweb sebelum delegasi:

```sh
dig NS genbijatim.com +short      # masih nsid*.rumahweb.* sebelum §4
```

> **`UNVERIFIED`:** apakah delegasi nameserver untuk `genbijatim.com` sudah benar-benar dijalankan di registrar belum tercatat di dokumen ini. Jalankan perintah di atas untuk memastikannya; bila hasilnya masih `nsid*.rumahweb.*`, delegasi (§3–§4) belum terjadi.

---

## 3. [PEMILIK] Tambahkan situs ke Cloudflare

1. Dasbor Cloudflare → **Domains** → **Onboard a domain** → isi `genbijatim.com`.
2. Pilih cara menambah DNS record → Continue → pilih paket **Free** [1].
3. Cloudflare memberi **dua nameserver**; *"these assignments cannot be changed"* [1]. Namanya tampil saat onboarding dan di halaman **Overview** zona [1].
4. Alternatif lewat API: `POST https://api.cloudflare.com/client/v4/zones` [1].

**Verifikasi §3:** dua NS `<nama>.ns.cloudflare.com` terlihat di Overview; status zona masih *Pending Nameserver Update*.

---

## 4. [PEMILIK] Ganti nameserver di registrar Rumahweb (ClientZone)

Langkah dari KB Rumahweb (dikutip verbatim, elipsis menandai bagian yang dilewati): *"Silahkan login ke Clientzone dengan menggunakan akun email Anda. Klik menu Domain > Klik tombol manage pada domain yang akan Anda ubah nameservernya. Pada halaman setting domain, silahkan klik menu Nameserver Setting. Pada kolom nameserver, silakan masukkan alamat Nameserver tujuan lalu klik tombol Change Nameserver untuk menyimpan perubahannya."* [4].

- Halaman pengelolaan domain ClientZone juga memuat Nameservers, Contact Information, Lock domain, EPP Code, dan DNS Management [5].
- **Propagasi:** *"Lama waktu propagasi estimasinya 1-24 jam tergantung dari kecepatan DNS resolver"* [4]; untuk domain `.ID`, artikel lain menyebut 6–48 jam [6].
- Domain harus **unlocked** (registrar lock) saat nameserver diubah, lalu dikunci kembali [6].
- **DNSSEC:** Cloudflare memperingatkan *"Changing nameservers while DNSSEC is active can cause your domain to become unreachable"* [1]. Daftar registrar di dokumen Cloudflare tidak memuat Rumahweb [1], dan pencarian di KB Rumahweb untuk "dnssec" tidak menemukan artikel. Untuk domain ini, DNSSEC dilaporkan **tidak aktif** (bukti RDAP: `secureDNS.delegationSigned = false`), sehingga rantai DNSSEC tidak menghalangi delegasi.

**Verifikasi §4:**

```sh
dig ns genbijatim.com @1.1.1.1
dig ns genbijatim.com @8.8.8.8
# Windows: nslookup -type=ns genbijatim.com 1.1.1.1
```

Keduanya harus mengembalikan NS Cloudflare; bisa juga dicek lewat whatsmydns.net [1]. Zona menjadi **Active** dan email konfirmasi dikirim; tunggu hingga 24 jam [1].

**`UNVERIFIED`:** apakah Rumahweb memblokir perubahan nameserver saat transfer lock aktif (tidak ada artikel KB-nya), dan langkah pasti mematikan DNSSEC di Rumahweb (tidak ditemukan di KB-nya) [4][5][6].

---

## 5. [OPERATOR] Buat tunnel (dashboard-managed) dan simpan token

1. Cloudflare → **Networking → Tunnels** → **Create a tunnel** → beri nama (mis. `genbijatim-vps`) → **Create Tunnel** [3][28].
2. Pada **Setup Environment**, pilih OS/arsitektur server → salin perintah **Install and Run** → **jangan dijalankan** (lihat catatan di bawah) → tunggu connector connect → **Continue** [3].
3. Salin **token** dari perintah yang ditampilkan (string setelah `--token`, diawali `eyJ`) ke `TUNNEL_TOKEN` di `.env.production` pada VPS, lalu `chmod 600 .env.production` [8].

Perintah Docker resmi yang menjadi acuan invokasi:

```sh
docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token <TUNNEL_TOKEN>
```

- Image resmi ada di DockerHub: `cloudflare/cloudflared` [7]. **Tidak ada** snippet `docker compose` resmi dari Cloudflare; service compose di repo ini ditulis mengikuti invokasi di atas.
- Tunnel remote-managed dikendalikan token saja; *"Anyone with the token can run the tunnel"* [8]. Token adalah rahasia: jangan commit, jangan tempel di tiket atau riwayat shell bersama; bila bocor, rotasi dari halaman tunnel tanpa membuat tunnel baru.
- `--no-autoupdate` disarankan karena updater tidak menunggu proses pengganti tersambung sehingga koneksi aktif bisa terputus [9].
- Pemetaan parameter: `--token` = env `TUNNEL_TOKEN`, `--no-autoupdate` = env `NO_AUTOUPDATE` [9].
- Di repo ini connector dijalankan Compose (service `cloudflared`, `profiles: ["tunnel"]`), jadi **jangan** menjalankan perintah `docker run` dari dashboard.

> **Jebakan yang sudah terbukti di mesin (1 Nov 2026):** selama `TUNNEL_TOKEN` masih kosong,
> **seluruh** perintah `docker compose` gagal — termasuk `up -d db`, `config`, dan `run preflight` —
> dengan galat `required variable TUNNEL_TOKEN is missing a value`. Compose menginterpolasi
> variabel untuk seluruh proyek **sebelum** menyaring profil, jadi profil `tunnel` tidak menolong.
> Selama token belum diisi, berikan placeholder eksplisit pada perintah yang tidak memakai tunnel:
>
> ```sh
> TUNNEL_TOKEN=placeholder docker compose --env-file .env.production up -d db
> ```
>
> Placeholder hanya untuk perintah tanpa profil `tunnel`; **jangan** pernah memakai placeholder saat
> menjalankan `--profile tunnel`, karena connector akan gagal autentikasi.

**Verifikasi §5:** tunnel muncul di **Networking → Tunnels** dengan status `Healthy` [3]; arti tiap status (`Healthy`/`Inactive`/`Down`/`Degraded`) dijelaskan di [17].

---

## 6. [PEMILIK] Cloudflare Access — dibuat SEBELUM route tunnel

Tujuannya menutup seluruh hostname selama rehearsal dan gerbang data belum hijau; cutover = membuang penutup itu.

1. Cloudflare → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Isi domain aplikasi: `genbijatim.com` (dan `www.genbijatim.com` bila dipakai).
3. Buat **Allow policy** untuk email/sesi operator yang berhak. Aplikasi Access **deny by default** — *"All Access applications are deny by default -- a user must match an Allow policy before they are granted access"* [23].
4. Simpan, **baru** lanjut ke §7.

**Ketersediaan di paket Free — terverifikasi.** Halaman harga resmi menyebut paket Zero Trust $0 untuk *"Teams under 50 users or enterprise proof-of-concept tests"* [24], dan tabel Account Limits resmi memuat kolom **Zero Trust Free** (mis. *Custom applications*: Free 50) [25]. Jadi penutupan akses ini tidak memerlukan paket berbayar.

> Onboarding Zero Trust dapat meminta data pembayaran sebagai verifikasi meski memilih Zero Trust Free; dokumen resminya menyebut langkah itu *"still needed but you will not be charged"* [33].

**Verifikasi §6:** membuka `https://genbijatim.com` dari peramban tanpa sesi operator berakhir di halaman login Access, bukan di situs.

---

## 7. [OPERATOR] Public hostname: apex → `http://caddy:80`

1. Buka tunnel → tab **Routes** → **Add route** → **Published application** [3][28].
2. Subdomain: `@` untuk **apex** (isi `@`, bukan `genbijatim`); pilih domain `genbijatim.com`.
3. **Service URL:** `http://caddy:80` — nama service Compose, bukan `localhost` [3][28].
4. **Add route**. Cloudflare membuat DNS record-nya secara otomatis: *"When you add a route through the dashboard, Cloudflare automatically creates a DNS record pointing the hostname to your tunnel subdomain"* [10].
5. Untuk `www`, ulangi Add route dengan subdomain `www`; beberapa hostname boleh berbagi target tunnel yang sama [10].

- Apex bisa dilayani karena CNAME flattening: *"CNAME flattening speeds up CNAME resolution and allows you to use a CNAME record at your zone apex"* [11], dan FAQ tunnel menyatakan *"Can I create a Tunnel for an apex domain? Yes. With Named Tunnels you can create a CNAME at the apex that points to the named tunnel"* [12].
- Record yang dibuat berjenis **CNAME** ke `<UUID>.cfargotunnel.com` [10] dan traffic-nya diproksikan lewat Cloudflare — *"Public hostname routes proxy traffic through Cloudflare"* [10]; contoh API resmi juga memakai `"proxied": true` [3].
- Subdomain lebih dari satu level memerlukan **Advanced Certificate**: *"If you add a multi-level subdomain (more than one level of subdomain), you must order an Advanced Certificate for the hostname"* [28][35].

**Verifikasi §7:** di **DNS Records** ada CNAME `@` dan/atau `www` bertarget `<UUID>.cfargotunnel.com` dengan proxy **Proxied** (awan oranye) [10].

---

## 8. [PEMILIK] Mode SSL/TLS: Full (strict) atau Automatic — JANGAN Flexible

Pilih **Full (strict)**, atau biarkan **Automatic** (yang direkomendasikan Cloudflare). **Jangan pilih Flexible.**

- *"The connection between Cloudflare and `cloudflared` is encrypted independently of the zone SSL/TLS mode"*; *"The zone SSL/TLS mode does not change the `Service URL`"* [13].
- Peringatan resmi: *"**Full** also does not change the Tunnel service protocol or fix an origin certificate error. Do not switch to **Flexible** for either issue."* [13]; pada tabel panduan yang sama, kolom zona untuk origin yang mengalihkan HTTP ke HTTPS berbunyi *"Do not use **Flexible** to solve the redirect loop."* [13].
- Rekomendasi mode yang dipegang Cloudflare: *"Leave **Automatic SSL/TLS (recommended)** selected, or choose **Full (Strict)**"* [13].
- Alasannya: pada tunnel, kaki Cloudflare→origin sudah terenkripsi dan divalidasi `cloudflared`, sehingga Flexible hanya menurunkan keamanan tanpa manfaat apa pun [13][14].

**Verifikasi §8:** SSL/TLS → Overview menunjukkan **Full (strict)** atau **Automatic**; situs merespons 200 tanpa redirect loop [13].

---

## 9. [OPERATOR] Firewall: egress 7844 TCP+UDP, tanpa ingress 80/443

Modelnya positif: blokir semua ingress, izinkan hanya egress dari `cloudflared`; *"Only the services specified in your tunnel configuration will be exposed"* [15].

- **Wajib:** *"Ensure port `7844` is allowed for both TCP and UDP protocols (for `http2` and `quic`)"* — arah **keluar** ke IP Cloudflare pada port 7844 [15].
- Bila firewall memakai SNI, izinkan `cftunnel.com`, `h2.cftunnel.com`, `quic.cftunnel.com`, dan `_v2-origintunneld._tcp.argotunnel.com` pada 7844 [15].
- **Tidak perlu** membuka inbound 80/443 [15]. Di repo ini, jangan publikasikan 80/443 ke host; bila perlu diagnosis lokal, bind ke loopback dengan port non-privilese (lihat §13).
- Pastikan server bisa mencapai Cloudflare di 7844 sebelum menyalahkan konfigurasi tunnel [3].

**Verifikasi §9:** `cloudflared tunnel info <NAME|UUID>` menampilkan konektor aktif [16]; `curl -I https://genbijatim.com` mengembalikan 200/30x dari Cloudflare [3].

---

## 10. Daftar periksa verifikasi

| # | Periksa | Perintah / tempat | Hasil yang benar |
|---|---|---|---|
| 1 | Nameserver delegasi | `dig ns genbijatim.com @1.1.1.1` | NS Cloudflare [1] |
| 2 | Zona aktif | Dasbor → Overview | **Active** [1] |
| 3 | Connector hidup | `docker compose logs cloudflared` | Tidak ada galat koneksi; status tunnel **Healthy** [3][17] |
| 4 | Status tunnel | Networking → Tunnels / `cloudflared tunnel list` | **Healthy** [17] |
| 5 | Record apex | DNS Records | CNAME `@` → `<UUID>.cfargotunnel.com` [10] |
| 6 | Mode TLS | SSL/TLS → Overview | Full (strict) / Automatic [13] |
| 7 | Akses tertutup | Peramban tanpa sesi | Halaman login Access [23] |
| 8 | Situs hidup | `curl -I https://genbijatim.com` | 200/30x [3] |

> **Penting:** status **Healthy** hanya berarti koneksi `cloudflared`→Cloudflare baik, **bukan** bahwa `cloudflared` bisa mencapai service internal — *"A tunnel can appear Healthy while users are unable to connect to an application"* [17]. Bila pengguna tetap gagal padahal status Healthy, periksa ingress rule dan container origin.

---

## 11. Arti galat yang lazim

| Galat | Artinya | Yang diperiksa lebih dulu |
|---|---|---|
| **1033** | *"Cloudflare's network cannot find a healthy cloudflared instance"* — tunnel tidak tersambung [18]. | Status tunnel (§10 butir 4), lalu pastikan record DNS menunjuk tunnel subdomain yang benar [18]. |
| **530** | Cloudflare tidak bisa me-resolve hostname origin; body respons memuat kode 1XXX [19]. | Record DNS apex/`www`, status zona, dan apakah tunnel masih terdaftar [19]. |
| **502** | *"A `502 Bad Gateway` error with `Unable to reach the origin service. The service may be down or it may not be responding to traffic from cloudflared`"* — tunnel tersambung, tetapi `cloudflared` tidak bisa mencapai origin sesuai ingress rule [20]. | Service URL harus `http://caddy:80`; pastikan container `caddy` benar-benar berjalan di jaringan Compose [20]. |

Diagnostik lanjutan: Networking → Tunnels → pilih tunnel → buka log; atau unduh diagnostic bundle `cloudflared-diag-*.zip` [17].

---

## 12. Jebakan lain (ringkas)

| Topik | Inti | Rujukan |
|---|---|---|
| WebSocket | *"Cloudflare supports proxied WebSocket connections without additional configuration"*; tunnel *"has full support for Websockets"*, tetapi toggle Network → WebSockets harus **On**. | [21][12] |
| SSE / streaming | Traffic lewat tunnel **di-buffer** kecuali origin mengirim header `Content-Type: text/event-stream`. | [20] |
| Batas unggah | Batas unggah Free = 100 MB (Pro 100 MB, Business 200 MB, Enterprise ≤5 GB); menurunkan *Maximum Upload Size* di bawah ukuran request memicu 413. Batas `request_body` Caddyfile (55 MB) ada di bawahnya, jadi unggahan situs lolos. | [22] |
| Cache | Cloudflare tidak men-cache HTML/JSON secara default, dan tidak men-cache respons ber-`Set-Cookie` atau `Cache-Control: private/no-store/no-cache/max-age=0`; `robots.txt` di-cache secara default. | [29] |
| Bot Fight Mode | Dapat menantang traffic API/aplikasi: *"they may challenge API or mobile app traffic"*; berlaku ke seluruh traffic domain, dan skip/exception rule tidak tersedia di mode ini. | [30][31] |
| Koneksi long-lived | Tidak ada angka durasi sesi yang didokumentasikan resmi. Yang tersedia hanya parameter keepalive di sisi `cloudflared` menuju origin: `keepAliveTimeout` (default `1m30s`), `keepAliveConnections` (default 100), dan `tcpKeepAlive` (default `30s`) [34]. | [34] |
| Penamaan | "Argo Tunnel"/"Warp" hanya nama historis; nama kini **Cloudflare Tunnel**, dan alur resminya membuat tunnel dari dasbor (remotely-managed), bukan `cloudflared tunnel create`. | [12][3] |

---

## 13. Catatan khusus repo ini

- Compose sudah punya service `cloudflared` (`profiles: ["tunnel"]`, hanya membaca `TUNNEL_TOKEN`, `command: ["tunnel","--no-autoupdate","run"]`) dengan `depends_on: caddy`; jalankan stack dengan `docker compose --env-file .env.production --profile tunnel up -d`.
- Topologi tunnel menuntut `CADDY_AUTO_HTTPS=off` dan blok situs Caddyfile tetap berawalan `http://{$SITE_DOMAIN}`; **jangan** publikasikan 80/443 ke host.
- Origin Service URL memakai **nama service Compose** `http://caddy:80`, bukan `localhost`.
- `CMS_LOGIN_URL` harus diarahkan ke `https://genbijatim.com/admin/login` (dipakai dialog penyerahan kredensial).
- Nilai rahasia (`TUNNEL_TOKEN`, kredensial DB, `ADMIN_PASSWORD`) hanya ada di `.env.production` di VPS dengan `chmod 600`; tidak pernah di repo, tiket, atau dokumen ini.

---

## 14. Klaim yang ditandai belum terverifikasi

Daftar ini sengaja dibuat eksplisit; jangan memperlakukannya sebagai benar sebelum diuji di konsol.

1. **`UNVERIFIED` — transfer lock vs perubahan nameserver.** Status domain saat ini `client transfer prohibited`; tidak ditemukan artikel KB Rumahweb yang menyatakan apakah transfer lock memblokir perubahan nameserver [4][5][6].
2. **`UNVERIFIED` — langkah mematikan DNSSEC di Rumahweb.** Pencarian KB Rumahweb untuk "dnssec" tidak menemukan artikel; Cloudflare juga tidak memuat Rumahweb dalam daftar registrar-nya [1]. (Untuk domain ini DNSSEC dilaporkan tidak aktif, jadi kemungkinan besar tidak diperlukan.)
3. **`UNVERIFIED` — default Bot Fight Mode.** Dokumentasi resmi tidak menyatakan apakah fitur ini aktif secara default untuk zona Free [30][31]. Jangan mengaktifkannya sebelum API diuji.
4. **`UNVERIFIED` — perilaku ICP/Tiongkok daratan untuk VPS di Tiongkok di belakang Cloudflare Tunnel biasa (tanpa China Network).** Dokumen resmi hanya membahas China Network; klaim bahwa tunnel membebaskan dari kewajiban ICP tidak dapat diverifikasi [26][27].
5. **`UNVERIFIED` — status delegasi nameserver `genbijatim.com`.** Dokumen ini belum mencatat apakah NS sudah dipindahkan ke Cloudflare dan zona sudah `Active`; §2 memuat perintah untuk memastikannya sendiri.
6. **`UNVERIFIED` — status akhir cutover ke `genbijatim.com`.** Panduan ini menyiapkan jalurnya; keberhasilan smoke test internet end-to-end pada alamat final belum tercatat di dokumen ini.
7. **`UNVERIFIED` — status proxy pada DNS record yang dibuat otomatis.** Dokumentasi resmi menyatakan route *public hostname* memproksikan traffic lewat Cloudflare [10], tetapi tidak menyatakan secara eksplisit nilai toggle proxy pada record CNAME yang dibuat dasbor. Yang dapat diverifikasi hanyalah contoh API resmi yang memakai `"proxied": true` [3]. Periksa langsung di **DNS Records** setelah §7.
8. **`UNVERIFIED` — baris log `Registered tunnel connection`.** Frasa ini beredar luas sebagai penanda connector hidup, tetapi tidak ditemukan di halaman panduan tunnel mana pun di dokumentasi resmi Cloudflare (0 kemunculan di [3][17][20][28] dan indeks `/tunnel/llms.txt`); karena itu **tidak** dipakai sebagai kriteria verifikasi di §5/§10. Gunakan status `Healthy` di dasbor [17] sebagai gantinya.

---

## Sumber

1. https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/
2. https://developers.cloudflare.com/dns/zone-setups/partial-setup/
3. https://developers.cloudflare.com/tunnel/get-started/
4. https://new.clientzone.rumahweb.com/knowledgebase/article/11 (KB Rumahweb, isi dibaca via `POST https://restapi.clientzone.rumahweb.com/knowledgebase/search_articles`, kata kunci `nameserver`)
5. https://new.clientzone.rumahweb.com/knowledgebase/article/22
6. https://new.clientzone.rumahweb.com/knowledgebase/article/39
7. https://developers.cloudflare.com/tunnel/downloads/
8. https://developers.cloudflare.com/tunnel/reference/tunnel-tokens/
9. https://developers.cloudflare.com/tunnel/reference/run-parameters/
10. https://developers.cloudflare.com/tunnel/concepts/routing/
11. https://developers.cloudflare.com/dns/cname-flattening/
12. https://developers.cloudflare.com/cloudflare-one/faq/cloudflare-tunnels-faq/
13. https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/
14. https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/
15. https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/
16. https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/tunnel-useful-commands/
17. https://developers.cloudflare.com/tunnel/observability/
18. https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1033/
19. https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-530/
20. https://developers.cloudflare.com/tunnel/troubleshooting/
21. https://developers.cloudflare.com/network/websockets/
22. https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/
23. https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/
24. https://www.cloudflare.com/plans/
25. https://developers.cloudflare.com/cloudflare-one/account-limits/
26. https://developers.cloudflare.com/china-network/
27. https://developers.cloudflare.com/china-network/concepts/icp/
28. https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/
29. https://developers.cloudflare.com/cache/concepts/default-cache-behavior/
30. https://developers.cloudflare.com/bots/get-started/bot-fight-mode/
31. https://developers.cloudflare.com/bots/plans/free/
32. https://developers.cloudflare.com/tunnel/
33. https://developers.cloudflare.com/cloudflare-one/setup/
34. https://developers.cloudflare.com/tunnel/reference/origin-parameters/
35. https://developers.cloudflare.com/ssl/edge-certificates/advanced-certificate-manager/
