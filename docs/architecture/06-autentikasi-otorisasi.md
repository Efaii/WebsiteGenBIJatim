---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Model sesi, tiga peran CMS, scope komisariat-periode-divisi, matriks izin, dan lima gerbang penolakan
prasyarat: 03-peta-modul.md, 05-model-data.md
---

# 06 — Autentikasi & otorisasi

Sistem ini tidak memakai JWT. Sesi CMS adalah token acak di database, dan seluruh keputusan otorisasi terjadi di API — web tidak pernah memutuskan akses sendiri.

Dokumen ini adalah rujukan otoritatif untuk pertanyaan "kenapa akun ini mendapat 403". Ia melengkapi [04 — Alur runtime](04-alur-runtime.md), yang menjelaskan urutan gerbangnya; di sini yang dijelaskan adalah **aturan** di balik tiap gerbang.

## Sesi

| Aspek | Nilai | Konsekuensi |
|---|---|---|
| Bentuk token | `randomBytes(32).toString("hex")` | 64 karakter heksadesimal |
| Yang disimpan | `sha256(token)` pada `CmsSession.tokenHash` | Token asli tidak pernah tersimpan; bocornya database tidak membocorkan sesi aktif |
| Masa berlaku | 24 jam (`SESSION_TTL_MS`) | Tidak ada perpanjangan otomatis; sesi habis di tengah kerja berarti login ulang |
| Cookie | `genbi_cms_session`, `httpOnly`, `sameSite=lax`, `path=/` | `secure` hanya aktif saat `NODE_ENV=production` |
| Pencabutan | Hapus/nonaktifkan baris `CmsSession`, atau akun nonaktif | Berlaku seketika — tidak ada cache sesi |

`path=/` bukan kelalaian. Cookie harus terkirim ke server component Next.js agar dapat diteruskan ke API. Mempersempit path ke `/api` akan memutus CMS.

**`JWT_SECRET` tidak dipakai menandatangani apa pun.** Nilai itu diwajibkan dan divalidasi panjangnya oleh `runtime-config.ts`, tetapi tidak ada satu pun panggilan sign/verify di `apps/api/src`. Jangan menyimpulkan adanya JWT dari keberadaan variabel itu.

## Tiga peran

| Peran | Ikatannya | Yang boleh dilakukan |
|---|---|---|
| `ADMIN_GLOBAL` | Tidak ter-scope; satu akun lintas periode dan komisariat | Seluruh approval, penerbitan, pengarsipan, pengelolaan akun operator, konten beranda & profil, koreksi periode tertutup |
| `SEKRETARIS_UMUM` | Satu komisariat, satu periode | Menulis & mengajukan berita komisariatnya, mengelola data awardee untuk disetujui, membaca lintas komisariat |
| `SEKRETARIS_DIVISI` | Satu komisariat, satu periode, satu divisi | Membuat program kerja baru untuk divisinya, menulis & mengajukan berita, membaca lintas komisariat |

Akun adalah **akun bersama berbasis jabatan**, bukan identitas orang. Satu komisariat-periode punya satu akun Sekretaris umum; satu divisi punya satu akun Sekretaris divisi. Konsekuensinya tercatat di `CONTEXT.md` dan tidak dapat dilingkari dengan menambah log: audit hanya mengenali scope akun, bukan individu.

## Scope: komisariat selalu terikat, periode dapat dilepas

Satu fungsi menjadi satu-satunya gerbang scope: `assertScopeAccess(session, scope, operation)` di `services/cms-scope.service.ts`.

| Operasi | Komisariat | Periode | Divisi |
|---|---|---|---|
| `write` | Wajib cocok | Wajib cocok | Wajib cocok **hanya untuk** `SEKRETARIS_DIVISI` |
| `read` | **Wajib cocok** | Dilepas | Dilepas |

`write` adalah nilai default. Operasi yang tidak disebut tidak pernah memperluas akses — ini pilihan yang disengaja agar kelalaian menghasilkan penolakan, bukan kebocoran.

`read` adalah **konteks histori**, bukan pengalihan penugasan. Ia melepas ikatan periode dan divisi supaya periode lama tetap terbaca tanpa batas dua tahun. Komisariat tidak pernah dilepas.

### Kontrak yang wajib dipenuhi pemanggil `read`

Ini aturan paling mudah dilanggar dan paling mahal akibatnya:

> Karena `read` melepas pembatas periode, `assertScopeAccess(..., 'read')` **tidak boleh menjadi satu-satunya penjaga** untuk baris privat.

Setiap pemanggil yang menerima `periodId` atau `divisionId` dari klien wajib, **di query-nya sendiri**, melakukan salah satu dari:

1. Membatasi baris `DRAFT`, `SUBMITTED`, `REJECTED` hanya pada penugasan akun pelaku, **atau**
2. Hanya membaca `APPROVED` dan `PUBLISHED`.

Contoh yang sudah memenuhi kontrak ini (dikutip dari komentar sumber):

| Lokasi | Cara memenuhinya |
|---|---|
| `program.controller.ts#listCmsPrograms` | `where.OR` hanya membuka `APPROVED`/`PUBLISHED` lintas scope, ditambah draft milik penugasan sendiri |
| `membership-cms.controller.ts#listCmsMemberships` | `where.commissariatId` selalu berasal dari penugasan, sehingga `periodId` dari klien hanya mempersempit |
| `membership-import.controller.ts#getMembershipImport` | Non-admin hanya boleh membaca pratinjau miliknya sendiri |

Bila menambahkan endpoint baca baru yang menerima `periodId` dari klien, tiru pola di atas. Melanggarnya berarti draf periode lain terlihat oleh akun yang seharusnya hanya membaca histori terbit.

`isOwnAssignmentScope(session, scope)` tersedia untuk membedakan "menulis periode sendiri" dari "membaca histori periode lain" tanpa menggandakan perbandingan ID.

## Lima gerbang penolakan

```mermaid
flowchart LR
    req["Permintaan"] --> g1{"Guard mutasi<br/>Origin + JSON"}
    g1 -->|"gagal"| e403a["403"]
    g1 -->|"lolos"| g2{"requireCmsSession"}
    g2 -->|"gagal"| e401["401"]
    g2 -->|"lolos"| g3{"Wajib ganti<br/>password"}
    g3 -->|"gagal"| e403b["403"]
    g3 -->|"lolos"| g4{"requireCmsRole"}
    g4 -->|"gagal"| e403c["403"]
    g4 -->|"lolos"| g5{"Kepemilikan<br/>resource"}
    g5 -->|"gagal"| e403d["403"]
    g5 -->|"lolos"| g6{"Periode<br/>terbuka"}
    g6 -->|"gagal"| e409["409"]
    g6 -->|"lolos"| g7{"Scope"}
    g7 -->|"gagal"| e403e["403"]
    g7 -->|"lolos"| ok["Controller"]
```

| Gerbang | Implementasi | Gagal dengan | Yang diperiksa |
|---|---|---|---|
| 1. Guard mutasi sensitif | `cmsSensitiveMutationGuard` | 403 | `Origin` asing, body bukan JSON |
| 2. Sesi | `requireCmsSession` | **401** | Cookie ada, tidak kedaluwarsa, tidak dicabut, akun `ACTIVE` |
| 3. Status password | `isCmsRouteAllowedForPasswordState` | 403 | `mustChangePassword` — hanya `/auth/me`, `/auth/logout`, `/auth/change-password` yang diizinkan |
| 4. Peran | `requireCmsRole(...roles)` | 403 | Daftar peran yang diizinkan rute |
| 5. Kepemilikan | `assertProgramOwner`, `assertNewsWriteOwnership` | 403 | Penulis/pembuat resource |
| 6. Periode terbuka | `assertPeriodMutationAccess` | **409** | `Period.lifecycleStatus` |
| 7. Scope | `assertScopeAccess` | 403 | Komisariat/periode/divisi terhadap penugasan |

**401 hanya berasal dari gerbang 2.** 403 punya lima penyebab dan pesan generik yang mirip. Saat mendiagnosis, periksa berurutan — jangan menebak dari teks pesan.

### Gerbang 6 mengecualikan Berita

`domain/news-lifecycle.ts` menyatakan secara eksplisit bahwa Berita **tidak** dipanggil ke `period-lifecycle.service`. Akun `ACTIVE` yang periodenya sudah ditutup tetap boleh menulis berita; penutupan periode tidak boleh diam-diam mematikan akun.

Yang berlaku untuk Berita hanya: status akun `ACTIVE`, validitas sesi, dan scope komisariat.

### Gerbang 5: kepemilikan Berita punya tiga alasan

`resolveNewsWriteRights` mengembalikan alasan yang berbeda, dan UI memakainya untuk menjelaskan kegagalan:

| Alasan | Arti | Boleh menulis |
|---|---|---|
| `null` | Admin global | Ya, tanpa batas kepemilikan |
| `OWNER` | Akun ini penulisnya | Ya |
| `FOREIGN_AUTHOR` | Draft akun lain pada komisariat yang sama | Tidak |
| `LEGACY_UNOWNED` | Baris lama tanpa `authorAccountId` | Tidak — hak dikembalikan ke Admin Global |

`LEGACY_UNOWNED` sengaja tidak ditebak. Membuka baris lama untuk semua akun sekretaris akan lebih berbahaya daripada membuatnya hanya dapat diubah Admin Global.

### Gerbang 1 adalah yang paling mudah dilupakan

`cmsSensitiveMutationGuard` mencocokkan **prefix path secara literal** dari daftar tetap. Router sensitif baru yang tidak didaftarkan **tidak terlindungi, tanpa error apa pun** — tidak ada yang memberi tahu Anda.

Tiga router sengaja memakai prefix berbeda dan memasang guard-nya sendiri karena alasan ini: `/api/v1/cms-account-requests`, `/api/v1/cms-credential-resets`, `/api/v1/cms-admin-corrections`. Ada uji yang menjaga daftar itu (`t04-sensitive-mutation-guard.test.ts`).

## Rate limit

Dua endpoint publik dibatasi laju sebelum masuk router:

| Endpoint | Batas | Jendela |
|---|---|---|
| `POST /api/contact` | 5 permintaan | 15 menit |
| `POST /api/v1/auth/login` | 10 permintaan | 15 menit |

Kunci pembatasnya adalah **IP pengunjung asli** dari header `CF-Connecting-IP`, bukan `req.ip`. Ini bukan detail kecil: di belakang Cloudflare Tunnel, `req.ip` adalah IP `cloudflared` untuk semua pengunjung, sehingga satu ember limit dipakai bersama dan sepuluh login dari orang berbeda mengunci semua orang. Itu pernah terjadi pada rehearsal 1 November 2026 (16 kejadian 429).

Nilai header divalidasi sebagai alamat IP sebelum dipakai, supaya nilai sampah tidak menjadi kunci. Header itu hanya dapat dipercaya selama API tidak terjangkau selain lewat Cloudflare — yang memang sifat deployment ini (API tidak mempublikasikan port apa pun).

## Login dan pemulihan kredensial

| Alur | Ringkas |
|---|---|
| Login | `POST /api/v1/auth/login` → `verifyLoginCredentials` (hash bcrypt + `passwordVersion` + `ACTIVE`, di bawah row lock) → `createCmsSession` → Set-Cookie |
| Ganti password wajib | Selama `mustChangePassword`, semua rute CMS ditolak 403 kecuali tiga pengecualian |
| Pengajuan akun baru | `AccountRequest` kind `NEW_ACCOUNT`; pengajuan pending **memblokir penutupan periode** |
| Reset kredensial | `AccountRequest` kind `CREDENTIAL_RESET`; tabel sama, permukaan route berbeda |
| Pengiriman kredensial | `CredentialDelivery` menyimpan payload terenkripsi dengan kunci dari `CREDENTIAL_DELIVERY_KEY`; ditampilkan sekali lewat tautan berbatas waktu |

`passwordVersion` naik pada setiap reset atau penggantian password permanen. Nilainya dipakai sebagai compare-and-set terhadap login yang berjalan bersamaan, dan mengikat `CredentialDelivery` ke generasi password saat ini — kredensial lama tidak dapat diklaim setelah password berubah.

API **fail closed saat boot** di staging/produksi bila konfigurasi pengiriman kredensial kosong atau rusak. Tanpa kunci yang sah, akun operator tidak boleh dibuat sama sekali.

## Ringkasan yang perlu diingat

1. Bukan JWT. Sesi = token acak, disimpan sebagai hash, TTL 24 jam, pencabutan seketika.
2. Tiga peran, akun bersama berbasis jabatan — audit mengidentifikasi scope, bukan orang.
3. `write` mengikat komisariat + periode (+ divisi); `read` melepas periode & divisi, **tidak pernah** komisariat.
4. `read` bukan penjaga tunggal baris privat — pemanggil wajib memfilter sendiri di query.
5. 401 hanya dari sesi; 403 punya lima penyebab; 409 berarti periode tertutup.
6. Berita dikecualikan dari gerbang penutupan periode.
7. Guard mutasi sensitif memakai daftar prefix literal — router sensitif baru wajib didaftarkan.

Dokumen ini menjelaskan aturan; daftar endpoint yang menerapkan aturan ini ada di `reference/` (tahap 3).
