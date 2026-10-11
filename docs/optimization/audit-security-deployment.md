# Audit keamanan/deployment — hasil final yang direview

11 Oktober 2026 · commit `80f6c0a9c21f547f3b5aa436f3dee5c825a37299`. Menggantikan draf statis. Tidak ada deployment, perubahan source aplikasi/data/skema, seed/import, atau request mutasi. Runtime lokal hanya GET dan introspeksi DB. Secrets tidak dicetak.

## P0/P1 kesiapan rilis

### P0 — Caddy tidak menerima SITE_DOMAIN

[Caddyfile](<Caddyfile#L1>) memakai `{$SITE_DOMAIN}`, tetapi [service caddy](<docker-compose.yml#L106-L122>) tidak memiliki environment/env_file. `docker compose --env-file .env.production.example config --format json` mengonfirmasi environment caddy tidak ada. `--env-file` untuk interpolasi Compose **bukan** otomatis env di dalam container.

Fix: teruskan `SITE_DOMAIN: ${SITE_DOMAIN:?...}` ke caddy dan validasi `caddy adapt/validate` dalam image. Ini blocker konfigurasi; Caddy sendiri belum dijalankan di audit. Jangan melakukan pengujian dengan membuka port produksi.

Runbook lama memakai host80/443, sementara [laporan homeserver](<docs/deployment-readiness-report.md#L37-L43>) menyebut80 terpakai dan akan memakai Cloudflare Tunnel. Pilih satu topologi final, origin tunnel, TLS, trusted-proxy hops dan allowed origins; jalankan validation isolated lalu smoke dari koneksi luar. Jangan menganggap konfigurasi direct VPS otomatis cocok tunnel.

### P0 — snapshot dan baseline belum siap

[Verifier](<scripts/verify-initial-production.mjs#L14-L37>) masih619, UNAIR112, UNESA64; DB kini623 publik, UNAIR114, UNESA66. Snapshot memuat2 program uji,10 membership uji, dan **7 berita uji terbit**. [Evidence](<docs/optimization/evidence-database.json>). Bersihkan hanya setelah backup dan review ID. Manifest/baseline diperbarui berdasarkan rilis disetujui, bukan sekadar agar gate hijau.

### P1 — SITE_URL produksi tidak diberikan saat runtime

[Web Dockerfile](<apps/web/Dockerfile#L5-L8>) memberikan SITE_URL di stage build, tetapi [runtime stage](<apps/web/Dockerfile#L21-L30>) dan [Compose web](<docker-compose.yml#L90-L104>) tidak meneruskannya. [Sitemap dinamis](<apps/web/app/sitemap.ts#L3-L5>) dan [metadata](<apps/web/app/layout.tsx#L18-L22>) membaca env server. Jangan mengasumsikan semua server-only env otomatis dibake seperti NEXT_PUBLIC_*.

Tambahkan SITE_URL runtime dan validasi robots/sitemap/metadata pada image final. Build statis robots dapat berbeda dari runtime sitemap bila environment tidak konsisten. Local audit memang menghasilkan URL localhost, sesuai env lokal; perilaku Linux image baru belum diuji.

### P1 — template env tidak tersedia dalam checkout bersih

[Template](<.env.production.example>) ada di disk tetapi tidak dilacak Git; [ignore](<.gitignore#L99-L102>) mencakup `.env.production.*`. `git ls-files --error-unmatch` menolak template; `git check-ignore` menunjuk aturan tersebut. Izinkan **hanya template** melalui exception; jangan mengizinkan real env. Audit tidak commit atau mengubah ignore.

## Dependency security: advisory bukan bukti eksploitasi

`npm audit --omit=dev --json` exit1: **5 paket**,2critical,2high,1moderate. [Ringkasan terverifikasi](<docs/optimization/evidence-dependencies.json>). Tidak ada `npm audit fix` yang dijalankan.

| Paket terpasang | Temuan registry | Reachability pada proyek |
|---|---|---|
| Next16.3.5 | Critical next/og, high image SSRF, beberapa cache/metadata advisories; patch sebagian16.3.6, keseluruhan yang dilaporkan16.3.8 | [OG](<apps/web/app/opengraph-image.tsx#L8-L37>) statis, tanpa input attacker: precondition RCE tidak ditemukan. RemotePatterns hanya host API milik proyek: precondition DNS attacker untuk SSRF juga tidak dibuktikan |
| proxy-addr2.0.7 | Critical IPv4-mapped IPv6 trust subnet, patch2.0.8 | [Trust proxy](<apps/api/src/index.ts#L44-L52>) numeric hops, bukan subnet matcher: jangan klaim exploit pasti berlaku |
| sharp0.35.4 | High upstream librsvg, patch0.35.5 | Jalur upload raster dibatasi/re-encode; input SVG attacker pada runtime belum dibuktikan. Importer operator bisa memproses sumber lain |
| source-map-js1.2.1 | High event-loop DoS, patch1.2.2 | Kemungkinan lebih relevan build tooling; pemrosesan sourcemap attacker saat runtime belum dibuktikan |
| multer2.3.0 | Moderate orphaned disk write DoS, patch2.4.0 | Runtime memoryStorage, bukan diskStorage: kondisi advisory perlu dipetakan, jangan overstate |

Sumber primary yang dibaca:
- [Next OG RCE advisory](https://github.com/advisories/GHSA-vcvr-r3jv-pc5j): secara eksplisit tidak berlaku tanpa attacker-controlled SVG/content/style.
- [Next image SSRF](https://github.com/advisories/GHSA-cjq9-62q9-8jv4): allow-listed URL dengan host/DNS yang dikuasai attacker.
- [Next SSG cache](https://github.com/advisories/GHSA-4jqv-mc3x-m676): Pages Router; proyek App Router, jadi precondition tidak cocok.
- [Next root catch-all cache](https://github.com/advisories/GHSA-mcj8-r9mp-w47p): membutuhkan root catch-all; tidak ditemukan pada inventory route.

**Keputusan P1:** patch versi yang ditinjau dan regenerate lockfile/image sebelum deploy, sejajarkan eslint-config-next.16.3.8 adalah minimum penutup rentang advisory yang terlapor, bukan jaminan bebas semua isu selamanya; npm menyarankan16.4.0 tetapi tidak otomatis wajib minor upgrade. Rerun audit+build+smoke+upload regression. Tidak ada bukti situs telah disusupi atau RCE aktif.

## Cache privat, header dan logging — P1

[API](<apps/api/src/index.ts#L53-L97>) punya helmet/CORS/rate limiter, tetapi tidak menetapkan Cache-Control pada v1, CMS atau download private. GET overview anonim401 pada audit juga tanpa Cache-Control. [Evidence HTTP](<docs/optimization/evidence-runtime.json>).

Terapkan private,no-store di boundary v1, session, preview dan artefak privat; jangan cache envelope beridentitas request penuh di CDN. Caddy `reverse_proxy` sendiri **bukan response-cache**. Public data cache internal dapat dipakai jika key/TTL/invalidation/publikasi aman; no-store HTTP dan Next Data Cache adalah dua kebijakan berbeda.

[requestContext](<apps/api/src/middlewares/request-context.middleware.ts#L4-L12>) memakai header klien jika ada. Dua GET dengan x-request-id sama menghasilkan meta/request-header yang sama: “selalu unik per request” **bukan invariant implementasi**. Generate ID server sendiri atau validasi correlation ID dengan panjang/format; bedakan ID request dan trace. Cached data envelope di server Next pun jangan dijadikan ID request browser baru.

[Caddyfile](<Caddyfile>) tidak mengaktifkan access log; API belum structured request duration logging. Tambahkan ID, route template, status, duration dan redaction; jangan log cookie/token/password/body/nama anggota. Rotasi log+retensi perlu eksplisit. Kolom requestId di audit DB opsional, bukan wajib bila structured logs sudah memenuhi korelasi.

Dokumen HTML web pada GET lokal tidak memiliki CSP/X-Frame-Options dari helmet API. Tambah header web secara bertahap (CSP report-only dahulu; kompatibilitas Next inline script/nonce perlu diuji); jangan copy CSP API mentah ke HTML.

## Integritas dan auth — P1/P2

**P1 mustChangePassword hanya UI:** [middleware session/role](<apps/api/src/middlewares/cms-session.middleware.ts#L8-L19>) dan [getCmsSession](<apps/api/src/services/cms-session.service.ts#L17-L36>) tidak menolak akun dengan flag tersebut. UI mengarahkan ke ganti password, tetapi direct API masih dapat lolos session+role. Jika mandatory reset adalah requirement, enforce server-side dan allowlist me/logout/change-password. Belum dieksploitasi dengan akun nyata; temuan berbasis kode. Jangan blokir proses change-password itu sendiri.

**P2 legacy/importer rich text:** [import_news](<apps/api/src/scripts/import_news.ts#L238-L293>) menyimpan content tanpa sanitizer API. [Gerbang frontend](<apps/web/lib/rich-text.ts#L57-L64>) regex, bukan sanitizer HTML penuh. Pure probe menunjukkan `<p><a href="javascript:void(0)">...</a></p>` lolos guard, sedangkan sanitizer API menghapus scheme. [Probe](<docs/optimization/audit-rich-text-probe.cjs>). Rekomendasi sanitasi semua write/import dan sanitasi/read boundary legacy. **Tidak ada bukti record malware aktual**, dan script/onerror biasa memang ditolak guard; draf yang menyatakan semuanya otomatis dieksekusi tidak benar.

**P2 CSRF defense in depth:** cookie HttpOnly/SameSite=Lax/Secure production sudah baik, tetapi Origin/CSRF enforcement eksplisit belum ada. Nilai ancaman bergantung topologi/sibling origin dan content-type; CORS bukan authorization dan bukan pengganti CSRF untuk semua simple request. Uji same-site/cross-site di browser staging, jangan klaim CSRF universal sudah terbukti.

Rate limit login/contact sudah dipasang. Ukur limiter publik/readiness/upload concurrency yang sesuai traffic; memoryStorage50MB berisiko burst RSS oleh operator sah. Bukan alasan menambah CAPTCHA/Redis tanpa bukti. Error/no-store juga berlaku saat rate-limited.

## Backup, evidence dan operasional — P0/P2

[Runbook](<docs/production-deployment.md#L85-L95>) sendiri menyatakan backup/monitoring otomatis belum disiapkan. Volume DB/public/private bukan backup. Sebelum menerima data: owner, schedule, encryption, off-host retention, DB+dua storage volume backup, dan restore drill dengan manifest hash/data/media. CI backup test bukan bukti restore snapshot produksi; jangan menurunkan guard hanya agar mudah start.

[Skrip lama verify-backup-restore](<scripts/verify-backup-restore.mjs>) bukan root npm target canonical dan hanya stub; jangan gunakan outputnya sebagai evidence. Root memakai [verifier nyata](<scripts/verify-mysql-backup-restore.mjs>). Gate/readiness evidence punya masa berlaku; dokumentasikan refresh untuk recreate/migration, bedakan restart dengan validasi ulang, jangan hapus TTL.

Compose belum memuat memory budget/resource policy, log rotation, slow log persistent mount, backup schedule. Max_connections40 dan buffer768MiB dalam riset **bukan konfigurasi aktif**; DB lokal max151/buffer128MiB/slow-logOFF/long-query10s. Tuning homeserver bersama layanan lain harus memakai RSS workload+OOM headroom. tmp_table_size32MiB bukan preallocation32MiB per setiap koneksi, tetapi temporary workload tetap menambah risiko burst memory. Pertahankan durability=1.

[API Dockerfile](<apps/api/Dockerfile#L39-L45>) membawa seluruh dist termasuk script operator. Pertimbangkan image/API runtime minimal terpisah dari preflight/maintenance, jangan hapus script yang dibutuhkan prosedur resmi tanpa mengganti alurnya. Node22 image cocok; [root engine](<package.json#L31-L33>) kini `>=20.9.0` agar konsisten dengan [Next minimum](<node_modules/next/package.json#L136-L138>); `.nvmrc`/Docker memakai Node22.

## False positive yang sengaja ditolak

**Proposal/LPJ lintas komisariat oleh operator sah bukan IDOR.** [CONTEXT](<CONTEXT.md#L79-L94>) mengizinkan operator membaca program lintas komisariat beserta dokumen yang sudah disetujui. [Download](<apps/api/src/controllers/program.controller.ts#L161-L165>) terautentikasi dan status gated. Jangan menambah scope denial komisariat pada jalur baca itu. Uji publik401/403, operator sesuai kebijakan, dan write tetap scoped.

Tidak ada bukti schema drift dari ketidakadaan @@index FK eksplisit: [migrate diff read-only](<docs/optimization/evidence-validation.json>) empty. Tidak ada klaim “aman total” hanya karena inspeksi statis tidak menemukan exploit.

## Gate final

Belum GO untuk rilis: detail production500, snapshot uji publik, baseline lama dan wiring Caddy harus dituntaskan. Patch dependency dan auth/cache hardening P1, bukti restore, runtime env/domain final, fresh Linux image build+smoke, lalu browser CMS/public QA. Audit ini **tidak** memvalidasi remote homeserver, login operator nyata, restore produksi, TLS/DNS/tunnel, atau exploit concurrency.
