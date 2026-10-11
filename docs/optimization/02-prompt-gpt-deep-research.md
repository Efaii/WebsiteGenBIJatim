# 02 — Prompt untuk GPT (ChatGPT Deep Research)

**Cara pakai:**

1. Buka ChatGPT, aktifkan mode **Deep Research**, lalu pilih model penalaran terbaik yang tersedia.
2. Salin **seluruh isi blok prompt** di bawah ini (dari `ROLE` sampai `END OF PROMPT`) dan tempel sebagai pesan.
3. Opsional tapi disarankan: lampirkan juga file `01-konteks-project.md` sebagai dokumen pendukung (prompt ini sudah self-contained, lampiran menambah detail).
4. Laporan akan diminta dalam **Bahasa Indonesia**; istilah teknis, SQL, kode, dan konfigurasi tetap dalam bahasa Inggris.

> Catatan: prompt ini berbahasa Inggris karena biasanya menghasilkan riset lebih tajam dan akses sumber yang lebih luas, tetapi instruksi output eksplisit meminta laporan akhir dalam Bahasa Indonesia.

---

```text
ROLE
You are a senior performance engineering researcher with three deep specialties:
(1) MySQL 8.4 / InnoDB indexing and query tuning,
(2) Prisma ORM (v5.22) performance and database access patterns,
(3) Next.js 16 (App Router) + React 19 + Node.js 22 production performance on a single VPS behind Caddy.
You always verify recommendations against official documentation (MySQL Reference Manual, Prisma docs, Next.js docs, Express, Caddy) and clearly separate measured facts from hypotheses.

TASK
Produce a comprehensive optimization research report for the specific production web application described below. Research current best practices using web search, then map them concretely onto this codebase. Be specific to THIS project: every recommendation must name the affected files/endpoints/tables/indexes, state expected impact, effort, risk, and a concrete verification method. Do NOT propose architectural rewrites that conflict with the constraints listed below. The final report must be written in Bahasa Indonesia (Indonesian); keep technical terms, SQL, code, and configuration in English.

=====================================================================
PROJECT CONTEXT (verified facts about the current implementation)
=====================================================================

1) SYSTEM OVERVIEW
- Project: "WebsiteGenBIJatim" — the official website of GenBI Korkom Jawa Timur (a scholarship-alumni community organization in East Java, Indonesia). Content is Indonesian.
- Monorepo: Turborepo 2.11.2 + npm workspaces. Two deployable apps:
  - apps/api — Express 4.22.1 + Prisma 5.22 + MySQL 8.4 (TypeScript, CommonJS, Node 22 in Docker).
  - apps/web — Next.js 16.3.5 (App Router) + React 19.2.3 + Tailwind CSS 4 + framer-motion 12, TypeScript.
  - packages/types — shared types (@repo/types).
- Traffic profile: community site. Normally modest traffic, but occasional spikes when a news item or program announcement is shared on social media. Single VPS deployment (assume a typical 2–4 vCPU / 4–8 GB RAM VPS unless you argue otherwise).

2) PRODUCTION DEPLOYMENT (Docker Compose, single VPS)
- Services: mysql:8.4 (with --lower-case-table-names=1; healthcheck via mysqladmin ping; named volume for data), a preflight container running migration gates, api (Node 22, PORT 5000, healthcheck GET /ready), web (Next.js standalone server, PORT 3000), caddy:2.10-alpine (ports 80/443, automatic HTTPS).
- Caddyfile behavior: encode zstd gzip; request_body max 55MB; routing:
  - /uploads/proker/* -> web:3000, with header_down Cache-Control: public, max-age=31536000, immutable
  - /uploads/*       -> api:5000, with Cache-Control max-age=86400
  - /api/*, /health, /ready -> api:5000
  - everything else  -> web:3000
- API env: DATABASE_URL=mysql://user:pass@db:3306/db?connection_limit=6, CORS_ORIGIN=https://<domain>, TRUST_PROXY_HOPS=1, PUBLIC_STORAGE_ROOT=/data/public, PRIVATE_STORAGE_ROOT=/data/private.
- Web env: API_URL=http://api:5000/api (server-side), NEXT_PUBLIC_API_URL=https://<domain>/api (baked at build).
- No Redis, no CDN beyond Caddy, no PM2/cluster — one Node process each for api and web.

3) DATABASE (MySQL 8.4 via Prisma 5.22)
- All primary keys are UUID strings (VARCHAR), not auto-increment BIGINT. Table names mostly default Prisma names; some are mapped: program_kerja, program_kerja_photo, news, faq, contact_messages.
- Core models and CURRENT indexes (INVENTORY):
  - ProgramKerja (program_kerja): programKe INT, namaProker, divisi, tanggalProker DATETIME NULL, dateLabel NULL, formatPelaksanaan, status VARCHAR (legacy free text that may contain the word "cancel"), deskripsiProker TEXT, kpi/target/dampak/evaluasi TEXT NULL, foto1..foto6 VARCHAR NULL, periodId NULL, divisionId NULL, publicationStatus ENUM DEFAULT PUBLISHED, rejectionReason, authorAccountId NULL, objectives JSON NULL, startDate NULL, endDate NULL, executionStatus ENUM DEFAULT PLANNED. INDEXES: (commissariatId), (tanggalProker). MISSING (candidates): nothing composite for public listing.
  - News (news): slug UNIQUE, content TEXT, image, author, publisher NULL, featuredOrder INT NULL, excerpt VARCHAR(280), category ENUM NULL, publicationStatus ENUM DEFAULT DRAFT, publishedAt NULL, authorAccountId NULL, commissariatId NULL, rejectionReason NULL, deletedAt NULL. INDEXES: UNIQUE(slug), (commissariatId). MISSING (candidates): composite for (publicationStatus, deletedAt, publishedAt DESC) and for featuredOrder slot queries.
  - Membership: commissariatId, periodId, divisionId NULL, name, position, studyProgram, publicationStatus ENUM, membershipStatus ENUM (ACTIVE/INACTIVE), rejectionReason NULL. INDEXES: (commissariatId, periodId), (divisionId), (publicationStatus, membershipStatus).
  - Period: label, UNIQUE(commissariatId, label), INDEX(label). Division: UNIQUE(commissariatId, periodId, name), INDEX(periodId).
  - CmsAccount, CmsAssignment (UNIQUE activeAccountKey VARCHAR(191), INDEX(commissariatId, periodId, divisionId)), CmsSession (UNIQUE tokenHash, INDEX(cmsAccountId, revokedAt, expiresAt)), AuditEvent (INDEX(entity, entityId), INDEX(cmsAccountId, createdAt)).
  - NewsRevision INDEX(newsId, publicationStatus); NewsCoverAsset (UNIQUE storageKey; INDEX(newsId, status), INDEX(revisionId, status), INDEX(newsId, status, sortOrder)); NewsSlugAlias UNIQUE(slug); ProgramKerjaPhoto UNIQUE(programKerjaId, fileHash), INDEX(programKerjaId, createdAt); ProgramArtifact UNIQUE(storageKey), INDEX(programKerjaId, kind).
  - Home content singletons: HomeHero/HomeAbout (id 'default'), HomePilarCard/HomeStoryMilestone (INT position PK), HomeMediaAsset (UNIQUE slot VARCHAR(64)); Faq (order INT, isActive BOOL) — no explicit index; Testimonial; ContactMessage.
- IMPORTANT data-access facts:
  a) There are FOUR separate PrismaClient instances: a shared singleton in apps/api/src/lib/prisma.ts, plus three controllers that instantiate their own: commissariat.controller.ts, public-structure.controller.ts, public-awardee.controller.ts. Only the main DATABASE_URL carries connection_limit=6, so the effective MySQL connection budget is higher and fragmented. Consolidating is a candidate topic (evaluate impact and risks).
  b) Prisma query logging is enabled only in development (log: ['query','error','warn']); in production only ['error']. There is no MySQL slow query log / Performance Schema configuration documented.
- Representative READ query patterns (public surface):
  1. Public program list (legacy endpoint GET /api/commissariats/proker): findMany with where = { publicationStatus: 'PUBLISHED', executionStatus: { not: 'CANCELLED' }, status: { not: { contains: 'cancel' } } } — the last clause compiles to LIKE '%cancel%' (non-indexable) and is ALSO re-filtered in JavaScript; orderBy [tanggalProker DESC, programKe ASC]; includes commissariat(name, slug) and photos; NO pagination (returns all rows).
  2. Commissariat detail (GET /api/commissariats/:slug): findUnique by slug, then include programKerja (public filter, orderBy programKe ASC, + photos) AND memberships (PUBLISHED/ACTIVE, select with joins to division.name, commissariat.slug/name, period.label; orderBy [name ASC, id ASC]) — a large object graph per request, further filtered/sorted in JavaScript. Page data today: up to ~153 programs, ~623 memberships, 431 photos.
  3. News public list (GET /api/v1/news): where { publicationStatus: 'PUBLISHED', deletedAt: null } (optionally featuredOrder not null), orderBy [publishedAt DESC, id DESC] or [featuredOrder ASC, id ASC], OFFSET pagination skip/take with pageSize clamp 1..100 default 25, plus a COUNT(*) in the same transaction, include coverAssets where status PUBLIC.
  4. News detail: findFirst with OR [slug = ?, slugAliases contains ?].
  5. CMS news list: NO pagination; orderBy updatedAt DESC; includes revisions + coverAssets + slugAliases.
  6. Home page (GET /api/v1/home): 5 parallel small queries (two singleton rows, two ordered lists, one full media table).
  7. FAQ: where isActive, orderBy [order ASC, createdAt ASC].
  8. Awardee/structure lists: membership findMany with { publicationStatus: 'PUBLISHED', membershipStatus: 'ACTIVE' } + period label (+ optional commissariat), orderBy [name ASC, id ASC].
  9. CMS dashboard (/api/v1/overview): ~10 parallel queries including groupBy on publicationStatus for programs and news, groupBy membership by commissariat or division, a 6-month news time series computed in memory from findMany rows, and pending-approval counts.
  10. CMS write paths: publish transitions copy staged media files; every CMS action writes an AuditEvent row; gallery reorder is a transaction of N updates.
- Data volumes today: 153 ProgramKerja (139 PUBLISHED / 14 ARCHIVED; 12 executionStatus CANCELLED), 431 ProgramKerjaPhoto rows and files, 623 Membership rows for the 2025/2026 period across 9 commissariats, News starts small and grows via CMS, small FAQ. Design recommendations must be forward-looking but honest about this scale.

4) API LAYER (Express 4.22.1)
- Middlewares: helmet, CORS allowlist (credentials), express.json limit 1mb, cookie-parser, request-context (echoes x-request-id; every success response adds meta.requestId), rate limiters per IP for /api/contact (5 per 15 min) and /api/v1/auth/login (10 per 15 min), central error handler.
- Response envelope for v1: { data, meta } on success, { error, meta } on failure, with meta.requestId always present (a unique per-request value).
- Static serving: express.static for /uploads with maxAge 1 day, immutable false. Program photos (the largest media set) are NOT served by the API; they live in the Next.js public folder and are served by the web container and cached 1 year immutable by Caddy.
- Public GET endpoints currently set NO Cache-Control / ETag headers of their own.
- No compression middleware in Express (Caddy does zstd/gzip at the edge).
- Graceful shutdown implemented; single Node process; no clustering.

5) FRONTEND (Next.js 16.3.5 App Router, React 19, TypeScript)
- Public pages are React Server Components that call a service layer (apps/web/lib/services/*) using fetch with next: { revalidate: 60 } (a shared PUBLIC_CACHE constant). News uses 60s revalidate; the admin "fresh" path uses cache: 'no-store'.
- BUT many public pages also call await connection() to force dynamic rendering (awardee, program list & detail, news list & detail, commissariat list & detail, profil). Effect: the data cache is 60s and the route cache/ISR is largely neutralized; most public HTML is rendered per request.
- generateStaticParams exists on two dynamic routes (program/[id], commissariat/[slug]). No route handlers; no rewrites; only 3 redirects (/about -> /profil, /cms -> /admin, /cms/* -> /admin/*). sitemap.ts is force-dynamic.
- Images: next/image everywhere (~45 instances / 31 files). No blur placeholders. Remote images are fetched through the Next/image optimizer proxying the API's /uploads/** (optimizer does the fetch + resize at request time).
- Hero video: a client component mounts a <video> after a 500 ms delay with preload="none" and reduced-motion/saveData guards; the source file is ~5.4 MB (1920x1080, ~17 s), poster image provided. No other videos or embeds.
- Navbar fetches the periods list client-side on every public page mount (could be server-provided).
- framer-motion is imported in ~11 components (buttons, counters, modals, carousel, FAQ accordion, story timeline); there is no next/dynamic usage anywhere.
- next/font (Geist + Geist Mono, display swap), no third-party analytics or scripts, output: 'standalone'.
- Admin pages are server-rendered too, fetching from the API server-side with the CMS session cookie forwarded.

6) CONSTRAINTS YOU MUST RESPECT (domain + release process)
- Public content surfaces only expose rows with publicationStatus = PUBLISHED (and News additionally deletedAt IS NULL), and ProgramKerja must exclude executionStatus = CANCELLED. Never suggest exposing non-published rows for performance.
- publicationStatus and executionStatus are independent concepts and must stay separate.
- No mock/fake data, and no fake "sentinel" dates — the product explicitly refuses fabricated calendar dates; do not suggest denormalizations that require inventing dates.
- Awardee lists are a projection of Membership (PUBLISHED + ACTIVE) — not a separate table; do not propose duplicating them into a new source of truth.
- API v1 contract: response envelope { data | error, meta } with meta.requestId and pagination metadata in meta; legacy endpoints (`/api/commissariats*`) keep their current plain-JSON contract because the shipped frontend still consumes them.
- Schema migrations go through a fail-closed release process: a preflight step checks migration mode and a plan hash; running `prisma migrate` happens only through the approved pipeline. Recommendations that change the schema must state the migration SQL and note that it will be gated. The stack is Prisma 5.22 (not 6+) and MySQL 8.4 with lower_case_table_names=1 (watch index identifier casing).
- The team is small; prefer changes that are simple to operate, verify, and roll back on a single VPS. Avoid proposing heavy infrastructure (multi-node Redis, Kubernetes, sharding) unless you can justify it with numbers; if you do propose caching infrastructure, include the operational cost and an alternative "do this first" option.

=====================================================================
RESEARCH QUESTIONS (organize the report around these areas)
=====================================================================

A. DATABASE INDEXING & QUERY OPTIMIZATION (MySQL 8.4 + Prisma 5.22)
   A1. For each hot query pattern above, derive the optimal index design. Provide exact DDL. Address: column order, selectivity, covering indexes, and the ORDER BY interactions (e.g. equality columns must precede range/order columns).
   A2. The published filter uses both executionStatus != CANCELLED and status NOT LIKE '%cancel%'. Research the cheapest correct way to keep the legacy semantics while making the filter indexable (or prove it is already fine at this scale). Consider: composite index with publicationStatus, a generated column, or normalizing legacy data — with migration SQL and data-audit steps.
   A3. Evaluate OFFSET pagination + COUNT(*) per request for news; compare with keyset (cursor) pagination and with a capped-count strategy. Give Prisma-compatible implementations.
   A4. Evaluate the impact of UUID (VARCHAR) primary keys on InnoDB secondary indexes and insert patterns vs. BIGINT. Should this project change anything (e.g. UUIDv7 generation point, avoid adding more secondary indexes than necessary)? Cite official MySQL/Prisma guidance; be explicit if the honest answer is "do not change at this scale".
   A5. Connection management: 4 PrismaClient instances, connection_limit=6 on the main URL, MySQL max_connections defaults on the VPS. Recommend the right configuration for a single API process and how to consolidate; discuss pool sizing math (e.g. Little's law) for this traffic profile.
   A6. `groupBy` + in-memory aggregation in the CMS overview: is it fine at these volumes? At what table sizes should it move to SQL/rollup, and what is the cheapest path there?
   A7. AuditEvent / CMS list growth: unbounded lists in CMS (news list no pagination; keep it usable over years). Propose pagination and indexing that keep ops simple.
   A8. MySQL server configuration for the assumed VPS: propose concrete my.cnf setting values (innodb_buffer_pool_size, innodb_flush_log_at_trx_commit, max_connections, table_open_cache, etc.) with reasoning and safety notes for a 4–8 GB VPS running MySQL + 2 Node processes + Caddy.

B. PRISMA-SPECIFIC OPTIMIZATION
   B1. `select` vs `include`; avoiding over-fetching; the deep include in the commissariat detail endpoint; relationLoadStrategy (query vs join) applicability in v5.22 and whether it helps here.
   B2. Transaction usage: when the $transaction([findMany, count]) pattern is beneficial vs harmful (transaction isolation, connection hold time); whether count belongs outside the transaction.
   B3. Prisma logging/metrics for production observability: what to enable (metrics, slow query detection) with minimal overhead; recommend a concrete configuration.
   B4. Evaluate a Prisma major-version upgrade (5.22 -> current) strictly as a performance/observability question: list only changes that matter for this workload, with links. This is exploratory, not required action.

C. API / EXPRESS LAYER OPTIMIZATION
   C1. HTTP caching for public GETs: design a concrete policy (Cache-Control, stale-while-revalidate, ETag) per endpoint family, and reconcile it with the v1 envelope that includes a unique meta.requestId (e.g. drop/conditionalize requestId for cacheable public responses, or cache at the edge only). Provide Express middleware code.
   C2. Should Caddy cache public API responses (and Next pages) at the edge? Provide an exact Caddyfile snippet (cache directive via plugin availability caveat — if the cache plugin requires a custom Caddy build, say so and give a manual header-based alternative).
   C3. Compression responsibilities (Caddy vs Express compression middleware): recommend the right split and whether API responses should be precompressed/BR.
   C4. Static serving: unify or keep the split between API-served /uploads and web-served /uploads/proker; recommend cache headers (immutable + fingerprinted names are already partly in place), ETag/range handling, and X-Sendfile-like offload if relevant.
   C5. Rate limiting & helmet overhead at this scale: any changes needed?
   C6. Node runtime performance: anything worth doing for an Express+Prisma single process on Node 22 (e.g. keep-alive, HTTP/1.1 vs HTTP/2 handled by Caddy, process-level settings), keeping the single-VPS constraint.

D. NEXT.JS 16 PERFORMANCE & RENDERING STRATEGY
   D1. Current hybrid (revalidate 60 + await connection()) neutralizes caching. Design the correct rendering/caching strategy per route: which routes should be static/ISR (profil, komisariat list, program list/detail) vs dynamic (news feed, admin), using fetch cache, route segment config, generateStaticParams, and tag-based revalidation (revalidateTag) invalidated by CMS publish actions through the API. Provide the concrete pattern (service fetch options, tag names, invalidation call sites).
   D2. Evaluate Partial Prerendering (PPR) / cacheComponents in Next.js 16 for these pages — is it enabled/stable in 16.3.x? What are the concrete prerequisites to adopt it here? Cite official docs.
   D3. Image pipeline: remote images proxied through the Next optimizer — measure/justify the trade-offs (optimizer cache, memory, first-hit latency) versus serving pre-optimized WebP generated at upload time (the CMS pipeline already converts to WebP with sharp). Recommend a concrete configuration (sizes, formats, minimumCacheTTL, contentDispositionType; possibly unoptimized for already-WebP immutable paths).
   D4. Hero video (~5.4 MB): give a ranked list of mitigations (poster-first (already), AV1/VP9/H.264 multi-source, LQIP, lazy id= ... , removing autoplay, hosting on the web public folder vs API, HTTP range/cache headers via Caddy). Note Core Web Vitals impact (LCP, TBT).
   D5. Bundle: framer-motion in ~11 components without next/dynamic. Quantify typical cost and propose a minimal-diff strategy (dynamic imports for below-the-fold components; replacing trivial animations; LazyMotion/m component to shrink the import). Cite framer-motion's own performance guides. Also evaluate replacing framer-motion with CSS-only for simple cases if the diff stays small.
   D6. Navbar client-side period fetch: recommend the concrete refactor (server component + passing data down, or static with revalidate tag). Note this runs on EVERY public page.
   D7. Fonts, third-party scripts: anything to improve beyond next/font with display swap? (There are no analytics currently; if the team later adds analytics, give guidance.)
   D8. Core Web Vitals measurement plan for this stack: what to install/use (e.g. Lighthouse CI in the existing pipeline, CrUX/RUM options that respect no-analytics, Next.js Speed Insights caveats), and what to measure before/after.

E. END-TO-END CACHING & INVALIDATION DESIGN
   E1. Draw the full cache topology for this app (browser -> Caddy -> Next data cache -> API -> MySQL) and specify for each layer: lifetime, key, and invalidation trigger.
   E2. Design the CMS publish -> public invalidation flow end-to-end (API action -> web revalidateTag endpoint or on-demand revalidation route handler; consider Next 16's server actions or an internal authenticated webhook). Give code sketches and security notes (shared secret, internal network only).
   E3. Where is a small in-process cache justified in the API (e.g. home content singletons, periods, FAQ) given a single API instance? Provide the pattern (TTL, invalidation on write) and the fail-safe behavior. Explain why NOT Redis yet (or when it becomes justified).

F. OBSERVABILITY & BENCHMARKING
   F1. Define an evidence workflow the small team can actually run: MySQL slow query log + performance_schema setup SQL; EXPLAIN ANALYZE templates for the 10 hot queries; Prisma logging config; Node diagnostics (clinic/--inspect profiles) if needed.
   F2. Benchmark harness: propose using autocannon or k6 (pick one, justify) with a concrete scenario list mapped to this app's endpoints (homepage, program list, commissariat detail, news list, news detail, CMS overview) and target SLOs (e.g. p95 latencies) that are realistic for a 2–4 vCPU VPS. Include seed/fixture considerations (do NOT benchmark against populated production data — use a copy).
   F3. Define the before/after acceptance criteria for each optimization class (indexing, caching, rendering, bundle) so the team can prove wins and catch regressions.

G. PRIORITIZATION & ROADMAP
   G1. Produce a single ranked table of all recommendations: | # | Recommendation | Area | Expected impact (High/Med/Low + why) | Effort (S/M/L) | Risk | Prerequisites | How to verify |.
   G2. Split into three phases: (1) quick wins < 1 day each, safe; (2) 1–2 week changes; (3) structural items requiring care (schema changes, rendering strategy) — with the correct order to avoid rework.
   G3. Explicit "Do NOT do (yet)" list: optimizations that are premature at current volumes, with the trigger condition (metric/table size/traffic level) at which they become worthwhile.

H. SKEPTICAL REVIEW OF THE PROJECT'S OWN HYPOTHESES
   The maintainers currently believe the following; confirm, refute, or refine each with evidence and citations:
   H1. Missing composite indexes on program_kerja and news are the main DB-level wins.
   H2. The NOT LIKE '%cancel%' filter cannot use an index and is redundant with executionStatus; a cleaner normalization is possible without breaking the public contract.
   H3. Connection pooling fragmentation (4 PrismaClient instances) is a real but low-severity issue at current traffic.
   H4. connection() + revalidate 60 is the single biggest frontend performance issue; tag-based revalidation is the correct fix.
   H5. The Next/image optimizer proxy for API media is acceptable, but pre-optimized immutable WebP could bypass it safely.
   H6. No API Cache-Control headers is a missed quick win (with the envelope/requestId caveat).
   H7. At current data volumes, offsets pagination and groupBy-in-memory are acceptable; document triggers for revisiting.

=====================================================================
REPORT FORMAT (write in Bahasa Indonesia; keep code/SQL/config in English)
=====================================================================

1. EXECUTIVE SUMMARY (max 1 page): the 7 highest-value actions, ranked, each in 1–2 sentences with its expected benefit.
2. QUICK WINS TABLE: actions each < 1 day of effort.
3. PRIORITIZATION MATRIX: the single ranked table from G1.
4. DEEP DIVES, one section per area (A–H above). For each recommendation include:
   - Current state in this codebase (name the file/endpoint/table),
   - Recommended change with CONCRETE artifacts: SQL DDL, Prisma schema diff/migration SQL, TypeScript snippets, next.config/route config, Caddyfile snippets, docker-compose/my.cnf values,
   - Trade-offs, risks, and rollback,
   - Verification: the exact EXPLAIN/benchmark/metric that proves success.
5. MEASUREMENT & EVIDENCE PLAN (section F as an actionable checklist the team can run this week).
6. DO-NOT-DO-YET LIST with trigger conditions.
7. OPEN QUESTIONS / UNCERTAINTIES: anything you could not verify; list the assumption and how the team should test it. Flag any place where your advice depends on the exact Next.js 16.3.x behavior or Prisma 5.22 limitations — link the doc page you relied on.
8. REFERENCES: numbered list of sources with URLs. Prefer official documentation (MySQL Reference Manual 8.4, Prisma docs, Next.js docs for v16, Express, Caddy, web.dev). Include the specific page/section for each claim that matters. Note the documentation version/date you consulted (assume research happens in 2026).

RULES FOR THE REPORT
- Be specific to this project; generic checklists are unacceptable.
- Separate facts (verified from docs) from hypotheses (needs measurement).
- Prefer minimal-diff recommendations consistent with the constraints; where you propose something larger, justify it with numbers.
- If a common best practice is NOT worth doing at this project's scale, say so explicitly and explain why.
- Output language: Bahasa Indonesia, professional but plain; keep database/query/index/technical terms in English where that is the convention.

END OF PROMPT
```

---

## Tips Tambahan

- Jika laporan pertama terlalu panjang/umum, lanjutkan iterasi dengan pertanyaan lanjutan seperti: *"Perdalam area A (indexing) khusus untuk tabel `program_kerja` dan `news`: berikan DDL final, perkiraan ukuran index, dan langkah verifikasi EXPLAIN untuk tiap query."*
- Untuk langkah implementasi, konversikan temuan menjadi daftar tugas (github issues) dan validasi tiap item dengan benchmark sebelum/sesudah.
