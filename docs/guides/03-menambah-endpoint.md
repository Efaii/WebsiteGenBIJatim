---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Menambahkan endpoint API dari route sampai uji, termasuk urutan mount dan gerbang yang wajib dipasang
prasyarat: 03-peta-modul.md, 06-autentikasi-otorisasi.md
---

# 03 — Menambah endpoint

Urutan yang benar, dan hal-hal yang gagal secara diam-diam bila dilewati.

## Kapan endpoint baru, kapan endpoint lama diperluas

| Keadaan | Tindakan |
|---|---|
| Entitas baru, domain baru | Berkas route + controller + service baru |
| Varian baca dari entitas yang ada | Tambahkan handler di controller yang ada |
| Perubahan bentuk response | **Jangan** ubah endpoint lama bila ada klien yang memakainya. Tambah endpoint baru |
| Perubahan perilaku tulis | Ubah di service/domain, bukan di controller |

Kontrak API adalah batas resmi antara client, CMS, importer, dan API. Mengubah bentuk response endpoint yang sudah ada adalah keputusan, bukan refactor — dan itu perlu ADR.

## Langkah

### 1. Tentukan di mana aturannya tinggal

Sebelum menulis kode, jawab satu pertanyaan: **apakah aturan ini perlu database untuk diuji?**

| Jawaban | Tempat |
|---|---|
| Tidak — aturan murni | `src/domain/` |
| Ya — perlu query, transaksi, berkas | `src/services/` |
| Tidak ada aturan, hanya orkestrasi request | Langsung di controller |

Menaruh aturan murni di `domain/` membuatnya masuk kumpulan uji yang berjalan tanpa MySQL. Menaruhnya di service berarti uji itu harus punya database.

### 2. Tulis aturan domain lebih dulu

Domain mengembalikan keputusan, bukan melempar di tengah query. Contoh pola yang sudah dipakai:

```ts
// domain/contoh.ts
export const resolveContohRights = (input: Ownership): Rights => { /* ... */ };

export const assertContohWrite = (input: Ownership) => {
  const rights = resolveContohRights(input);
  if (rights.canEdit) return rights;
  throw new ApiError("FORBIDDEN", "Pesan yang menyebut sebabnya.", 403);
};
```

Kembalikan **alasan** (`OWNER`, `FOREIGN_AUTHOR`, `LEGACY_UNOWNED`), bukan sekadar boolean. UI memakai alasan itu untuk menjelaskan kegagalan; boolean memaksa UI menebak.

### 3. Tulis service

Service memegang I/O dan transaksi. Aturan yang berlaku:

- **Klaim bersyarat, bukan baca-lalu-tulis.**
  ```ts
  const result = await tx.model.updateMany({
    where: { id, status: { in: ["SUBMITTED", "APPROVED"] } },
    data: { status: "PUBLISHED" },
  });
  if (result.count !== 1) throw new ApiError("CONFLICT", "...", 409);
  ```
  Pola `findUnique` lalu `update` balapan antar-penulis.
- **Berkas yang ditulis di dalam transaksi harus dicatat di luar transaksi** agar dapat dibersihkan saat transaksi gagal. Rollback database tidak mengembalikan berkas.
- **Status periode diperiksa di dalam transaksi**, bukan sebelumnya — keadaan dapat berubah di antara keduanya.

### 4. Tulis controller

Controller hanya boleh: membaca request, memanggil service/domain, membentuk response.

```ts
export const contohHandler = async (req: CmsRequest, res: Response) => {
  const session = req.cmsSession!;      // dijamin middleware
  const input = parseInput(req.body);   // validasi bentuk
  const data = await contohService({ session, input });
  return sendSuccess(res, data);
};
```

Jangan menaruh aturan bisnis di sini. Jangan menyusun path berkas sendiri — pakai `lib/storage.ts`.

### 5. Daftarkan rute

Ini langkah yang paling sering menimbulkan bug senyap.

```ts
// rute statis SELALU sebelum parameter dinamis
router.get('/preview', requireCmsSession, requireCmsRole(...), asyncHandler(previewContoh));
router.get('/:id', requireCmsSession, requireCmsRole(...), asyncHandler(getContoh));
```

Express mencocokkan **berurutan**. Rute statis yang didaftarkan setelah `/:id` akan tertelan sebagai nilai parameter, lalu mengembalikan 404 yang menyesatkan.

Berkas yang sudah punya parameter dinamis dan wajib dijaga urutannya: `commissariat.route.ts`, `program.route.ts`, `membership.route.ts`, `membership-import.route.ts`, `v1-news.route.ts`.

### 6. Pasang rantai gerbang yang sesuai

| Jenis endpoint | Rantai |
|---|---|
| Publik | Tidak ada middleware sesi. Penyaringan status publikasi di query, bukan setelah data diambil |
| CMS | `requireCmsSession` + `requireCmsRole(...)` + pemeriksaan kepemilikan + **`assertPeriodMutationAccess`** bila menulis entitas berperiode + **`assertScopeAccess`** |
| Sensitif (akun, kredensial, koreksi) | Tambahan: **daftarkan prefix di `SENSITIVE_MUTATION_PREFIXES`** |

Urutan gerbangnya mengikat: sesi → peran → kepemilikan → periode → scope. Alasannya ada di [06 — Autentikasi & otorisasi](../architecture/06-autentikasi-otorisasi.md).

> **Bila menambah router sensitif baru**, prefix-nya wajib masuk `SENSITIVE_MUTATION_PREFIXES` di `cms-sensitive-mutation.middleware.ts`. Prefix yang lupa didaftarkan **tidak terlindungi, tanpa error apa pun**. Uji `t04-sensitive-mutation-guard.test.ts` menjaga daftar itu.

### 7. Tulis uji

Minimal tiga hal:

| Uji | Yang dibuktikan |
|---|---|
| Aturan domain | Keputusan benar untuk setiap kombinasi peran/scope/kepemilikan |
| Kasus tolak | Peran salah → 403; periode tertutup → 409; bentuk salah → 400 |
| Konkurensi (bila menulis) | Dua pemanggilan bersamaan → satu `count === 1`, satu 409 |

Pola penamaan mengikuti awalan `tXX-` bila berkas itu berasal dari spesifikasi bernomor, atau nama topik bila tidak.

## Yang gagal secara diam-diam

Empat kesalahan yang tidak menghasilkan error, hanya perilaku salah:

| Kesalahan | Akibat | Cara mendeteksi |
|---|---|---|
| Rute statis setelah parameter dinamis | 404 "tidak ditemukan" untuk path yang ada | Panggil path itu langsung |
| Prefix sensitif tidak didaftarkan | Penulisan tidak terlindungi CSRF | Uji `t04-sensitive-mutation-guard` |
| `assertScopeAccess(..., 'read')` sebagai satu-satunya penjaga | Draf periode lain bocor | Periksa query: apakah baris `DRAFT`/`SUBMITTED`/`REJECTED` difilter ke penugasan sendiri? |
| Menyusun path berkas manual | Path traversal, atau berkas ditulis di luar root | Cari `path.join` yang tidak lewat `lib/storage.ts` |

## Yang gagal dengan berisik

- Lupa `asyncHandler` → error async tidak tertangkap, permintaan menggantung.
- `packages/types` diubah tanpa build ulang → API memakai versi lama, galat tipe tidak muncul saat runtime.
- `requireCmsRole` tidak dipasang → hanya sesi yang diperiksa; peran apa pun lolos.

## Setelah selesai

```powershell
npm run lint
npm test --workspace=apps/api
```

Tambahkan `npm run test:integration --workspace=apps/api` hanya bila menyentuh skema, migrasi, atau kredensial.

Bila endpoint baru menambah domain baru, perbarui juga:
- [`../reference/01-peta-api.md`](../reference/01-peta-api.md) — daftar endpoint
- [`../architecture/03-peta-modul.md`](../architecture/03-peta-modul.md) — tabel direktori, bila menambah berkas di lokasi baru
