---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Migrasi skema, gerbang approval literal, plan hash, dan urutan yang benar
prasyarat: 02-backup-restore.md, ../architecture/05-model-data.md
---

# 03 — Migrasi & gerbang approval

Skrip di repo ini yang menulis data mensyaratkan **approval literal berbahasa Indonesia** dan, pada beberapa kasus, **plan hash yang cocok**. Gerbangnya menolak dengan pesan yang sama untuk semua alasan, sehingga tanpa peta yang benar Anda akan menebak.

Dokumen ini peta itu.

## Dua mode yang tidak boleh tertukar

| Mode | Kapan | Perintah |
|---|---|---|
| Migrasi skema produksi | Selalu, untuk database yang dipromosikan | `prisma migrate deploy` |
| `db push` | **Hanya** database lokal sekali-pakai | `prisma db push` |

`scripts/check-migration-mode.mjs` menolak `USE_DB_PUSH=true` di luar `development`/`test`. Kontainer `preflight` menjalankan pemeriksaan itu sebelum apa pun, dan CI menjalankan `migrate deploy`.

Sumber kebenaran skema ada di `apps/api/prisma/migrations/` (22 migrasi). Mengubah migrasi yang sudah diterapkan dilarang; perubahan skema selalu berupa migrasi baru.

## Nilai approval yang sah

Semua nilai ini **harus persis sama**, termasuk huruf besar dan spasi. Tidak ada pencocokan longgar.

| Variabel | Nilai literal | Dipakai oleh |
|---|---|---|
| `SCHEMA_MIGRATION_APPROVAL` | `SETUJUI SCHEMA MIGRASI` | `legacy-schema-preflight.mjs`, `bootstrap_initial_production.ts`, `reconcile_proker.ts` |
| `DATA_MIGRATION_APPROVAL` | `SETUJUI DATA MIGRASI` | `import.ts`, `import_membership_initial_production.ts`, `reconcile_proker.ts`, `bootstrap_initial_production.ts` |
| `PROGRAM_PERIOD_APPROVAL` | `SETUJUI PROGRAM KERJA 2025/2026` | `bootstrap_initial_production.ts` |
| `SETUJUI RESTORE STAGING` | `SETUJUI RESTORE STAGING` | `proker-promotion.mjs` |

Satu kekecualian yang mudah salah dibaca: `check-migration-mode.mjs` justru **menolak** bila `SCHEMA_MIGRATION_APPROVAL` diisi. Preflight deployment bersifat read-only dan tidak pernah menerapkan perubahan skema, jadi kehadiran approval di sana menandakan salah konteks.

## `SCHEMA_PLAN_HASH`

Beberapa skrip memerlukan hash rencana yang sudah direview, bukan sekadar approval:

```
1. Jalankan skrip dalam mode plan  → menghasilkan planHash
2. Review rencananya (manusia)
3. Set SCHEMA_PLAN_HASH = hash persis dari rencana yang direview itu
4. Baru jalankan apply
```

Plan hash berfungsi mengikat persetujuan ke **isi rencana tertentu**. Bila rencana berubah setelah direview, hash-nya berubah dan approval lama tidak berlaku lagi. Ini mencegah "setuju untuk rencana A, jalankan rencana B".

Bila hash tidak cocok, pesannya menyebut `Exact plan hash approval is missing or stale` — bukan "approval salah". Perbedaan itu penting: berarti rencananya berubah, bukan Anda lupa mengisi variabel.

## Alur legacy schema preflight

`npm run preflight:legacy-schema` adalah alur operator untuk database legacy yang aktif. Sifatnya **read-only kecuali** approval skema diberikan secara eksplisit.

```mermaid
flowchart TB
    plan["Mode plan<br/>(read-only)"] --> out["planHash + schemaFingerprint"]
    out --> review{"Ditinjau manusia?"}
    review -->|"tidak"| stop["Berhenti"]
    review -->|"ya"| approve["SCHEMA_PLAN_HASH<br/>SCHEMA_MIGRATION_APPROVAL=SETUJUI SCHEMA MIGRASI"]
    approve --> apply["Apply"]
    apply --> ready["Bukti readiness ditulis<br/>(status ready)"]
    approve -->|"hash basi"| blocked["Bukti readiness ditulis<br/>(status blocked)"]
```

Bukti readiness yang ditulis berisi `status`, `planHash`, `schemaFingerprint`, `schemaApproval`, dan `restoreEvidence`. `check-schema-readiness.mjs` kemudian menolak deployment bila `schemaApproval` bukan nilai literal yang benar — jadi approval tidak hanya dibutuhkan untuk menjalankan skrip, tetapi juga **tercatat sebagai bukti** yang diperiksa saat deploy.

`RESTORE_EVIDENCE_PATH` menunjuk bukti drill pemulihan. Readiness menolak `ready` bila bukti restore tidak sah atau kedaluwarsa. Inilah ikatan antara gerbang migrasi dan [drill backup](02-backup-restore.md).

## Skrip yang menulis data

| Skrip | Menulis | Approval wajib |
|---|---|---|
| `src/scripts/import.ts` | **Menghapus seluruh `ProgramKerja`** lalu memuat ulang dari Excel | `SCHEMA_MIGRATION_APPROVAL` (lewat bukti readiness) + `DATA_MIGRATION_APPROVAL` |
| `src/scripts/import_membership_initial_production.ts` | Membership awal | `DATA_MIGRATION_APPROVAL` |
| `src/scripts/reconcile_proker.ts` | Rekonsiliasi tanggal program kerja | `SCHEMA_MIGRATION_APPROVAL` + `DATA_MIGRATION_APPROVAL` |
| `src/scripts/bootstrap_initial_production.ts` | Bootstrap database produksi | Tiga approval sekaligus |
| `scripts/proker-promotion.mjs` | Promosi snapshot antar-database | `SETUJUI RESTORE STAGING` |
| `scripts/legacy-schema-preflight.mjs` | Perbaikan skema legacy | `SCHEMA_MIGRATION_APPROVAL` + plan hash |

**`import.ts` menghapus sebelum memuat.** Foto dan LPJ ikut ter-cascade. Jangan menjalankannya pada database yang berisi hasil rekonsiliasi — file Excel di repo adalah generasi lama, dan impor akan mengganti jadwal hasil rekonsiliasi serta menghapus tautan periode. Impor hanya untuk database kosong.

## Urutan yang benar untuk migrasi produksi

```powershell
# 1. Backup + drill pemulihan (WAJIB sebelum langkah berikutnya)
npm run verify:backup-file

# 2. Pastikan mode migrasi benar
npm run check:migration-mode

# 3. Periksa kesiapan skema terhadap migrasi
npm run check:schema-readiness

# 4. Terapkan migrasi
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma

# 5. Jalankan preflight container (akan mengulang 2-3 dan memeriksa status migrasi)
docker compose --env-file .env.production up preflight

# 6. Nyalakan sisanya
docker compose --env-file .env.production up -d
```

Langkah 5 bukan pengulangan yang sia-sia: `preflight` dijalankan di dalam container dengan environment yang sama seperti `api`, sehingga menangkap perbedaan konfigurasi yang tidak terlihat dari host.

## Jebakan

**Approval bukan pengaman, ia hanya gerbang.** Nilai literalnya tertulis di repo dan di dokumen ini; siapa pun dapat menyalinnya. Yang benar-benar melindungi adalah langkah review dan bukti drill — bukan frasa itu sendiri. Jangan memperlakukannya sebagai kontrol keamanan.

**Bukti readiness punya masa berlaku.** `expiresAt` ada di dalamnya. Deployment dijalankan berhari-hari setelah preflight akan ditolak dengan alasan bukti kedaluwarsa, bukan approval salah.

**`prisma migrate status` keluar non-nol bila ada migrasi tertunda.** Di `preflight` itu berarti container keluar dengan status gagal, dan `api` tidak akan pernah naik. Itu hasil yang benar.

**Rollback migrasi bukan operasi yang didukung.** Tidak ada `migrate down`. Pembatalan dilakukan dengan migrasi baru yang membalik perubahan, atau dengan restore dari backup.
