# 01 — Konteks Detail Proyek: WebsiteGenBIJatim

> Dokumen ini merangkum kondisi teknis proyek hasil pembacaan langsung kode sumber, `AGENTS.md`, `CONTEXT.md`, ADR, konfigurasi deployment, dan skema database (per Oktober 2026). Tujuan: menjadi bahan konteks untuk riset optimasi (database indexing, query, caching, frontend, infra). Beberapa bagian di akhir bersifat **hipotesis awal yang belum diverifikasi dengan `EXPLAIN`/profiling** dan wajib dibuktikan sebelum diimplementasikan.

---

## 1. Identitas Proyek

- **Nama**: WebsiteGenBIJatim — situs resmi **GenBI Korkom Jawa Timur** (Generasi Baru Indonesia, komunitas penerima beasiswa Bank Indonesia).
- **Repositori**: `Efaii/WebsiteGenBIJatim` (GitHub), branch aktif `main`.
- **Bentuk**: Monorepo **Turborepo 2.11.2 + npm workspaces** (`apps/*`, `packages/*`), `packageManager: npm@10`, `engines: node >= 18`.
- **Permukaan publik**: Beranda, Profil, Komisariat, Program Kerja, Awardee, Berita, Kontak.
- **Area CMS**: `/admin/*` (admin global + sekretaris umum/divisi dengan scope komisariat + periode).
- **Commit terakhir yang relevan** (ringkas):
  - `80f6c0a` perf(web): konversi aset struktur ke WebP, hapus SVG tak terpakai
  - `4e16b0a` docs: laporan kesiapan deployment
  - `42eb760` chore(build): regenerasi artefak
  - `5349b77` fix(ci): MySQL 8.4 `lower_case_table_names=1`
  - `51b5662` feat(deploy): Docker Compose + Dockerfile + Caddy VPS
  - `3e657ad` hardening HTTP produksi

---

## 2. Stack & Versi (terverifikasi dari `package.json`)

| Layer | Teknologi | Versi |
|---|---|---|
| Monorepo | Turborepo + npm workspaces | turbo 2.11.2, npm 10 |
| Web | Next.js (App Router) | **16.3.5** |
| Web | React / React DOM | 19.2.3 |
| Web | Tailwind CSS | ^4 |
| Web | framer-motion | ^12.23.26 |
| Web | lucide-react, axios, clsx, tailwind-merge, zod | ^0.562, ^1.6, —, —, ^4.3.6 |
| Web | ESLint | eslint-config-next 16.3.5 |
| API | Express | ^4.22.1 |
| API | Prisma / @prisma/client | ^5.22.0 |
| API | MySQL | 8.4 (via Docker) |
| API | helmet, cors, express-rate-limit | ^8.3, ^2.8.6, ^8.7.1 |
| API | multer, sharp, sanitize-html, exiftool-vendored | 2.3.0, 0.35.4, —, — |
| API | jsonwebtoken, bcrypt, cookie-parser, @e965/xlsx, string-similarity | — |
| API | TypeScript / ts-node / nodemon | ^5.9 |
| Runtime | Node.js (Docker image) | node:22-bookworm-slim |

Skrip root: `build`, `dev`, `lint` (turbo); `test:e2e`, `evidence:readiness`, `check:schema-readiness`, `check:migration-mode`, `verify:backup-restore`, `preflight:legacy-schema`, `proker-promotion`, `format` (prettier), dll.

---

## 3. Struktur Monorepo (ringkas)

```
WebsiteGenBIJatim/
├─ apps/
│  ├─ api/                  # Express + Prisma + MySQL
│  │  ├─ prisma/            # schema.prisma (592 baris), migrations/ (13 migrasi),
│  │  │                     # seed.ts
│  │  ├─ src/
│  │  │  ├─ index.ts        # entry (nodemon dev; dist/index.js prod)
│  │  │  ├─ controllers/    # 17 controller (legacy + v1-*)
│  │  │  ├─ routes/         # 18 router
│  │  │  ├─ domain/         # aturan domain murni (public-program, membership, dll)
│  │  │  ├─ middlewares/    # error, request-context, rate-limit, cms-session
│  │  │  ├─ services/       # cms-*, membership-import, overview, home-media
│  │  │  ├─ lib/            # prisma.ts (singleton), storage, rich-text, runtime-config
│  │  │  └─ scripts/        # import, process_images, reconcile_proker, seed_*, dll
│  │  ├─ public/uploads/    # static root dev (news, testimonials)
│  │  └─ data/              # excel + gambar sumber (pipeline proker)
│  └─ web/                  # Next.js 16 App Router
│     ├─ app/               # route: /, /profil, /komisariat(/[slug]), /program(/[id]),
│     │                     #   /awardee, /news(/[slug]), /contact, /admin/*
│     ├─ actions/           # server action (contact)
│     ├─ components/        # home/*, navbar/*, primitives, dll
│     ├─ lib/services/      # kompatibel fetch (public) + axios (cms-*)
│     ├─ services/          # home.service.ts (FAQ + logo statis)
│     └─ public/            # aset statis, termasuk uploads/proker (hasil pipeline)
├─ packages/                # @repo/types (shared types)
├─ docs/                    # ADR 0001–0019, spesifikasi, laporan deployment
├─ scripts/                 # e2e-smoke, gate migrasi, evidence readiness
├─ docker-compose.yml, Caddyfile, .env.production.example
└─ graphify-out/            # knowledge graph repo (bukan bagian runtime)
```

---

## 4. Arsitektur Aplikasi

### 4.1 Alur data publik

```
MySQL 8.4 ──Prisma 5.22──> Express API (Node 22) ──HTTP──> Next.js 16 (React Server Components)
     │                            │                              │
     │                            └─ static /uploads (news,       └─ service layer (fetch + revalidate 60)
     │                               testimonials, home media)
     └─ foto program kerja (WebP) ──> apps/web/public/uploads/proker (disajikan Next)
```

- **API** mengekspos dua generasi endpoint:
  - **Legacy** (tanpa envelope, dipakai web saat ini untuk program & komisariat): `/api/commissariats`, `/api/commissariats/:slug`, `/api/commissariats/proker`, `/api/commissariats/proker/:id`, `/api/contact`, `/api/awardee`, `/api/news`, `/api/home`, `/api/faqs`, `/api/auth`, `/api/dashboard`.
  - **v1 (kanonik)** dengan envelope `{ data, meta }` / `{ error, meta }`: `/api/v1/auth`, `/api/v1/news`, `/api/v1/home`, `/api/v1/faqs`, `/api/v1/membership-imports`, `/api/v1/memberships`, `/api/v1/masters`, `/api/v1/programs`, `/api/v1/periods`, `/api/v1/commissariats`, `/api/v1/awardees`, `/api/v1/cms-accounts`, `/api/v1/overview`.
- `meta.requestId` selalu diisi dari middleware `request-context` (echo `x-request-id`).
- Gambar program kerja (foto1–foto6) disimpan sebagai file WebP di `apps/web/public/uploads/proker/{slug}/{id}/fotoN.webp` dan disajikan oleh **Next.js**, bukan API.
- Upload lain (berita, testimoni, media beranda) disimpan di storage API (`/data/public` di produksi) dan disajikan oleh **Express static** dengan `maxAge: 1d`.

### 4.2 Titik masuk API (`apps/api/src/index.ts`)

- `assertRuntimeConfig()` di staging/produksi; `helmet()`; CORS ke origin `CORS_ORIGIN` (atau localhost:3000 saat dev); `express.json({ limit: '1mb' })`; cookie parser; `requestContext`; `express.static('/uploads', maxAge 1d, immutable=false)`.
- `trust proxy` hops dibatasi env `TRUST_PROXY_HOPS` (default 1 di prod/test).
- Rate limit per IP sebelum router: `/api/contact` 5/15 menit, `/api/v1/auth/login` 10/15 menit.
- Graceful shutdown SIGTERM/SIGINT dengan timeout paksa 25s + `prisma.$disconnect()`.

### 4.3 Akses database (temuan penting)

- `apps/api/src/lib/prisma.ts` menyediakan **singleton PrismaClient** (dengan `globalForPrisma` di non-produksi; logging `query` hanya di dev).
- **TETAPI** 3 controller legacy membuat instance sendiri-sendiri: `commissariat.controller.ts` (baris ~7), `public-structure.controller.ts` (~7), `public-awardee.controller.ts` (~7) → ada **4 connection pool terpisah** ke MySQL walau `DATABASE_URL` produksi menset `connection_limit=6` (hanya berlaku untuk pool klien utama). Ini kandidat temuan optimasi/koreksi.

---

## 5. Aturan Domain yang Tidak Boleh Dilanggar (dari `CONTEXT.md` + ADR)

1. **Pemisahan status publikasi vs eksekusi** pada Program Kerja: `publicationStatus` (DRAFT/SUBMITTED/APPROVED/PUBLISHED/REJECTED/ARCHIVED) independen dari `executionStatus` (PLANNED/ONGOING/COMPLETED/CANCELLED). Surface publik hanya `PUBLISHED` dan **bukan** `CANCELLED`.
2. **Kebijakan tanggal**: "tanggal kalender tidak tersedia" — tidak ada tanggal sentinel/palsu; jadwal teks tidak diparse runtime; rentang pelaksanaan memakai `startDate`/`endDate` dengan **tanggal selesai sebagai penanda kronologis** (ADR 0009).
3. **Awardee** = proyeksi publik dari Membership `ACTIVE` + `PUBLISHED` per komisariat + periode (bukan sumber data terpisah).
4. **Tidak ada data mock di permukaan publik**; preview CMS mati saat build produksi.
5. **Kontrak API**: versi kanonik memakai envelope `{ data | error, meta }` + pagination di `meta`; validasi di batas layer; legacy adapter dipertahankan untuk web lama.
6. **Konten statis disengaja** di beberapa tempat (profil korwil, mitra 9 kampus) — bukan bug.
7. **Proses migrasi/produksi fail-closed**: promosi snapshot lewat manifest + gerbang approval hash; tooling `check-migration-mode.mjs`, `check-schema-readiness.mjs`; `lower_case_table_names=1` di MySQL 8.4 (lihat migrasi & CI).
8. **Volume**: 153 Program Kerja total (139 PUBLISHED, 14 ARCHIVED), 12 CANCELLED (execution), 431 baris/foto anak, 623 baris Membership periode 2025/2026, 9 komisariat kanonik (ITS, PENS, UIN Madura, UINSA, UNAIR, UNESA, UNUGIRI, UPN Veteran Jatim, UTM).
9. **Inventaris publik berita**: DB berita mulai nyaris kosong saat rilis dan bertumbuh lewat CMS; 3 slot unggulan beranda (`featuredOrder` 1–3).
10. **Admin/CMS**: halaman `/admin/*` server-side memakai `cmsApiGet` (axios server) meneruskan cookie `genbi_cms_session`; dashboard agregat lewat `/api/v1/overview`.

---

## 6. Skema Database (Prisma → MySQL 8.4)

Semua PK memakai **String @default(uuid())** (VARCHAR di MySQL), bukan BIGINT — relevan untuk analisis InnoDB (fragmentasi, ukuran index sekunder, locality). Nama tabel sebagian di-`@@map`: `program_kerja`, `program_kerja_photo`, `news`, `faq`, `contact_messages`.

### 6.1 Model inti & index yang ADA saat ini

| Model | Kolom kunci | Index/Unique yang ada |
|---|---|---|
| `User` | username (unique), role | unique(username) |
| `CmsAccount` | userId (unique), role, status | unique(userId) |
| `CmsAssignment` | cmsAccountId, commissariatId?, periodId?, divisionId?, active, activeAccountKey (unique, varchar 191) | unique(activeAccountKey); idx(commissariatId, periodId, divisionId) |
| `CmsSession` | cmsAccountId, tokenHash (unique), expiresAt, revokedAt? | unique(tokenHash); idx(cmsAccountId, revokedAt, expiresAt) |
| `AuditEvent` | cmsAccountId, action, entity, entityId?, oldStatus?, newStatus?, scopes | idx(entity, entityId); idx(cmsAccountId, createdAt) |
| `Period` | label; unique(commissariatId, label) | unique + idx(label) |
| `Division` | name; unique(commissariatId, periodId, name) | unique + idx(periodId) |
| `Membership` | commissariatId, periodId, divisionId?, name, position, studyProgram, publicationStatus, membershipStatus, rejectionReason? | idx(commissariatId, periodId); idx(divisionId); idx(publicationStatus, membershipStatus) |
| `MembershipImportPreview` | sourceFilename/hash, status, counters, expiresAt, finalReport Json | idx(cmsAccountId, status, expiresAt); idx(commissariatId, periodId, createdAt) |
| `MembershipImportRow` | previewId, rowNumber, classification | unique(previewId, rowNumber); idx(previewId, classification) |
| `MembershipImportAlias` | kind, rawValue, commissariatId?, periodId?, divisionId?, approved | unique(kind, rawValue, commissariatId, periodId); idx(kind, rawValue, approved) |
| `Commissariat` | slug (unique), name, university, logo, logoGenbi, coverImage, description, instagram?, email?, memberCount, isActive | unique(slug) |
| `ProgramKerja` (`program_kerja`) | programKe Int, namaProker, divisi, tanggalProker?, dateLabel?, formatPelaksanaan, **status String (legacy, kanan berisi teks bebas termasuk "cancel")**, deskripsiProker, kpiTukTarget/dampak/evaluasi?, foto1..foto6?, periodId?, divisionId?, publicationStatus (default PUBLISHED), rejectionReason?, authorAccountId?, objectives Json?, startDate?, endDate?, executionStatus (default PLANNED) | idx(commissariatId); idx(tanggalProker) |
| `ProgramKerjaRevision` | programKerjaId, publicationStatus | idx(programKerjaId, publicationStatus) |
| `ProgramArtifact` | storageKey (unique), kind | unique(storageKey); idx(programKerjaId, kind) |
| `ProgramKerjaPhoto` (`program_kerja_photo`) | programKerjaId, fileHash varchar(64), createdAt | unique(programKerjaId, fileHash); idx(programKerjaId, createdAt) |
| `News` (`news`) | slug (unique), content Text, image, author, publisher?, featuredOrder Int?, excerpt varchar(280), category?, publicationStatus (default DRAFT), publishedAt?, authorAccountId?, commissariatId?, rejectionReason?, deletedAt? | unique(slug); idx(commissariatId) |
| `NewsRevision` | newsId, publicationStatus | idx(newsId, publicationStatus) |
| `NewsCoverAsset` | storageKey (unique), visibility, status, role, sortOrder, supersededAt? | unique(storageKey); idx(newsId, status); idx(revisionId, status); idx(newsId, status, sortOrder) |
| `NewsSlugAlias` | slug unique, newsId | unique(slug) |
| `Home*` | HomeHero/HomeAbout (id 'default'), HomePilarCard/HomeStoryMilestone (position PK), HomeMediaAsset (slot unique varchar 64) | unique sesuai di atas |
| `Faq` (`faq`) | question/answer Text, order Int, isActive | tidak ada index eksplisit |
| `Testimonial`, `ContactMessage` | — | — |

### 6.2 Enums

`CmsRole` (ADMIN_GLOBAL, SEKRETARIS_UMUM, SEKRETARIS_DIVISI), `AccountStatus`, `PublicationStatus`, `MembershipStatus` (ACTIVE/INACTIVE), `ExecutionStatus`, `ImportPreviewStatus`, `ImportRowClassification`, `NewsCategory` (KEGIATAN/WEBINAR/SOSIAL/EDUKASI/PELATIHAN), `NewsAssetStatus` (STAGED/PUBLIC/SUPERSEDED), `NewsAssetRole` (COVER/GALLERY), `MediaKind`.

### 6.3 Migrasi

`apps/api/prisma/migrations/` berisi 13 migrasi terdokumentasi (dimulai `20260222133426_init_genbi_schema`, terbaru `20260930120000_news_commissariat_scope`) + `migration_lock.toml`. Produksi memakai **gerbang approval** sebelum migrasi dijalankan (preflight container, `SCHEMA_PLAN_HASH`, `USE_DB_PUSH`).

---

## 7. Pola Query "Panas" (jalur baca publik & CMS)

Bagian ini memetakan query yang dieksekusi per request — bahan langsung untuk analisis index.

### 7.1 Program Kerja — legacy (dipakai halaman publik saat ini)

File: `controllers/commissariat.controller.ts`, `domain/public-program.ts`.

- Filter publik: `publicProgramWhere = { publicationStatus: 'PUBLISHED', executionStatus: { not: 'CANCELLED' }, status: { not: { contains: 'cancel' } } }`.
  - `status` adalah kolom VARCHAR legacy dan filter `contains` diterjemahkan Prisma ke `LIKE '%cancel%'` → **tidak bisa memakai index** dan tidak ada index untuk kolom ini. Selain itu masih difilter ulang di JS (`isPublicProgram`).
- `GET /api/commissariats/proker` (daftar semua proker publik): `findMany` **tanpa pagination**, `orderBy: [tanggalProker desc, programKe asc]`, include `commissariat(name, slug)` + `photos` (orderBy createdAt). Index yang ada: `(commissariatId)` dan `(tanggalProker)` — tidak ada composite yang menutup `WHERE publicationStatus/executionStatus + ORDER BY tanggalProker, programKe`.
- `GET /api/commissariats/:slug`: `findUnique` slug, lalu include `programKerja` (filter publik + `orderBy programKe asc` + `photos`) **dan** `memberships` (PUBLISHED/ACTIVE, join `period.label`, `division.name`, `commissariat.slug+name`, `orderBy name asc, id asc`) — satu payload besar per halaman detail komisariat, lalu difilter/diurutkan di JS.
- `GET /api/commissariats/proker/:id`: `findUnique` by id (PK — cepat; penting: route `/proker` harus didaftarkan sebelum `/proker/:id`).
- `GET /api/commissariats/stats`: 3 query paralel (`count` proker publik, `count` komisariat aktif, `aggregate _sum memberCount`).
- `GET /api/commissariats` (list): `where isActive` + `_count.programKerja` dengan filter publik.

### 7.2 Program Kerja — v1/CMS

File: `controllers/program.controller.ts` + route `/api/v1/programs`. Dipakai CMS (daftar program, lintas komisariat, antrean persetujuan). Pola umum: filter `publicationStatus`/`executionStatus`, scope komisariat/period/divisi, `orderBy updatedAt desc`/`tanggalProker`; ditambah `include` relasi (commissariat, artifacts, revisions) pada beberapa endpoint.

### 7.3 Berita — v1 (publik + CMS)

File: `controllers/v1-news.controller.ts` (≈1.012 baris).

- **Publik** `listPublishedNews`:
  - `where: { publicationStatus: 'PUBLISHED', deletedAt: null }` (+ `featuredOrder: not null` saat `featured=1`).
  - `orderBy`: featured → `[featuredOrder asc, id asc]`; normal → `[publishedAt desc, id desc]`.
  - Pagination **offset**: `skip/take` (pageSize clamp 1..100, default 25) + `count(where)` dalam satu `$transaction`.
  - `include: coverAssets` (filter `status: PUBLIC`).
- **Detail** `getPublishedNews`: `findFirst` dengan `OR [slug, slugAliases contains slug]` + `PUBLISHED` + `deletedAt null`.
- **CMS** `listCmsNews`: **tanpa pagination**, `orderBy updatedAt desc`, include coverAssets + revisions (orderBy updatedAt desc) + slugAliases; filter scope komisariat/status/kategori.
- **Tulis CMS**: draft → revisi → transisi (publish mempromosikan aset staged, limit galeri 6 `NEWS_GALLERY_LIMIT`), slot unggulan memang eksklusif 1–3, urutan galeri di-update dalam `$transaction` (N update sekaligus), setiap aksi menulis `AuditEvent`.
- **Gambar**: sharp resize 1920 webp quality 80; staged di `private/staged/news`; dipublikasikan ke `/uploads/news`.

Index `News` saat ini hanya `idx(commissariatId)` + unique(slug). Tidak ada composite untuk pola `(publicationStatus, deletedAt, publishedAt)` atau `featuredOrder`.

### 7.4 Home, FAQ, Membership/Awardee, Struktur

- **Home** (`v1-home.controller.ts`): 5 query paralel (HomeHero/HomeAbout by id 'default', HomePilarCard orderBy position, HomeStoryMilestone orderBy position, HomeMediaAsset all) → di-map ke slot. Update = upsert transaksional-ish.
- **FAQ** (`v1-faq.controller.ts`): `where isActive` `orderBy [order asc, createdAt asc]`; reorder = `$transaction` N update.
- **Membership publik** (`membership.controller.ts`): base `where { publicationStatus: 'PUBLISHED', membershipStatus: 'ACTIVE' }` + opsional periodId/commissariatId/slug; `select` projection; `orderBy [name asc, id asc]`.
- **Struktur komisariat** (`public-structure.controller.ts`): `findUnique` komisariat by slug; `membership.findMany` by `commissariatId + period.label + PUBLISHED/ACTIVE` (join ke Period lewat `label`).
- **Awardee publik** (`public-awardee.controller.ts`): `membership.findMany` filter periode + PUBLISHED/ACTIVE (+ opsional komisariat.slug); respons `{ period, awardees, summary }`.
- **Overview dashboard** (`services/overview.service.ts`, ~10 query paralel): `groupBy` Membership per komisariat/divisi, `groupBy` ProgramKerja & News per publicationStatus, `findMany` News 6 bulan terakhir untuk bucket bulanan (dihitung di memori), hitung pending SUBMITTED (news/program/membership/import), chart komisariat.

### 7.5 Daftar index "kandidat" berdasarkan pola di atas (HARUS diverifikasi `EXPLAIN`)

| Tabel | Pola query | Kandidat index komposit |
|---|---|---|
| `program_kerja` | publik: `publicationStatus + executionStatus + ORDER BY tanggalProker DESC, programKe ASC` | `(publicationStatus, executionStatus, tanggalProker, programKe)` (tailoring mengikuti selectivity) |
| `program_kerja` | per komisariat publik: `commissariatId + publicationStatus + programKe` | `(commissariatId, publicationStatus, programKe)` |
| `program_kerja` | scope period/divisi CMS | `(periodId)`, `(divisionId)` atau komposit dengan status |
| `news` | publik: `(publicationStatus, deletedAt, publishedAt DESC)`; featured: `(publicationStatus, deletedAt, featuredOrder)` | komposit sesuai pola + pertimbangan `ORDER BY` |
| `news` | CMS: `(deletedAt)` + `commissariatId` + `ORDER BY updatedAt DESC` | `(commissariatId, deletedAt, updatedAt)` bila terukur |
| `membership` | publik: `publicationStatus + membershipStatus + periodId/label + ORDER BY name` | `(publicationStatus, membershipStatus, periodId, name)` |
| `news_cover_asset` | baca `newsId + status` (+ sortOrder) | sudah ada `(newsId, status, sortOrder)` — validasi kecukupan |
| `audit_event` | daftar terbaru per akun | sudah ada `(cmsAccountId, createdAt)` — validasi |

---

## 8. Frontend (Next.js 16.3.5) — Fetching, Rendering, Aset

- Hampir semua halaman publik adalah **Server Component** yang memanggil service layer (`lib/services/*`) memakai `fetch` dengan `next: { revalidate: 60 }` (konstanta `PUBLIC_CACHE` di service program/commissariat/awardee/period/news; berita memakai `PUBLIC_REVALIDATE_SECONDS = 60`; `services/home.service.ts` juga).
- Namun banyak halaman juga memanggil **`await connection()`** untuk memaksa render dinamis (awardee, program/[id], program, news/[slug], news, commissariat/[slug], commissariat, ProfilView). Kombinasi `connection()` + `revalidate: 60` membuat data cache short-lived dan **full route cache/ISR praktis tidak dimanfaatkan**.
- `generateStaticParams` ada di `program/[id]` dan `commissariat/[slug]`; `generateMetadata` di 4 route; `sitemap.ts` force-dynamic.
- **Tidak ada route handler** (`app/api/` kosong), tidak ada rewrites/proxy di `next.config.ts` (hanya 3 redirect: `/about→/profil`, `/cms→/admin`, `/cms/*→/admin/*`).
- **Gambar**: seluruh gambar memakai `next/image` (± 45 elemen di 31 file; `sizes` di ± 24 tempat; `priority` pada Hero, logo navbar, slide pertama carousel berita, halaman login admin). Tidak ada `placeholder` blur. Remote pattern hanya untuk `/uploads/**` dari API. **Optimizer gambar Next mem-proxy** gambar dari API — beban tambahan pada server Node web saat pertama kali diakses.
- **Video**: hero memakai `components/home/HeroVideo.tsx` (client) — `<video>` baru dipasang setelah delay 500 ms, `preload="none"`, guard `prefers-reduced-motion`/`saveData`/2G; sumber `/assets/videos/hero.mp4` **≈ 2,4 MB** (1920×1080, ± 17 detik, H.264 CRF 36; lihat [kompresi video hero](<docs/optimization/04-kompresi-video-hero.md>)), poster JPG. Tidak ada video lain/embed YouTube/Vimeo.
- **Navbar** memanggil `getPublicPeriods()` **client-side saat mount** di setiap halaman publik (informasi periode yang sebenarnya bisa server-side).
- **framer-motion** diimpor di ± 11 file (MotionWrapper, Button, CountUp, MemberDetailModal, mobileMenu, FAQ, Story, CommissariatTabs, AwardeePanel, ProkerPanel, dll) — tidak ada `next/dynamic` sama sekali untuk memecah bundle.
- Font: `next/font` Geist + Geist Mono (`display: swap`). Tidak ada analytics/script pihak ketiga.
- Layout admin memuat data server-side via `cmsApiGet` (axios server) meneruskan cookie sesi; beberapa manajer admin (FAQ, akun, impor) fetch dari client (axios).
- `next.config.ts`: `output: "standalone"`, `transpilePackages: ["@repo/types"]`, `images.remotePatterns` mengarah ke `NEXT_PUBLIC_API_URL` (default `http://localhost:5000/api`) dengan pathname `/uploads/**`.
- Service berita membatasi `pageSize: 100` (batas API) — pagination UI "menyusul".

---

## 9. Deployment & Infrastruktur (Produksi)

**Target**: satu VPS dengan Docker Compose (project `genbi-jatim`):

| Service | Detail |
|---|---|
| `db` | `mysql:8.4`, command `--lower-case-table-names=1`, healthcheck `mysqladmin ping`, volume `mysql_data` |
| `preflight` | menjalankan gerbang migrasi (`check-migration-mode.mjs`, `check-schema-readiness.mjs`, `prisma migrate status`) dengan evidence volume read-only |
| `api` | Node 22, `PORT=5000`, `CORS_ORIGIN=https://` `SITE_DOMAIN`, `PUBLIC_STORAGE_ROOT=/data/public`, `PRIVATE_STORAGE_ROOT=/data/private`, `TRUST_PROXY_HOPS=1`, healthcheck `/ready`, volume `api_public`/`api_private`, `stop_grace_period` 30s |
| `web` | Node 22 (Next `standalone`), `PORT=3000`, `API_URL=http://api:5000/api`; build args membekukan `NEXT_PUBLIC_API_URL=https://DOMAIN/api` + `SITE_URL` |
| `caddy` | `caddy:2.10-alpine`, ports 80/443; `Caddyfile`: `encode zstd gzip`, `request_body max 55MB`; routing: `/uploads/proker/*` → web:3000 (`Cache-Control: public, max-age=31536000, immutable`), `/uploads/*` → api:5000 (`max-age=86400`), `/api/* /health /ready` → api:5000, sisanya → web:3000 |

- `DATABASE_URL` produksi memuat `?connection_limit=6` (hanya untuk klien Prisma utama — lihat temuan 4 instance).
- Env rahasia: `ADMIN_PASSWORD`, `JWT_SECRET`, `SESSION_COOKIE_SECRET`, password DB.
- Runner lokal: Laragon MySQL di port **3306**, DB `genbi_jatim` (utf8mb4), `DATABASE_URL="mysql://root:@localhost:3306/genbi_jatim"`; API dev `http://localhost:5000` (health `GET /health`); web dev `http://localhost:3000` dengan `NEXT_PUBLIC_API_URL=http://localhost:5000/api`.
- **Catatan**: `README.md` di root mengandung referensi lama (API 3001 di beberapa bagian) — nilai aktual yang dipakai kode adalah 5000.

---

## 10. Volumetri Data Saat Ini (untuk kalibrasi: jangan over-engineer)

| Entitas | Jumlah |
|---|---|
| Program Kerja | 153 total (139 PUBLISHED, 14 ARCHIVED), 12 CANCELLED (execution) |
| Foto anak program kerja | 431 baris, 431 file (207 WebP baru + 186 sumber) |
| Membership 2025/2026 | 623 baris, 9 komisariat |
| Berita | kecil saat rilis, bertumbuh lewat CMS |
| FAQ, Testimonial | kecil |
| Slot beranda unggulan | 3 |

Implikasi: rekomendasi optimasi harus **berorientasi mode kegagalan ke depan** (pertumbuhan berita/anggota, lonjakan trafik kampanye/pengumuman) tetapi tidak boleh menyarankan infrastruktur berat (cluster, sharding, Redis multi-node) tanpa perhitungan manfaat yang jujur pada skala ini.

---

## 11. Hipotesis Awal Kandidat Optimasi (belum diverifikasi)

1. **Index komposit hilang** untuk pola baca publik utama (lihat §7.5). Wajib diuji dengan `EXPLAIN ANALYZE` pada data seed representatif sebelum membuat index; pertimbangkan selectivity, covering index, dan biaya tulis.
2. **Filter `status NOT LIKE '%cancel%'`** (legacy) tidak indexable + duplikasi filter di JS (`isPublicProgram`) — kandidat simplifikasi (mis. mengandalkan `executionStatus`) TANPA mengubah perilaku kontrak publik; perlu audit data agar semantik legacy tetap terjaga.
3. **Empat pool Prisma terpisah** (singleton + 3 controller legacy) → potensi pemborosan koneksi MySQL dan divergensi konfigurasi; kandidat konsolidasi ke singleton.
4. **Pagination offset** (`skip/take`) pada berita + `count` per request; jangka panjang kandidat keyset pagination. Endpoint daftar lain (proker publik, CMS news/program) **tanpa pagination** — perlu batas aman.
5. **Deep include + filtering di JS** pada detail komisariat (program + foto + membership + relasi) — kandidat pemecahan query/paginasi per bagian.
6. **Rendering web**: `connection()` membatalkan manfaat route cache; `revalidate 60` untuk data yang jarang berubah; kandidat tag-based revalidation (`revalidateTag`) dipicu saat publish CMS, memisahkan data "hampir statis" (profil, mitra, FAQ) dari "dinamis" (berita terbaru).
7. **Cache header API**: respons publik v1 tidak menset `Cache-Control`/`ETag`; envelope berisi `meta.requestId` (unik per request) yang menyulitkan caching bersama. Kandidat: ETag/`Cache-Control` untuk endpoint publik, atau caching edge via Caddy (dengan pengaturan invalidasi).
8. **Aset**: hero video 5,4 MB (kandidat poster + video versi kecil/AVIF/streaming atau hapus autoplay); tanpa `next/dynamic` untuk komponen animasi berat; navbar fetch client untuk data periode; optimizer Next mem-proxy gambar API (kandidat mengarahkan langsung dengan `unoptimized` terbatas + aturan Caddy yang sudah immutable).
9. **Observability**: Prisma hanya log query di dev; tidak ada slow query log MySQL/Performance Schema, tidak ada harness benchmark (autocannon/k6) tercatat di repo; kandidat menetapkan baseline & regression test performa.
10. **UUID varchar sebagai PK** di InnoDB: analisis dampak pada secondary index & insert pattern; jangan mengubah PK (risiko tinggi) kecuali manfaat terbukti besar — kandidat: dokumentasi trade-off, bukan migrasi.
11. **Tuning MySQL** untuk VPS tunggal (mis. `innodb_buffer_pool_size`, `innodb_flush_log_at_trx_commit`, max_connections) — kandidat riset dengan angka konkret berdasar ukuran RAM VPS.
12. **Serving media**: dua jalur (web public untuk `/uploads/proker/*` immutable, API static untuk `/uploads/*` max-age 1d) — evaluasi konsistensi, `ETag`/range request, dan browser/HTTP caching end-to-end.

---

## 12. Dokumen Terkait di Repo

- `AGENTS.md` (aturan kerja agen & konvensi), `CONTEXT.md` (glosarium domain).
- `docs/adr/0001–0019` — keputusan arsitektur (desain beranda, public periods, galeri berita, palet, umpan kegiatan, rentang tanggal, konten editable, CMS, rich text, deployment Docker).
- `docs/production-deployment.md`, `docs/deployment-readiness-report.md`, `docs/initial-production-verification.md`, `docs/staging-bootstrap.md`.
- `docs/legacy-schema-plan/…`, docs rekonsiliasi proker 2026-09-29, `scripts/` (gerbang migrasi & e2e smoke).
- `graphify-out/` — knowledge graph repo (indeks wiki bila ada).

---

## 13. Definisi Sukses Riset Optimasi

1. Temuan yang **spesifik ke codebase ini** (file/endpoint/index konkret), bukan checklist generik.
2. Setiap rekomendasi punya **cara verifikasi** (query `EXPLAIN`, benchmark sebelum/sesudah, metrik Web Vitals) dan **risiko/rollback**.
3. Rekomendasi **patuh** pada aturan domain (§5) dan proses rilis fail-closed (§9).
4. Prioritisasi jujur untuk skala saat ini — membedakan "quick win sekarang" vs "siapkan untuk pertumbuhan".
