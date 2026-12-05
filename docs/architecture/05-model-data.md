---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Skema data kanonik — 36 model, 22 enum, pengelompokan domain, dan aturan integritasnya
prasyarat: 01-konteks-sistem.md, 02-container.md
---

# 05 — Model data

Sumber kebenaran bentuk data adalah `apps/api/prisma/schema.prisma` (1122 baris, 36 model, 22 enum). Dokumen ini menjelaskan **mengapa** model itu berbentuk demikian dan **aturan mana yang tidak boleh dilanggar**. Daftar field lengkap tidak diduplikasi di sini — baca skemanya, yang selalu lebih baru.

Skema diubah di `prisma/schema.prisma`, lalu migrasi dibuat dengan `prisma migrate dev`. Produksi memakai `migrate deploy`, bukan `db push` — lihat [`../../AGENTS.md`](../../AGENTS.md) bagian *Migration mode*.

## Peta model

Dua diagram, bukan satu. ERD tunggal untuk 36 model menjadi sangat lebar dan sulit dibaca; memecahnya per sumbu — organisasi di satu sisi, akses di sisi lain — membuat relasinya tetap terbaca.

### Sumbu organisasi: komisariat → periode → divisi

```mermaid
erDiagram
    Commissariat ||--o{ Period : "punya"
    Commissariat ||--o{ Division : "punya"
    Period ||--o{ Division : "membingkai"
    Period ||--o{ Membership : "membingkai"
    Period ||--o{ ProgramKerja : "membingkai"
    Division ||--o{ Membership : "menaungi"
    Division ||--o{ ProgramKerja : "memiliki"

    Membership ||--o{ MembershipChange : "usulan"
    Membership ||--o{ MembershipImportRow : "dicocokkan"

    ProgramKerja ||--o{ ProgramKerjaRevision : "revisi"
    ProgramKerja ||--o{ ProgramMediaAsset : "galeri"
    ProgramKerja ||--o{ ProgramArtifact : "proposal LPJ"
    ProgramKerja ||--o{ ProgramKerjaPhoto : "foto legacy"

    News ||--o{ NewsRevision : "revisi"
    News ||--o{ NewsCoverAsset : "sampul galeri"
    News ||--o{ NewsSlugAlias : "slug lama"
```

### Sumbu akses: user → akun → penugasan

```mermaid
erDiagram
    User ||--o| CmsAccount : "kredensial"
    CmsAccount ||--o{ CmsAssignment : "penugasan"
    CmsAccount ||--o{ CmsSession : "sesi"
    CmsAccount ||--o{ AuditEvent : "jejak"
    CmsAccount ||--o{ CredentialDelivery : "terima dan kirim"
    CmsAccount ||--o{ AccountRequest : "ajukan"
    CmsAccount ||--o{ AccountOperation : "operasi akun"

    Commissariat ||--o{ CmsAssignment : "diikat ke"
    Period ||--o{ CmsAssignment : "diikat ke"
    Division ||--o{ CmsAssignment : "diikat ke"
    CmsSession ||--o| CredentialDelivery : "klaim"
```

Relasi `CmsAssignment` ke ketiga master organisasi itulah wujud fisik "scope": satu baris = satu kombinasi komisariat-periode-divisi yang dipegang sebuah akun. `Commissariat`, `Period`, dan `Division` muncul di kedua diagram karena keduanya bermuara pada entitas yang sama.

Tujuh kelompok model, masing-masing dengan alasan keberadaannya:

| Kelompok | Model | Mengapa terpisah |
|---|---|---|
| **Identitas & akses** | `User`, `CmsAccount`, `CmsAssignment`, `CmsSession`, `AuditEvent`, `AccountOperation`, `CredentialDelivery`, `AccountRequest` | Kredensial (`User`) dipisah dari peran CMS (`CmsAccount`) supaya satu orang dapat memegang beberapa penugasan, dan supaya penghapusan akun dapat memutus semuanya lewat satu cascade |
| **Master organisasi** | `Commissariat`, `Period`, `Division` | Ketiganya membentuk scope. `Division` milik **komisariat-periode**, bukan milik komisariat |
| **Keanggotaan** | `Membership`, `MembershipChange`, `MembershipImport{Alias,Mapping,Preview,Row}` | `Membership` adalah keadaan terbit; `MembershipChange` adalah usulan yang menunggu persetujuan |
| **Program kerja** | `ProgramKerja`, `ProgramKerjaRevision`, `ProgramMediaAsset`, `ProgramArtifact`, `ProgramKerjaPhoto` | Empat model turunan menampung bentuk data yang berbeda: revisi, galeri terkelola, dokumen privat, dan foto warisan |
| **Berita** | `News`, `NewsRevision`, `NewsCoverAsset`, `NewsSlugAlias` | Revisi dan sampul dipisah agar alur review tidak menyentuh baris terbit |
| **Konten situs** | `HomeHero`, `HomeAbout`, `HomePilarCard`, `HomeStoryMilestone`, `HomeMediaAsset`, `ProfileContent`, `ProfileMediaAsset` | Konten beranda dan profil dikelola per periode, tetapi disimpan terpisah dari entitas organisasi |
| **Lain-lain** | `Testimonial`, `Faq`, `ContactMessage` | Tidak terikat scope. Catatan: tabelnya bernama `contact_messages` (bukan `contact_message`) — diperiksa langsung di database produksi, 6 Des 2026 |

## Aturan integritas yang tidak boleh dilanggar

### 1. Divisi adalah milik komisariat-periode

```prisma
@@unique([commissariatId, periodId, name])
@@unique([commissariatId, periodId, nameKey])
```

Nama divisi **tidak boleh dinormalisasi secara global**. "Media" di ITS dan "Media" di UNAIR adalah dua baris berbeda, dan keduanya sah. `nameKey` adalah kunci normalisasi (trim, lowercase, spasi dirapatkan) untuk menolak duplikat di dalam satu komisariat-periode yang sama — bukan untuk menyamakan antar-komisariat.

`nameKey` boleh `null` hanya untuk baris warisan yang belum di-backfill. Jangan menambahkan divisi baru dengan `nameKey` kosong.

### 2. Satu akun hanya punya satu penugasan aktif

```prisma
activeAccountKey String? @unique
activeScopeKey   String? @unique
```

Kedua kolom adalah kunci unik yang diisi hanya selama penugasan aktif, dan dikosongkan saat dinonaktifkan. Ini menegakkan dua hal sekaligus tanpa perlu transaksi pembacaan: satu akun tidak dapat memegang dua penugasan aktif, dan satu scope tidak dapat dipegang dua akun aktif.

Konsekuensinya penting untuk kode: `assertScopeAccess` memakai `assignments[0]`. Kode yang mengasumsikan lebih dari satu penugasan aktif akan salah.

### 3. Satu usulan aktif per entitas

Pola yang sama dipakai berulang:

| Model | Kolom kunci | Arti |
|---|---|---|
| `MembershipChange` | `activeMembershipKey`, `requestKey` | Satu usulan berjalan per membership |
| `AccountRequest` | `activeRequestKey`, `requestKey` | Satu pengajuan berjalan per scope |

Kuncinya diisi selama usulan berjalan dan **dilepas saat selesai atau dibatalkan**. Karena itu pembuatan usulan baru tidak perlu memeriksa dulu lalu menulis — pelanggaran aturan muncul sebagai pelanggaran unique constraint, bukan sebagai balapan baca-tulis.

### 4. Baseline, bukan timestamp, untuk mendeteksi usang

`Membership` punya `contentVersion` yang naik setiap kali isi terbit berubah. `MembershipChange.baselineContentVersion` dan `MembershipImportRow.baselineContentVersion` menyimpan nilai itu saat usulan/pratinjau dibuat.

**Jangan memakai `updatedAt` untuk mendeteksi data usang.** `updatedAt` naik pada setiap simpan draf, sehingga batch yang sehat akan ditandai usang. Komentar di skema menyatakan aturan ini eksplisit; baris warisan yang baseline-nya `null` diperlakukan sebagai usang.

### 5. Draf tidak pernah mengubah baris terbit

`MembershipChange` menyimpan seluruh isi usulan (nama, jabatan, prodi, divisi) sebagai kolom sendiri, bukan menunjuk ke delta. Baris `Membership` hanya berubah saat usulan **disetujui**. Konsekuensinya halaman publik tetap menampilkan versi lama selama penyuntingan dan peninjauan berlangsung — dan itu memang tujuannya.

### 6. `@@map` wajib konsisten

Skema memakai `@@map` untuk sebagian besar tabel (`program_kerja`, `news`, `account_request`, `membership_change`, …). Model yang lupa `@@map` akan dicari Prisma pada nama model yang di-lowercase, dan **setiap kueri ke model itu gagal** pada database yang dibangun lewat migration.

Kasus ini sudah pernah terjadi pada `MembershipImportMapping` dan komentar panjangnya masih ada di skema. Saat menambah model baru, tentukan `@@map` sejak awal.

### 7. `onDelete: Restrict` adalah pilihan sadar

Hampir seluruh relasi ke `Commissariat`, `Period`, dan `Division` memakai `onDelete: Restrict`. Artinya menghapus komisariat atau periode yang masih punya data turunan akan **gagal**, bukan menghapus berantai. Ini disengaja: histori organisasi tidak boleh hilang karena satu perintah hapus.

Pengecualiannya `Cascade` untuk data yang memang milik induknya secara mutlak (`CmsSession` milik akun, baris impor milik pratinjau).

## Enum sebagai kosakata

22 enum di skema bukan sekadar validasi — masing-masing adalah kosakata yang dipakai bersama oleh domain, API, dan UI.

| Enum | Nilai | Catatan |
|---|---|---|
| `CmsRole` | `ADMIN_GLOBAL`, `SEKRETARIS_UMUM`, `SEKRETARIS_DIVISI` | Tiga peran; tidak ada peran lain |
| `PublicationStatus` | `DRAFT`, `SUBMITTED`, `APPROVED`, `PUBLISHED`, `REJECTED`, `ARCHIVED` | Mesin status publikasi; dipakai bersama beberapa entitas |
| `ExecutionStatus` | `PLANNED`, `ONGOING`, `COMPLETED`, `CANCELLED` | Terpisah total dari status publikasi |
| `MembershipStatus` | `ACTIVE`, `INACTIVE` | **Tidak ada `ALUMNI`** — histori periode lama tetap disimpan sebagai `INACTIVE` |
| `PeriodLifecycleStatus` | `OPEN`, `CLOSED` (lihat skema) | Gerbang koreksi periode tertutup |
| `ImportPreviewStatus` | `PREVIEW_READY`, `COMMITTED`, `SUBMITTED`, `APPROVED`, `REJECTED`, `STALE`, `EXPIRED`, `FAILED` | Siklus pratinjau impor |
| `ImportRowClassification` | `NEW`, `UPDATED`, `UNCHANGED`, `INVALID`, `AMBIGUOUS_MATCH`, `DUPLICATE_IN_FILE` | Hasil pencocokan per baris |
| `MembershipChangeKind` | `CREATE`, `UPDATE` | — |
| `MembershipChangeSource` | `MANUAL`, `IMPORT`, `ADMIN_CORRECTION` | Membedakan jalur masuknya perubahan |
| `MembershipChangeStatus` | `DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `CANCELLED` | Mesin status usulan, **berbeda** dari `PublicationStatus` |
| `NewsCategory` | `KEGIATAN`, `WEBINAR`, `SOSIAL`, `EDUKASI`, `PELATIHAN` | — |
| `NewsAssetStatus` | `STAGED`, `PUBLIC`, `SUPERSEDED` | Tiga keadaan aset media berita |
| `NewsAssetRole` | `COVER`, `GALLERY` | — |
| `CredentialDeliveryPurpose`, `CredentialDeliveryStatus` | lihat skema | Siklus pengiriman kredensial |
| `AccountRequestKind`, `AccountRequestStatus` | lihat skema | Pengajuan akun baru vs reset kredensial |
| `MediaKind`, `ProgramMediaStatus`, `ProgramArtifactStatus`, `ProfileMediaStatus` | lihat skema | Status aset media per domain |

**Perhatikan:** ada tiga mesin status berbeda yang mudah tertukar — `PublicationStatus` (visibilitas), `ExecutionStatus` (keadaan kegiatan), dan `MembershipChangeStatus` (usulan perubahan). Ketiganya memakai kata `DRAFT`, `APPROVED`, `REJECTED` dengan arti yang tidak identik. Saat membaca kode, periksa dulu enum mana yang sedang dipakai.

## Jejak audit

Setiap transisi status menulis `AuditEvent`:

| Field | Isi |
|---|---|
| `cmsAccountId` | Akun pelaku — **akun bersama**, bukan identitas orang |
| `action` | Status tujuan atau nama aksi |
| `entity`, `entityId` | Entitas yang berubah |
| `oldStatus`, `newStatus` | Transisi |
| `metadata` | Data tambahan (mis. jumlah media yang dipromosikan) |
| `commissariatId`, `periodId`, `divisionId` | Scope saat aksi — didenormalisasi agar dapat difilter tanpa join |

Karena akun bersifat bersama, audit **tidak dapat mengidentifikasi orang**. Ia mengidentifikasi jabatan dan scope. Ini konsekuensi langsung dari keputusan akun berbasis jabatan dan sudah diketahui saat keputusan itu diambil.

## Yang tidak ada di skema

Sengaja tidak dimodelkan, jangan diasumsikan ada:

- **Tidak ada tabel orang lintas periode.** Tidak ada `Person` yang menyatukan membership antar-periode. `CONTEXT.md` mendefinisikan *person identity* sebagai konsep, tetapi belum ada wujudnya di skema.
- **Tidak ada tabel media pusat.** Setiap domain punya model asetnya sendiri (`ProgramMediaAsset`, `NewsCoverAsset`, `ProfileMediaAsset`, `HomeMediaAsset`, `ProgramArtifact`).
- **Tidak ada tabel revisi generik.** `ProgramKerjaRevision` dan `NewsRevision` terpisah, dengan bentuk berbeda.
- **Tidak ada soft delete universal.** Hanya `News` yang punya `deletedAt`. Entitas lain dihapus sungguhan atau diarsipkan lewat status.

Gunakan istilah dari [`../../CONTEXT.md`](../../CONTEXT.md) saat merujuk konsep di atas; jangan memperkenalkan sinonim baru.

## Migrasi

22 migrasi di `apps/api/prisma/migrations/`, dimulai dari `20260222133426_init_genbi_schema`. Nama direktori mengikuti timestamp, sehingga urutannya deterministik.

Aturan yang berlaku di repo ini, dan kesalahan yang mahal bila diabaikan:

- **Jangan mengubah migrasi yang sudah diterapkan.** Perubahan skema dibuat sebagai migrasi baru.
- **`migrate deploy` untuk staging dan produksi.** `check-migration-mode.mjs` menolak `USE_DB_PUSH=true` di luar `development`/`test`.
- **Sebagian migrasi data digerbangi approval.** Skrip yang menulis data memerlukan `SCHEMA_PLAN_HASH` yang cocok dan nilai approval literal. Rinciannya di dokumen operasi (tahap 4).

Lanjutkan ke [06 — Autentikasi & otorisasi](06-autentikasi-otorisasi.md).
