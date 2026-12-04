---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Indeks folder operasi
prasyarat: Tidak ada
---

# Operasi

Prosedur yang dijalankan pada sistem hidup. Semua dokumen di sini **berurutan dan berbahaya bila urutannya diubah** — berbeda dari panduan pengembangan yang salah urutan hanya membuat Anda mengulang.

## Aturan isi

- Setiap prosedur menyebutkan cara memverifikasi bahwa langkahnya berhasil, bukan hanya cara menjalankannya.
- Setiap prosedur yang mengubah data menyebutkan cara memulihkannya.
- Perintah yang memerlukan approval menyebutkan nilai approval yang diminta, karena gerbangnya menolak dengan pesan yang sama untuk semua alasan.
- Prosedur yang belum pernah dijalankan di lingkungan nyata ditandai eksplisit sebagai belum terverifikasi.

## Daftar

| # | Dokumen | Cakupan |
|---|---|---|
| 01 | [Deployment](01-deployment.md) | Rilis ke VPS, urutan start, pemindahan media, rollback |
| 02 | [Backup & restore](02-backup-restore.md) | Apa yang dibackup, drill pemulihan, prosedur restore produksi |
| 03 | [Migrasi & gerbang approval](03-migrasi-dan-gerbang-approval.md) | Nilai approval literal, plan hash, urutan yang benar |
| 04 | [Observability](04-observability.md) | Health vs readiness, log, request ID, bukti rilis |
| 05 | [Keamanan](05-keamanan.md) | Model ancaman, kontrol yang ada, dan yang tidak diklaim |

## Sudah tersedia di tempat lain

Prosedur berikut sudah ditulis dan **tidak** diduplikasi di folder ini:

| Dokumen | Isi |
|---|---|
| [`../production-deployment.md`](../production-deployment.md) | Runbook deployment produksi dengan perintah spesifik |
| [`../staging-bootstrap.md`](../staging-bootstrap.md) | Bootstrap staging |
| [`../initial-production-verification.md`](../initial-production-verification.md) | Verifikasi source initial-production |
| [`../legacy-schema-preflight.md`](../legacy-schema-preflight.md) | Preflight skema legacy |
| [`../runbook-kepengurusan-lintas-periode.md`](../runbook-kepengurusan-lintas-periode.md) | Pengelolaan kepengurusan lintas periode tanpa coding |
| [`../panduan-domain-dan-tunnel.md`](../panduan-domain-dan-tunnel.md) | Penyiapan domain dan tunnel |
| [`../optimization/06-panduan-cache-rule-cloudflare.md`](../optimization/06-panduan-cache-rule-cloudflare.md) | Aturan cache Cloudflare |

Dokumen di folder ini menjelaskan **mengapa** urutannya demikian dan apa yang gagal bila dilewati; runbook di atas memuat perintah detailnya. Bila terjadi tumpang tindih, dokumen yang lebih spesifik yang menang dan yang lain menautkannya.

## Dokumen terkait

- [`../architecture/02-container.md`](../architecture/02-container.md) — topologi yang dioperasikan
- [`../reference/06-konfigurasi.md`](../reference/06-konfigurasi.md) — variabel yang dibaca prosedur ini
- [`../guides/06-jebakan.md`](../guides/06-jebakan.md) — gejala yang sering disalahartikan
