---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Alur bisnis inti — siklus publikasi, revisi, impor awardee, penutupan periode, dan pengiriman kredensial
prasyarat: 05-model-data.md, 06-autentikasi-otorisasi.md
---

# 07 — Alur bisnis inti

Lima alur yang membentuk sebagian besar pekerjaan sistem. Dokumen ini menjelaskan **aturan bisnisnya** dan titik mana yang tidak boleh disederhanakan. Urutan pemanggilan teknisnya ada di [04 — Alur runtime](04-alur-runtime.md).

## 1. Siklus publikasi

Berlaku untuk Program Kerja, Berita, dan Awardee, dengan mesin status yang sama tetapi aturan peran yang berbeda.

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SUBMITTED : pengajuan
    SUBMITTED --> APPROVED : admin global
    SUBMITTED --> REJECTED : admin global + alasan wajib
    REJECTED --> DRAFT : diperbaiki
    APPROVED --> PUBLISHED : admin global
    PUBLISHED --> ARCHIVED : admin global
    ARCHIVED --> [*]
```

| Aturan | Berlaku untuk |
|---|---|
| Non-admin hanya boleh memindahkan status ke `SUBMITTED` | Program Kerja, Berita |
| Penolakan **wajib** menyertakan alasan; tanpa alasan → 400 validasi, bukan konflik | Semua |
| Persetujuan, penerbitan, pengarsipan milik admin global | Semua |
| Hanya `APPROVED` dan `PUBLISHED` yang pernah tampil publik | Semua |

**Program Kerja hasil rekonsiliasi tidak punya jalur transisi.** Baris lama sudah `PUBLISHED` sejak awal dan tidak melewati alur ini. Kode yang mencoba mentransisikannya akan ditolak.

**Berita punya satu transisi tambahan:** `PUBLISHED → DRAFT`. Ini memungkinkan admin global menarik berita kembali ke draf tanpa mengarsipkannya. Program Kerja tidak punya transisi ini.

### Status publikasi bukan status pelaksanaan

| | Status publikasi | Status pelaksanaan |
|---|---|---|
| Enum | `PublicationStatus` | `ExecutionStatus` |
| Nilai | `DRAFT`, `SUBMITTED`, `APPROVED`, `PUBLISHED`, `REJECTED`, `ARCHIVED` | `PLANNED`, `ONGOING`, `COMPLETED`, `CANCELLED` |
| Menjawab | Apakah konten ini terlihat? | Apakah kegiatannya sudah berjalan? |
| Transisi | `PLANNED → ONGOING → COMPLETED`, atau `CANCELLED` dari keduanya |

Keduanya **tidak saling memengaruhi**. Program kerja yang `COMPLETED` bisa masih `DRAFT`, dan itu keadaan yang sah. Menyatukan keduanya adalah kesalahan pemodelan yang akan merusak laporan kegiatan.

## 2. Revisi: mengubah tanpa menyentuh baris terbit

Program Kerja dan Berita sama-sama punya model revisi. Alasannya sama: selama penyuntingan dan peninjauan berlangsung, **halaman publik tetap menampilkan versi lama**.

```mermaid
stateDiagram-v2
    [*] --> DRAFT_REV
    DRAFT_REV --> SUBMITTED_REV : pengajuan revisi
    SUBMITTED_REV --> APPROVED_REV : disetujui
    SUBMITTED_REV --> REJECTED_REV : ditolak
    REJECTED_REV --> SUBMITTED_REV : diperbaiki lalu diajukan ulang
    APPROVED_REV --> PROMOTED : dipromosikan ke baris induk
    PROMOTED --> [*]
```

Status revisi memakai kosakata `DRAFT` / `SUBMITTED` / `APPROVED` / `REJECTED` — **bukan** `PublicationStatus`. Tiga himpunan status di `domain/program-revision.ts` menentukan apa yang boleh terjadi:

| Himpunan | Isi | Artinya |
|---|---|---|
| Aktif (menahan revisi baru) | `DRAFT`, `SUBMITTED`, **`APPROVED`** | Hanya satu revisi aktif per program |
| Dapat disunting | `DRAFT`, `REJECTED` | Pengaju boleh memperbaiki |
| Dapat diajukan | `DRAFT`, `REJECTED` | Boleh diajukan ke admin global |

Aturan yang mengikat:

- **`APPROVED` masih dihitung aktif.** Revisi yang sudah disetujui tetapi belum dipromosikan menahan pembuatan revisi kedua — kalau tidak, dua versi berbeda akan dipromosikan ke satu baris terbit.
- **`REJECTED` sengaja tidak aktif.** Pengaju memperbaiki lalu mengajukan ulang **pada baris revisi yang sama**; histori penolakan terbaca dari `rejectionReason` dan audit event, bukan dari baris kedua.
- **Kepemilikan tidak pernah ditebak.** Program warisan hasil rekonsiliasi dengan `authorAccountId` null tidak otomatis menjadi milik siapa pun.
- **Promosi ke baris induk adalah langkah terpisah**, bukan efek samping penyimpanan. `promoteProgramRevision` menyalin isi revisi ke `ProgramKerja` dan memindahkan media staging menjadi publik.
- **Penerbitan dan promosi revisi memakai primitif media yang sama**, sehingga galeri `foto1..foto6` selalu berisi kunci publik setelah promosi.
- **Penolakan revisi menyebut kode status secara eksplisit:** 400 untuk bentuk/alasan, 403 untuk wewenang, 409 untuk keadaan/klaim.

## 3. Impor awardee (membership)

Alur paling rumit di sistem, karena menyentuh tiga hal sekaligus: pencocokan baris, pemetaan divisi, dan approval.

```mermaid
flowchart TB
    up["Operator mengunggah Excel"] --> preview["Pratinjau dibuat<br/>(sourceFileHash, expiresAt)"]
    preview --> classify["Setiap baris diklasifikasi"]
    classify --> k1["NEW"]
    classify --> k2["UPDATED"]
    classify --> k3["UNCHANGED"]
    classify --> k4["INVALID"]
    classify --> k5["AMBIGUOUS_MATCH"]
    classify --> k6["DUPLICATE_IN_FILE"]
    preview --> mapping["Pemetaan Divisi eksplisit<br/>(MembershipImportMapping)"]
    mapping --> commit["commit"]
    commit --> submit["submit"]
    submit --> approve{"admin global"}
    approve -->|"setuju"| applied["Perubahan diterapkan"]
    approve -->|"tolak"| rejected["Ditolak"]
    applied --> promosi["Pemetaan dipromosikan<br/>jadi alias reusable"]
```

Enam klasifikasi baris, dan artinya bagi operator:

| Klasifikasi | Arti | Tindakan |
|---|---|---|
| `NEW` | Baris baru, belum ada padanannya | Akan dibuat |
| `UPDATED` | Cocok dengan membership yang ada, isinya berbeda | Akan diperbarui lewat usulan |
| `UNCHANGED` | Cocok dan isinya sama | Dilewati |
| `INVALID` | Data tidak lolos validasi | Tidak diproses |
| `AMBIGUOUS_MATCH` | Cocok ke lebih dari satu membership | Butuh keputusan manusia |
| `DUPLICATE_IN_FILE` | Muncul lebih dari sekali di file yang sama | Tidak diproses |

Tiga aturan yang tidak boleh disederhanakan:

1. **Pemetaan divisi hidup di dalam scope pratinjau.** `MembershipImportMapping` terikat pada satu `previewId`, bukan tabel alias global. Pilihan operator tersimpan bersama batch-nya, sehingga validasi dan simpan-draft selesai tanpa ronde persetujuan alias terselubung.
2. **Promosi ke alias hanya terjadi saat batch disetujui.** Pemetaan dari batch draft atau yang ditolak **tidak pernah** menjadi alias tepercaya. Alias adalah hasil keputusan, bukan efek samping unggahan.
3. **Deteksi usang memakai `contentVersion`, bukan `updatedAt`.** Lihat [05 — Model data](05-model-data.md) aturan 4. Memakai `updatedAt` akan menandai batch sehat sebagai usang.

Pratinjau punya `expiresAt`. Pratinjau yang kedaluwarsa tidak dapat di-commit.

## 4. Penutupan periode

Periode yang selesai ditutup, dan setelah ditutup **hanya admin global yang dapat mengoreksi, dengan alasan tercatat**.

```mermaid
flowchart LR
    open["Periode OPEN"] --> inv["Inventaris pekerjaan<br/>yang belum selesai"]
    inv --> check{"Ada pengajuan akun<br/>pending?"}
    check -->|"ya"| blocked["Penutupan ditolak"]
    check -->|"tidak"| close["Periode CLOSED<br/>(closedAt, closedBy, alasan)"]
    close --> effect["Operator hanya bisa membaca histori"]
    close --> exempt["Berita TETAP bisa ditulis"]
    close --> correction["Admin global: koreksi<br/>dengan alasan tercatat"]
```

| Aturan | Konsekuensi |
|---|---|
| Pengajuan akun pending memblokir penutupan | Harus diselesaikan atau dibatalkan lebih dulu |
| Setelah ditutup, operator hanya membaca | Penulisan ke periode tertutup → **409**, bukan 403 |
| Berita **tidak** ikut terkunci | Menutup periode tidak menghentikan publikasi berita |
| Admin global tetap dapat mengoreksi | Lewat `admin-correction` dengan alasan wajib |

Pembeda 409 versus 403 penting saat mendiagnosis: **409 berarti periodenya tertutup**, bukan akunnya tidak berhak. Akun yang sama mungkin berhak penuh pada periode lain.

Koreksi periode tertutup adalah alur tersendiri (`cms-admin-corrections`), bukan pengecualian di dalam alur review biasa. Ia punya route, guard, dan service sendiri — dan hanya terbuka untuk admin global.

## 5. Pengiriman kredensial

Akun operator dibuatkan, tidak dibuat sendiri. Kredensial awalnya harus sampai ke pemegangnya tanpa melalui email.

```mermaid
sequenceDiagram
    autonumber
    participant A as Admin global
    participant API as api
    participant D as MySQL
    participant Op as Operator

    A->>API: buat/reset akun
    API->>D: CredentialDelivery<br/>(payload terenkripsi, passwordVersion, expiresAt)
    API-->>A: tautan sekali pakai
    A->>Op: kirim tautan lewat kanal luar
    Op->>API: buka tautan
    API->>D: klaim (status AVAILABLE → DISCLOSING)
    API-->>Op: password ditampilkan sekali<br/>(disclosureExpiresAt)
    Op->>API: selesai
    API->>D: status COMPLETED
```

| Aspek | Nilai |
|---|---|
| Enkripsi | Payload terenkripsi dengan kunci dari `CREDENTIAL_DELIVERY_KEY` (32 byte base64), versi disimpan di `keyVersion` |
| Masa berlaku tautan | `CREDENTIAL_DELIVERY_TTL_SECONDS` (300–604800) |
| Jendela tampil | `CREDENTIAL_DISCLOSURE_TTL_SECONDS` (30–900) |
| Pengikatan generasi | `passwordVersion` — reset berikutnya membuat kredensial lama tidak dapat diklaim |
| Status | `AVAILABLE → DISCLOSING → COMPLETED`, dengan `EXPIRED` dan `REVOKED` sebagai jalan keluar |

**API fail closed saat boot** di staging/produksi bila konfigurasi ini kosong atau rusak. Itu disengaja: tanpa kunci yang sah, akun operator tidak boleh dibuat sama sekali.

Kredensial yang sudah ditampilkan tidak dapat ditampilkan lagi. Bila operator kehilangan tautannya, admin global harus membuat pengiriman baru — bukan membuka kembali yang lama.

## 6. Kalender program kerja

Alur ini kecil tetapi punya aturan yang mudah dilanggar.

Sumber data program kerja mengandung teks jadwal bebas: `"Setiap hari Senin"`, `"28-30 Januari 2026"`, `"Sabtu, 9 Mei 2026"`. Aturannya:

| Keadaan | Disimpan sebagai | Dipakai untuk kronologi? |
|---|---|---|
| Tanggal tunggal valid | `tanggalProker` | Ya |
| Rentang atau rangkaian sesi | `startDate` + `endDate`; **tanggal selesai** jadi tanggal kalender | Ya |
| Berkala, kondisional, atau relatif | `dateLabel` saja | **Tidak** |

Tanggal selesai dipakai sebagai penanda kronologis untuk rentang, bukan tanggal mulai. Jadwal berkala sengaja tidak diberi tanggal rekaan dan tidak masuk umpan Kegiatan Terakhir — mengisinya dengan tanggal sentinel akan menampilkan kegiatan yang tidak pernah terjadi pada tanggal tersebut.

Rincian keputusannya ada di [`../adr/0008-umpan-kegiatan-terakhir-hanya-tanggal-kalender.md`](../adr/0008-umpan-kegiatan-terakhir-hanya-tanggal-kalender.md) dan [`../adr/0009-rentang-pelaksanaan-memakai-tanggal-selesai.md`](../adr/0009-rentang-pelaksanaan-memakai-tanggal-selesai.md).

## Pola yang berulang

Tiga pola muncul di hampir semua alur di atas. Mengenalinya membuat kode lebih mudah dibaca:

1. **Klaim bersyarat, bukan baca-lalu-tulis.** Perubahan status memakai `updateMany` dengan syarat status asal, lalu memeriksa `count === 1`. Ini yang membuat operasi bersamaan aman tanpa lock eksplisit.
2. **Kunci unik sebagai penegak aturan.** "Satu usulan aktif per entitas" ditegakkan lewat kolom unik yang dilepas saat selesai, bukan lewat pemeriksaan awal.
3. **Staging lalu promosi.** Media dan revisi masuk ke keadaan staging/perubahan yang belum berlaku, lalu dipromosikan sebagai langkah terpisah. Baris yang sudah terbit tidak pernah diubah diam-diam.

Kontrak endpoint yang menjalankan alur-alur ini ada di `reference/` (tahap 3).
