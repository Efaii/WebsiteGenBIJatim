# AGENTS.md — GenBI Jatim

Instructions for coding agents. Prefer short diffs. Do not commit secrets.

## Stack

| Layer | Path | Stack |
|-------|------|--------|
| Web | `apps/web` | Next.js 16, React 19, Tailwind |
| API | `apps/api` | Express, Prisma, MySQL |
| Shared | `packages/*` | workspace types/utils |

Monorepo: npm workspaces + turbo. Root scripts: `npm run dev`, `build`, `lint`.

## Local prerequisites

1. **Laragon** MySQL running (port **3306**).
2. Database: `genbi_jatim` (utf8mb4).
3. Node ≥ 20.9 (the Next.js 16 workspace requires it; `.nvmrc` and Docker use Node 22).
4. Run API unit tests with `npm test --workspace=apps/api`; this uses a dummy, isolated test-only DB URL and does not connect to MySQL. Integration/restore commands remain separate and require a reviewed test database.

Default Laragon URL (no password):

```env
DATABASE_URL="mysql://root:@localhost:3306/genbi_jatim"
PORT=5000
```

- API env: `apps/api/.env` (gitignored)
- Web env (optional): `apps/web/.env.local` → `NEXT_PUBLIC_API_URL=http://localhost:5000/api`

Never commit `.env` / `.env.local`.

## Bootstrap (cold machine)

```powershell
# from apps/api
npx prisma generate
npx prisma migrate deploy

# import proker (normalized excel already in repo)
$env:TS_NODE_TRANSPILE_ONLY='1'
npx ts-node src/scripts/import.ts ./data/excel

# optional photos (writes web public + updates foto1-6)
npx ts-node src/scripts/process_images.ts
```

### Migration mode: `migrate deploy`, bukan `db push`

`apps/api/prisma/migrations/` berisi migrasi yang menjadi sumber kebenaran skema
di staging dan produksi. CI (`.github/workflows/ci.yml`) menjalankan
`prisma migrate deploy`, dan `docker-compose.yml` memakai `prisma migrate status`
di preflight. `scripts/check-migration-mode.mjs` **menolak** `USE_DB_PUSH=true`
di luar `development`/`test`.

Pakai `db push` hanya untuk database lokal sekali-pakai yang memang tidak peduli
riwayat migrasi. Untuk database yang akan dipromosikan, pakai `migrate deploy`.
Skemanya sendiri tetap diubah di `prisma/schema.prisma`; setelah itu
`npx prisma migrate dev --name <deskripsi>` untuk membuat migrasi baru.

Import **wipes** all `ProgramKerja` (foto/LPJ ikut ter-cascade) then reloads from sheet `ALL`.

> **Jangan jalankan import pada snapshot hasil rekonsiliasi.** File di
> `apps/api/data/excel/` adalah generasi lama (148 baris vs 153 di DB; 48 sel
> tanggal masih berisi contoh template; hanya 21 dari 52 label jadwal cocok).
> Import akan mengganti 46 jadwal teks hasil rekonsiliasi dengan
> "Periode 2025/2026" dan menghapus tautan periode. Impor hanya untuk DB kosong.

Sumber rekonsiliasi (di luar repo): `<source-dir>/Data Program Kerja Updated` +
`<source-dir>/Dokumentasi Proker`, dibaca `src/scripts/reconcile_proker.ts`
(`--source-dir`, butuh approval env). Snapshot hasil rekonsiliasi adalah sumber
promosi; lihat `CONTEXT.md` dan ADR 0008.

Tanggal proker: kolom `date` boleh teks bebas (`"Setiap hari Senin"`,
`"28-30 Januari 2026"`); kolom `date_iso` menang bila valid. Parser `excelDate`
mengabaikan awalan nama hari (`"Sabtu, 9 Mei 2026"` → 2026-05-09). Rentang dan
rangkaian sesi diturunkan `extractScheduleRange` menjadi `startDate`/`endDate`,
dan tanggal selesai dipakai sebagai tanggal kalender program; jadwal
berkala/kondisional/relatif tetap di `dateLabel` dan tidak dipakai umpan
Kegiatan Terakhir (lihat ADR 0009).

Photos pipeline:

- Input: `apps/api/data/images/Dokumentasi Proker`
- Output files: `apps/web/public/uploads/proker/...`
- DB paths: `/uploads/proker/{slug}/{id}/fotoN.webp` (served by **Next** public, not only API static)

API static root: `apps/api/public/uploads` (news/testimonials). Proker gallery currently lives under **web** public.

## Run dev

```powershell
# terminal 1
cd apps/api
npm run dev
# → http://localhost:5000  health: GET /health

# terminal 2
cd apps/web
npm run dev
# → http://localhost:3000
```

Or root `npm run dev` (turbo both) if workspaces wired.

Windows: prefer `py -3` if Python needed; PowerShell (no bash heredoc). Long paths: `git config core.longpaths true`.

## Architecture (proker / komisariat)

```
Excel → Prisma ProgramKerja + Commissariat
  → GET /api/commissariats
  → GET /api/commissariats/:slug
  → GET /api/commissariats/proker          # list — must register BEFORE /proker/:id
  → GET /api/commissariats/proker/:id
  → apps/web/lib/services/program.service.ts (API first, mock fallback)
  → detail /program/[id]  (daftar /program DIHAPUS; 301/308 → /commissariat)
```

Key files:

- `apps/api/prisma/schema.prisma` — `Commissariat`, `ProgramKerja`
- `apps/api/src/controllers/commissariat.controller.ts`
- `apps/api/src/routes/commissariat.route.ts`
- `apps/api/src/scripts/import.ts`, `process_images.ts`
- `apps/web/lib/services/program.service.ts`, `commissariat.service.ts`
- `apps/web/app/program/[id]/page.tsx`, `app/commissariat/CommissariatClient.tsx`
- Redirect daftar proker: `apps/web/next.config.ts`
- Nav: `apps/web/config/site.ts`, `footer.ts`

Other API mounts: `/api/home`, `/api/news`, `/api/faqs`, `/api/testimonials`, `/api/auth`, `/api/dashboard`.

Frontend services often default `http://localhost:5000/api`. Keep API up when testing real data; mock fallback exists for some pages when fetch fails.

## Agent workflow (mandatory)

1. **Workflow proportional to scope**: local text, link, CSS, or radius tweaks → read the relevant files, make a targeted edit, verify the changed surface, and finish. Cross-subsystem features → a short plan. Bootstrap API/DB only when the task needs real data; static UI polish does not require a database.
2. **Bug / red logs** → reproduce and diagnose before patching; use a relevant installed debugging skill for nontrivial failures.
3. **Fresh, scoped evidence**: inspect the diff and run relevant lint/type/test checks for the changed workspace. For visual changes, inspect the affected view when feasible; for runtime claims, exercise the affected interaction. Report checks not run and any limitations. Run API health, Proker list, and Program/detail-page smoke checks below only for changes affecting those surfaces, not for unrelated footer/modal styling. Stop once the requested behavior and applicable checks are satisfied; add checks only for a concrete failure or unanswered claim.
4. Prefer **stdlib / existing deps**. No new packages unless required.
5. **Do not commit** unless user asks. No secrets in git.
6. Shortest working diff. No drive-by refactors.
7. After Prisma schema change: `npx prisma generate`, lalu `npx prisma migrate dev --name <deskripsi>` untuk membuat migrasi. `db push` hanya untuk DB lokal sekali-pakai (lihat "Migration mode").
8. If `@prisma/client did not initialize`: run `prisma generate`, then restart nodemon (`rs` or restart `npm run dev`).
9. `ts-node` scripts may need `$env:TS_NODE_TRANSPILE_ONLY='1'` when client types lag.

## Smoke checklist (proker feature)

| # | Check |
|---|--------|
| 1 | Laragon MySQL up |
| 2 | `apps/api/.env` has `DATABASE_URL` |
| 3 | `prisma generate` + `prisma migrate deploy` OK (bukan `db push`) |
| 4 | `programKerja` count > 0 (or re-import) |
| 5 | API `/health` 200 |
| 6 | `/api/commissariats/proker` returns data |
| 7 | `/program` mengalihkan (308) ke `/commissariat` — daftar proker sudah di halaman komisariat |
| 8 | Detail `/program/{id}` render + tombol "Kembali" memakai riwayat peramban |

## Out of scope defaults

- Do not redesign whole site unless asked.
- Do not force-import raw Desktop Excel without format check.
- Do not delete `public/uploads` bulk.
- Production deploy / Vercel: only when asked.

## Known sharp edges

- Import deletes all proker first.
- Photo match is fuzzy (folder name vs `namaProker`); not 100% coverage.
- Some gallery paths are web-public only; Next `images.remotePatterns` allows `localhost:5000` for API-hosted uploads.
- Windows path length can break deep upload folders.
- Single entry: `apps/api/src/index.ts` (nodemon). `src/server.ts` dan `routes/news.ts` sudah dihapus — jangan dihidupkan kembali.
- `JWT_SECRET` diwajibkan dan divalidasi panjangnya, tetapi **tidak dipakai** menandatangani apa pun. Sesi CMS adalah token acak di tabel `CmsSession`, bukan JWT.

## Human docs

User-facing setup/history: `README.md`.  
This file is **agent-facing**; keep it factual and short. Update when ports, import paths, or architecture change.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- For architecture or cross-file relationship questions, use `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. For a local text/link/style tweak whose owner is known, read that source directly.
- Dirty graphify-out/ files are expected after hooks or incremental updates; when using the graph, verify relevant claims against current source. Missing tools or graph data should not block a source-based local fix.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After changing graph-represented code, run `graphify update .` once at task completion if the tool and graph are available. Documentation/configuration-only edits do not require an AST refresh; report a skipped refresh when relevant.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `Efaii/WebsiteGenBIJatim`, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default canonical triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Use the single-context layout with root `CONTEXT.md` and `docs/adr/`. See `docs/agents/domain.md`.
