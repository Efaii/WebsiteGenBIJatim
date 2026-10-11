# Audit frontend/media — hasil final yang direview

11 Oktober 2026 · Next16.3.5/React19.2.3 · commit `80f6c0a9c21f547f3b5aa436f3dee5c825a37299`. Menggantikan draf statis; sumber primer kode+docs Next terpasang+fresh production build+GET lokal. Source aplikasi/media tidak diubah. [Evidence validasi](<docs/optimization/evidence-validation.json>), [HTTP/aset](<docs/optimization/evidence-runtime.json>).

## P0 — build hijau tetapi detail production500

Build dilakukan saat API tidak berjalan dan sukses. generateStaticParams pada [program](<apps/web/app/program/[id]/page.tsx#L104-L115>) dan [komisariat](<apps/web/app/commissariat/[slug]/page.tsx#L28-L41>) mengembalikan[] saat API gagal. Tabel build menandainya● tanpa parameter aktual. Saat API kemudian tersedia:

| Route | API terkait | next start | standalone entry Docker |
|---|---:|---:|---:|
| Detail program ID sah dari list publik | 200 | 500 | 500 |
| Detail komisariat UNAIR | 200 | 500 | 500 |

Log server: **DYNAMIC_SERVER_USAGE**. Repro standalone memakai entry hasil build, bukan pengganti server GUI. Konflik fallback static-to-dynamic adalah diagnosis kuat: [metadata+page program](<apps/web/app/program/[id]/page.tsx#L86-L115>) dan [page](<apps/web/app/program/[id]/page.tsx#L224-L234>) memakai connection; [komisariat](<apps/web/app/commissariat/[slug]/page.tsx#L13-L63>) juga connection+searchParams. [Implementasi Next](<node_modules/next/dist/server/request/connection.js#L101-L108>) melakukan static-generation bailout pada prerender legacy.

**Perbandingan terkontrol:** rebuild tanpa perubahan source, kali ini API hidup, mengubah dua route menjadiƒ; standalone kemudian memberi200 untuk kedua detail. Jadi kegagalan bergantung pada kondisi build-offline, bukan semua detail selalu rusak. Ini membuktikan konflik klasifikasi fallback saat params kosong; strategi patch sumber belum diuji. Jangan menyatakan build-offline guard selesai hanya dari exit0.

Pilihan perbaikan minimal yang harus diuji:
1. Pertahankan request rendering untuk route yang memang perlu request; kandidat minimal ialah tidak mengekspor generateStaticParams pada detail yang sengaja dynamic, sehingga tidak ada empty static-params fallback ISR. Uji dahulu, bukan patch terbukti. Jangan menambahkan force-dynamic sembarangan: opsi itu juga dapat mengubah kebijakan fetch.
2. Untuk detail program request-independent, pilih ISR secara konsisten di body **dan metadata**, TTL/invalidation serta build-offline handling yang eksplisit.
3. Komisariat memakai periode/tab searchParams, sehingga strategi dinamis atau pemisahan path-periode lebih masuk akal daripada memaksa semua menjadi statis.

Acceptance: build API mati → API hidup → standalone detail200; build API hidup → detail200; ID baru setelah build200; ID tidak ada menampilkan not-found/noindex tanpa data; bila respons sudah streaming, Next dapat mengirim HTTP200 (bukan jaminan transport404); archived/unpublish tidak tampil setelah invalidasi. Tambahkan gate **production HTTP detail**, bukan hanya health/homepage. Batasan audit: belum patch/upgrade atau mutation test publish.

## Audit connection dan fetch cache

[connection docs terpasang](<node_modules/next/dist/docs/01-app/03-api-reference/04-functions/connection.md#L6-L18>) dan [docs resmi](https://nextjs.org/docs/app/api-reference/functions/connection) menyatakan rendering menunggu request. Explicit revalidate pada [program service](<apps/web/lib/services/program.service.ts#L3-L28>) dan [news service](<apps/web/lib/services/news.service.ts#L37-L57>) tetap opt-in Data Cache. [Docs cache versi ini](<node_modules/next/dist/docs/01-app/02-guides/caching-without-cache-components.md#L96-L133>) juga membedakan default fetch setelah Request-time APIs.

**Koreksi riset:** connection tidak otomatis berarti fetch no-store; namun itu bukan berarti semua fetch tanpa opsi tetap cache. cacheComponents tidak diaktifkan oleh [config](<apps/web/next.config.ts>). Jangan mengaktifkan PPR/Cache Components untuk optimasi pertama.

### Tabel route fresh build API-offline

| Route | Build/HTTP | Rekomendasi |
|---|---|---|
| / | ○ ISR60s;200 | Sudah ISR, jangan mengulang optimasi yang telah ada |
| /program | ƒ;200 | Membaca searchParams; tetap request-aware sampai strategi pencarian/pagination jelas |
| /program/[id] | ● dengan params[];500 runtime | P0 konsistensi static/dynamic dan fallback |
| /commissariat | ƒ;200 | Kandidat ISR setelah error/build-offline diuji |
| /commissariat/[slug] | ● dengan params[];500 runtime | P0; query periode/tab berarti tidak cukup menghapus connection |
| /profil dan /profil/[periode] | ƒ;200 | Kandidat ISR; konten korwil statis memang disengaja |
| /news | ƒ;200 | Kandidat ISR: filtering di client, tidak membaca searchParams server saat ini |
| /news/[slug] | ƒ;200 | Kandidat ISR setelah invalidasi publication diuji |
| /awardee | ƒ;200 | Membaca query periode/q/page; bukan kandidat static murni tanpa redesign URL/filter |
| /contact | ○;200 | Statis sudah sesuai |
| /sitemap.xml | ƒ;200 | Optimasi konten/ID-fetch, bukan harus dinamis tiap crawl |
| /admin/* | umumnyaƒ;no-store HTML | Pertahankan session/request-dependent; login○ tidak membawa data sesi privat |

Riset menyarankan news list tetap dynamic jika search server; **pada kode aktual filtering dilakukan client**, jadi hipotesis itu kondisional, bukan keputusan final.

## P1 — cache invalidation dan fallback

Beranda build-offline dapat menyimpan fallback “Berita/FAQ belum dapat dimuat”; GET pertama setelah API hidup memberi **STALE** dan HTTP200 dengan state tersebut. Itu degradasi jujur, tetapi healthcheck homepage200 tidak membuktikan konten live.

Tidak ada webhook revalidateTag/path saat publish/unpublish. TTL60s adalah jadwal revalidation, **bukan SLA maksimal staleness60s**: revalidation on-demand/SWR/error dapat memperpanjangnya. Menyebut “ISR pasti120s karena60+60” juga bukan batas yang terbukti. Tentukan toleransi editorial, pertahankan last-known-good, dan lakukan on-demand invalidation dengan HMAC+timestamp+event allowlist. No arbitrary path/tag dan tidak ada cookie draft dalam shared cache.

## P1/P2 — media dan cache path

[evidence aset](<docs/optimization/evidence-runtime.json#L1903-L2033>): public706 file **219.510.649 byte (~209,3MiB)**; subtree proker661 file **208.979.823 byte (~199,3MiB)**. Ini volume **disk total**, bukan ukuran satu page download. Beberapa WebP proker3,7MB: WebP bukan jaminan kecil. Jangan menyatakan total proker108MB sebagai inventaris disk sekarang.

431 foto child di DB seluruhnya tersedia/hash cocok; **207** child paths memakai hash basename, **224** tidak. Inventaris disk juga mempunyai legacy/original di luar child references. Jangan menghapus sebagai “unused” tanpa tracing foto1..6, references galeri, hash manifest, dan aturan source images.

[Caddy](<Caddyfile#L7-L18>) menetapkan immutable1tahun ke **semua** proker paths, termasuk fotoN dengan nama stabil. Turunkan TTL untuk non-fingerprint; pertahankan immutable hanya pada path content-addressed yang tidak pernah ditulis ulang. API news/testimonial paths diberi1hari dan nonimmutable, lebih aman. Pengukuran header Caddy produksi belum dilakukan; source lokal Next memakai max-age0 sesuai evidence.

**Next image optimizer tidak layak dinonaktifkan global:** satu sampel WebP asal29.944 byte menjadi **17.700 byte** pada640px, sekitar41% lebih kecil. CPU/waktu cold image dan banyak dimensi belum diukur. Bandingkan srcset, ukuran output, cache TTL dan CPU; jangan menganggap reencode selalu sia-sia. Next16 default optimizer minimumCacheTTL4jam pada config terpasang, bukan60detik TTL fetch.

### Hero

[Video](<apps/web/public/assets/videos/hero.mp4>) aktual **5.692.913 byte (~5,43MiB)**. [HeroVideo](<apps/web/components/home/HeroVideo.tsx#L26-L60>) sudah reduced-motion/saveData/2G guard,500ms delay,preload none. [Poster utama](<apps/web/components/home/Hero.tsx#L132-L142>) **memakai next/image priority+sizing**, bukan sepenuhnya HTML mentah. Atribut poster tambahan di video memang sumber mentah dan berpotensi fetch terpisah; cek network sebelum menyebut request ganda.

Uji rendition720p/mobile atau hentikan video pada viewport kecil; pertahankan guard. Tidak ada LCP measurement yang membuktikan video penyebab terbesar. LCP target2,5s perlu browser lab dan field, bukan komentar kode.

## P2 — SEO

[Layout](<apps/web/app/layout.tsx#L18-L22>) hanya metadataBase/title/description; canonical spesifik route belum ditetapkan, GET publik tidak menunjukkan canonical. [SITE_URL](<docker-compose.yml#L90-L104>) runtime harus benar; lihat audit deployment.

[Sitemap](<apps/web/app/sitemap.ts#L19-L78>) memakai new Date untuk semua lastModified dan mengambil ID lewat katalog penuh. Services masih mempunyai fetch cache60s, jadi “empat query DB baru setiap crawl” **tidak otomatis benar**. Gunakan timestamp perubahan sebenarnya dan endpoint ringan/pagination sitemap.

[getAllNews](<apps/web/lib/services/news.service.ts#L67-L74>) mengambil maksimum100 berita page1; /news dan sitemap memakai fungsi itu. **Setelah >100 berita, berita lama hilang dari katalog/sitemap**, walau detail dapat tetap hidup. Ini bug pertumbuhan kontrak, bukan keyset requirement. Tambah pagination/endpoints sitemap semua ID.

Robots/noindex admin sudah ada pada [layout admin](<apps/web/app/admin/layout.tsx#L10-L14>); GET admin/login menunjukkan noindex. Query q/page/tab/periode perlu canonical policy, bukan noindex semua varian secara membabi buta.

## P2 — JS, request boundaries, aksesibilitas

Fresh build52 chunks sekitar1.296.273 byte mentah total; **bukan** semua dikirim pada satu route. Framer Motion dipakai banyak client components tanpa LazyMotion terpusat; profil route chunks sebelum dynamic imports. Navbar masih client-fetch periode; kirim server props/dedup jika pengukuran relevan.

[readCmsSession](<apps/web/lib/cms-session.ts#L21-L33>) via axios tidak mendapatkan fetch memoization Next otomatis. Pertimbangkan React.cache **request-scoped**, bukan shared global session cache. [Axios API](<apps/web/lib/api.ts#L8-L13>) tanpa timeout; fetch publik juga tidak memiliki abort/timeout kebijakan. Tetapkan deadline layanan yang masuk akal agar API hung tidak membuat SSR menggantung.

Reduced-motion guard video sudah benar; konsistensi menu/modal/motion wrapper perlu QA. Audit ini tidak menjalankan browser/keyboard/screen reader; kontras, focus trap, responsive dan CLS/INP belum dinyatakan lulus. Lint0error6warning adalah bukti lint saja, bukan bukti aksesibilitas.

## Urutan kerja

P0 detail production/fallback → P1 payload+cache invalidation+path cache → P2 media/SEO/JS/request deadline. Revert perubahan rendering jika publikasi/error/private safety gagal; lakukan pilot ISR pada route request-independent, jangan mass delete connection. Tidak perlu redesign seluruh situs, framework migration, atau global unoptimized.
