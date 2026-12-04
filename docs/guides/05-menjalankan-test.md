---
status: aktif
terakhir-diverifikasi: 2026-12-04
lingkup: Lapisan pengujian, apa yang dibuktikan masing-masing, dan cara memilih yang tepat
prasyarat: 02-alur-kerja-harian.md
---

# 05 — Menjalankan test & strategi pengujian

Repo ini punya lima lapisan uji dengan kebutuhan dan kecepatan yang sangat berbeda. Memilih lapisan yang salah membuat Anda menunggu lama untuk keyakinan yang tidak Anda butuhkan — atau sebaliknya, merasa aman dengan uji yang tidak menyentuh apa yang Anda ubah.

## Lima lapisan

| Lapisan | Lokasi | Butuh MySQL? | Jumlah | Waktu |
|---|---|---|---|---|
| Unit & domain API | `apps/api/src/__tests__/` | **Tidak** | 80 berkas | Detik |
| Unit web | `apps/web/lib/**/*.test.mjs` | Tidak | 22 berkas | Detik |
| Integrasi API | `apps/api/src/__tests__/*.integration.test.ts` | **Ya** | 5 berkas | Puluhan detik |
| Testbench | `apps/api/scripts/testbench/scenarios/` | **Ya** | 13 skenario | Menit |
| Smoke HTTP | `scripts/e2e-smoke.mjs` | **Ya** (API hidup) | 1 rangkaian | Menit |

## Unit & domain API — 80 berkas

```powershell
npm test --workspace=apps/api
```

**Tidak menyentuh database sama sekali.** `run-unit-tests.cjs` menyuntikkan `DATABASE_URL` dummy, `NODE_ENV=test`, dan secret palsu, sehingga tidak ada risiko menyentuh database pengembangan Anda. Karena itu tidak ada alasan melewatkannya.

Yang diuji di sini adalah aturan murni: mesin status, aturan scope, kepemilikan berita, klasifikasi impor, proyeksi publik, aturan media dan artefak, lifecycle periode, konfigurasi runtime, rate limit, dan sanitasi teks kaya.

Kunci desainnya: aturan bisnis tinggal di `domain/` yang bebas I/O. Itulah yang membuat 80 berkas berjalan tanpa database. Bila Anda menaruh panggilan Prisma di `domain/`, berkas itu pindah ke himpunan yang butuh database — dan kecepatan umpan baliknya hilang.

## Unit web — 22 berkas

```powershell
npm test --workspace=@repo/web
```

Menguji logika presentasi dan transformasi data, bukan render React. Logikanya ada di `lib/*.mjs` supaya dapat diuji tanpa merender komponen — pola yang disengaja.

Cakupannya: penyajian program, URL media, panel revisi, pratinjau berita, urutan proker, tabel akun, alur panduan, gate teks kaya.

Satu uji dilewati secara default (butuh `DETAIL_TEST_API_URL` dan build offline) — itu bukan kegagalan.

## Integrasi API — 5 berkas

```powershell
npm run test:integration --workspace=apps/api
```

Butuh MySQL sungguhan. Perintah ini **membangun dulu** (`npm run build`) lalu menjalankan testbench.

Guard-nya ketat dan disengaja:

- Nama database harus bergaya `genbi_jatim_test`.
- Harus ada flag `--allow-testbench` (sudah termasuk di perintah npm).
- Host harus lokal.

Berkas yang ada: `integration-guard`, `schema-constraints.integration`, `t04-credentials`, `t05-account-request`, `t06-credential-reset`.

Jalankan hanya bila perubahan menyentuh **skema, migrasi, atau kredensial**. Untuk perubahan controller biasa, lapisan ini tidak menambah keyakinan yang sepadan dengan waktunya.

## Testbench — 13 skenario

```powershell
npm run testbench:clone --workspace=apps/api   # siapkan
npm run testbench:run --workspace=apps/api     # jalankan
```

Skenario bernomor dari `00-guard` sampai `13-private-artifact-security` menjalankan alur API end-to-end di atas database hasil kloning.

Clone memerlukan flag `--allow-testbench` dan menolak database bertanda produksi. Ini lapisan yang dipakai sebelum rilis, bukan untuk loop pengembangan.

## Smoke HTTP

```powershell
# API harus hidup lebih dulu
$env:API_URL="http://127.0.0.1:5000"
$env:ADMIN_USERNAME="..."; $env:ADMIN_PASSWORD="..."
npm run test:e2e
```

Merangkum jalur kritis lewat HTTP sungguhan: envelope health/ready, login dan cookie, master data, siklus program kerja lengkap dengan artefak privat, impor membership 101 baris, dan pembacaan komisariat.

`scripts/e2e-smoke.mjs` adalah satu-satunya "kontrak" yang dieksekusi terhadap API nyata. Bila Anda mengubah bentuk response dan smoke test masih lulus, bentuk barunya kompatibel.

## Memilih lapisan

| Perubahan Anda | Minimum | Sebaiknya |
|---|---|---|
| Teks, gaya, atau tautan | `npm run lint` | — |
| Komponen web | `lint` + `test --workspace=@repo/web` | — |
| Aturan domain | `test --workspace=apps/api` | — |
| Controller atau route | `lint` + `test --workspace=apps/api` | Smoke HTTP |
| Skema Prisma | Semua di atas | + `test:integration`, + `testbench:run` |
| Migrasi | Semua di atas | + drill backup ([`../operations/02-backup-restore.md`](../operations/02-backup-restore.md)) |
| Autentikasi / kredensial | Semua di atas | + `test:integration` |
| Perubahan perilaku tulis | Semua di atas | + uji konkurensi |

## Apa yang dibuktikan CI

`.github/workflows/ci.yml` menjalankan rantai penuh terhadap `mysql:8.4` dengan `lower_case_table_names=1`:

```
check:migration-mode → release-env gate → migrate deploy → seed:e2e
→ build types/api → lint → npm audit (2×) → unit → integrasi
→ build web → verify:backup-restore → test:e2e → evidence:readiness
```

Artinya: lulus lokal tetapi gagal di CI biasanya berarti salah satu dari ini — perbedaan versi MySQL, `lower_case_table_names` berbeda, migrasi tertunda, atau dependensi yang tidak terpasang bersih (`npm ci`, bukan `npm install`).

## Yang tidak tercakup

Disengaja, bukan kelalaian yang belum diketahui:

- **Tidak ada uji peramban.** Tidak ada Playwright atau Cypress. `e2e-public/` dan `e2e-private/` di root adalah **artefak berkas** dari eksekusi uji, bukan kode uji.
- **Tidak ada uji visual.** `tests/visual/` berisi tangkapan layar tanpa harness asersi.
- **Tidak ada uji beban.** Kapasitas diukur manual lewat `scripts/bandwidth-test/` dan dicatat di `docs/optimization/`.
- **Tidak ada uji aksesibilitas otomatis.**

Konsekuensinya: regresi visual dan regresi interaksi peramban tidak tertangkap otomatis. Untuk perubahan UI, periksa tampilannya secara manual dan sebutkan bahwa itu yang Anda lakukan.

## Menulis uji baru

Ikuti pola yang sudah ada:

- Berkas di `__tests__` memakai `node:test` dan `node:assert/strict`.
- Nama berkas menjelaskan **perilaku**, bukan modul: `t09-program-ownership.test.ts`, bukan `program.controller.test.ts`.
- Awalan `tXX-` dipakai bila berkas berasal dari spesifikasi bernomor; pertahankan agar rujukannya tetap berlaku.
- Uji aturan tolak, bukan hanya jalur bahagia: 400 untuk bentuk, 403 untuk wewenang, 409 untuk keadaan.
- Untuk operasi tulis, tambahkan uji konkurensi: dua pemanggilan bersamaan harus menghasilkan satu sukses dan satu 409.

Bila menambah berkas uji unit API, daftarkan di `apps/api/scripts/run-unit-tests.cjs` — runner memakai daftar eksplisit, bukan pemindaian direktori. Berkas yang tidak terdaftar **tidak akan berjalan** dan tidak ada yang memberi tahu Anda.
