# Audit database/API — hasil final yang direview

11 Oktober 2026 · commit `80f6c0a9c21f547f3b5aa436f3dee5c825a37299`. Menggantikan draf audit statis; keputusan memakai kode, domain dan runtime snapshot lokal. Tidak ada import/seed/perubahan skema/data.

## Data aktual

Sumber: [evidence database](<docs/optimization/evidence-database.json>), [helper read-only](<docs/optimization/audit-readonly-db.cjs>).

| Metrik | Aktual |
|---|---:|
| MySQL | 8.4.3, lower_case_table_names=1 |
| Program total / publik | 155 / 139 |
| Program [UJI] | 2 |
| Foto child | 431 |
| Membership total / ACTIVE+PUBLISHED | 633 / 623 |
| Membership [UJI] | 10 |
| Berita total / publik | 29 / 11 |
| Berita publik bermarker [UJI] atau slug uji-* | 7 |
| Status legacy/eksekusi cancel tidak cocok | 0 |
| Scope divisi/period membership/program tidak cocok | 0 |
| Program tanpa periode | 0 |
| Kelompok duplikat membership (scope,nama,jabatan) | 0 |
| Slot featured terbit duplikat | 0 |
| Foto hilang/hash tidak cocok | 0 / 0 |

**623 benar-benar hasil hitung DB sekarang**, bukan sekadar workbook. Snapshot belum bersih untuk rilis. Pembersihan harus melalui backup dan manifest ID disetujui; jangan menghapus berdasarkan heuristik substring tanpa review. Berita uji terbit bukan fallback mock, melainkan record yang lolos aturan publik.

## P1 — pool Prisma

Empat klien runtime: [singleton](<apps/api/src/lib/prisma.ts#L5-L11>), [komisariat](<apps/api/src/controllers/commissariat.controller.ts#L1-L7>), [struktur](<apps/api/src/controllers/public-structure.controller.ts#L1-L7>), [awardee](<apps/api/src/controllers/public-awardee.controller.ts#L1-L7>).

connection_limit berlaku **per klien**; bila6, empat pool berpotensi24, bukan selalu24 koneksi aktif. URL snapshot lokal tidak mengatur limit; contoh produksi mengatur6. Akhir pemeriksaan Threads_connected/Max_used_connections=12, mencakup API/helper/proses lain; bukan atribusi tepat ke empat pool.

Gunakan singleton di tiga controller. [Shutdown](<apps/api/src/index.ts#L108-L122>) kini hanya memutus singleton. Jangan disconnect per request. Validasi fresh health, list/detail, pool wait dan koneksi setelah patch.

## P1 — query/payload

[Daftar program](<apps/api/src/controllers/commissariat.controller.ts#L115-L124>) mengambil semua kolom dan foto. Capture aktual: **3 SELECT batched**, bukan N+1 per139 program. JSON **260.316 byte** (estimasi gzip72.967); median GET serial130ms. [Halaman](<apps/web/app/program/page.tsx#L16-L44>) menampilkan8 setelah mengambil seluruh katalog.

Pisahkan summary/detail; pilih kolom, thumbnail/path saja; pertahankan description jika pencarian masih memakainya. Jangan menghilangkan dokumentasi tanpa memahami [sorting dokumentasi dahulu](<apps/api/src/domain/public-program.ts#L63-L73>). Pagination SQL sebelum sorting itu dapat mengubah hasil. Tambahkan tie-breaker ID. [getAllProgramIds](<apps/web/lib/services/program.service.ts#L31-L34>) layak endpoint ID/sitemap ringan, bukan katalog lengkap.

[Awardee](<apps/api/src/controllers/public-awardee.controller.ts#L31-L59>): seluruh623 record, payload148.441 byte (estimasi gzip29.149), median117ms. [UI](<apps/web/app/awardee/page.tsx#L79-L115>) hanya50 baris. Offset pagination server dapat ditambah dengan summary terpisah, tetapi keyset belum terbukti perlu.

[Detail komisariat legacy](<apps/api/src/controllers/commissariat.controller.ts#L54-L105>) memuat program+membership; [halaman detail](<apps/web/app/commissariat/[slug]/page.tsx#L54-L63>) mengambil struktur dan awardee lagi lewat v1. Payload legacy UNAIR55.038 byte. Pisahkan overview dari relasi daftar agar anggota tidak diunduh dua kali.

[Proyeksi berita](<apps/api/src/controllers/v1-news.controller.ts#L179-L196>) menyertakan content penuh baik list maupun detail. List11 item18.673 byte, featured3 item10.495. Gunakan summary projection dan select terpisah, jangan ubah detail yang membutuhkan galeri.

## EXPLAIN dan indeks

[evidence](<docs/optimization/evidence-database.json#L584-L724>) menangkap SQL program aktual dan EXPLAIN ANALYZE. Parent program ALL+filesort:155 dibaca139 dihasilkan, sekitar **0,91ms** akhir sort pada run warm terakhir. Foto ALL+filesort:431, sekitar **1,09ms**. Komisariat PRIMARY range scan9 ID. Berita parent representatif ALL+filesort29 baris; belum termasuk keseluruhan include/count.

Ini tidak membuktikan indeks sebagai bottleneck terbesar. Waktu HTTP juga mencakup ORM, materialisasi, serialization, scheduling, dan transfer; jangan menyamakan selisihnya dengan CPU query. Indeks kandidat belum diuji A-B/dibuat.

| Usulan user | Kesesuaian query | Keputusan |
|---|---|---|
| program(publicationStatus,tanggalProker DESC,programKe ASC) | Equality prefix+order parent cocok; cancel residual | Uji staging; bukan P0; mixed direction perlu eksplisit |
| program(commissariatId,publicationStatus,programKe ASC) | Cocok relation daftar komisariat | Uji; tidak mencakup seluruh photos/membership workload |
| news(publicationStatus,deletedAt,publishedAt DESC,id DESC) | Cocok list normal | Kandidat relevan saat bertumbuh/slow-query, bukan wajib sekarang |
| news(publicationStatus,deletedAt,featuredOrder ASC,id ASC) | Cocok featured filter+order | Nilai kecil untuk3 slot saat ini; ukur sebelum menambah |
| news(updatedAt DESC,id DESC) | Membantu CMS ordering | Scope/status/deletedAt tetap residual; ukur admin dan sekretaris terpisah |

Varian riset lain yang memasukkan executionStatus setelah publicationStatus **bukan usulan user yang sama**: `<> CANCELLED` bisa menghambat penggunaan keypart berikut untuk ORDER BY. [NOT LIKE cancel](<apps/api/src/domain/public-program.ts#L3-L10>) non-sargable memang benar; snapshot konsisten, tetapi semua write/import masa depan belum dibuktikan. Pertahankan kedua guard. NULL tanggal pada DESC berada di akhir.

### Koreksi false positive indeks

SHOW INDEX menemukan program PRIMARY+commissariatId+tanggalProker+periodId+divisionId+authorAccountId; news PRIMARY+slug+authorAccountId+commissariatId. Membaca @@index saja melewatkan indeks FK.

Dugaan “period/division index pasti dihapus db push” **ditolak**: migrate diff datasource snapshot→datamodel menghasilkan **empty migration**, read-only tanpa shadow DB/SQL diterapkan. [Bukti](<docs/optimization/evidence-validation.json>). Jangan menjadikan ketidakhadiran deklarasi eksplisit sebagai schema drift otomatis.

[NewsCoverAsset](<apps/api/prisma/schema.prisma#L569-L571>) memiliki prefix `(newsId,status)` dan `(newsId,status,sortOrder)`: kandidat redundansi, bukan otomatis100% aman dihapus. Cek plan/FK/pemakaian dan migration sebelum menghapus.

## Integritas CMS/import

- **P1 potensi double-commit:** [check idempotency](<apps/api/src/services/membership-import.service.ts#L543-L556>) di luar [transaksi tulis](<apps/api/src/services/membership-import.service.ts#L611-L663>). Dua request bisa membaca PREVIEW_READY yang sama dan membuat membership ganda. Risiko kode terbukti; concurrency belum direproduksi, snapshot kini tidak duplikat. Gunakan compare-and-set/row lock **di transaksi yang sama sebelum membuat baris**, agar klaim ikut rollback. Serializable perlu deadlock/retry. Jangan menjadikan nama unique—nama bukan person identity.
- **P2 timeout/throughput import:** commit dan [approval](<apps/api/src/services/membership-import.service.ts#L724-L778>) melakukan banyak update per baris. Benchmark transaksi di DB uji; belum terbukti pasti melampaui timeout. Batch operasi kompatibel; jangan sekadar menaikkan timeout atau menjalankan importer destruktif.
- **P2 featured concurrent:** [clear/update slot](<apps/api/src/controllers/v1-news.controller.ts#L753-L783>) transactional tetapi belum constraint slot unik; uji concurrent assignment staging. Snapshot saat ini bersih dari slot ganda.
- **P2 overview:** [count terbit](<apps/api/src/services/overview.service.ts#L196-L217>) tidak memakai ACTIVE, berbeda dari publik. Selaraskan bila label berarti tampil di situs; agregasi ratusan record masih masuk akal, SQL aggregation hanya setelah profil.
- **P1 input pagination:** [berita](<apps/api/src/controllers/v1-news.controller.ts#L254-L282>) menerima page1.5/pageSize2.5 dengan200; Infinity/angka ekstrem mendapat400 dari Prisma. Validasi positive safe integer sebelum ORM. Awardee mengabaikan page karena belum pagination; HTTP200 fractional page di awardee bukan bukti bug fractional pagination.
- **P2 kontak:** [validasi](<apps/api/src/controllers/contact.controller.ts#L5-L21>) hanya nonkosong; tambah panjang, trim, format email. Tidak ada POST audit.

## Bukan masalah keamanan yang harus dipatch

**Unduhan Proposal/LPJ lintas komisariat oleh operator sah bukan IDOR:** kebijakan [CONTEXT](<CONTEXT.md#L79-L94>) memang mengizinkannya setelah approval. [Download](<apps/api/src/controllers/program.controller.ts#L161-L165>) membutuhkan session/role dan APPROVED/PUBLISHED. Menambah scope check komisariat akan mematahkan fitur. Uji publik401/403 dan operator lintas komisariat sesuai kebijakan.

isActive komisariat belum menjadi filter universal news/awardee/detail. Makna nonaktif perlu keputusan domain; jangan menganggapnya global unpublish atau menyebut kebocoran tanpa kontrak tersebut.

## Acceptance/rollback

P0 snapshot bersih+baseline manifest623; P1 singleton/summary/select/input/CAS import; P2 indeks/batching/overview.
Acceptance: health/ready200; program publik139 sesuai manifest; anggota623; foto431 hash cocok; archived/cancelled tersembunyi; integer pagination; double-commit tidak menggandakan data; artefak tidak publik. Rollback query/pool via revert aplikasi; indeks via migrasi terencana, bukan db push. Semua timing di sini serial lokal, **bukan p95 staging/produksi**.
