# Audit bukti kesiapan seluruh permukaan admin

- **Jenis:** laporan audit bukti (**bukan** implementasi, bukan pernyataan siap rilis).
- **HEAD saat audit:** `e68af55` (`feat(kepengurusan): kelola periode, program kerja, awardee, dan berita tanpa coding`).
- **Sumber:** tiga laporan auditor read-only — [task-12 proker](../../.scratch/admin-plan-audit/proker/audit.md), [task-13 accounts-content](../../.scratch/admin-plan-audit/accounts-content/audit.md), [task-15 coverage rev-2](../../.scratch/admin-plan-audit/coverage/coverage.md) — plus pembacaan source di atas.
- **Batas:** tidak ada runtime baru, tidak ada akses DB, tidak ada browser, tidak ada perubahan kode. Semua verdict runtime di bawah adalah **historis** (2026-10-15, stack terisolasi :3100/:5100, DB `…_verify`).
- **Penulis:** anggota Team (`review-berita`), sesuai task-14. Lead hanya mereview/koordinasi.

> **Cara membaca angka.** Dokumen ini **tidak** memakai skor kesiapan gabungan. Rollup tiket, rollup wave, dan `currentStatus: fixed-verified` **bukan** bukti bahwa seluruh klausa skenario dieksekusi. Yang dipakai hanya klausa pemilik yang spesifik.

---

## 1. Ringkasan eksekutif

| Dimensi | Keadaan |
|---|---|
| Rilis | **Belum siap.** Registry historis mencatat **11 defect terbuka**; di luar registry ada **B1 dan B4** (medium, terbuka) dan **kandidat B5 list-side** (PENDING_UI_RETEST) — dihitung terpisah, tidak dijumlahkan menjadi satu skor. |
| Bukti runtime | Historis, pada klon terisolasi; **tidak ada** verifikasi ulang pasca-fix di browser (stack bersama belum di-restart). |
| Fix yang sudah ditulis | Statusnya beragam dan **tidak** boleh dijumlahkan: `FIX_IN_SOURCE` (D1, D3, D4, F1/D8), `SOURCE_FIX` dengan endpoint benar belum dijalankan (D6), `SOURCE_FIX` dengan handover CREATE pending (B2), `PARTIAL` (D5: server API-fixed, list-side kandidat), `HISTORICAL_FAILURE_POSTFIX_GREEN` (F4/D9), `RETRACTED` (D2 versi group F; versi group E tetap sah). Tidak ada fix yang boleh disebut selesai untuk gate rilis tanpa **retest** (lihat G1). |
| Perbaikan yang paling menghambat janji "tanpa coding" | **F2+F2b** (impor Awardee bermapping tidak bisa di-commit), **D10+D13** (galeri Proker dilaporkan sukses tapi tidak tampil/terbit), **D14/D15** (revisi Proker tersangkut), **B1/B2/B4** (akun). |

**Satu kalimat:** inti janji "siapkan kepengurusan baru tanpa coding" **belum** terbukti utuh; beberapa jalur sudah berfungsi dan beberapa sudah diperbaiki, tetapi ada blocker terbuka dan sejumlah klausa keamanan/inti belum dieksekusi.

---

## 2. Terminologi status bukti (jangan disatukan)

| Label | Arti | Boleh diklaim? |
|---|---|---|
| `historical-runtime` | Kontrol dirender / HTTP nyata pada stack terisolasi 2026-10-15 | Ya, sebagai **riwayat**, bukan keadaan hari ini |
| `source-at-HEAD` | Pembacaan kode saat `e68af55` | Ya, sebagai "mekanisme masih ada" — **bukan** bukti jalan |
| `api-only` | HTTP nyata pasca-fix, tanpa browser | Ya, untuk seam API; **bukan** bukti UI |
| `PENDING_UI_RETEST` | Belum ada browser rerun pasca-fix | **Tidak boleh** disebut fixed di UI |
| `NOT_RUNTIME_REVERIFIED` | Fix ada di source, endpoint yang benar belum dijalankan | **Tidak boleh** disebut terverifikasi |
| `N/A kebijakan` | Perilaku sengaja, bukan cacat/fitur hilang | Ya, sebagai kebijakan |

Catatan penting: **`fixed-verified` pada tingkat tiket tidak sama dengan skenario lulus.** Satu defect yang diperbaiki mengangkat seluruh tiket di registry (contoh: `T03-V-01` verdict mentah `fail` → `fixed-verified:D1`; `T15-V-01/02` verdict `fail` → `fixed-verified:D9`). Verdict mentah tetap harus dibaca berdampingan.

---

## 3. Status per fitur (ringkas)

| Fitur | Yang benar-benar terbukti | Yang belum | Bukti |
|---|---|---|---|
| **Awardee manual** | 11/11 klausa `T07-V-01` pass: draft/pending/rejected tidak mengubah entri publik; approval mengganti proyeksi atomik | — | [awardee/FINDINGS.md#L11](../../.scratch/kepengurusan-lintas-periode/browser-qa/awardee/FINDINGS.md#L11), [awardee/results.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/awardee/results.json) |
| **Awardee impor — nama persis** | Siklus NEW → publish pasca-fix D9 GREEN (:5103): commit 200, 2 proposal IMPORT, 2 baris PUBLISHED | Batch yang butuh **pemetaan Divisi eksplisit** tidak pernah bisa commit (F2) | [CONFIRMED-DEFECTS.md#L384-L406](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L384-L406), [awardee/FINDINGS.md#L31-L82](../../.scratch/kepengurusan-lintas-periode/browser-qa/awardee/FINDINGS.md#L31-L82), [d9-postfix-GREEN.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/d9-postfix-GREEN.json) |
| **Proker manual / editor / jadwal dasar / dokumen** | Beberapa klausa pass (`T09-V-01`, `T11-V-01`) | Galeri & revisi belum; lihat §5.2 | [program/results.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/results.json), [CONFIRMED-DEFECTS.md#L540-L553](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L540-L553) |
| **Berita (T13)** | 14/14 klausa `T13-V-01` pass (create/submit setelah tutup, ownership, attribution, kanal pusat, disabled ditolak) | Meta `noindex` pada pratinjau & smoke **seluruh** admin belum dibuktikan menyeluruh | [news-correction/news-results.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/news-correction/news-results.json) |
| **Akun create/request** | Sebagian: enam pengajuan, duplikat pending 409, cross-scope 403/400, approve enam kali | **B2 CREATE**: handover oleh pengaju belum diuji pasca-fix (hanya jalur RESET yang API-pass) | [accounts/results.json#L1044-L1140](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/results.json#L1044-L1140), [postfix-verification.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/private/postfix-verification.json) |
| **Akun recovery/login nyata** | Beberapa jalur `real-ui-login` terbatas `/admin/ganti-password` | "Password lama tidak berlaku" **tidak** diuji login nyata (disusun konstruksi hash+sesi+grant) | [coverage.md §5.3](../../.scratch/admin-plan-audit/coverage/coverage.md) |
| **Akun operasional 2026/2027** | — | **Belum dibuktikan dibuat.** Yang ada hanya fixture periode sintetis (2041/2042 dst.); fixture **tidak** dihitung. Ini **bukan** penghalang fase 6, yang dijalankan pada klon + fixture | [accounts/private/fixture.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/private/fixture.json), [master/dom-prep.json#L99](../../.scratch/kepengurusan-lintas-periode/browser-qa/master/dom-prep.json#L99) |
| **Koreksi periode tertutup** | Teks: alasan wajib, audit, periode tetap tertutup | Koreksi **cover/galeri/dokumen** tidak ada kontrol UI → gap fitur, jangan ditandai exercised | [admin-correction.service.ts#L129](../../apps/api/src/services/admin-correction.service.ts#L129), [coverage.md §5.1](../../.scratch/admin-plan-audit/coverage/coverage.md) |

---

## 4. Cakupan user story & skenario

Sumber: [coverage.md rev-2](../../.scratch/admin-plan-audit/coverage/coverage.md) / [coverage.json rev-2](../../.scratch/admin-plan-audit/coverage/coverage.json) (HEAD `e68af55`, 2026-10-15T18:27:49Z). Dua sumbu dipisah dan **readiness selalu `not-established`**.

**Batas pemakaian angka.** Laporan ini **tidak memuat agregat/skor proxy**. Angka agregat `ownEvidenceStatus` sengaja **dihapus** dari dokumen ini: nilainya berubah antar-revisi auditor (contoh: versi lebih lama mencatat `17/14/49`, auditor terbaru mencatat angka berbeda) sehingga tidak punya nilai bukti dan bisa menyesatkan. Yang berlaku hanya **klausa pemilik spesifik** per story. Ringkasan resmi angka ada di berkas auditor, bukan di sini. `readiness` untuk **semua** story = `not-established`.

### 4.1 80 user story

Tidak ada tabel agregat di sini. Untuk angka resmi per story (dan batasnya), rujuk [coverage.md rev-2](../../.scratch/admin-plan-audit/coverage/coverage.md) — dengan catatan bahwa `ownEvidenceStatus` di sana adalah **agregat tingkat tiket**, bukan bukti per-story eksak. Verdict legacy `scenario-map` juga **historis saja** dan tidak dipakai sebagai readiness.

Story yang perlu dikutip hati-hati (per klausa pemilik, bukan agregat):

| # | Story | Catatan berbasis klausa |
|---|---|---|
| 41 | Entri publik lama tetap tampil selama review | Jalur **manual** terbukti: `T07-V-01` status `passed` (11/11 klausa), termasuk `prior-live-row-visible-publicly`, `live-update-baseline-public`, dan `live-update-draft-keeps-public` — semuanya pass pada baris publik + DB nyata. Kualifikasi: ini **scope manual**, **bukan** scope impor (jalur impor tetap terhambat F2/F2b, lihat §5.1). Dua entri `public-baseline` dan `live-stable-draft-revision` adalah **artefak prior-run yang tidak dihitung** (`countsTowardStatus:false`, `visible:false`): keterbatasan harness lama (daftar publik hanya merender Nama/Komisariat/Prodi, tidak pernah Jabatan) yang **sudah digantikan** bukti owner terbaru di run ini — keduanya **bukan** gap current |
| 50 | Draft tidak lengkap disimpan | **Fitur wajib TERBUKTI pass**: `T09-V-01/c3-incomplete-draft`. Yang N/A kebijakan hanya **subclause kewajiban LPJ/outcome pada draft** |
| 57 | Lampirkan Proposal & LPJ privat | `T11-V-01` 9/9 klausa pass; defect terkait D12 sudah fixed (HTTP-level) |
| 61 | Sekretaris aktif menulis Berita setelah Periode ditutup | `T13-V-01` pass pada klausa terdaftar; klausa `T02-AC-04/05` belum dieksekusi |
| 62 | Berita independen dari Periode/Divisi | Klausa `T13-V-01` terkait pass |
| 63 | Kepemilikan edit draf eksplisit | Klausa `T13-V-01` terkait pass (ownership read-only/denied, attribution) |

### 4.2 24 skenario spec

`legacyScenarioVerdict`: **pass 3**, **fail 3**, **blocked 18**. Ini verdict `integration/scenario-map.json` per 2026-10-15 pada klon, dengan syarat "no inherited pass; each full scenario requires all subclauses".

### 4.3 20 entri inventory (T01–T15)

20 entri `browser-scenario-open` pada 15 tiket #115–129; 4 entri bersifat API/security-oriented (T04-V-02, T04-V-03, T06-V-02, T10-V-02); 2 entri umbrella (T15-V-01/02) yang **bukan** izin menghitung ulang komponen.

### 4.4 Kontaminasi placeholder (jangan dipakai menilai pekerja lain)

`T04-V-02`, `T04-V-03`, `T06-V-02` masuk reconciler sebagai baris **blocked tanpa klausa**, sehingga verdict tiketnya menutupi verdict api-companion yang sebenarnya punya klausa (T04-V-02: 18 pass/1 fail; T04-V-03: 12 pass; T05-V-01: 8 pass/1 fail; T06-V-02: 15 pass/3 fail/1 blocked). **Jangan** menyimpulkan pekerja lain gagal dari baris placeholder ini.

---

## 5. Defect terbuka + observasi (per klausa, dengan koreksi)

### 5.1 Blocker impor Awardee

| ID | Klausa + actual | Kekuatan | Status | Bukti mentah |
|---|---|---|---|---|
| **F2** | `PATCH /v1/membership-imports/:id/mappings` tidak menyegarkan counter/`classification` tersimpan; commit membaca nilai tersimpan → satu instant: UI "siap disimpan", `GET` `invalidCount 0`, `gate.canCommit true`, tetapi `POST /commit` → `400 "Preview contains invalid rows." {preview:["BLOCKING_ROWS"]}` | `historical-runtime` + `source-at-HEAD` | **OPEN** | [awardee/FINDINGS.md#L31-L51](../../.scratch/kepengurusan-lintas-periode/browser-qa/awardee/FINDINGS.md#L31-L51), [CONFIRMED-DEFECTS.md#L390-L406](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L390-L406), [awardee/results.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/awardee/results.json) |
| **F2b** | `problemCount` dari respons unggah basi; `saveMappings()` hanya `setDetail(updated)` → "Simpan batch" disabled permanen | `historical-runtime` + `source-at-HEAD` | **OPEN**, satu paket dengan F2 — jangan frontend half-fix | [awardee/FINDINGS.md#L53-L60](../../.scratch/kepengurusan-lintas-periode/browser-qa/awardee/FINDINGS.md#L53-L60), `AwardeeImportManager.tsx` (`problemCount`, `saveMappings`) |

### 5.2 Galeri & revisi Program Kerja

Setiap baris memuat clause id stabil + berkas mentahnya.

| ID | Clause + actual | Kekuatan | Status | Bukti mentah |
|---|---|---|---|---|
| **D10** | `T10-V-01/c1-upload-six` **fail**: 6 unggahan "Berhasil", panel `0 dari 6`, `dbAssets=6`, `hasManagedGallery=false`; `T10-V-01/c4-cover-selection-blocked` **blocked**; `H1-gallery-room-double-subtraction` **confirmed** (berhenti di #4, ruang dikurangi dua kali) | browser + API + DB | **OPEN** | [program/results.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/results.json), [t10-six-uploads-not-adopted.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/t10-six-uploads-not-adopted.json), [t10-six-uploads-not-adopted.png](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/t10-six-uploads-not-adopted.png), [stage2-result.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/stage2-result.json) |
| **D13** | `T10-V-02/c5-published-gallery-baseline-until-promotion` **fail** + `T12-V-01/c1-draft-gallery-becomes-public` **fail**: penerbitan tidak mempromosikan baris STAGED; cermin `foto1..foto6` menyimpan kunci staging (`program/…webp`) yang **404**; publik `gallery=3` dari mirror rusak, `publicPageImages.images=0` | API + DB + HTML (screenshot: **tidak ada**) | **OPEN** | [stage5-result.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/stage5-result.json), [CONFIRMED-DEFECTS.md#L548](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L548) |
| **D14** | `T12-V-01/c4b-revision-copies-published-schedule` **fail** + `T10-V-02/c6a-revision-inherits-the-published-schedule` **fail**: revisi `{mode:null,label:null}` vs terbit `{mode:TEXT,label:"Setiap hari Senin"}`; submit → `400 "belum lengkap untuk diajukan"` | browser + API + DB | **OPEN** | [t12-revision-schedule-copied.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/t12-revision-schedule-copied.json), [stage4-result.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/stage4-result.json), [CONFIRMED-DEFECTS.md#L549](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L549) |
| **D15** | `T12-V-01/c11-revision-resubmitted` **fail**: `revisionRowStatus=REJECTED; active=[]; history=[]; panelButtons=[Ajukan revisi]`; server masih menerima perbaikan (`transition → 200`) → hanya jalur UI yang hilang | browser + API + DB | **OPEN** | [t12-rejected-revision-owner-view.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/t12-rejected-revision-owner-view.json), [CONFIRMED-DEFECTS.md#L550](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L550) |
| **D16** | `T10-V-01/c5a-multifile-lost-update` **fail**, `c5b-six-after-reload` **pass**: adopsi snapshot klien per unggahan. **Angka yang benar: 3 existing + 3 selected → 6 baris DB / 4 kartu (image-1,2,3,6)**; reload → 6. **Bukan** "4 DB / 2 UI" | browser + API + DB | **OPEN** | [t10-multifile-stale-state.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/t10-multifile-stale-state.json), [CONFIRMED-DEFECTS.md#L551](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L551) |
| **D17** | `T12-V-01/c5a-revision-gallery-request-on-open` **fail**, `H2b-reopened-revision-shows-live-gallery` **confirmed**, `H2c` **pass**: manager media revisi me-mount dari galeri live. **Valid pada revisi yang sudah punya aset** (2 baris revisi → 1 kartu live, 0 request media revisi). Pada revisi kosong, galeri terbit = titik awal yang **disengaja** | browser + API + DB | **OPEN**, rumusan dipersempit | [t12-hypothesis-b-reopen.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/t12-hypothesis-b-reopen.json), [CONFIRMED-DEFECTS.md#L552](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L552) |
| **D18** | `T10-V-01/c5c-thumbnails-render` **fail**: `thumbnails=6; broken=6`, semua `src` root-relative `/api/v1/programs/<id>/media/<assetId>/file` → 404 di origin web | browser + DB | **OPEN** | [stage2-result.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/program/evidence/stage2-result.json), [CONFIRMED-DEFECTS.md#L553](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L553) |
| **D11** | Owner Proker terbit melihat tombol `Setujui & terbitkan`/`Tolak` (`disabled:false`) yang kliknya mati; `POST /:id/publish` → **403** | browser + API | **OPEN** | [s22-owner-approval-affordance-observations.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/integration/evidence-f/s22-owner-approval-affordance-observations.json), [s22-01-owner-program-detail.png](../../.scratch/kepengurusan-lintas-periode/browser-qa/integration/evidence-f/s22-01-owner-program-detail.png), [CONFIRMED-DEFECTS.md#L491-L497](../../.scratch/kepengurusan-lintas-periode/browser-qa/CONFIRMED-DEFECTS.md#L491-L497) |

### 5.3 Rekonsiliasi angka klausa group D (wajib)

Per-scenario grouping = **74 klausa** (62 pass / 10 fail / 1 blocked / 1 confirmed). `totals` mendeklarasikan **75** (confirmed 2). Selisihnya **tepat satu klausa `H1-gallery-room-double-subtraction`** (confirmed) yang tidak ber-prefix skenario sehingga dikecualikan `byScenario` tetapi dihitung `totals`.

**Tulis:** 74 klausa terkelompok (62/10/1/1) **plus** 1 klausa hipotesis di luar grup = 75 total (62/10/1/2).
**Jangan tulis:** "74 dengan confirmed 2", atau "75" tanpa menjelaskan H1.

Tambahan: `qa/build-results.cjs#L19` sengaja me-relabel stage2 dari `T10-V-02/` ke `T10-V-01/`; raw `stage2-result.json` memakai label asli. Sebutkan **dua** label agar tidak tampak kontradiksi.

### 5.4 Observasi (bukan defect terbuka)

| ID | Isi | Catatan |
|---|---|---|
| **OBS-1** | Id DOM duplikat `#proker-proposal`/`#proker-lpj` saat editor revisi terbuka (`duplicateArtifactIds {proposal:2, lpj:2, mediaFile:1}`); `<label for>` slot kedua menunjuk input panel terbit | Jalur aksesibilitas; perlu namespace id |
| **OBS-2** | Galat pengajuan `ProgramActions` dirender tanpa `role="alert"` (panel lain memakai) | Perlu `role="alert"`/`aria-live` |
| **OBS-3** | Catatan penolakan hilang saat pemilik menyimpan perbaikan (`rejectionReason: null`, `REJECTED→DRAFT`) | **Kemungkinan disengaja** — jangan ubah tanpa keputusan produk |
| **OBS-4** | Berkas terhapus dibersihkan tertunda (GC periodik) | **Bukan bug** |
| **O1 awardee** | Halaman publik `/awardee` memakai `revalidate: 60` → approval bisa tampil ~60 detik terlambat | Observasi, bukan cacat |

### 5.5 Akun & kredensial

| ID | Klausa + actual | Kekuatan | Status | Bukti mentah |
|---|---|---|---|---|
| **B1** | Copy dialog: *"Setujui & terbitkan "&lt;title&gt;"? Tindakan ini menayangkannya ke publik."* dan sukses *"berhasil diterbitkan."* untuk aksi **kredensial internal**; `ReviewWorkspace.tsx#L325-L329`, `#L240` | rendered-UI + `source-at-HEAD` | **OPEN** (medium) | [t05-account-approval-misleading-publish-warning.png](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/evidence/t05-account-approval-misleading-publish-warning.png), [t06-reset-approval-confirm-copy.png](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/evidence/t06-reset-approval-confirm-copy.png), [accounts/results.json#L1044-L1062](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/results.json#L1044-L1062) |
| **B4** | 409 "Sudah ada akun … aktif" → item dikeluarkan dari antrean, pesan konflik hanya dirender di `detailActions` yang unmount saat item terakhir; halaman menampilkan "0 dari 1 pengajuan · Filter habis" padahal request masih **PENDING** di DB | rendered-UI + DB + `source-at-HEAD` | **OPEN** (medium) | [t05-approval-conflict-no-notice.png](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/evidence/t05-approval-conflict-no-notice.png), [accounts/results.json#L1104-L1122](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/results.json#L1104-L1122) |
| **B5** | List memakai status tersimpan, bukan status efektif waktu → "Tampilkan kredensial" tetap ditawarkan. **Observasi UI ini PREDATES fix**; sisi **server** sudah FIXED (API): `EXPIRED`, `expiredAt` set, ciphertext hilang | rendered-UI historis + DB + `source-at-HEAD` | **historical failure + source-supported candidate; PENDING_UI_RETEST** | [t04-expired-availability-denial.png](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/evidence/t04-expired-availability-denial.png), [accounts/results.json#L1123-L1140](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/results.json#L1123-L1140), [postfix-verification.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/private/postfix-verification.json) |
| **AC-4** | `T06-V-02/concurrent-submission-state`: tiga submit reset bersamaan satu operation key → `200,409,409`; **DB tepat 1 baris** → cacat **kontrak respons**, bukan kerusakan data | authenticated-API + DB | **OPEN** (low) | [api-companion/results.json#L725-L737](../../.scratch/kepengurusan-lintas-periode/browser-qa/api-companion/results.json#L725-L737), [t06-v02.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/api-companion/evidence/t06-v02.json) |
| **B2** | `T05-V-01` API-half: delivery pengajuan akun terikat ke Admin penyetuju (`is the requester=false`, `is the approving Admin Global=true`) | authenticated-API + DB (pra-fix) | **SOURCE FIX**; handover CREATE **PENDING_TARGETED_API_UI_RETEST** | [accounts/results.json#L1063-L1103](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/results.json#L1063-L1103), [api-companion/evidence/t05-api.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/api-companion/evidence/t05-api.json), [postfix-verification.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/private/postfix-verification.json) |
| **B3/B6** | Requester 403 + admin 403 WRONG_RECIPIENT; `/cms-credential-resets/mine` `pending:null history:[]` padahal DB APPROVED | authenticated-API + DB + UI | **SOURCE FIX**; runtime pasca-fix hanya jalur RESET (API) | [postfix-verification.json](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/private/postfix-verification.json), [accounts/verify-postfix.cjs](../../.scratch/kepengurusan-lintas-periode/browser-qa/accounts/verify-postfix.cjs) |

**Jangan generalisasi B2/B3/B6** menjadi satu grup "runtime fixed": yang benar-benar diuji pasca-fix hanya **RESET (D3/D4)**; itu tidak otomatis membuktikan **B2 pada jalur CREATE account-request**.

### 5.6 Koreksi kutipan yang wajib diwariskan

| Jangan tulis | Tulis |
|---|---|
| D6 terverifikasi / D6 provisioning | D6 = **`POST /v1/cms-accounts`**; `verify-d6-replay.cjs` menembak `POST /v1/cms-account-requests` → **probe tidak valid untuk D6**; fix source (`asReplay<T>()`), target **NOT_RUNTIME_REVERIFIED** |
| D1 fixed & verified | Fix source ada (`periodScopeFilterFor`); bukti **API-only** (`200` + "zero Division drift", tanpa bukti Divisi baru/berubah); **UI re-click PENDING** |
| D3/D4/D5 browser-verified | Ketiganya **API-only** (:5102 via `verify-postfix.cjs`); UI menunggu restart stack |
| D12 = paritas browser | D12 = **HTTP-render** (kontrol tanpa cookie `401` → rute `200`); screenshot yang ada justru kondisi **pra-fix 404**; bandingkan visual dengan `/program/<id>` belum pernah diambil |
| D9 RED→GREEN satu probe | D9 = **historical failure** (bukti terpisah: NEW published 0, enam baris tetap DRAFT) **+ post-fix GREEN**. `d9-prefix-RED-baseline.json` `400` adalah **CONFOUNDED D8** (tabel mapping hilang) — bukan isolated red D9 |
| D2 group F | Retraction: group F menarik klaim D2-nya (harness error). **D2 group E tetap sah** (nol kontrol target + render crash) dan sudah diperbaiki. Jangan kutip teks D2 group F |
| Produksi `tags=0` = tidak pernah ada write | `isolation-proof.json` hanya menghitung 0 baris bertag saat pengukuran; **bukan** bukti forensik. Audit tidak mengakses DB |
| Agregat news-correction = capaian T13 | `total 57 / pass 46 / fail 10 / blocked 1` **mencakup T14**. Capaian T13 = `T13-V-01` **14/14** |
| Galeri "6 DB / 2 UI" | **6 DB / 4 kartu (1,2,3,6)**, reload 6 |
| D17 "revisi kosong itu bug" | Defect hanya pada revisi yang **sudah** punya aset |
| Perilaku :5100 = kondisi kini | Itu observasi historis proses pra-`prisma generate`/restart, **bukan** deskripsi runtime saat ini |

---

## 6. Status skema, migrasi, dan risiko rilis

- **Migrasi:** 22/22 pernah diterapkan ke DB operasional dengan approval pemilik (60 `nameKey`, 3 scope key, zero row loss, backup terbukti restorable) — **pernyataan historis dari artefak**, bukan pembacaan DB saat audit ini.
- **Diskrepansi dev vs produksi:** DB dev `genbi_jatim` **tidak** punya tabel `membership_import_mapping`; dev dan produksi berbeda keadaan skema. Ini **observasi lama yang menunggu verifikasi baru** — jangan diklaim sebagai keadaan DB saat ini tanpa pembacaan.
- **D8/F1:** `@@map("membership_import_mapping")` sudah ada; bukti client-level ada; **status pasca-`prisma generate` + restart tidak diklaim**.
- **Backfill `foto1..foto6`:** direhearsal mode laporan di klon, **belum dijalankan** di produksi; idempoten.

---

## 7. Gap bukti yang konkret (belum tersedia)

| # | Gap | Dampak |
|---|---|---|
| G1 | Tidak ada verifikasi ulang **browser** pasca-fix untuk D1, D3, D4, D5, B5, B2-CREATE | Fix tidak boleh disebut selesai di UI |
| G2 | Tidak ada smoke **28 route admin** (27 protected + 1 login); group D hanya 5/28 (≈18%) | "Seluruh admin" belum terbukti |
| G3 | Tidak ada bukti **D9 murni** tanpa confound tabel mapping | Klaim D9 hanya bisa lewat pasangan historical+green |
| G4 | Tidak ada percobaan **login nyata** yang membuktikan password lama mati | Klausa recovery belum tertutup |
| G5 | Tidak ada bukti screenshot pasca-fix **D12** paritas visual | D12 hanya HTTP-level |
| G6 | **D13 tanpa screenshot** sama sekali | Kekuatan bukti API+DB+HTML saja |
| G7 | Screenshot **belum dibuka** untuk D14, D15, OBS-2 | Isi tidak diklaim |
| G8 | Onboarding operasional (akun sekretaris 2026/2027 nyata) **belum dibuktikan** | Bukan penghalang fase 6: fase 6 dijalankan pada **klon + fixture** (6 divisi + akun sekretaris divisi dapat dibuat sendiri); yang belum terbukti adalah onboarding operasional, bukan kemampuan teknisnya |
| G9 | Matriks viewport/keyboard lintas 28 route belum lengkap. Sebagian sudah tersentuh: viewport `390x844` dan `1440x900` dipakai `integration/f-s18-public-surface.cjs`, dan klausa `Desktop and narrow mobile` di `f-build-scenario-map.cjs#L326` berstatus `pass` (permukaan publik + `/admin/data`) | **Tablet 768**, **keyboard-only**, **focus error**, dan **reorder non-drag** belum; cakupan belum menyeluruh lintas 28 route |
| G10 | *(resolved)* `coverage.md` dan `coverage.json` sudah sinkron di rev-2 | Tidak lagi menjadi gap |

---

## 8. Di mana bukti mentah berada (dan apa batasnya)

Semua artefak mentah berada di `.scratch/`, yang **di-ignore git** ([.gitignore:110](../../.gitignore)). Konsekuensinya:

- Tautan ke `.scratch/**` **hanya bisa dibuka di mesin lokal pemilik repo**; di clone lain tautan itu mati.
- Dokumen ini karena itu **tidak menyalin** isi mentah (tidak ada token, cookie sesi, kata sandi, atau data pribadi). Angka dan kutipan sudah disanitasi.
- Untuk mengakses lokal: `.scratch/kepengurusan-lintas-periode/browser-qa/**` (bukti wave) dan `.scratch/admin-plan-audit/**` (laporan auditor).
- `browser-qa` di root adalah junction menuju `.scratch/kepengurusan-lintas-periode/browser-qa`.

## 9. Batas dokumen ini

1. Tidak ada runtime/DB/browser baru; ia mensintesis artefak tersimpan + pembacaan source.
2. Status runtime yang dikutip adalah **historis**; "cocok source kini" ≠ "terbukti jalan".
3. Seluruh angka kategori diambil dari laporan auditor; tidak ada rollup baru yang diciptakan di sini.
4. Rencana perbaikan & acceptance ada di [rencana perbaikan dan pengujian admin](../plans/perbaikan-dan-pengujian-admin.md).
