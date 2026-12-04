---
status: beku
terakhir-diverifikasi: 2026-12-04
lingkup: Indeks artefak historis yang sengaja tidak diperbarui
prasyarat: Tidak ada
---

# Arsip

Berkas di folder ini **tidak diperbarui**. Mereka disimpan karena masih punya nilai sebagai jejak audit — bukti apa yang dijalankan, kapan, dengan angka apa — bukan sebagai panduan yang boleh diikuti apa adanya.

## Aturan membaca arsip

1. **Jangan mengikuti perintah di sini sebagai instruksi terkini.** Path, nama skrip, dan nama environment variable berubah sejak dokumen ini ditulis.
2. **Jangan memperbarui berkas di sini.** Bila isinya masih relevan, tulis dokumen baru di folder yang sesuai dan tautkan satu arah ke arsip ini.
3. **Angka di dalamnya adalah angka pada tanggalnya.** Untuk angka acuan yang masih berlaku, pakai [`../optimization/`](../optimization/).

## Isi

| Berkas | Tanggal | Isi |
|---|---|---|
| [`riset-harga-website-genbi-jatim.md`](riset-harga-website-genbi-jatim.md) | 13 Okt 2026 | Riset harga pasar dan estimasi valuasi website. Bukan dokumen teknis |
| [`proker-reconciliation-plan-2026-09-29.md`](proker-reconciliation-plan-2026-09-29.md) | 29 Sep 2026 | Rencana rekonsiliasi Program Kerja periode 2025/2026 |
| [`proker-reconciliation-2026-09-29.md`](proker-reconciliation-2026-09-29.md) | 29 Sep 2026 | Laporan rekonsiliasi (rencana, sebelum diterapkan) |
| [`proker-reconciliation-2026-09-29.json`](proker-reconciliation-2026-09-29.json) | 29 Sep 2026 | Data pendukungnya |
| [`proker-reconciliation-dev-2026-09-29.md`](proker-reconciliation-dev-2026-09-29.md) | 29 Sep 2026 | Laporan rekonsiliasi as-executed di database pengembangan |
| [`proker-reconciliation-dev-2026-09-29.json`](proker-reconciliation-dev-2026-09-29.json) | 29 Sep 2026 | Data pendukungnya |
| [`proker-issue20-dry-run.md`](proker-issue20-dry-run.md) | 2026 | Dry-run promosi Program Kerja untuk issue #20 |
| [`proker-issue20-dry-run.json`](proker-issue20-dry-run.json) | 2026 | Data pendukungnya |
| [`proker-issue20-post-migration-dry-run.md`](proker-issue20-post-migration-dry-run.md) | 2026 | Dry-run pasca-migrasi untuk issue #20 |
| [`proker-issue20-post-migration-dry-run.json`](proker-issue20-post-migration-dry-run.json) | 2026 | Data pendukungnya |
| [`legacy-schema-plan-2026-09-29.json`](legacy-schema-plan-2026-09-29.json) | 29 Sep 2026 | Rencana migrasi skema legacy beserta plan hash yang dipakai gerbang approval |
| [`legacy-schema-plan-issue20.json`](legacy-schema-plan-issue20.json) | 2026 | Rencana migrasi skema untuk issue #20 |

## Yang sengaja TIDAK dipindahkan

Beberapa berkas di `docs/` terlihat seperti laporan sekali-pakai tetapi tetap aktif, karena masih dirujuk dokumen lain atau ditulis ulang oleh skrip:

| Berkas | Alasan tetap di `docs/` |
|---|---|
| [`../deployment-readiness-report.md`](../deployment-readiness-report.md) | Masih dirujuk [`../optimization/`](../optimization/) sebagai sumber topologi ingress |
| [`../initial-production-verification.md`](../initial-production-verification.md) | Prosedur yang dirujuk `scripts/verify-initial-production.mjs` |
| [`../legacy-schema-preflight.md`](../legacy-schema-preflight.md) | Prosedur preflight skema yang masih dijalankan operator |
| [`../staging-bootstrap.md`](../staging-bootstrap.md) | Prosedur bootstrap staging yang berlaku |
| [`../production-deployment.md`](../production-deployment.md) | Runbook deployment yang berlaku |
| [`../proker-reconciliation-dry-run.md`](../proker-reconciliation-dry-run.md) | Ditulis ulang setiap kali `src/scripts/reconcile_proker.ts` dijalankan; path-nya di-hardcode di skrip |
| [`../optimization/`](../optimization/) | Skrip audit di dalamnya masih dieksekusi: `package.json` menjalankan `smoke:runtime` ke `optimization/phase0-runtime-smoke.mjs`, dan beberapa dokumen audit menaut helper lainnya |

## Catatan pemindahan

Berkas di arsip ini dipindahkan dari `docs/` pada 4 Desember 2026 **tanpa perubahan isi**. Rujukan yang menunjuk ke lokasi lamanya tidak semuanya diperbarui, karena sebagian berada di dalam dokumen historis yang juga tidak diperbarui. Bila menemukan tautan mati ke salah satu berkas di atas, kemungkinan besar itu tautan lama — berkasnya ada di sini.
