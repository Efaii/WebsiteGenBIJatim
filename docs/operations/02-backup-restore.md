---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Backup database dan media, drill pemulihan, dan bukti yang harus dihasilkan
prasyarat: 01-deployment.md
---

# 02 — Backup & restore

Backup yang belum pernah dipulihkan bukan backup — ia hanya salinan yang membuat orang merasa aman. Repo ini memperlakukan drill pemulihan sebagai bagian dari backup itu sendiri, bukan langkah opsional.

## Tiga hal yang harus dibackup

| Objek | Isi | Kehilangan berarti |
|---|---|---|
| **Database** | Seluruh data domain — 36 model | Seluruh sistem kehilangan isi |
| **Media publik** | `api_public` — foto program, sampul berita, media beranda/profil | Semua gambar di situs 404 |
| **Media privat** | `api_private` — staging, Proposal/LPJ | Dokumen privat hilang; pratinjau CMS rusak |

Backup database saja **tidak cukup**. Media hidup di volume terpisah dan tidak dapat direkonstruksi dari database.

## Tiga perintah yang berbeda

Ini sering tertukar. Ketiganya bernama mirip tetapi membuktikan hal yang berbeda.

| Perintah | Butuh apa | Membuktikan |
|---|---|---|
| `npm run verify:backup-restore` | Dua ID bukti di env | Hanya bahwa **ID bukti cocok** dengan catatan. **Non-destruktif**, tidak menyentuh database |
| `npm run verify:backup-file` | Berkas dump + laporan purge | Drill **nyata**: memulihkan dump ke database sekali-pakai lalu membandingkan isi |
| `npm run verify:backup-file` dengan `--keep` | Idem | Sama, tetapi database target ditahan untuk diagnosis |

`verify:backup-restore` **tidak** memulihkan apa pun. Ia memeriksa keberadaan dan kecocokan ID bukti backup dengan bukti restore, lalu keluar. Jangan menganggapnya sebagai drill.

## Drill pemulihan yang sesungguhnya

`scripts/verify-backup-file-restore.mjs` menjalankan enam pemeriksaan berurutan. Memahami urutannya menjelaskan mengapa drill ini dipercaya:

```mermaid
flowchart TB
    s1["1. sha256 dump == hash di manifest backup"]
    s2["2. sha256 juga == backupSha256 di laporan purge"]
    s3["3. Sanitasi SQL<br/>buang CREATE DATABASE / USE milik sumber"]
    s4["4. Restore ke database sekali-pakai<br/>genbi_restore_ + 32 hex uuid"]
    s5["5. Daftar tabel == database sumber"]
    s6["6. Jumlah baris == sumber + penghapusan tercatat"]
    done_["7. Hapus database target<br/>hanya bila drill ini yang membuatnya"]

    s1 --> s2 --> s3 --> s4 --> s5 --> s6 --> done_
```

Yang membuat drill ini bernilai:

- **Hash diikat ke laporan purge.** Bukan hanya "berkasnya utuh", tetapi "berkas ini adalah berkas yang pembersihannya tercatat". Tanpa ikatan itu, drill bisa memulihkan dump yang berbeda dari yang diklaim.
- **Sanitasi SQL sebelum restore.** `sanitizeBackupSql` membuang `CREATE DATABASE` dan `USE` milik database sumber serta menolak DDL berbahaya — sehingga drill tidak dapat menimpa database sumber secara tidak sengaja.
- **Nama database target sekali-pakai** bergaya `genbi_restore_<32 hex uuid>`, dibuat baru setiap percobaan. Target tidak boleh sudah ada.
- **Pembandingnya bukan angka hafalan.** Jumlah baris yang diharapkan dihitung dari (kondisi sumber sekarang + penghapusan yang tercatat). Selisih di luar catatan itu dilaporkan sebagai kegagalan.

### Menjalankan

```powershell
# memakai berkas terbaru di backups/
npm run verify:backup-file

# atau menunjuk berkas tertentu
node scripts/verify-backup-file-restore.mjs `
  --dump backups/genbi_jatim_initial_production-<tag>.sql `
  --purge-report backups/purge-report-<tag>.json

# tahan database target untuk diagnosis (default: dihapus)
node scripts/verify-backup-file-restore.mjs --keep
```

Database target selalu dihapus lagi, **dan hanya bila drill yang membuatnya**. Kebijakan itu disengaja: drill tidak boleh menghapus database yang tidak ia buat.

## Isi `backups/`

Direktori ini gitignored tetapi **ada di disk** dan berisi data pribadi. Perlakuan yang berlaku:

- Berisi dump database, manifest, laporan purge, dan `BACKUP-MANIFEST.txt`.
- Salinan off-host dilakukan pemilik melalui manifest tersebut.
- Inventaris ulang: `node scripts/backup-inventory.mjs`.
- **Jangan commit, jangan unggah, jangan bagikan.**

## Cadence yang masuk akal

Repo tidak menetapkan jadwal otomatis; tidak ada cron atau job backup terjadwal di dalam repo. Yang ditetapkan adalah **syarat penerimaan rilis**:

| Sebelum | Wajib ada |
|---|---|
| Migrasi yang mengubah skema di produksi | Backup database terbaru **dan** drill pemulihan yang lulus |
| Rilis yang menyentuh media | Backup kedua volume media |
| Perubahan yang menghapus data | Backup + laporan apa yang dihapus + cara memulihkannya |

Gerbang rilis di `docker-compose.yml` (`preflight`) memeriksa `RESTORE_EVIDENCE_PATH` — jalur bukti drill. Tanpa bukti yang sah, preflight menolak dan API tidak pernah start.

## Memulihkan ke produksi

Urutan yang benar, dan mengapa:

1. **Hentikan API lebih dulu.** `docker compose stop api web`. Memulihkan database di bawah aplikasi yang sedang menulis menghasilkan keadaan campuran yang tidak dapat diprediksi.
2. **Ambil backup keadaan sekarang**, meskipun keadaannya rusak. Tanpa itu, pemulihan yang salah menghapus satu-satunya salinan.
3. **Restore database** dari dump yang sudah lulus drill.
4. **Kembalikan media** ke volume `api_public` dan `api_private`, lalu selaraskan kepemilikan:
   ```sh
   docker run --rm -v genbi-jatim_api_public:/data alpine chown -R 1000:1000 /data
   ```
5. **Jalankan `preflight`**, jangan `api` langsung. Bila skema tidak cocok dengan kode, lebih baik diketahui sebelum API melayani permintaan.
6. **Nyalakan dan verifikasi** dengan `GET /ready`, bukan `/health`.
7. **Catat bukti**: hash dump, waktu, dan hasil drill. Bukti inilah yang diperiksa gerbang rilis berikutnya.

## Jebakan

**Restore tanpa media menghasilkan situs setengah rusak.** Database merujuk path berkas yang tidak ada. Halamannya tampil, gambarnya kosong, dan `/ready` bisa tetap 200 bila root penyimpanannya dapat ditulis — pemeriksaan readiness tidak memverifikasi bahwa setiap berkas yang dirujuk benar-benar ada.

**Rollback aplikasi tidak membatalkan migrasi.** Repo ini *forward-only*: tidak ada `migrate down`. Mengembalikan kode ke versi sebelumnya di atas skema yang sudah dimigrasi dapat menghasilkan galat yang lebih buruk daripada mempertahankan versi baru. Bila migrasi merusak, pemulihan yang benar adalah restore dari backup — bukan rollback kode.

**Drill yang memakai database sumber sebagai target tidak membuktikan apa pun.** Karena itu target dipaksa sekali-pakai dan sanitizer membuang pernyataan yang dapat menimpa sumber.
