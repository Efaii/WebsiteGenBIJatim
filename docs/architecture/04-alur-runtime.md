---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Urutan pemanggilan pada alur yang paling menentukan: login, otorisasi berlapis, penerbitan program kerja, unggah media, dan permintaan publik
prasyarat: 02-container.md, 03-peta-modul.md
---

# 04 — Alur runtime

Empat alur yang menjelaskan sebagian besar perilaku sistem. Dokumen ini menjawab "siapa memanggil siapa, dalam urutan apa, dan di titik mana ia bisa gagal" — bukan "bagaimana cara mengubahnya".

## 1. Login dan pembentukan sesi

```mermaid
sequenceDiagram
    autonumber
    participant B as Peramban
    participant W as web (Next.js)
    participant A as api (Express)
    participant D as MySQL

    B->>W: POST form login di /admin/login
    W->>A: POST /api/v1/auth/login
    A->>A: loginRateLimiter
    A->>D: cari User berdasarkan username
    D-->>A: hash + passwordVersion + status
    A->>A: verifyLoginCredentials<br/>(hash, passwordVersion, ACTIVE, row lock)
    A->>D: createCmsSession — simpan sha256(token)
    D-->>A: ok
    A-->>W: Set-Cookie genbi_cms_session (httpOnly, sameSite=lax, path=/)
    W-->>B: redirect ke area admin
```

Yang perlu diingat:

- **Bukan JWT.** Token sesi adalah 32 byte acak; yang disimpan di database hanya `sha256`-nya. Mencabut sesi berarti menghapus atau menonaktifkan baris `CmsSession`, dan itu berlaku seketika.
- **Cookie memakai `path=/`** — bukan `/api`. Ini disengaja agar server component Next.js dapat meneruskan cookie itu ke API. Mempersempit path-nya akan memutus CMS.
- **`secure` hanya aktif saat `NODE_ENV=production`.** Di lingkungan lain cookie tetap terkirim lewat HTTP biasa agar pengembangan lokal tidak terhambat.
- **Masa berlaku 24 jam**, dan tidak ada mekanisme perpanjangan otomatis.

## 2. Otorisasi berlapis pada permintaan CMS

Satu permintaan tulis yang ditolak bisa ditolak oleh **lima gerbang berbeda**, dan masing-masing mengembalikan kode status yang berbeda. Ini penjelasan paling mahal untuk direverse-engineer dari kode, jadi urutannya didokumentasikan di sini.

```mermaid
flowchart LR
    req["Permintaan ke /api/v1/..."]
    g1{"1. Guard mutasi<br/>Origin + JSON"}
    g2{"2. requireCmsSession<br/>cookie valid"}
    g3{"3. Wajib ganti<br/>password"}
    g4{"4. requireCmsRole<br/>peran"}
    g5{"5. Kepemilikan<br/>resource"}
    g6{"6. Periode<br/>terbuka"}
    g7{"7. Scope komisariat<br/>periode divisi"}
    ok["Controller"]

    req --> g1
    g1 -->|"Origin asing / bukan JSON"| e403a["403"]
    g1 -->|"lolos"| g2
    g2 -->|"tidak ada / kedaluwarsa"| e401["401"]
    g2 -->|"lolos"| g3
    g3 -->|"belum diganti"| e403b["403"]
    g3 -->|"lolos"| g4
    g4 -->|"peran ditolak"| e403c["403"]
    g4 -->|"lolos"| g5
    g5 -->|"bukan pemilik"| e403d["403"]
    g5 -->|"lolos"| g6
    g6 -->|"periode ditutup"| e409["409"]
    g6 -->|"lolos"| g7
    g7 -->|"di luar scope"| e403e["403"]
    g7 -->|"lolos"| ok
```

Urutannya penting saat mendiagnosis: **401 selalu berarti belum/gagal terautentikasi**, sedangkan **403 punya lima penyebab berbeda** dan satu pesan generik. Untuk membedakannya, periksa dari atas ke bawah — jangan menebak dari pesan.

Dua gerbang yang paling sering disalahpahami:

- **Gerbang 1 jalan sebelum sesi.** `cmsSensitiveMutationGuard` hanya memeriksa prefix path yang terdaftar secara literal. Router sensitif baru yang tidak didaftarkan **tidak terlindungi, tanpa error** — tidak ada yang memberi tahu Anda.
- **Gerbang 6 dan 7 adalah dua hal berbeda.** Periode ditutup (409) berarti data historis dan hanya admin global yang boleh mengoreksi. Di luar scope (403) berarti akun memang tidak pernah berhak atas komisariat itu. Berita sengaja dikecualikan dari gerbang penutupan periode — menutup periode tidak boleh menghentikan publikasi berita komisariat.

### Kontrak `read` versus `write` yang harus dipenuhi pemanggil

Ini aturan yang paling mudah dilanggar dan paling mahal akibatnya:

- `write` mengikat **komisariat + periode** (dan **divisi** untuk sekretaris divisi).
- `read` adalah **konteks histori**: ia melepas ikatan periode dan divisi, tetapi **tidak pernah melepas komisariat**.

Karena `read` melepas pembatas periode, `assertScopeAccess(..., 'read')` **tidak boleh dijadikan satu-satunya penjaga** untuk baris privat. Setiap pemanggil yang menerima `periodId` dari klien wajib, di query-nya sendiri, membatasi baris `DRAFT`/`SUBMITTED`/`REJECTED` hanya pada penugasan akun pelaku — atau hanya membaca `APPROVED`/`PUBLISHED`. Melanggar ini berarti draf periode lain bocor ke akun yang seharusnya hanya membaca histori terbit.

## 3. Penerbitan program kerja

Alur terpanjang di sistem, dan satu-satunya yang menulis berkas di dalam transaksi database.

```mermaid
sequenceDiagram
    autonumber
    participant C as Operator CMS
    participant A as api
    participant D as MySQL
    participant S as Penyimpanan privat
    participant P as Penyimpanan publik

    C->>A: POST /api/v1/programs/:id/publish
    A->>A: lima gerbang otorisasi (lihat alur 2)
    rect rgb(245, 245, 245)
    note over A,D: transaksi dimulai
    A->>D: updateMany status → PUBLISHED<br/>(klaim, hanya bila masih SUBMITTED/APPROVED)
    D-->>A: count = 1 (atau konflik 409)
    A->>S: baca baris media STAGED
    A->>P: salin berkas staged → publik
    P-->>A: daftar berkas yang sudah ditulis
    A->>D: update baris media → PUBLIC
    A->>D: tulis AuditEvent
    end
    alt transaksi sukses
        A-->>C: 200 + program terbit
    else transaksi gagal setelah berkas ditulis
        A->>P: hapus berkas yang sudah dipromosikan
        A-->>C: error asli
    end
```

Tiga detail yang menentukan dan tidak terlihat dari luar:

1. **Status diklaim lewat `updateMany` dengan syarat, bukan `update`.** Bila dua admin menekan terbit bersamaan, hanya satu yang `count === 1`; yang lain mendapat 409. Ini yang mencegah penerbitan ganda tanpa lock eksplisit.
2. **Promosi media terjadi di dalam transaksi, tetapi rollback database tidak mengembalikan berkas.** Karena itu daftar berkas yang sudah ditulis disimpan **di luar** transaksi, dan pembersihannya memakai klien Prisma biasa (transaksi sudah mati pada titik itu). Melewatkan langkah ini menghasilkan berkas yatim di penyimpanan publik yang tidak dirujuk baris mana pun.
3. **Tanpa promosi media, penerbitan hanya mengubah status.** Dokumentasi yang sudah diunggah tetap berstatus staging, proyeksi publik tidak melihatnya, dan galeri tampil kosong meskipun operator yakin sudah mengunggah foto.

### Mesin status yang terpisah

Ada dua mesin status yang **tidak saling memengaruhi**:

| Mesin | Nilai | Dipakai untuk |
|---|---|---|
| Status publikasi | `DRAFT → SUBMITTED → APPROVED → PUBLISHED → ARCHIVED`, dengan `REJECTED → DRAFT` | Alur review dan visibilitas |
| Status pelaksanaan | `PLANNED → ONGOING → COMPLETED`, dengan `CANCELLED` | Keadaan kegiatan yang sesungguhnya |

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SUBMITTED : sekretaris mengajukan
    SUBMITTED --> APPROVED : admin global
    SUBMITTED --> REJECTED : admin global + alasan wajib
    REJECTED --> DRAFT : diperbaiki
    APPROVED --> PUBLISHED : admin global
    PUBLISHED --> ARCHIVED : admin global
    ARCHIVED --> [*]
```

Aturan yang mengikat: **non-admin hanya boleh memindahkan status ke `SUBMITTED`.** Persetujuan, penerbitan, dan pengarsipan adalah milik admin global. Penolakan wajib menyertakan alasan; tanpa itu permintaan ditolak sebagai kesalahan validasi, bukan konflik.

## 4. Unggah media

```mermaid
sequenceDiagram
    autonumber
    participant C as Operator CMS
    participant A as api
    participant M as multer (memori)
    participant S as sharp
    participant D as MySQL
    participant FS as Penyimpanan privat

    C->>A: POST /api/v1/programs/:id/media
    A->>A: requireCmsSession + requireCmsRole + scope
    A->>M: terima berkas ke memori (bukan disk)
    M-->>A: buffer
    A->>A: validasi MAGIC BYTES (bukan Content-Type klien)
    A->>S: re-encode ke WebP
    S-->>A: buffer WebP
    A->>D: kunci baris program (SELECT ... FOR UPDATE)
    D-->>A: jumlah media saat ini
    A->>A: tolak bila melewati batas 6 gambar
    A->>FS: tulis berkas
    A->>D: simpan baris ProgramMediaAsset (STAGED)
    A-->>C: 201 + metadata aset
```

Yang perlu diingat:

- **Berkas tidak pernah ditulis ke disk sebelum divalidasi.** Semua unggahan melewati memori, dan jenis berkas ditentukan dari magic bytes — `Content-Type` dari klien tidak dipercaya sama sekali.
- **Batas enam gambar ditegakkan dengan row lock**, bukan dengan `COUNT` biasa. `COUNT` tidak dapat mengunci baris yang belum ada, sehingga dua unggahan bersamaan akan sama-sama lolos bila hanya mengandalkan hitungan.
- **Media baru selalu masuk sebagai staging di penyimpanan privat.** Ia baru menjadi publik saat program diterbitkan.
- **Pratinjau di CMS tidak memakai URL privat langsung.** Next.js menyediakan proxy same-origin di `app/api/v1/programs/[id]/media/[assetId]/file/route.ts` supaya peramban dapat menampilkan berkas yang endpoint-nya ber-otorisasi.

## 5. Permintaan publik

Jalur baca publik jauh lebih pendek, dan itu disengaja.

```mermaid
sequenceDiagram
    autonumber
    participant B as Peramban
    participant Cd as caddy
    participant W as web (Next.js)
    participant A as api
    participant D as MySQL

    B->>Cd: GET /komisariat/its
    Cd->>W: teruskan (bukan /api, bukan /uploads)
    W->>A: GET /api/v1/commissariats/its/structure
    A->>D: query hanya baris APPROVED/PUBLISHED
    D-->>A: data publik
    A-->>W: envelope { data, meta }
    W-->>B: HTML ter-render di server
```

Kontrak yang berlaku pada semua endpoint publik:

- Hanya baris berstatus `APPROVED` atau `PUBLISHED` yang pernah muncul. Penyaringan ini dilakukan di query, bukan setelah data diambil.
- Response memakai envelope `{ data, meta }`; kesalahan memakai envelope terpisah dengan kode mesin, bukan hanya pesan.
- Kegagalan mengambil data dari API **tidak selalu** berarti halaman kosong: beberapa halaman publik memiliki fallback mock. Fallback itu berguna saat pengembangan tetapi menyamarkan API yang mati — bila data terlihat aneh di lingkungan nyata, periksa apakah API benar-benar hidup sebelum menyimpulkan ada bug tampilan.

## Di mana kegagalan paling sering muncul

| Gejala | Tempat memeriksa lebih dulu |
|---|---|
| CMS memuat terus lalu gagal | `/ready` pada API; bila 503, periksa konfigurasi runtime dan root penyimpanan |
| 403 tanpa penjelasan | Urutan lima gerbang di alur 2 — mulai dari guard mutasi, bukan dari role |
| Data periode lain terlihat | Kontrak `read` versus `write`; cari pemanggil `assertScopeAccess(..., 'read')` yang tidak memfilter baris privat di query-nya |
| Galeri kosong padahal sudah unggah | Apakah program sudah diterbitkan; media staging tidak pernah tampil publik |
| Berkas yatim menumpuk di publik | Transaksi penerbitan gagal setelah promosi media; rollback berkas tidak berjalan |
| Situs hidup tetapi tidak melayani data | `/health` 200 hanya berarti proses hidup — periksa `/ready` |
| Gambar 404 setelah deploy | Volume media tidak ikut dipindahkan, atau aturan routing `/uploads` di Caddy tidak mencakup koleksi baru |

Rincian kontrak per endpoint ada di `reference/` (tahap 3). Prosedur operasional ada di `operations/` dan [`../production-deployment.md`](../production-deployment.md).
