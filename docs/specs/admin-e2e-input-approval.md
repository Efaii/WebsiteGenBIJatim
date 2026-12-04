# Tutup gap audit permukaan CMS: input dan approval end-to-end tanpa coding

- **Jenis:** spec implementasi (ditulis dari hasil audit, bukan audit ulang).
- **Sumber:** [audit bukti kesiapan seluruh permukaan admin](../reports/audit-bukti-admin.md) dan [rencana perbaikan dan pengujian admin](../plans/perbaikan-dan-pengujian-admin.md).
- **HEAD acuan:** `e68af55` (`feat(kepengurusan): kelola periode, program kerja, awardee, dan berita tanpa coding`).
- **Konteks induk:** issue #106 (redesign lima halaman admin) dan #114 (kepengurusan lintas periode tanpa coding) — keduanya **tidak** diubah oleh spec ini.

---

## Problem Statement

Platform ini disiapkan untuk **periode kepengurusan berikutnya**. Pengurus selanjutnya kemungkinan **tidak punya latar belakang informatika**, jadi seluruh input data dan pengelolaan konten harus bisa diselesaikan lewat antarmuka web — bukan lewat kode, seed script, atau query database. Itu janji produknya, dan audit terbaru menyimpulkan janji itu **belum terbukti utuh**.

Yang menghambat, menurut audit:

- **Blocker impor Awardee (F2 + F2b).** Operator memetakan Divisi, layar menyatakan "batch siap disimpan", tetapi commit ditolak `400 BLOCKING_ROWS`. Sebabnya server tidak menyegarkan klasifikasi/counter tersimpan saat pemetaan disimpan, sementara halaman detail menghitung ulang — dua sumber kebenaran yang berbeda. Di sisi UI, tombol "Simpan batch" bisa disabled permanen karena jumlah baris bermasalah dihitung dari respons unggah yang basi.
- **Galeri Program Kerja (D10, D13, D16, D17, D18, H1).** Enam unggahan dilaporkan "Berhasil" tetapi panel tetap `0 dari 6`; thumbnail menembak URL yang 404 di origin web; unggahan paralel saling menimpa; membuka revisi tidak memuat galeri revisi; dan **penerbitan tidak mempromosikan gambar draft ke permukaan publik**, sehingga dokumentasi Program kerja yang sudah diunggah tidak pernah tampil.
- **Revisi Program Kerja (D14, D15).** Revisi dibuat tanpa menyalin kolom jadwal terbit, sehingga pengajuan gagal `400 "belum lengkap untuk diajukan"` walau pemilik tidak mengubah jadwal apa pun. Revisi yang ditolak tidak punya jalur UI untuk diperbaiki dan diajukan ulang, padahal server sudah menerimanya.
- **Akun dan kredensial (B1, B2, B4, B5, AC-4).** Dialog persetujuan kredensial memakai bahasa "terbitkan"/"tayang publik" untuk aksi internal; konflik 409 mengeluarkan item dari antrean dan pesannya hilang padahal pengajuan masih `PENDING` di database; daftar kredensial memakai status tersimpan, bukan status efektif menurut waktu; handover pengajuan akun `CREATE` belum diuji pasca-fix; dan tiga submit bersamaan menghasilkan `200,409,409`.
- **Bukti yang belum ada (G1–G9).** Belum ada verifikasi ulang browser pasca-fix, belum ada smoke 28 route admin (baru 5/28 ≈ 18%), belum ada percobaan login nyata yang membuktikan password lama mati, dan matriks viewport/keyboard belum lengkap.

Akibatnya, seseorang yang tidak bisa membaca kode **tidak dapat menyelesaikan pekerjaannya sendiri**, dan risiko terbesarnya konkret: data periode **2026/2027** tidak bisa diisi penuh dari UI.

## Solution

Menutup gap audit tersebut, dengan aturan besi yang diwarisi dari rencana audit dan berlaku untuk semua pekerjaan di spec ini:

1. **Regresi merah dulu, baru fix** — pada seam yang sama, harus gagal sebelum dan lulus sesudah.
2. **Bukti per klausa** — screenshot + network + state database, pada **peran nyata**.
3. **UI dan API langsung dibedakan** di setiap laporan hasil.
4. **Tidak ada `NOTRUN`/`SKIP`/`BLOCKED`** pada klausa keamanan atau inti saat menyatakan selesai.
5. **N/A kebijakan ≠ fitur hilang.**
6. **Placeholder blocked tidak menular.**
7. Tidak ada operasi DB produksi, migrasi, backfill, pembuatan akun nyata, atau deployment tanpa approval terpisah dari pemilik.
8. Tanpa paket baru kecuali benar-benar diperlukan.

Hasil yang dijanjikan: **setiap baris matriks peran di bawah bisa diselesaikan operator lewat UI, dengan bukti**, termasuk Periode 2026/2027 yang dibuat dan diisi dari antarmuka.

| Aktor | Alur yang harus lolos lewat UI |
|---|---|
| Admin global | buat Periode dan Divisi, setujui akun, setujui konten, koreksi periode tertutup |
| Sekretaris umum | input Berita, input/impor Awardee, ajukan akun Sekretaris divisi, serahkan kredensial |
| Sekretaris divisi | input Program kerja (editor, jadwal, dokumen, galeri), input Berita, ajukan revisi |

## User Stories

1. As an Admin global, I want membuat Periode baru berlabel `2026/2027` lewat UI, so that saya dapat menyiapkan kepengurusan periode berikutnya tanpa menyentuh kode atau database.
2. As an Admin global, I want mengelola Komisariat, Divisi, dan Periode dari UI, so that struktur organisasi periode baru tidak bergantung pada developer.
3. As an Admin global, I want membuat akun Sekretaris umum untuk satu komisariat-periode, so that akun operasional pertama periode itu ada tanpa coding.
4. As an Admin global, I want menyetujui pengajuan akun Sekretaris divisi, so that enam divisi bisa mulai bekerja.
5. As an Admin global, I want melihat dan menyetujui pengajuan akun yang masih `PENDING` walau terjadi konflik 409, so that tidak ada pengajuan yang hilang dari antrean.
6. As an Admin global, I want pesan konflik tetap terlihat setelah item terakhir keluar dari filter, so that saya tahu apa yang sebenarnya terjadi.
7. As an Admin global, I want dialog persetujuan kredensial tidak menyebut "terbitkan" atau "tayang publik", so that saya tidak salah mengira sedang menerbitkan konten.
8. As an Admin global, I want daftar kredensial memakai status efektif menurut waktu, so that kredensial kedaluwarsa tidak ditawarkan untuk dibuka.
9. As an Admin global, I want endpoint pembuatan akun langsung terbukti idempoten, so that percobaan ulang jaringan tidak membuat akun ganda.
10. As a pengaju akun, I want submit ulang dengan `operationKey` identik dianggap replay sukses, so that saya tidak menerima 409 untuk aksi saya sendiri.
11. As a pengaju akun, I want payload berbeda dengan `operationKey` sama tetap ditolak 409, so that konflik nyata tidak tersamarkan.
12. As a Sekretaris umum, I want menerima kredensial Sekretaris divisi yang saya ajukan sebagai pengaju, so that serah terima tidak bergantung pada Admin global.
13. As a Sekretaris divisi, I want login pertama diwajibkan mengganti password, so that kredensial sementara tidak bisa dipakai orang lain.
14. As a pemilik produk, I want pembuktian lewat percobaan login nyata bahwa password lama sudah tidak berlaku, so that klausa pemulihan kredensial benar-benar tertutup.
15. As a Sekretaris umum, I want mengimpor Awardee dari Excel dengan dropdown Komisariat dan Periode yang terpisah, so that saya tidak salah menaruh data pada scope yang salah.
16. As a Sekretaris umum, I want menyimpan pemetaan Divisi lalu langsung dapat melakukan commit pada preview yang sama, so that batch bermapping bisa masuk tanpa mengulang unggah.
17. As a Sekretaris umum, I want tombol "Simpan batch" aktif tepat setelah pemetaan tersimpan, so that saya tidak terjebak pada tombol yang mati.
18. As a Sekretaris umum, I want baris `UNCHANGED` tidak dianggap kesalahan, so that pemetaan yang tidak berubah tidak memblokir batch.
19. As an operator CMS, I want batch dengan baris bermasalah ditolak utuh, so that tidak pernah ada commit sebagian.
20. As a Sekretaris umum, I want input Awardee manual, so that anggota yang tidak ada di Excel tetap bisa didaftarkan.
21. As a Sekretaris umum, I want versi publik lama tetap tampil selama review berjalan, so that data publik tidak kosong saat approval tertunda.
22. As a Sekretaris divisi, I want membuat Program kerja dengan editor, jadwal, dan dokumen, so that program divisi saya terdokumentasi lengkap.
23. As a Sekretaris divisi, I want mengunggah enam gambar dokumentasi dan memilih salah satunya sebagai cover, so that dokumentasi program tampil di permukaan publik.
24. As a Sekretaris divisi, I want panel galeri melaporkan jumlah gambar yang benar, so that saya tahu unggahan saya benar-benar teradopsi.
25. As an operator CMS, I want unggahan ke-7 ditolak dan unggahan ke-6 diterima, so that batas enam gambar konsisten.
26. As an operator CMS, I want thumbnail galeri benar-benar tampil, so that saya bisa memverifikasi gambar sebelum mengajukan.
27. As an operator CMS, I want unggahan paralel tidak saling menimpa, so that jumlah kartu sama dengan jumlah baris di database.
28. As an operator CMS, I want membuka revisi langsung melihat galeri revisi, so that saya tidak perlu menekan "Muat ulang".
29. As an operator CMS, I want penerbitan mempromosikan gambar draft ke permukaan publik, so that dokumentasi yang sudah diunggah tidak hilang saat terbit.
30. As a pemilik Program kerja, I want mengajukan revisi tanpa mengetik ulang jadwal yang tidak saya ubah, so that pengajuan tidak gagal karena field yang seharusnya diwarisi.
31. As a Sekretaris divisi, I want memperbaiki revisi yang ditolak lalu mengajukan ulang pada baris yang sama, so that saya tidak perlu memulai dari nol.
32. As a pemilik Program kerja, I want tidak melihat tombol keputusan yang akan ditolak 403, so that saya tidak menekan tombol yang mati.
33. As a pemilik Program kerja, I want versi terbit tetap utuh selama revisi ditolak, so that perbaikan tidak menurunkan kualitas data publik.
34. As a pengguna pembaca layar, I want galat transisi diumumkan lewat `role="alert"`, so that kegagalan tidak senyap.
35. As a pengguna keyboard, I want setiap id input unik dan setiap label menunjuk input di panelnya sendiri, so that panel revisi dan panel live tidak saling mencuri fokus.
36. As an Admin global, I want Proposal dan LPJ tetap privat dan hanya bisa diunduh peran berhak, so that dokumen internal tidak bocor.
37. As an Admin global, I want menutup Periode dan memastikan semua jalur tulis tertutup, so that histori tidak berubah setelah periode selesai.
38. As an Admin global, I want melakukan koreksi pada periode tertutup dengan alasan yang tercatat, so that kesalahan bisa diperbaiki tanpa membuka kunci.
39. As a Sekretaris, I want tetap bisa menulis Berita setelah Periode ditutup, so that liputan tidak berhenti.
40. As a pemilik produk, I want smoke seluruh 28 route admin, so that klaim "seluruh admin jalan" punya dasar.
41. As a pemilik produk, I want verifikasi ulang di browser untuk fix yang selama ini hanya dibuktikan di API, so that tidak ada fix yang disebut selesai tanpa retest.
42. As a pemilik produk, I want matriks viewport 390/768/1440 plus navigasi keyboard, so that CMS bisa dipakai dari perangkat apa pun.
43. As a pemilik produk, I want regresi Berita tetap 14/14 hijau, so that perbaikan admin tidak merusak kanal konten.
44. As a pemilik produk, I want Periode 2026/2027 benar-benar terisi lewat UI, so that onboarding operasional periode berikutnya terbukti, bukan diasumsikan.
45. As an auditor, I want setiap klaim disertai bukti browser + network + state DB, so that laporan bisa dipercaya tanpa mengulang audit.
46. As a developer, I want test yang selama ini tidak dijalankan runner ikut dijalankan, so that "suite hijau" tidak menyesatkan.
47. As a developer, I want regression yang benar-benar merah sebelum fix, so that perbaikan tidak sekadar menutupi gejala.
48. As an operator baru tanpa latar informatika, I want menyelesaikan seluruh alur input dan approval tanpa bantuan developer, so that sistem ini benar-benar bisa diwariskan.

## Implementation Decisions

Semua keputusan di bawah berasal dari audit + rencana yang sudah ada; yang saya tambahkan adalah keputusan teknis yang belum eksplisit di sana, ditandai **"Keputusan spec"**.

### Workstream 0 — Testbench (prefactor, dikerjakan lebih dulu)

- Pin HEAD `e68af55`; catat baseline dan diff (`git status --porcelain`, `git diff --stat`) sebelum dan sesudah — bukan klaim "bersih".
- **DB guard:** resolusi/parse URL koneksi, lalu tolak database operasional; wajib host lokal + nama DB klon + flag eksekusi eksplisit. Bukan hanya mengandalkan env shell.
- **Klon + fixture sintetis** berprefix: ≥ 2 Komisariat (untuk uji cross-scope), 6 Divisi, dan > 2 Periode lama.
- **Daftarkan test yang selama ini tidak dieksekusi runner:** lima berkas test web (paritas jadwal CMS, rich-text, rich-text legacy, artefak T11, revisi T12) dan tiga berkas integration API (kredensial T04, pengajuan akun T05, reset kredensial T06). Tanpa ini, klaim "suite hijau" tidak jujur.
- Isolasi storage, berkas privat, unduhan, screenshot, dan profil browser di bawah root milik test.
- **Keputusan spec — satu seam utama.** Formalitaskan satu harness HTTP yang menjalankan API terhadap DB klon dan menjalankan skenario, lalu menangkap status, payload, dan state DB. Ini menggantikan puluhan skrip verifikasi ad-hoc yang sekarang tersebar, dan menjadi **satu-satunya seam** untuk semua perbaikan defect. Alasannya: defect audit hampir semuanya berupa divergensi tulis-vs-baca dan otorisasi, yang hanya muncul di seam yang benar-benar menyentuh persistence dan authorization — bukan di seam domain murni maupun di pembacaan source.
- Seam kedua hanya dipakai untuk klaim yang memang klaim UI: seam browser (pola skrip browser yang sudah dipakai repo) untuk acceptance per peran dan aksesibilitas. Justifikasinya: janji "tanpa coding" adalah janji tingkat UI, sehingga lolos di API saja tidak cukup.

### Workstream 1 — Impor Awardee (F2 + F2b, satu paket)

- **Akar F2:** pemetaan tersimpan hanya menulis baris mapping, tanpa menulis ulang klasifikasi/`errorCode` per baris maupun counter ringkasan preview; sementara commit membaca nilai **tersimpan**, dan halaman detail menghitung ulang dari mapping. Dua sumber kebenaran itu yang berbeda.
- **Keputusan spec:** jalur penyimpanan pemetaan harus **menghitung ulang dan mempersist** klasifikasi per baris + counter ringkasan **di dalam transaksi yang sama** dengan penulisan mapping, sehingga gerbang commit dan pembacaan detail melihat keadaan yang sama. Alternatif — membuat commit menghitung ulang dari mapping — **ditolak**, karena itu mengubah makna gerbang dan berisiko menyembunyikan baris yang memang memblokir.
- **Akar F2b:** jumlah baris bermasalah di UI dihitung dari respons unggah yang tidak pernah disegarkan; penyimpanan pemetaan hanya memperbarui detail, bukan sumber angka itu.
- **Keputusan spec:** satu sumber angka untuk UI dan gerbang. UI tidak boleh punya perhitungan sendiri yang bisa berbeda dari server.
- **Aturan paket:** F2 dan F2b **satu perubahan yang lulus bersama**; dilarang frontend half-fix.
- **Kontrak API:** `PATCH /api/v1/membership-imports/:id/mappings` harus mengembalikan keadaan yang **sama** dengan yang akan dibaca `POST /api/v1/membership-imports/commit` untuk preview itu.
- Acceptance: preview dengan satu Divisi tak dikenal → simpan pemetaan → `GET` detail dan `POST /commit` pada preview yang sama; sebelum fix commit wajib `400 BLOCKING_ROWS`, sesudah fix `200`; `UNCHANGED` bukan error; tidak ada commit sebagian; pemetaan tidak bocor lintas Komisariat/Periode.

### Workstream 2 — Media dan galeri Program kerja (D10, H1, D18, D16, D17, D13)

**Lima akar berbeda. Satu perbaikan tidak menyelesaikan yang lain — dilarang half-fix.**

- **D10 — satu sumber kebenaran untuk galeri terkelola.** Proyeksi CMS memakai flag `hasManagedGallery` yang **tidak pernah disetel oleh jalur unggah**; flag hanya ditulis oleh jalur patch/delete media dan promosi revisi. Akibatnya panel melaporkan `0 dari 6` walau enam baris ada. **Keputusan spec:** jalur unggah menandai galeri sebagai terkelola pada transaksi yang sama, untuk cakupan program saja. Proyeksi CMS sudah benar dan **tidak diubah**.
  > **Koreksi saat implementasi.** Draf awal spec ini menuduh proyeksi publik "memperlakukan galeri kelolaan sebagai ada anggota tersaji". Setelah membaca `domain/public-program.ts`, perilaku itu ternyata **disengaja**: `programDocumentation` memakai `hasManagedGallery: managed !== null && managed.length > 0` atas baris yang benar-benar tersaji, dengan alasan eksplisit "yang sedang tayang tetap versi sebelumnya". Itu bukan cacat dan tidak boleh diubah. Yang benar-benar salah adalah D13 di bawah: penerbitan tidak pernah mempromosikan berkas `STAGED`, sehingga galeri kelolaan tidak pernah menjadi tersaji dan proyeksi publik selamanya jatuh ke galeri warisan. **T05 harus memperbaiki promosi, bukan proyeksi.**
- **H1 — aritmetika ruang slot.** Ruang dikurangi dua kali: sekali dari jumlah gambar tersimpan, sekali lagi dari entri unggahan yang belum selesai, sementara entri "Berhasil" tidak pernah dibuang dari state. **Keputusan spec:** ruang dihitung hanya dari himpunan tersimpan + entri yang benar-benar belum selesai.
- **D18 — URL aset staging.** URL staging berbentuk root-relative ke origin API, sementara origin web tidak melayani `/api/v1/*` dan tidak punya rewrite. **Keputusan spec:** setiap URL yang dirender admin harus dapat dimuat pada origin yang merendernya. Untuk aset staging yang butuh sesi CMS, jangan mengandalkan URL mentah — sajikan lewat jalur same-origin yang membawa sesi (proksi web atau pengambilan terautentikasi lalu blob). Tambahkan invarian: **setiap URL aset yang dirender permukaan admin harus resolve di origin permukaan itu.**
- **D16 — adopsi state monotonik.** Unggahan dipicu paralel dan respons yang lebih tua bisa mendarat belakangan, menghapus hasil unggahan berikutnya. **Keputusan spec:** adopsi state harus monotonik — respons dari permintaan yang lebih tua tidak boleh menimpa keadaan yang lebih baru (urutan/versi per himpunan aset).
- **D17 — scope revisi saat mount.** Pengelola media tidak memuat scope revisi saat mount ketika konteks revisi terisi; ia menampilkan galeri live sampai operator menekan "Muat ulang". **Keputusan spec:** muat scope revisi saat mount bila konteks revisi ada; fallback ke galeri terbit hanya bila revisi belum punya aset (perilaku fallback ini disengaja).
- **D13 — promosi saat publikasi.** Penerbitan hanya mengubah status; baris `STAGED` tidak dipromosikan dan cermin `foto1..foto6` menyimpan kunci staging yang tidak dilayani permukaan publik. Satu-satunya jalur promosi yang benar hari ini ada di alur revisi. **Keputusan spec:** ekstrak satu primitif promosi (privat→publik + penulisan cermin dengan kunci publik) dan pakai ulang di **kedua** jalur penerbitan. Cermin legacy tidak boleh pernah menyimpan kunci staging.
- Acceptance: enam gambar termasuk cover; gambar ke-7 ditolak; promosi atomik + rollback; tidak ada kebocoran aset privat; revisi pengganti galeri tetap benar.

### Workstream 3 — Revisi Program kerja dan aksesibilitas (D14, D15, OBS-1, OBS-2, D11)

- **D14.** Pembuatan revisi membentuk salinan dari snapshot teks saja, sedangkan penulisan jadwal mengembalikan objek kosong ketika mode/endpoint/label tidak dikirim — jadi kolom jadwal revisi tetap kosong dan pengajuan gagal. **Keputusan spec:** pembuatan revisi menyalin **seluruh** kolom jadwal terbit (mode + endpoint + label + tanggal mulai/selesai), mengikuti pola yang sudah dipakai jalur koreksi. **Jangan** mengubah semantik penulisan jadwal yang ada, karena perilaku "tidak mengirim field jadwal" sudah teruji dan dipakai jalur lain.
- **D15.** Status `REJECTED` sengaja di luar daftar status aktif, sehingga permukaan baca pemilik tidak pernah menampilkan baris itu; server sendiri sudah mengizinkan penyuntingan dan transisi `REJECTED → DRAFT|SUBMITTED`. **Keputusan spec:** perbaiki **permukaan baca** — sediakan jalur sunting + ajukan ulang pada baris yang sama, tanpa mengubah mesin status. Ini gap UI, bukan gap domain.
- **OBS-1.** Id input dokumen dan galeri dibangun dari string tetap tanpa namespace, sementara komponen yang sama dirender pada panel live dan panel revisi. **Keputusan spec:** namespace id per cakupan (live vs revisi), lalu assert bahwa setiap `label for` menunjuk input di panelnya sendiri.
- **OBS-2.** Blok galat transisi tidak diumumkan ke pembaca layar. **Keputusan spec:** tambahkan `role="alert"`/`aria-live` pada blok galat, konsisten dengan panel lain yang sudah memakainya.
- **D11.** Panel keputusan memakai sinyal `canManage` dari server, yang benar juga untuk **pemilik** Program kerja, sehingga pemilik melihat tombol keputusan yang kliknya ditolak 403. **Keputusan spec:** teruskan sinyal peran approver ke panel (kontrak state revisi saat ini hanya membawa `canManage`), sembunyikan afordansi keputusan dari non-Admin global, dan **biarkan server tetap otoritatif**.
- Acceptance: revisi berjadwal teks bisa diajukan tanpa retype; revisi ditolak → diperbaiki → diajukan ulang → disetujui; id dokumen unik; galat diumumkan; pemilik tidak melihat tombol 403.

### Workstream 4 — Akun, kredensial, dan konflik (D6, B2, AC-4, B1, B4, B5, D1/D3/D4/D5, login nyata)

- **D6.** Probe lama menembak endpoint pengajuan akun, bukan endpoint pembuatan akun langsung, sehingga hasilnya tidak sah untuk D6. **Keputusan spec:** retest replay pada `POST /api/v1/cms-accounts` dengan HTTP nyata, membuktikan `replayed: true` dan id yang sama.
- **B2.** Handover pengaju pada approval **pengajuan akun** belum diuji pasca-fix; bukti yang ada hanya jalur RESET dan **tidak boleh** digeneralisasi. **Keputusan spec:** uji terarah pada jalur CREATE: `recipientAccountId` adalah pengaju, pengaju dapat membuka sekali, Divisi lain tetap ditolak.
- **AC-4.** Perilaku `200,409,409` adalah cacat **kontrak respons**, bukan kerusakan data (DB tepat satu baris). **Keputusan spec:** pisahkan dua acceptance — (a) `operationKey` identik → `200` dengan id yang sama (replay pemenang); (b) payload berbeda → `409` (konflik nyata). DB tetap tepat satu baris.
- **B1.** **Keputusan spec:** copy dialog persetujuan akun dan reset tidak boleh menyebut "terbitkan" atau "tayang publik"; verifikasi pada dua dialog di browser.
- **B4.** **Keputusan spec:** pesan konflik 409 dipindahkan ke level halaman/banner agar tetap terlihat ketika item terakhir keluar dari antrean, dan item yang masih `PENDING` tidak boleh hilang dari antrean.
- **B5.** **Keputusan spec:** daftar memakai status **efektif menurut waktu**, bukan status tersimpan; verifikasi dengan baris kedaluwarsa hasil seed.
- **D1/D3/D4/D5 dan B2-CREATE.** Bukti lama hanya level API. **Keputusan spec:** verifikasi ulang di browser setelah stack bersama di-restart, dengan id sesi nyata.
- **Login nyata.** **Keputusan spec:** klausa "password lama tidak berlaku" dibuktikan lewat **percobaan login nyata**, bukan konstruksi hash + sesi + grant.
- Acceptance: satu akun per scope setelah transaksi berlomba; password/sesi/grant lama tidak berlaku + kredensial sementara baru berfungsi + wajib ganti; pratinjau terautentikasi, `noindex`, dan draft tidak pernah publik; tidak ada kebocoran rahasia di log/URL/respons.

### Workstream 5 — Close guard, koreksi media, Berita, dan smoke seluruh admin

- **Close guard semua jalur tulis:** UI yang baru dibuka, formulir yang sudah terbuka sebelum penutupan, API langsung, unggah, impor, submit, revisi, dan aksi antrean basi — semuanya tetap diblokir; operasi pada Periode terbuka tetap normal.
- **Gap cakupan koreksi media:** halaman koreksi hanya memuat field teks. **Keputusan spec:** putuskan cakupannya sebagai pekerjaan terpisah **atau** dokumentasikan batasnya secara eksplisit; **jangan** menandainya sudah diuji.
- **Regresi Berita:** pertahankan 14/14 klausa yang sudah lulus, tambahkan meta `noindex` pada pratinjau, dan pastikan kanal pusat tetap berjalan.
- **Smoke 28 route admin** (27 route terproteksi + 1 login). Setiap route: peran berhak mendapat `200` dengan judul benar; peran tak berhak mendapat panel/redirect; aksi utama → simpan → pratinjau → muat ulang → permukaan publik; keadaan loading/kosong/galat-terulang dibedakan; fokus dan `role=alert` diperiksa.
- Route dengan bukti parsial (Beranda, Profil, FAQ, dashboard, Data, Awardee, Berita, ketiga Persetujuan, Koreksi, Sistem akun, Ganti password) targetnya **melengkapi bukti per klausa**, bukan memulai dari nol.

### Workstream 6 — End-to-end per peran, browser nyata

Urutan akun bersifat **wajib** dan mencerminkan realitas organisasi:

1. Admin global membuat Periode baru (label belum ada di source) **lewat UI**.
2. Admin global membuat/menyetujui akun **Sekretaris umum**.
3. Serah terima kredensial Sekretaris umum + login pertama → **wajib ganti password**.
4. Sekretaris umum menyiapkan **6 Divisi**, lalu mengajukan **6 akun Sekretaris divisi**.
5. Admin global menyetujui keenamnya; **pengaju (Sekretaris umum)** menyerahkan tiap kredensial; setiap Sekretaris divisi login pertama → wajib ganti password.
6. Reset kredensial: pengaju meminta, Admin menyetujui, kredensial baru tampil sekali, password/sesi/grant lama mati (**percobaan login nyata**).
7. Siklus konten: buat → tolak → perbaiki → ajukan ulang → setujui → versi live; pratinjau publik sebelum terbit; draft tidak pernah publik.
8. Awardee manual + impor Excel, termasuk skenario pemetaan setelah Workstream 1.
9. Tutup Periode; pastikan semua jalur tulis tertutup dan **Berita tetap jalan**; riwayat lintas > 2 Periode tetap terbaca.

Acceptance: peran nyata, browser nyata; setiap klaim disertai screenshot + network + state DB; tidak ada langkah yang "diselesaikan" lewat shortcut DB/API tanpa label.

### Workstream 7 — Verifikasi rilis

- Developer checks lengkap: suite test **API dan web** (termasuk berkas yang baru didaftarkan), `tsc --noEmit` untuk API dan web, lint permukaan yang berubah, integration nyata pada DB uji klon, dan **production build** — masing-masing dengan exit status nyata.
- Restore rehearsal pada fixture backup terisolasi.
- Security: matriks unduhan Proposal/LPJ, sesi, rahasia, cross-tenant, `no-store`.
- Evidence tersanitasi (tanpa token/cookie/log privat); raw tetap di area yang di-ignore git.
- Review independen **ulang setelah perbaikan diimplementasikan**, mencakup bukti runtime Workstream 0–6. Review dokumen yang sudah ada **tidak** memenuhi syarat ini.
- Deployment ke lingkungan nyata: **opsional**, butuh approval terpisah.

### Kontrak API yang disentuh

- `PATCH /api/v1/membership-imports/:id/mappings` — harus menyisakan keadaan yang sama dengan yang dibaca gerbang commit.
- `POST /api/v1/membership-imports/commit` — `400 BLOCKING_ROWS` hanya bila klasifikasi tersimpan benar-benar memblokir.
- `POST /api/v1/programs/:id/publish` dan transisi publikasi revisi — keduanya memakai primitif promosi media yang sama.
- `POST /api/v1/programs/:id/revisions` — menyalin seluruh kolom jadwal terbit.
- `GET /api/v1/programs/:id/revision-state` — menampilkan revisi `REJECTED` kepada pemiliknya dan membawa sinyal peran approver.
- `POST /api/v1/cms-accounts` — replay idempoten yang terbukti.
- Approval pengajuan akun — `recipientAccountId` adalah pengaju.
- Submit reset kredensial — `operationKey` identik menghasilkan replay `200`, payload berbeda menghasilkan `409`.

### Keputusan skema

**Tidak diharapkan ada migrasi baru.** Kolom `hasManagedGallery` sudah ada, dan seluruh defect di atas adalah divergensi perilaku, bukan kekurangan skema. Bila sebuah perbaikan ternyata menuntut kolom baru, ia harus **aditif**, direview, dan dijalankan pada DB klon lebih dulu — bukan pada database operasional.

### Keputusan arsitektur

- **Satu primitif promosi media**, dipakai ulang oleh kedua jalur penerbitan, menggantikan perilaku yang sekarang hanya ada di jalur revisi.
- **Satu sumber kebenaran per gerbang**: apa pun yang dibaca gerbang commit harus merupakan keadaan yang sama dengan yang ditampilkan detail. Divergensi hitung-ulang vs nilai-tersimpan tidak boleh dibiarkan sebagai "desain".
- **Permukaan baca vs mesin status dipisahkan**: D15 dan D11 diperbaiki di sisi baca/UI; mesin status server tidak diubah.
- **Sinyal peran mengalir eksplisit** ke komponen yang menampilkan afordansi keputusan, bukan disimpulkan dari `canManage`.

## Testing Decisions

**Apa yang membuat test bagus di sini.** Test menguji **perilaku yang dapat diamati** — status HTTP, bentuk payload, state database, dan yang dirender pengguna — bukan detail implementasi. Test tidak boleh lulus karena membaca nama fungsi atau keberadaan baris kode: beberapa test lama di repo ini bersifat *source-level* (memeriksa isi berkas), dan itulah sebabnya defect seperti D14 dan F2 bisa lolos selama ini. Setiap perbaikan dimulai dengan **regresi yang benar-benar merah** pada seam yang sama, lalu lulus setelah fix.

**Seam.** Satu seam utama: **harness HTTP terhadap DB klon** (Workstream 0). Semua perbaikan defect dibuktikan di sana. Seam kedua hanya untuk klaim yang secara inheren bersifat UI — acceptance per peran (Workstream 6), aksesibilitas, dan smoke 28 route — memakai pola skrip browser yang sudah dipakai repo. Seam domain murni tetap dipakai untuk aturan yang memang murni (mesin status revisi, perencanaan jadwal, aritmetika galeri), tetapi **tidak boleh** menjadi satu-satunya bukti untuk defect persistence/otorisasi.

**Modul yang diuji.**

- Impor membership: penyimpanan pemetaan, gerbang commit, pembacaan detail, dan perbedaan antar ketiganya.
- Media Program kerja: unggah, adopsi state, aritmetika slot, pemilihan cover, penerbitan/promosi, cermin legacy, dan proyeksi publik.
- Revisi Program kerja: pembuatan (penyalinan jadwal), transisi, permukaan baca pemilik, dan afordansi keputusan.
- Akun: pembuatan langsung (replay), pengajuan (handover pengaju), reset (operationKey), konflik, status efektif waktu, dan login nyata.
- Close guard Periode pada semua jalur tulis.
- Smoke 28 route admin per peran.

**Prior art di repo ini.** Suite domain murni dan kontrak service di `apps/api/src/__tests__` (gerbang pemetaan impor, domain media Program kerja, domain revisi) — cepat, tanpa DB, dan sudah punya pola assert yang baik; skrip verifikasi runtime di `.checkpoints/` dan `.scratch/**/verify-*.cjs` yang menjalankan stack terhadap DB klon dan menangkap JSON bukti — inilah cikal bakal harness seam utama; dan test web berbasis `node --test` untuk logika presentasi.

**Registrasi runner.** Lima berkas test web dan tiga berkas integration API yang sekarang **tidak** dijalankan runner harus didaftarkan lebih dulu (Workstream 0), supaya klaim "suite hijau" benar-benar mencakup area yang diaudit.

**Format bukti.** JSON tersanitasi + screenshot per klausa, disimpan di area yang di-ignore git; tautan mentah hanya hidup di mesin pemilik repo, jadi laporan harus memuat angka dan kutipan yang sudah disanitasi, bukan tautan saja.

## Out of Scope

- **Redesign visual kelima halaman.** Sudah dikerjakan pada #106; spec ini hanya menyentuh perbaikan yang muncul dari audit.
- **Deployment ke lingkungan nyata.** Opsional dan butuh approval terpisah.
- **Onboarding akun operasional nyata periode 2026/2027 di produksi.** Yang masuk scope adalah **kemampuannya**: periode dan akunnya dibuat lewat UI pada klon + fixture. Fixture tidak dihitung sebagai bukti onboarding operasional.
- **Mengubah mesin status revisi** dan **mengubah semantik penulisan jadwal** yang sudah teruji.
- **OBS-3** (catatan penolakan hilang saat pemilik menyimpan perbaikan) — kemungkinan disengaja; jangan diubah tanpa keputusan produk.
- **OBS-4** (pembersihan berkas terhapus tertunda) — bukan bug.
- **Migrasi, backfill, atau rekonsiliasi pada database operasional**; menjalankan impor Excel pada snapshot hasil rekonsiliasi; menghapus `public/uploads`.
- **Paket dependensi baru**, kecuali terbukti tidak ada jalan lain.

## Further Notes

**Asumsi yang saya ambil karena pekerjaan ini berjalan unattended** (tidak ada wawancara user pada saat spec ditulis; koreksi dipersilakan):

1. Seam yang dipilih adalah seam yang **sudah ada** di repo (HTTP terhadap DB klon + skrip browser), bukan seam baru yang diperkenalkan.
2. Urutan pengerjaan mengikuti dampak terhadap janji "tanpa coding": impor Awardee dan media/galeri lebih dulu, karena keduanya membuat operator tidak bisa menyelesaikan pekerjaan sama sekali.
3. Untuk D18, saya memilih prinsip "URL yang dirender harus resolve di origin yang merender" alih-alih memilih salah satu mekanisme (proksi vs blob) — pemilihan mekanisme diserahkan ke implementasi selama invariannya diuji.
4. Wave berikutnya (redesign lanjutan) tidak diikutkan; fokusnya menutup gap audit.

**Kepatuhan ADR.** Tidak ada ADR yang dilanggar. Spec ini justru mempertahankan ADR 0008 (snapshot hasil rekonsiliasi sebagai sumber promosi): impor Excel pada snapshot rekonsiliasi tetap dilarang, dan seluruh verifikasi berjalan pada klon.

**Batas bukti yang diwarisi.** Angka-angka di dokumen audit adalah **historis** (2026-10-15, stack terisolasi). Status `fixed-verified` pada tingkat tiket **bukan** bukti bahwa seluruh klausa skenario dieksekusi. Karena itu spec ini menuntut bukti baru, dan klaim "selesai" hanya sah bila klausa pemiliknya spesifik dan terbaru.

**Matriks "belum boleh dikatakan selesai"** (dibawa dari rencana, tetap berlaku):

| Klaim | Syarat sebelum boleh ditulis |
|---|---|
| "Impor Awardee jalan" | F2+F2b lulus bersama **dan** pemetaan + alias hijau |
| "Galeri Program kerja jalan" | D10, D13, D16, D17, D18, H1 lulus bersama |
| "Revisi jalan" | D14, D15, OBS-1 lulus |
| "Akun aman" | D6 endpoint benar, B2 CREATE, AC-4, B1, B4, B5, login nyata |
| "Seluruh admin jalan" | Setiap klausa wajib punya PASS terbaru spesifik; tidak ada `NOTRUN`/`SKIP`/`BLOCKED` pada keamanan/inti |
| "Siap rilis" | Workstream 0–7 lulus + restore rehearsal + review independen + approval pemilik |
