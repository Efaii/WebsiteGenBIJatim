# Rencana perbaikan dan pengujian seluruh permukaan admin

- **Jenis:** rencana kerja + acceptance (**bukan** implementasi).
- **Dasar bukti:** [audit bukti kesiapan seluruh permukaan admin](../reports/audit-bukti-admin.md) dan tiga laporan auditor (`proker`, `accounts-content`, `coverage` rev-2) di `.scratch/admin-plan-audit/`.
- **HEAD acuan:** `e68af55`.
- **Batas angka:** `ownEvidenceStatus` adalah proxy agregat tiket, bukan skor; readiness semua story `not-established`. Validasi dilakukan per klausa, bukan per rollup.
- **Aturan besi:** setiap perbaikan dimulai dengan **regresi merah-capable** pada seam yang sama; tidak ada klaim PASS tanpa bukti terbaru; tidak ada operasi DB produksi/migrasi/backfill/akun nyata/deploy/commit tanpa approval terpisah; tanpa paket baru secara default.

---

## 0. Prinsip penerimaan (berlaku untuk semua fase)

1. **Red dulu, baru fix.** Regression harus benar-benar gagal sebelum perubahan.
2. **Bukti per klausa:** screenshot + network + state DB (bila relevan) pada **peran nyata**.
3. **UI vs API langsung dibedakan** di setiap laporan hasil.
4. **Tidak ada `NOTRUN`/`SKIP`/`BLOCKED` pada klausa keamanan/inti** saat menyatakan selesai.
5. **N/A kebijakan ≠ fitur hilang.** Pisahkan: kewajiban LPJ/outcome pada DRAFT = N/A kebijakan; koreksi cover/galeri periode tertutup = gap fitur (masuk PLAN).
6. **Placeholder blocked tidak menular.** Baris `blocked` tanpa klausa (T04-V-02, T04-V-03, T06-V-02) tidak dipakai menilai pekerja lain.
7. **Jangan menyatakan "seluruh admin jalan"** sampai klausa wajib punya PASS terbaru yang spesifik.

---

## Fase 0 — Bukti & testbench (pinned, read-only untuk operasional)

| Langkah | Isi | Bukti keluaran |
|---|---|---|
| 0.1 | Pin HEAD `e68af55`; catat **baseline + diff** (`git status --porcelain`, `git diff --stat`) sebelum & sesudah, bukan klaim "bersih" | commit SHA + baseline & diff |
| 0.2 | Larang DB operasional: resolusi/parse URL, assert host lokal + nama DB klon + flag eksekusi eksplisit; **bukan** hanya env shell | guard test + log resolusi |
| 0.3 | Siapkan klon review + fixture sintetis berprefix, komisariat ≥2 untuk cek cross-scope, 6 divisi, periode lama >2 | manifest fixture |
| 0.4 | Daftarkan test yang **tidak otomatis dieksekusi runner root** (bukan berarti "tidak pernah dijalankan"): web 5 berkas (`cms-program-schedule`, `rich-text`, `rich-text-legacy`, `t11-program-artifact`, `t12-program-revision`); API: `t04-credentials`, `t05-account-request`, `t06-credential-reset` (integration) | diff `package.json`/runner + bukti manual bila diklaim |
| 0.5 | Isolasi storage/privat/download/screenshot/profil browser di root milik test | manifest path |

**Gate keluar:** klon terverifikasi, guard menolak DB operasional, daftar test tidak-terdaftar terdokumentasi.

---

## Fase 1 — Impor Awardee: F2 + F2b (satu paket)

**Masalah.** Server tidak menyegarkan klasifikasi/counter tersimpan setelah pemetaan; UI menghitung baris bermasalah dari respons unggah basi.

| Langkah | Perbaikan | Regression merah-capable |
|---|---|---|
| 1.1 | Setelah `PATCH /:id/mappings`, tulis ulang `classification`/`errorCode` + counter ringkasan agar gerbang commit membaca keadaan yang sama dengan detail | preview dengan satu Divisi tak dikenal → simpan mapping → `GET /:id` & `POST /commit` pada preview yang **sama**; sebelum fix commit harus `400 BLOCKING_ROWS` |
| 1.2 | `saveMappings()` memperbarui sumber `problemCount` (bukan hanya `setDetail`) sehingga "Simpan batch" aktif tepat setelah pemetaan | browser + network: klik Simpan pemetaan → tombol batch harus enable |
| 1.3 | Jangan frontend half-fix: 1.1 dan 1.2 dalam satu perubahan yang lulus bersama | dua bukti dijalankan berurutan pada build sama |

**Acceptance:** batch pemetaan eksplisit → `preview → mapping → commit 200`; `UNCHANGED` bukan error; tidak ada partial commit; pemetaan tidak bocor lintas Komisariat/Periode.

---

## Fase 2 — Media & galeri: D10, D13, D16, D17, D18 + H1 (bersama)

**Beberapa akar berbeda** (baca `hasManagedGallery`, promosi STAGED, adopsi snapshot, URL staging, aritmetika ruang — lima akar). **Satu perbaikan tidak menyelesaikan yang lain; jangan half-fix.**

| Langkah | Perbaikan | Regression merah-capable |
|---|---|---|
| 2.1 **(D10)** | Satu sumber kebenaran untuk galeri terkelola: unggahan pertama menandai `hasManagedGallery`, **atau** panel menghitung dari baris kelolaan apa pun flag-nya | 6 unggahan sekuensial → panel "6 dari 6", cover bisa dipilih; sebelum fix panel "0 dari 6" padahal `dbAssets=6` |
| 2.2 **(H1)** | Aritmetika ruang hanya dari himpunan tersimpan + entri belum selesai; entri "Berhasil" tidak mengurangi ruang dua kali | unggah melewati #4 harus tetap diizinkan selama slot tersisa |
| 2.3 **(D18)** | URL staging absolut ke origin API (atau diproksikan); privat tetap privat | thumbnail `naturalWidth>0`, 0 dari 6 broken |
| 2.4 **(D16)** | Adopsi state **monotonic**: respons lebih tua tidak menimpa yang lebih baru | pilih ≥3 berkas → jumlah kartu = jumlah baris DB tanpa reload |
| 2.5 **(D17)** | `ProgramMediaManager` memuat scope revisi saat mount bila `revisionId` terisi; fallback galeri terbit hanya bila revisi belum punya aset | buka revisi yang **sudah** punya 2 aset → 2 kartu tanpa "Muat ulang", ada request media revisi |
| 2.6 **(D13)** | Promosikan baris STAGED saat publikasi pertama; tulis cermin `foto1..foto6` dengan path **publik** `/uploads/program/…` | draft bergaleri → publish → proyeksi publik > 0, `documentation` memuat dan thumbnail memuat di origin yang **benar-benar dipakai** halaman yang dirender; 0 gambar rusak |
| 2.7 | Retest gabungan draft → publish → revisi | panel + DB + proyeksi publik + thumbnail memuat; invariant ≤6; tidak ada aset bocor |

**Acceptance:** 6 gambar termasuk cover; gambar ke-7 ditolak; promosi atomik + rollback; tidak ada kebocoran aset privat; revisi pengganti galeri tetap benar.

---

## Fase 3 — Revisi & aksesibilitas: D14, D15, duplicate DOM id, `role="alert"`

| Langkah | Perbaikan | Regression merah-capable |
|---|---|---|
| 3.1 **(D14)** | `createProgramRevision` menyalin **seluruh** kolom jadwal terbit (mode + endpoint + label), bukan hanya kolom teks | buat revisi Proker berjadwal `TEXT` tanpa kirim field jadwal → `SUBMITTED` harus `200` tanpa retype |
| 3.2 **(D15)** | Sediakan jalur UI untuk revisi `REJECTED` (sunting + ajukan ulang pada baris yang sama) **tanpa** mengubah mesin status server | tolak revisi → buka sebagai pemilik → kontrol repair + "Ajukan ulang"; aset staged terjangkau; versi terbit tak berubah |
| 3.3 **(OBS-1)** | Namespace id dokumen per cakupan: `proker-proposal-live` vs `proker-proposal-rev-<revisionId>` (juga `proker-lpj-*`); `aria-describedby` tidak menunjuk panel lain | assert **seluruh** input id unik (tidak ada `#proker-proposal` desain lama), dan setiap `<label for>` menunjuk input di panelnya sendiri |
| 3.4 **(OBS-2)** | `role="alert"`/`aria-live` pada galat transisi `ProgramActions` | pembaca layar mengumumkan penolakan |
| 3.5 **(D11)** | Sembunyikan tombol keputusan dari non-Admin Global (server tetap otoritatif) | owner tidak melihat tombol; `POST /:id/publish` tetap 403 |
| 3.6 **(OBS-3)** | **Jangan ubah tanpa keputusan produk.** Bila dipertahankan, beri pesan "catatan penolakan tersimpan di riwayat" | — |

**Acceptance:** revisi berjadwal TEXT bisa diajukan tanpa retype; revisi ditolak → diperbaiki → diajukan ulang → disetujui; id dokumen unik; galat diumumkan; owner tidak melihat tombol 403.

---

## Fase 4 — Akun, kredensial, dan konflik

| Langkah | Perbaikan / pengujian | Bukti yang diminta |
|---|---|---|
| 4.1 **(D6 endpoint benar)** | Retest replay pada **`POST /v1/cms-accounts`** (bukan `/cms-account-requests`). Probe lama **tidak valid** untuk D6 | HTTP nyata endpoint create langsung, `replayed:true` + id sama |
| 4.2 **(B2 CREATE)** | Handover pengaju pada approval **account-request** (bukan hanya RESET); jangan generalisasi dari bukti RESET | targeted API + UI: `recipientAccountId` = pengaju, pengaju membuka sekali, divisi tetap ditolak |
| 4.3 **(AC-4)** | Dua acceptance terpisah: (a) `operationKey` **identik** → `200` + id sama (replay pemenang, bukan 409); (b) **payload berbeda** → `409` (konflik nyata). DB tetap tepat 1 baris | tiga submit bersamaan: satu `200` (id sama) + sisanya replay `200`, bukan `200,409,409`; payload berbeda → `409` |
| 4.4 **(B1)** | Copy dialog persetujuan akun/reset tidak boleh menyebut "terbitkan"/"tayang publik" | browser, dua dialog |
| 4.5 **(B4)** | Pesan 409 harus tetap terlihat walau item terakhir keluar dari antrean (pindahkan ke level halaman/banner) + item PENDING **tidak** hilang | browser + teks halaman + DB masih PENDING |
| 4.6 **(B5)** | List memakai status **efektif** (waktu), bukan status tersimpan | browser + seeded expiry: baris expired tidak menawarkan kredensial |
| 4.7 **(D1/D3/D4/D5 UI)** | Verifikasi UI setelah restart stack bersama (bukti lama API-only) | browser + network + id sesi nyata |
| 4.8 **Login nyata** | Buktikan "password lama tidak berlaku" lewat **percobaan login nyata**, bukan konstruksi hash+sesi+grant | login UI + hasil gagal/berhasil |

**Acceptance:** satu akun per scope setelah transaksi berlomba; password/sesi/grant lama invalid + temp baru berfungsi + wajib ganti; pratinjau auth/noindex/draft tidak pernah publik; tanpa kebocoran rahasia di log/URL/respons.

---

## Fase 5 — Master close guards, koreksi media, news, seluruh admin

| Langkah | Isi |
|---|---|
| 5.1 | **Close guard semua jalur tulis**: UI fresh, formulir yang sudah terbuka sebelum penutupan, API langsung, upload, import, submit, revisi, aksi antrean basi → semua tetap diblokir. Operasi periode terbuka tetap normal. |
| 5.2 | **Gap media-scope koreksi** (gap fitur, bukan exercised): `/admin/koreksi` hanya memuat field teks. Putuskan cakupan (bukti terpisah) **atau** dokumentasikan batasnya; jangan tandai exercised. |
| 5.3 | **Regresi news**: `T13-V-01` (14/14) dipertahankan; tambah meta `noindex` pratinjau & penayangan draft-tidak-publik; kanal pusat tetap berjalan. |
| 5.4 | **Smoke seluruh admin**: **27 route protected + 1 login = 28**. Setiap route: peran berhak 200 + judul benar; peran tak berhak panel/redirect; aksi utama → simpan → pratinjau → muat ulang → permukaan publik; loading/kosong/galat-terulang dibedakan; fokus + `role=alert`. |
| 5.5 | Route dengan **bukti belum lengkap/parsial** (bukan "belum pernah"): Beranda, Profil, FAQ, dashboard, Data, Awardee, Berita, ketiga Persetujuan, Koreksi, Sistem akun, Ganti password. Sebagian sudah tersentuh worker lain, jadi targetnya melengkapi bukti per klausa, bukan memulai dari nol. |

**Dinilai dari:** [adminRouteInventory](../../.scratch/admin-plan-audit/proker/audit.json) (28 route, 5 covered group D) dan [adminRoutes coverage rev-2](../../.scratch/admin-plan-audit/coverage/coverage.json).

---

## Fase 6 — End-to-end browser: administrasi baru dari nol

Peran nyata, browser nyata, tanpa jalan pintas DB/terminal untuk langkah yang diuji. Urutan akun bersifat wajib: sekretaris umum dulu, baru enam sekretaris divisi.

1. Admin Global membuat periode baru (label belum ada di source) lewat UI; siapkan fixture pendukung pada klon, tanpa menyentuh periode operasional.
2. **Buat akun Sekretaris umum** (langkah tersendiri): Admin Global membuat/menyetujui akun Sekretaris umum.
3. **Serah terima kredensial Sekretaris umum + first login**: dialog sekali-tampil, sekretaris umum login pertama → **wajib ganti password** sebelum bisa bekerja.
4. Sekretaris umum: siapkan **6 divisi**, lalu **ajukan 6 akun sekretaris divisi**.
5. Admin Global menyetujui keenamnya; **pengaju (sekretaris umum)** menyerahkan tiap kredensial (dialog sekali-tampil); setiap sekretaris divisi login pertama → **wajib ganti password**.
6. Reset kredensial: pengaju meminta, Admin menyetujui, kredensial baru tampil sekali; password/sesi/grant lama tidak berlaku (**percobaan login nyata**).
7. Siklus konten: buat → tolak → perbaiki → ajukan ulang → setujui → versi live; pratinjau publik sebelum terbit; draft tidak pernah publik.
8. Awardee manual + impor Excel (termasuk skenario pemetaan setelah Fase 1).
9. Tutup periode; pastikan semua jalur tulis tertutup dan **Berita tetap jalan**; riwayat tetap terbaca (>2 periode).

**Acceptance fase ini:** peran nyata; setiap klaim disertai screenshot + network + state DB; tidak ada langkah yang "diselesaikan" lewat DB/API shortcut tanpa label.

---

## Fase 7 — Verifikasi rilis (**wajib**; hanya deployment yang opsional)

Langkah 7.1–7.5 bersifat **wajib** sebagai syarat signoff. Hanya **deployment** ke lingkungan nyata yang opsional dan butuh approval terpisah dari pemilik.

| Langkah | Isi | Wajib? |
|---|---|---|
| 7.1 | Developer checks lengkap: suite test **API dan web** (termasuk 5 berkas web yang didaftarkan di fase 0 + 3 integration API), `tsc --noEmit` API + web, lint permukaan yang berubah, **integration nyata pada klon DB uji** (bukan hanya typecheck), dan **production build** — masing-masing dengan exit status nyata | **Wajib** |
| 7.2 | Restore rehearsal pada fixture backup terisolasi | **Wajib** |
| 7.3 | Security: matrix unduhan Proposal/LPJ, sesi, rahasia, cross-tenant, no-store | **Wajib** |
| 7.4 | Evidence tersanitasi: tidak ada token/cookie/log privat; raw tetap di area ignored | **Wajib** |
| 7.5 | Review independen **ulang setelah perbaikan diimplementasikan**, mencakup bukti runtime fase 0–6. Review dokumen task-16 sekarang **tidak** memenuhi 7.5 | **Wajib** |
| 7.6 | Deployment ke lingkungan nyata | Opsional; butuh approval terpisah |

---

## Acceptance per bug (checklist bersama)

| Invariant | Bukti minimum |
|---|---|
| Red-capable regression sebelum fix | test/skrip gagal sebelum, lulus sesudah, seam sama |
| Satu akun per scope pasca transaksi berlomba | HTTP nyata + DB |
| Password/sesi/grant lama invalid + temp baru works + must-change | login nyata melalui UI |
| Pratinjau auth, noindex, draft tidak pernah publik | browser + respons header + permukaan publik |
| 6 gambar termasuk cover, ke-7 ditolak, promosi atomik + rollback, tanpa kebocoran aset | browser + network + DB |
| Alias/scope lintas Komisariat-Periode, baseline basi, reject tidak menghapus live | API + DB |
| Tidak ada batch parsial | HTTP + DB |
| Tenant tak berizin ditolak | API + peran nyata |
| Versi lama tetap live selama draft/reject | browser + permukaan publik |
| Teks/media final Program Kerja publik setelah approve | browser + API publik |
| **Proposal/LPJ tetap privat & hanya akses terautentikasi sesuai peran** — tidak pernah publik | API terautentikasi + permukaan publik/anonymous harus gagal |
| Mobile 390 / tablet 768 / desktop 1440, keyboard, fokus galat, reorder non-drag | screenshot + interaksi nyata |

---

## Matriks "belum boleh dikatakan selesai"

| Klaim | Syarat sebelum boleh ditulis |
|---|---|
| "Impor Awardee jalan" | F2+F2b lulus bersama **dan** mapping+alias hijau |
| "Galeri Proker jalan" | D10, D13, D16, D17, D18, H1 lulus bersama |
| "Revisi jalan" | D14, D15, OBS-1 lulus |
| "Akun aman" | D6 endpoint benar, B2 CREATE, AC-4, B1, B4, B5, login nyata |
| "Seluruh admin jalan" | Setiap klausa wajib punya PASS terbaru spesifik; tidak ada `NOTRUN/SKIP/BLOCKED` pada keamanan/inti |
| "Siap rilis" | Fase 0–7 lulus + restore rehearsal + review independen + approval pemilik |

---

## Gap yang harus ditutup sebelum klaim apa pun

1. Verifikasi ulang **browser** pasca-fix (D1, D3, D4, D5, B5, B2-CREATE) — perlu restart stack bersama.
2. Bukti **D9 murni** tanpa confound tabel mapping.
3. **Login nyata** untuk klausa password lama.
4. Screenshot pasca-fix **D12** + paritas visual dengan `/program/<id>`.
5. Screenshot **D13** (belum ada sama sekali).
6. Buka visual screenshot D14, D15, OBS-2.
7. Smoke **28 route** admin (27 + login).
8. Akun operasional 2026/2027: **belum dibuktikan dibuat** (fixture tidak dihitung). Ini **bukan penghalang** fase 6 — fase 6 berjalan di klon + fixture, terpisah dari onboarding operasional.
9. Aksesibilitas: tablet 768 + keyboard-only + fokus galat + reorder non-drag belum (390 & 1440 sudah tersentuh sebagian permukaan, lihat audit G9) dan cakupan belum menyeluruh lintas 28 route.
10. Verifikasi ulang diskrepansi skema **dev vs produksi** dengan **pembacaan**, bukan asumsi. (Sinkronisasi `coverage.md`/`coverage.json` sudah selesai di rev-2 dan **bukan** gap lagi — lihat audit G10/§7.)

**Batasan akses bukti:** semua raw ada di `.scratch/` yang di-ignore git, sehingga tautan hanya hidup di mesin lokal pemilik repo; dokumen ini tidak menyalin rahasia.
