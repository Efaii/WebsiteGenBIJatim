# Audit menyeluruh pra-deployment — WebsiteGenBIJatim

**Tanggal audit baseline:** 11 Oktober 2026  
**Basis kode baseline:** `80f6c0a9c21f547f3b5aa436f3dee5c825a37299`  
**Keputusan saat ini:** **NO-GO untuk deployment publik.** Remediasi kode/config terpilih sudah diterapkan di working tree; data uji `[UJI]` sudah dibersihkan setelah backup dan baseline rilis (153/431/623) terverifikasi; topologi ingress diputuskan (Cloudflare Tunnel); **backup sudah disalin off-host oleh pemilik**; **smoke runtime lokal (Fase 0) lulus 31/31**; dan **restore drill nyata sudah lulus** (dump bersih `98b794a3…`, `status: verified`) setelah dua cacat backup ditemukan dan diperbaiki. Gate yang masih terbuka: verifikasi route publik Cloudflare end-to-end (tunnel + token sudah dibuat; token hanya ada di `.env.production`, bukan di repo), penyalinan ulang folder `backups/` ke off-host, dan akun admin CMS produksi. Status terbaru dan bukti verifikasi ada di §13.

## 1. Kesimpulan utama

Riset Anda arahnya benar: belum ada bukti bahwa proyek membutuhkan Redis, Kubernetes, sharding, UUID→BIGINT, ORM baru, atau migrasi framework besar. Namun **urutan prioritas perlu berubah** setelah pengujian:

1. **Validasi rendering detail dan wiring deployment.** Audit awal mencatat detail500 dari build-offline; temuan itu tidak berhasil direproduksi lagi sebelum patch. Status runtime akhir tetap perlu smoke dengan API yang benar.
2. **Siapkan release snapshot bersih, baseline623, dan backup/restore.** Ada berita uji yang benar-benar terbit.
3. **Patch dependencies dan hardening P1**, dengan membedakan advisory paket dari kerentanan yang benar-benar reachable.
4. **Konsolidasikan PrismaClient dan kurangi payload/query materialization.** Ini peluang terverifikasi dan lebih masuk akal daripada menambah lima indeks langsung.
5. **Pilot rendering/cache/invalidation**, lalu media/SEO/JavaScript.
6. **Benchmark staging**, baru pilih indeks/tuning berdasarkan dampak A-B.

Temuan paling penting: masalah utama saat ini bukan “database terlalu besar”. Risiko terbesar adalah **konsistensi rendering, correctness publikasi/import, release hygiene, dan operasional**. SQL parent program sekitar1ms pada run warm ini; HTML/API masih dapat besar dan membutuhkan materialisasi yang tidak diatasi hanya oleh indeks.

### Bukti yang benar-benar dijalankan

- Graph scoped, pembacaan source/schema/migrations/route/service/Docker/CI/domain.
- Introspeksi **read-only** snapshot MySQL lokal, status grouping, SHOW INDEX, EXPLAIN ANALYZE SQL program aktual, integrity check431 foto.
- Build API dan dua production build web: API **offline** versus **online**.
- GET29 permukaan API/web dengan8 sampel API atau5 sampel web secara serial; probes input GET, anonymous auth, cache headers, image sample.
- Standalone runtime detail, sama jenis entry yang dipakai image Docker.
- Tes API27 entry files, guard deployment25 tests, frontend3 tests, lint.
- Normalisasi Compose tanpa membuka secrets, read-only schema diff, production dependency audit dan validasi beberapa advisori vendor.

Tidak ada import/seed/db push/migrasi/apply, pembersihan atau perubahan data, penggantian foto, backup/restore aktual, atau deployment yang dijalankan. Remediasi aplikasi/config, dependency dan dokumentasi kini ada di working tree; artefak API `dist` diregenerasi. Tidak ada commit. Server audit yang kami mulai dihentikan; listener lokal lain tidak disentuh.

## 2. Data aktual dan kondisi lingkungan

API env lokal menunjuk **genbi_jatim_initial_production**, bukan genbi_jatim. Semua query dibatasi snapshot lokal; ini bukan pengukuran remote production. Sumber: [database evidence](<docs/optimization/evidence-database.json>).

| Metrik | Aktual | Interpretasi |
|---|---:|---|
| MySQL | 8.4.3 | lower_case_table_names=1 |
| Program total | 155 | Baseline resmi153+2 record uji |
| Program lolos filter publik | 139 | Archived/cancelled tetap tersembunyi |
| Foto child | 431 | Semua file ada dan SHA256 cocok |
| Membership total | 633 |623 ACTIVE+PUBLISHED+10 uji nonpublik |
| Membership publik | 623 | UNAIR114, UNESA66; baseline script masih112/64 |
| Berita total / publik |29 /11| **7 berita publik** mempunyai marker title[UJI] atau slug uji-* |
| Mismatch status cancel legacy/enum |0| Jangan otomatis hapus guard untuk semua write masa depan |
| Mismatch scope period/division |0| Pemeriksaan join yang ditentukan; bukan semua invariants domain sudah diuji |
| Duplikat membership / slot featured pada pemeriksaan |0 /0| Tidak meniadakan risiko race concurrent |

Jumlah623 terverifikasi lewat DB, bukan asumsi workbook. Foto hash cocok bukan berarti seluruh file sudah optimal untuk bandwidth. Data uji bukan “mock fallback”; itu record terbit asli dalam snapshot. Jangan membersihkan dengan bulk delete berbasis nama sebelum review manifest ID.

Node lokal24.17.0/npm11.13.0; image memilihNode22. Root engine kini diselaraskan ke `>=20.9.0` (lihat [package.json](<package.json#L31-L33>)); Next16 membutuhkan batas ini dan `.nvmrc`/Docker sudah Node22.

## 3. Peta prioritas baseline

Tabel berikut merekam temuan saat audit awal; status implementasinya telah berubah dan dirinci di §13. **P0** = blocker rilis/correctness; **P1** = perbaikan sebelum exposure publik atau pekerjaan optimasi awal; **P2** = terjadwal setelah baseline. Status runtime, kode, dan hipotesis sengaja dibedakan.

| ID | Prioritas | Temuan | Bukti/keyakinan |
|---|---|---|---|
| R01 |P0 awal| Build API-offline pernah menghasilkan detail500; build API-online memberi200 | Pengamatan awal, tidak direproduksi ulang sebelum patch; lihat §5 dan §13 |
| R02 |P0| [Caddyfile](<Caddyfile#L1>) memakai SITE_DOMAIN, tetapi service tidak meneruskannya | Kode+normalized Compose; Caddy startup belum dijalankan |
| R03 |P0| Snapshot uji,7 berita uji terbit; baseline619 versus623 | SQL dan source verifier |
| R04 |P0 operasi| Backup DB+media/restore drill dan topologi final belum terbukti siap | Runbook mengakui otomasi belum tersedia; remote tidak diuji |
| R05 |P1| Dependencies advisories:5 paket,2critical/2high/1moderate | Registry+primary advisory; exploitability sebagian tidak cocok |
| R06 |P1|4 Prisma pools; connection_limit6 berlaku per klien | Kode; nilai lokal limit tidak eksplisit |
| R07 |P1| List program260KB, awardee148KB; page menampilkan8/50 | HTTP+query capture |
| R08 |P1| No-store v1/CMS/private artifact belum eksplisit | Kode+HTTP anonymous401 tanpa Cache-Control |
| R09 |P1| Publish/unpublish invalidation belum ada; fallback homepage tersimpan ISR | Kode+stale response setelah offline build |
| R10 |P1 correctness| Potensi double-commit import membership | TOCTOU kode; concurrency belum dieksekusi |
| R11 |P1 auth| mustChangePassword tidak enforced pada API business routes | Kode; akun nyata belum diuji |
| R12 |P1 config| SITE_URL hanya build stage; server runtime tidak menerima env | Kode; Linux runtime URL belum diuji |
| R13 |P1 media| Immutable1tahun diterapkan juga path fotoN yang tidak fingerprint | Caddy config+DB/disk path; live proxy header belum diuji |
| R14 |P1/P2 input| Berita menerima page/pageSize pecahan; overflow ditolak setelah masuk Prisma | GET probe+kode |
| R15 |P2 security| Rich-text importer bypass sanitizer; frontend regex meloloskan javascript link | Pure-function probe; tidak ada record malware dibuktikan |
| R16 |P2 SEO| /news+sitemap hanya100 berita; canonical dan lastModified belum tepat | Kode; bug pertumbuhan bukan masalah volume saat ini |
| R17 |P2 perf| Duplicate relation fetch komisariat, content penuh pada news list | Kode+payload |
| R18 |P2 perf| Hero5,43MiB dan sejumlah WebP3,7MB; JS client boundaries perlu profil | File metrics; LCP/CPU belum diukur |
| R19 |P2 operasi| Access correlation logs, slow log, log retention/resource budget belum lengkap | Kode/config; kapasitas produksi belum diuji |
| R20 |P2 correctness| Featured slot concurrent, import tx roundtrips, overview ACTIVE filter | Kode; snapshot kini tidak melanggar slot/duplicate checks |
| R21 |P2 reproducibility| Env template ignored, default test runner tidak preload env, Node engine lama | Git+tes+source |
| R22 |P2 resilience| Axios/fetch belum memiliki deadline layanan yang eksplisit | Temuan baseline; timeout 10 detik sekarang ditambahkan, lihat §13 |

Detail beserta source-line, risiko, fix dan acceptance:
- [Database/API](<docs/optimization/audit-database-api.md>).
- [Frontend/media](<docs/optimization/audit-frontend-media.md>).
- [Keamanan/deployment](<docs/optimization/audit-security-deployment.md>).

## 4. Validasi tujuh rekomendasi riset Anda

| Rekomendasi | Keputusan setelah audit |
|---|---|
| Audit connection | **Benar dan prioritas**, tetapi sekarang juga masalah correctness build-offline. /program, /awardee, detail komisariat tetap request-aware karena searchParams; menghapus connection saja tidak menjadikannya ISR |
| Lima composite indexes | **Bentuk sebagian cocok, manfaat belum terbukti**. Actual SQL warm scan+sort~1ms. Uji staging satu per satu, termasuk sorting dokumentasi dan query scope CMS |
| Satu shared PrismaClient | **Terkonfirmasi**, diff kecil dan risiko rendah; tidak perlu `$disconnect` per request |
| Kurangi include/payload | **Terkonfirmasi**. Summary vs detail, gallery select, duplicate awardee fetch dan endpoint ID lebih berguna daripada asumsi semua include salah |
| Image/hero video | **Sebagian sudah benar**: video memiliki guard, poster utama memakai Image priority. Optimizer satu sampel mengecilkan WebP41%; jangan global unoptimized |
| Cache HTTP aman | **Terkonfirmasi perlu policy**, namun Caddy default bukan response cache, requestId tidak selalu unik bila dikirim klien, dan no-store HTTP berbeda dari internal Data Cache |
| Slow-query monitoring/benchmark | **Perlu**, tetapi local GET serial bukan p95 produksi. Slow log lokalOFF, long_query_time10s; belum ada evidence bahwa indeks atau video bottleneck utama |

### Koreksi tambahan yang penting

1. “153/431/623” adalah baseline resmi, **bukan total semua record sekarang**:155/431/633.
2. “Next public fetch cache belum ada” salah: explicit revalidate60 sudah ada. Homepage juga sudah ISR60.
3. “News list harus dynamic karena search/pagination” kondisional: source saat ini filtering di client, jadi kandidat ISR.
4. “Awardee kandidat static” tidak langsung benar: membaca query periode, komisariat, q, page di server.
5. “Semua proker upload path hash” salah:431 child refs hanya207 hash basename;224 bukan hash. Disk menyimpan lebih dari child records saja.
6. “requestId selalu unique” salah: middleware menerima header klien; dua GET dengan ID sama menghasilkan ID sama. Itu masalah definisi correlation, bukan alasan mengabaikan private cache.
7. “innodb_buffer_pool_instances mungkin tidak didukung8.4” sudah dicek: variabel ada di8.4.3 dan [docs MySQL8.4](https://dev.mysql.com/doc/refman/8.4/en/innodb-parameters.html#sysvar_innodb_buffer_pool_instances); untuk buffer<=1GiB default1. Angka768MiB masih kandidat, bukan tuning terukur.
8. “Indeks FK period/division tanpa @@index berarti drift” **ditolak**: read-only Prisma diff empty. MySQL/Prisma menginfer indeks relasi; jangan menambah deklarasi sebagai “fix P0” tanpa kebutuhan.
9. “Proposal/LPJ operator lintas komisariat adalah IDOR” **ditolak**: [aturan domain](<CONTEXT.md#L79-L94>) mengizinkannya. Tambahan scope denial komisariat akan merusak fitur sah.

## 5. Rendering detail: baseline reproduction

[Program metadata/static params](<apps/web/app/program/[id]/page.tsx#L86-L115>), [page body](<apps/web/app/program/[id]/page.tsx#L224-L234>), dan [komisariat](<apps/web/app/commissariat/[slug]/page.tsx#L13-L63>) mencampur connection dengan fallback generateStaticParams[].

| Eksperimen | Build | Mode dua detail | GET valid program/komisariat |
|---|---|---|---|
| API tidak tersedia saat build, tersedia runtime | Sukses |● tanpa params|500/500; DYNAMIC_SERVER_USAGE |
| Entry standalone dari build yang sama | Sama | Sama |500/500; bukan sekadar warning next start |
| Rebuild API tersedia, **source tidak berubah** | Sukses |ƒ/ƒ|200/200 pada standalone |

Itu adalah hasil baseline historis, bukan hasil terkini. Web agent tidak mereproduksi error500 lagi pada standalone sebelum patch; karena itu jangan mengklaim patch memperbaiki bug yang sudah direproduksi. Follow-up menghapus `generateStaticParams` dari detail dinamis, mengodekan route parameters, dan memberi `noindex` untuk detail hilang. Build Next16.4 terbaru dengan API URL yang sengaja tidak tersedia berhasil dan menandai detail sebagai dynamic (`ƒ`).

Batas verifikasi: smoke detail valid tidak diulang setelah penambahan timeout fetch; suite browser/standalone opsional diskip tanpa `DETAIL_TEST_*`, dan probe GET ke relay lokal `127.0.0.1:5001` yang tersedia mengembalikan401 pada endpoint daftar publik. Jadi valid-runtime detail smoke tetap menjadi gate deployment; tidak ada server/relay yang direstart atau diubah.

Hasil lama untuk ID tak ada (streamed not-found+noindex dengan HTTP200) tetap mengingatkan bahwa Next dapat memakai semantik streaming; acceptance UI harus memeriksa not-found/noindex/konten, tidak hanya status HTTP.

## 6. Baseline performa yang aman

[evidence runtime](<docs/optimization/evidence-runtime.json>) berisi8 GET serial per API dan5 per web. Angka berikut **median lokal, warm/mixed-cache**, tanpa network throttling, Caddy/Cloudflare, atau beban concurrent; bukan traffic p95.

| Permukaan | Response JSON/HTML | Estimasi gzip lokal | Median menuju response headers |
|---|---:|---:|---:|
| API daftar program139 |260.316B|72.967B|130ms|
| API detail program |1.474B|798B|14ms|
| API awardee623 |148.441B|29.149B|117ms|
| API komisariat UNAIR legacy |55.038B|14.454B|43ms|
| API news11 |18.673B|6.818B|19ms|
| API featured3 |10.495B|4.214B|13ms|
| Web /program |84.033B|lihat evidence*|77ms|
| Web /awardee |148.116B|lihat evidence|55ms|

*Gunakan nilai compressed yang tercatat di evidence untuk perbandingan; angka compression offline tidak menyatakan Caddy live telah mengirim ukuran tersebut. Detail dari build-offline500 tidak dihitung sebagai benchmark sukses.

EXPLAIN ANALYZE parent program scan155/sort139 sekitar0,91ms; batched foto sekitar1,09ms pada run terakhir. Query list Prisma memakai3SELECT, bukan139N+1. Tidak ada pengujian indeks alternatif yang membuktikan keuntungan atau regresi.

Satu image WebP29.944B→17.700B pada640px. Public disk total~209,3MiB; proker subtree~199,3MiB. **Jangan menyamakan disk total, total JS chunks, dan network page weight.** Hero5.692.913B sudah deferred; LCP/INP/CLS belum diukur.

## 7. Database indexing/tuning: keputusan konkret

Kelima indeks user layak **kandidat**, tidak otomatis dipasang:

- Program(publicationStatus,tanggalProker DESC,programKe ASC): sesuai parent order, residual cancel tetap; tie-order/documentation sorting perlu diuji.
- Program(commissariatId,publicationStatus,programKe ASC): sesuai relation list per komisariat.
- News(publicationStatus,deletedAt,publishedAt DESC,id DESC): sesuai public news list normal.
- News(publicationStatus,deletedAt,featuredOrder ASC,id ASC): sesuai featured query, benefit saat3slots kecil.
- News(updatedAt DESC,id DESC): hanya ordering CMS, belum tentu cocok selective status/komisariat/period.

Gunakan nama tabel/kolom aktual dalam Prisma migration; DESC campuran bukan detail yang boleh diabaikan. Jangan membuat executionStatus<> sebagai keypart kedua lalu berharap semua ORDER BY selanjutnya tetap optimal. Jangan menghapus filter cancel hanya karena snapshot kini konsisten.

Konfigurasi lokal: max_connections151, buffer128MiB, performance_schemaON, slow_queryOFF, long_query_time10s, durability1. Template produksi connection_limit6; snapshot lokal tidak mengatur limit. Global koneksi12 saat audit bukan peak traffic/VPS sizing.

Untuk homeserver~4GB bersama layanan lain,768MiB buffer dan max40 adalah **starting hypothesis** setelah pool tunggal/resource budget. Ukur total RSS API/Next/MySQL/tunnel/other services, swap/OOM, tmp-table bursts, connections dan query waits. Pasang slow log persisten+rotasi/redaction bila diaktifkan. Jangan menurunkan durability atau memaksa nilai8GB ke mesin4GB.

## 8. Security dan correctness yang tidak boleh tertinggal

**Dependencies:** registry melaporkan5paket affected; [evidence](<docs/optimization/evidence-dependencies.json>). Next16.3.5 perlu patch yang ditinjau; batas patch yang mencakup reported Next ranges16.3.8, sementara npm menawarkan16.4.0. Pilih patch/minor sadar perubahan, sejajarkan eslint-config-next, lalu fresh audit/build/smoke.

Critical OG advisory **tidak menunjukkan RCE reachable** pada sumber OG statis ini; Pages Router cache advisory tidak cocok App Router; root catch-all advisory membutuhkan route yang tidak ada; image SSRF membutuhkan allow-listed host/DNS attacker yang tidak dibuktikan. Proxy-addr numeric hop/multer memory storage juga perlu mapping precondition. Tetap patch, tetapi jangan menyatakan situs telah compromised atau semua labelcritical otomatis exploit aktif.

**CMS:** enforce mandatory password reset di API bila requirement; uji scope/role server-side, last-known session reset/disable, optimistic locks, upload/signatures, private download no-store dan CSRF/Origin defense yang sesuai topologi. Session random token/hash, cookie HttpOnly/Lax/Secure production, public projection dan storage traversal guards sudah baik; jangan menggantinya dengan client-only authorization.

**Import:** atomically claim preview di dalam transaksi sebelum create/update; snapshot tidak duplikat sekarang bukan jaminan dua commit bersamaan aman. Benchmark approval ratusan update di DB test; jangan menjalankan importer raw yang menghapus program untuk “optimasi”.

**Rich text:** sanitize all write/import paths. Probe frontend regex meloloskan javascript link, tetapi server sanitizer menghapusnya. Ini risiko legacy/operator-source, bukan bukti malware aktual. Terapkan sanitasi/read safety tanpa merusak teks polos/rich content yang sah.

## 9. Rencana implementasi dan rollback

Ini adalah rencana pada audit baseline. Perubahan yang sudah diterapkan dan gate yang masih terbuka tercatat di §13.

| Fase | Perubahan | Acceptance | Rollback |
|---|---|---|---|
| A: blocker | Konsistensi detail dynamic/ISR, env Caddy/SITE_URL, topologi tunnel/direct | Offline+online build detail valid200; ID baru; not-found; Caddy validate; domain/TLS final | Revert diff/image; jangan membuka publik jika gate gagal |
| A: data/ops | Backup snapshot+media, review ID uji, baseline623/manifest final, restore drill |153 official programs139public/14archived;623members;431hashes; news hanya disetujui | Restore terisolasi/terencana dari backup, bukan import legacy |
| B: hardening | Patch deps, API no-store, reset-password enforcement, import CAS, structured logs | Audit ulang, role/scope tests, double-commit regression, no private cache | Revert image yang kompatibel; jangan rollback keamanan ke publik tanpa mitigasi |
| B: perf rendah risiko | Singleton3controller; select/summary/detail; lightweight ID endpoint | Contract tests, public filtering identik, payload turun dan latency nonregression | Revert query/DTO dengan kompatibilitas konsumen |
| C: cache/rendering | ISR pilot /news atau /profil, tag/path invalidation HMAC; cache path hash policy | Publish/unpublish+outage+new ID tests; no draft/session caching | Kembali dynamic untuk route pilot; cache flush terencana |
| C: media/SEO |720p/mobile video, responsive images, canonical, semua news sitemap, correct lastModified | Lighthouse/browser QA; no media hash deletion; sitemap lengkap>100 | Revert rendition/link policy; preserve original manifest |
| D: terukur | EXPLAIN/index A-B, slow-query profiling, capacity tuning | Throughput/error/latency/CPU/RSS/connections dibanding baseline | Rollback config atau migration index terencana |

Risiko perubahan bukan nol. Bahkan singleton membutuhkan lifecycle test; select perlu menjaga semua field konsumen; pagination dapat mengubah order; constraint/batching memerlukan migration dan race handling. Jangan “optimasi total” dalam satu diff raksasa.

## 10. Benchmark staging dan gate GO/NO-GO

Buat copy DB yang disetujui, konfigurasi mirip target, akun/data uji terisolasi. Jangan menjalankan5/15/30VU terhadap snapshot/remote produksi tanpa kesepakatan beban.

- Traffic mix: homepage/news/list-detail/program/list-detail/komisariat/FAQ/awardee; CMS terpisah.
- Ramp5→15→30VU dengan durasi tetap dan endpoint weights; catat cold versus warm cache, lokasi test, compression dan image state.
- Rekam p50/p95/p99, throughput/error rate, HTML header/body timing, CPU/RSS API+Next+MySQL, pool wait/connections, slow queries, image optimizer CPU/cold cost.
- Targets awal APIp95<=300ms dan HTMLTTFBp95<=600ms **adalah sasaran staging**, bukan hasil audit ini. Gagal correctness/error-rate tidak boleh ditutupi median bagus.
- Lighthouse/mobile lab pada build production; field RUM untuk LCPp75<=2,5s, CLS<=0,1 dan INP. Jangan mengklaim target field tercapai dari test laptop.

Checklist GO:
- [ ] Offline build dan online build dua detail sama-sama benar; route baru setelah build aman.
- [ ] Snapshot bersih+manifest/baseline cocok; no test news public.
- [ ] Fresh Linux image build, Caddy/tunnel/domain/TLS/origin/proxy hops tervalidasi.
- [ ] DB dan public/private media backup off-host; restore drill sukses dengan hash.
- [ ] Dependency advisory disposition/patch direview; no high/critical gate unexplained.
- [ ] API/CMS/private artifact cache policy benar; publication invalidation sesuai SLA editorial.
- [ ] Akun produksi/mandatory reset, mutation scopes dan concurrent import tests lulus.
- [ ] Browser mobile/desktop, keyboard/lightbox/forms/upload/accessibility QA lulus.
- [ ] Staging baseline beban/runtimes memenuhi anggaran sumber daya dan target yang disepakati.

## 11. Hasil tes baseline dan batas audit

Tabel ini merekam hasil sebelum remediasi; jangan gunakan sebagai hasil terkini. Hasil terbaru tercatat di §13.

[Evidence validation](<docs/optimization/evidence-validation.json>):

| Pemeriksaan | Hasil |
|---|---|
| API tsc/build | Lulus |
| API default npm test | Gagal DATABASE_URL pada entry tes; runner tidak preload env |
| API dengan env eksplisit+dummy secrets khusus proses test+NODE_ENV=test |27entryfiles lulus; tidak ada integration mutation suite |
| Root deployment guard tests |25lulus |
| Web tests |3lulus |
| Web lint |0error,6warning unused di legacy about |
| Web build API-offline | Lulus build, **runtime detail gagal** |
| Web build API-online | Lulus; standalone valid details200 |
| API health/ready/list/detail |200; programlist139 |
| Prisma live-schema→datamodel diff | Empty migration; tidak ada perubahan SQL |
| npm audit production inventory |5affected packages; exit1 advisory |

Belum diuji: fresh Linux container stack, target homeserver, DNS/TLS/Cloudflare, authenticated CMS end-to-end/mutations, load test, backup restore, browser DOM/responsive/screen reader, Lighthouse, field CWV, source patch A-B, atau index alternatives. Ini **bukan sertifikasi aman/cepat total**. Tidak ada alasan menunda temuan yang terverifikasi hanya karena area lain belum diuji, tetapi deployment publik tetap NO-GO hingga gate di atas mempunyai evidence baru.

## 12. Artefak dan sumber primer

- [Audit database/API](<docs/optimization/audit-database-api.md>), [frontend/media](<docs/optimization/audit-frontend-media.md>), [security/deployment](<docs/optimization/audit-security-deployment.md>).
- [Database evidence](<docs/optimization/evidence-database.json>), [HTTP/assets](<docs/optimization/evidence-runtime.json>), [tests/build/compose/schema](<docs/optimization/evidence-validation.json>), [dependency evidence](<docs/optimization/evidence-dependencies.json>).
- Helper: [DB read-only](<docs/optimization/audit-readonly-db.cjs>), [GET-only smoke/timings](<docs/optimization/audit-runtime.mjs>), [pure rich-text probe](<docs/optimization/audit-rich-text-probe.cjs>). Mereka memerlukan dependencies/generated API build dan server lokal yang siap; bukan perintah production deployment.
- [Next docs versi terpasang](<node_modules/next/dist/docs/01-app/02-guides/caching-without-cache-components.md>) lebih relevan daripada menyalin API docs versi terbaru. Link Prisma yang diberikan riset kini redirect ke dokumentasiv7, sementara proyek5.22; jangan menyalin adapter defaults/migrationv7 ke proyek ini.
- Vendor: [Next connection](https://nextjs.org/docs/app/api-reference/functions/connection), [MySQL8.4 buffer pool instances](https://dev.mysql.com/doc/refman/8.4/en/innodb-parameters.html#sysvar_innodb_buffer_pool_instances), [Next OG advisory](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j), [image SSRF](https://github.com/advisories/GHSA-cjq9-62q9-8jv4), [Pages cache](https://github.com/advisories/GHSA-4jqv-mc3x-m676), [catch-all cache](https://github.com/advisories/GHSA-mcj8-r9mp-w47p).

**Langkah berikutnya:** tutup gate operator §13 (snapshot/berita uji, backup off-host dan restore nyata di lingkungan yang disetujui, domain/TLS/CORS/topologi, dan smoke API/runtime). Jangan jalankan migrasi, importer, tuning MySQL, atau deployment sebelum bukti dan persetujuan pemilik tersedia. Bukan lima indeks sekaligus, bukan menghapus `connection` global, dan bukan reimport data rekonsiliasi.

## 13. Status remediasi dan bukti verifikasi terkini

Status ini menggambarkan working tree saat ini, bukan commit atau persetujuan rilis.

| Area | Status | Bukti / batas |
|---|---|---|
| Detail program/komisariat | `generateStaticParams` dihapus pada detail dinamis, parameter route di-encode, metadata hilang `noindex`; build offline sukses dengan detail tetap dynamic. | [Program](<apps/web/app/program/[id]/page.tsx>), [komisariat](<apps/web/app/commissariat/[slug]/page.tsx>); **Fase 0 (11 Okt 2026) menutup gate ini**: 31/31 pemeriksaan lulus terhadap API+Web lokal — detail proker 200 dengan judul nyata, detail komisariat 200 tanpa noindex, id tak dikenal `noindex` + konten not-found (HTTP 200 karena semantik streaming, sesuai acceptance §12). Bukti: [phase0-runtime-smoke.json](<artifacts/phase0/phase0-runtime-smoke.json>). |
| Fase 0 smoke runtime | API + Web standalone dijalankan lokal (127.0.0.1:5510 / 3010) di atas snapshot DB yang sudah bersih, GET-only tanpa kredensial: health/ready, 9 komisariat, 139 proker (102 bergaleri, **431 item galeri = baseline foto**), detail proker/komisariat/berita, awardee **623** di dua endpoint, endpoint privat 401 + `private, no-store` + `x-request-id`, media proker & berita dilayani sebagai WebP, `/robots.txt` memblokir `/admin`, sitemap 161 entri. | [phase0-runtime-smoke.mjs](<docs/optimization/phase0-runtime-smoke.mjs>) + [bukti JSON](<artifacts/phase0/phase0-runtime-smoke.json>). Memakai build standalone yang sama dengan image web; junction `static`/`public` disiapkan lalu dihapus, kedua server dihentikan dan port dikonfirmasi bebas. **Temuan info:** 224/431 foto publik bernama stabil (`fotoN.webp`) pada 50 program sehingga hanya dapat `max-age=0, must-revalidate`, sedangkan 207 content-addressed dapat `immutable` 1 tahun di Caddy; rekomendasi (rename content-addressed lewat migration yang direview) ada di berkas bukti. Jangan melonggarkan matcher Caddy untuk `fotoN.webp` karena berkasnya bisa ditimpa saat impor ulang. |
| API cache, request IDs, payload | Shared Prisma client pada controller terkait, private `no-store`, request ID UUID buatan server sebelum parser, proyeksi lebih kecil dan pagination berita ketat. | Unit tests lulus; tidak mengubah akses Proposal/LPJ lintas komisariat yang memang diizinkan role CMS. |
| Auth/import/rich text | Password reset wajib digate pada API; membership import memakai klaim CAS atomik; sanitasi rich text diterapkan pada jalur write/import/read. | Regression/unit tests lulus; concurrency/database integration tidak dijalankan. |
| Deadline API web | `fetch` publik memakai timeout10s dengan Next cache options tetap dipertahankan; Axios CMS juga timeout10s. | [api-fetch helper](<apps/web/lib/services/api-fetch.mjs>); tests dan build lulus. |
| Dependency | Next/ESLint config16.4.0, Multer2.4.0, Sharp0.35.5, `proxy-addr`2.0.8, `source-map-js`1.2.2, Express4.22.3; Node engine diselaraskan `>=20.9.0`. | `npm ci` dengan npm10.0.0 lulus. `npm audit --omit=dev` = **0**; full audit masih7 high dev-only melalui `braces@3.0.3`, tanpa rilis patched yang tersedia; tidak menambahkan override/downgrade paksa. |
| Compose/Caddy/site URL | `SITE_DOMAIN` diteruskan ke Caddy, `SITE_URL` saat build dan runtime web, binding/port configurable, template env production di-ignore policy diperbaiki. Immutable cache hanya untuk basename SHA256 `.webp`; file proker dengan nama stabil revalidate. | 6 regression config tests lulus; belum ada Caddy binary/container untuk adapt/serve validation. Origin/CORS dan hostname tetap operator-owned. |
| Ingress Cloudflare Tunnel | Pemilik memilih Cloudflare Tunnel. Service `cloudflared` ditambahkan **di balik profile `tunnel`** (default `up` tidak berubah), image dipin `cloudflare/cloudflared:2026.10.0`, token dibaca dari `TUNNEL_TOKEN` (tidak masuk argv), Caddyfile memakai `auto_https {$CADDY_AUTO_HTTPS:on}` agar origin tunnel bisa HTTP. | Diverifikasi lewat `docker compose config`: tanpa profile hanya `db/preflight/api/web/caddy`, dengan `--profile tunnel` bertambah `cloudflared`; 6 config tests lulus. **Belum dijalankan terhadap Cloudflare sungguhan**; hostname/tunnel token belum ada. Lihat [runbook B1](<docs/production-deployment.md>). |
| Data uji `[UJI]` dan backup | **Selesai 11 Okt 2026.** Backup DB [dump + manifest](<backups/genbi_jatim_initial_production-20261011T140638Z.backup-manifest.json>) (787.049 byte, SHA-256 `40ee4984…a898f3`) dan 7 arsip media + 1 salinan verbatim (1.001 file / 949 MB) dengan hash per arsip. Purge lewat [purge-test-records.mjs](<scripts/purge-test-records.mjs>) yang bergate approval-hash + manifest-backup: 25 berita (dengan 32 cover asset), 2 proker, 10 membership, 1 preview impor + 5 baris dihapus. | `npm run verify:initial-production` = **`status: verified`, 0 selisih** → 153 proker / 431 foto / 623 membership / 4 berita; manifest ulang menunjukkan **0 record uji tersisa**. Laporan: [purge report](<backups/purge-report-20261011T140651Z.json>). Folder `backups/` **sudah disalin off-host oleh pemilik** lewat [BACKUP-MANIFEST.txt](<backups/BACKUP-MANIFEST.txt>) (kini reprodusibel lewat `node scripts/backup-inventory.mjs`). 34 file media (1,85 MB) kini yatim dan sengaja tidak dihapus; lihat [laporan orphan](<docs/optimization/orphan-media-report.json>). |
| Backup/restore guard | Sanitizer memeriksa executable comments, database/global/client controls, cross-schema DML/DDL/expressions; strip hanya CREATE/USE untuk sumber yang tepat, dan kini juga menerima pola trigger mysqldump (`@saved_sql_mode`) tanpa pernah mempercayai variabel yang tidak ditetapkan dump itu sendiri. Kedua jalur mensyaratkan target baru `genbi_restore_<32 hex UUID>`, loopback pada verifier lokal, refusal bila target ada, cleanup hanya terhadap target yang dibuat. | **11 Okt 2026: restore nyata dijalankan** (sebelumnya runner hanya diinjeksi). `npm run verify:backup-restore` hijau pada `genbi_jatim_test` (backup `sha256:3532d08e…`, row count per tabel tercatat) dan drill berkas backup hijau pada dump snapshot. 42 root tests lulus, termasuk 3 test baru untuk sanitizer. Lihat [legacy preflight](<scripts/legacy-schema-preflight.mjs>), [backup verifier](<scripts/verify-mysql-backup-restore.mjs>), [drill berkas backup](<scripts/verify-backup-file-restore.mjs>). |
| Restore drill + cacat trigger | **Selesai 11 Okt 2026.** Drill memulihkan dump ke DB sekali-pakai `genbi_restore_<32 hex>` lewat sanitizer, lalu membandingkan daftar tabel, jumlah baris (terhadap catatan purge), dan **inventaris trigger/routine/event**; target selalu dihapus lagi. Dua cacat ditemukan: (1) sanitizer menolak pola trigger mysqldump `@saved_sql_mode` sehingga backup tidak bisa dipulihkan lewat jalur resmi → diperbaiki +3 test; (2) trigger `CmsAssignment_set_active_key_insert` tersimpan dengan body berakhiran `;` sehingga MySQL 8.4 menolaknya saat restore (`ERROR 1064 near '*/'`) — dengan `--force` objek itu hilang tanpa error, tanpa `--force` restore gagal keras. | Dump pra-perbaikan gagal hanya pada objek itu; setelah satu karakter dinormalkan, restore penuh menghasilkan **0 error, 29 tabel, 155 proker, 633 membership, 2 trigger** (persis kondisi pra-pembersihan). Trigger diperbaiki di `genbi_jatim_initial_production` + `genbi_jatim_test` lewat [repair-trigger-definition.mjs](<scripts/repair-trigger-definition.mjs>) yang bergate approval-hash dan menolak definisi di luar migrasi yang direview (72→71 byte, jumlah trigger tetap 2, `verify:initial-production` tetap 0 selisih). Dump bersih [20261011T153534Z](<backups/genbi_jatim_initial_production-20261011T153534Z.backup-manifest.json>) (760.103 byte, SHA-256 `98b794a3…`) lulus drill: `status: verified`, 0 selisih. Indeks salinan off-host kini reprodusibel lewat [backup-inventory.mjs](<scripts/backup-inventory.mjs>) (225 berkas / 916,2 MiB). |
| Akun CMS bawaan dump | Audit 11 Okt 2026: dump deployment membawa **5 akun pengembangan** (`admin-dev` ADMIN_GLOBAL ACTIVE, `sekdiv-dev`, `sekdiv-its`, `sekretaris-dev` ACTIVE, `disabled-dev` DISABLED) dengan `mustChangePassword = 0`, dan **tanpa** akun admin produksi — deploy apa adanya berarti CMS publik memakai kredensial dev. Seed produksi tidak dipakai: selain menuntut `ADMIN_USERNAME`, profilnya hanya `local\|e2e\|staging` dan menambahkan testimoni/FAQ mock. | Dibuat [provision_production_admin.ts](<apps/api/src/scripts/provision_production_admin.ts>) yang ikut ter-compile ke image API: bergate approval-hash, hanya untuk DB `genbi_jatim_initial_production`, membuat/menyegarkan admin dari `ADMIN_USERNAME`+`ADMIN_PASSWORD` dengan `mustChangePassword: true`, **menonaktifkan** (bukan menghapus) akun dev demi riwayat audit, dan menjamin minimal satu ADMIN_GLOBAL aktif. Uji kering terhadap snapshot: 5 akun dev terdeteksi, 4 akan dinonaktifkan, tanpa operasi tulis. Validator env menolak username bergaya dev. |
| Verifikasi build/lint | Clean `npm ci` (npm10), `prisma generate` lokal, API TypeScript build + unit tests lulus tanpa MySQL; web tests9 lulus dan1 optional detail smoke diskip; offline production build lulus; lint tanpa error/warning setelah unused AboutClient code dibuang. | `npm audit --omit=dev` nol. GET tanpa auth ke relay lokal `127.0.0.1:5001` mengembalikan401, maka tidak dipakai sebagai bukti route detail runtime. |
| Gate belum ditutup | Salin **ulang** folder `backups/` (dump bersih pasca-perbaikan trigger) ke off-host terenkripsi; verifikasi route publik Cloudflare end-to-end (tunnel `genbijatim-vps` + token sudah dibuat, token hanya di `.env.production`); CMS e2e dan race integration; staging/load/Lighthouse/CWV; canonical/metadata review; capacity/MySQL tuning; akun admin produksi; migration rename foto content-addressed (opsional, setelah situs hidup). | Butuh pemilik data/DB/operator; tidak ada keputusan, hostname, kredensial, retention, atau nilai tuning yang diasumsikan. Data uji sudah dibersihkan, baseline terverifikasi, restore drill sudah lulus, dan smoke runtime lokal sudah lulus; jangan menjalankan migration/importer atau deployment tanpa approval. |

Perubahan ini mengurangi blocker kode yang bisa ditangani aman, tetapi **tidak mengubah keputusan NO-GO** sampai gate operasi dan runtime di atas memiliki bukti aktual.
