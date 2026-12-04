---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Kode error mesin, status HTTP, envelope, dan pemetaan Prisma ke respons
prasyarat: 01-peta-api.md
---

# 07 — Kode error

Semua kesalahan keluar dalam satu bentuk. Klien harus bergantung pada `error.code` — nilai mesin yang stabil — bukan pada `error.message`, yang berubah saat teks diperbaiki.

## Envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "rejectionReason is required.",
    "fields": { "rejectionReason": ["Required"] }
  },
  "meta": { "requestId": "3f7c1a92-..." }
}
```

`fields` hanya muncul bila handler menyertakan detail per field.

## Kode yang sah

Daftar ini ditegakkan oleh `errorHandler`: kode di luar daftar diturunkan menjadi `INTERNAL_ERROR` (status ≥ 500) atau `VALIDATION_ERROR` (status < 500).

| Kode | Status lazim | Arti | Yang memicu |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | Input tidak lolos validasi | Bentuk body salah, field wajib kosong, nilai enum tidak dikenal, alasan penolakan kosong |
| `UNAUTHENTICATED` | 401 | Belum atau gagal terautentikasi | Cookie sesi tidak ada, kedaluwarsa, atau dicabut. **Satu-satunya sumber 401** |
| `FORBIDDEN` | 403 | Terautentikasi tetapi ditolak | Peran tidak diizinkan, di luar scope, bukan pemilik resource, wajib ganti password, `Origin` asing |
| `NOT_FOUND` | 404 | Resource tidak ada | ID tidak ditemukan, slug tidak dikenal |
| `CONFLICT` | 409 | Keadaan bertentangan | Periode tertutup, transisi status tidak sah, klaim gagal (dua penulis bersamaan), unique constraint |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | Jenis berkas ditolak | Magic bytes tidak cocok dengan jenis yang diharapkan |
| `RATE_LIMITED` | 429 | Terlalu banyak permintaan | Pembatas laju (`contactRateLimiter`, `loginRateLimiter`) |
| `INTERNAL_ERROR` | 500 | Kegagalan tak terduga | Exception tak tertangani, error Prisma yang tidak dipetakan |

## Membedakan 403

**403 punya lima penyebab berbeda dengan pesan yang mirip.** Urutan pemeriksaannya ada di [06 — Autentikasi & otorisasi](../architecture/06-autentikasi-otorisasi.md); ringkasnya:

| Pesan khas | Gerbang | Perbaikan |
|---|---|---|
| "Authentication is required" | Sesi (tapi ini 401) | Login |
| "Change your password before using CMS routes" | Status password | Ganti password |
| "You do not have permission for this operation" | Peran | Peran akun tidak diizinkan rute |
| "outside the active CMS scope" | Scope | Akun tidak berhak atas komisariat/periode/divisi itu |
| "Berita ini milik akun lain…" | Kepemilikan | Hanya penulis atau Admin Global |
| "not configured…" / guard mutasi | Guard mutasi | `Origin` atau `Content-Type` |

## Membedakan 409 dari 403

Ini pembedaan yang paling sering salah dibaca:

| Situasi | Status | Arti |
|---|---|---|
| Periode sudah ditutup | **409** | Akun berhak, tetapi keadaan periodenya menolak |
| Di luar scope akun | 403 | Akun memang tidak pernah berhak atas entitas itu |
| Dua admin menerbitkan bersamaan | **409** | Klaim bersyarat gagal (`count !== 1`) |
| Transisi status tidak sah | **409** | Mis. `DRAFT → PUBLISHED` langsung |
| Unique constraint Prisma (P2002) | **409** | Pelanggaran aturan "satu usulan aktif", dsb. |

Akun yang mendapat 409 pada satu periode mungkin berhak penuh pada periode lain. Jangan menyimpulkan masalah izin dari 409.

## Pemetaan error Prisma

`errorHandler` memetakan kode Prisma tertentu sebelum aturan umum berlaku:

| Prisma | Jadi | Catatan |
|---|---|---|
| `P2002` (unique) | 409 `CONFLICT` | Pesan menyebut nama field yang bentrok |
| `P2003` (foreign key) | 400 `VALIDATION_ERROR` | Rujukan tidak sah |
| `P2025` (record not found) | 404 `NOT_FOUND` | |
| Prisma lain yang diketahui | 400 `VALIDATION_ERROR` | |
| `PrismaClientValidationError` | 400 `VALIDATION_ERROR` | Bentuk query salah — biasanya bug kode, bukan input |
| `MulterError` `LIMIT_FILE_SIZE` | 400 `VALIDATION_ERROR` | Ukuran berkas melebihi batas |

`P2002` menjadi 409 adalah perilaku yang disengaja, bukan kebetulan: beberapa aturan domain ("satu usulan aktif per entitas") ditegakkan lewat kolom unik, sehingga pelanggarannya muncul sebagai konflik, bukan validasi. Lihat [05 — Model data](../architecture/05-model-data.md) aturan 3.

## `requestId`

Setiap respons membawa `meta.requestId`, dibuat oleh `requestContext`. Nilai ini berasal dari server, bukan dari header yang dikirim klien — memakai ID kiriman pemanggil sebagai request ID server akan memungkinkan pemalsuan jejak.

Saat melaporkan masalah, sertakan `requestId`. Ia satu-satunya cara menghubungkan laporan pengguna dengan baris log yang sesuai.

## Yang tidak boleh dilakukan klien

- **Jangan mencocokkan `message`.** Teksnya berbahasa Indonesia atau Inggris tergantung tempat, dan berubah saat diperbaiki.
- **Jangan menganggap 403 berarti sesi habis.** Sesi habis selalu 401.
- **Jangan mengulang permintaan 409 tanpa mengubah keadaan.** Konflik berarti keadaan harus berubah lebih dulu — periode dibuka, status diperbaiki, atau usulan lain diselesaikan.
- **Jangan menganggap 500 berarti input salah.** Status ≥ 500 berarti jalur kode gagal; pesannya sengaja diganti generik agar detail internal tidak bocor.
