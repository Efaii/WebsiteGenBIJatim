import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/*
 * Kontrak panel keputusan revisi sisi web (T07 / issue #137).
 *
 * Empat cacat yang ditutup, semuanya KLIEN dan tidak terlihat dari respons
 * server mana pun:
 *
 *   D11    pemilik Program Kerja melihat tombol Setujui/Tolak yang kliknya
 *          pasti ditolak server 403, karena gerbangnya `state.canManage`
 *          (yang berarti "pemilik ATAU Admin Global");
 *   OBS-1  halaman detail merender panel dokumen DUA KALI (live + revisi)
 *          dengan id tetap, sehingga setiap `<label for>` menunjuk dua input;
 *   OBS-2  galat transisi `ProgramActions` hanya terlihat secara visual —
 *          tidak diumumkan ke pembaca layar;
 *   D15    revisi `REJECTED` tidak pernah muncul di permukaan baca pemilik,
 *          sehingga jalur "perbaiki lalu ajukan ulang" tidak terjangkau.
 *
 * Panel ini komponen React yang membaca `next/*`, jadi tidak dapat dijalankan
 * `node --test` tanpa DOM. Yang diuji di sini adalah bentuk SUMBER yang membuat
 * keempat cacat itu mustahil. Perilaku runtime (browser, fokus, network)
 * dijalankan pada seam browser; berkas ini TIDAK menggantikannya.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

const root = resolve(import.meta.dirname, "..");
// Sumber yang dibaca di sini memakai penanda multi-baris. Checkout Windows
// (core.autocrlf=true) menulis CRLF sementara image/CI memakai LF, sehingga
// penanda `"…\n…"` gagal cocok. Normalisasi membuat kontrak ini tidak bergantung
// pada line ending mesin yang menjalankannya.
const read = (...segments) => readFileSync(resolve(root, ...segments), "utf8").replace(/\r\n/g, "\n");

const PANEL = "app/admin/(protected)/proker/ProgramRevisionPanel.tsx";
const ARTIFACTS = "app/admin/(protected)/proker/ProgramArtifacts.tsx";
const ACTIONS = "app/admin/(protected)/proker/ProgramActions.tsx";
const DETAIL = "app/admin/(protected)/proker/[id]/ProgramDetailContent.tsx";

const panel = read(PANEL);
const artifacts = read(ARTIFACTS);
const actions = read(ACTIONS);
const detail = read(DETAIL);

/** Potongan sumber antara dua penanda; gagal keras bila penandanya hilang. */
const section = (source, start, end) => {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `penanda awal tidak ditemukan: ${start}`);
  const to = end === undefined ? source.length : source.indexOf(end, from);
  assert.notEqual(to, -1, `penanda akhir tidak ditemukan: ${end}`);
  return source.slice(from, to);
};

/* -------------------------------------------------------------------------- */
/* D11 — keputusan hanya untuk peran approver, bukan untuk `canManage`         */
/* -------------------------------------------------------------------------- */

/*
 * Gerbang blok keputusan HARUS memakai sinyal peran eksplisit. Memakai
 * `state.canManage` berarti pemilik (yang juga `canManage` di server) melihat
 * tombol yang kliknya pasti 403.
 */
const decisionBlock = section(panel, "{/* ------------------- Keputusan admin ------------------- */", "Keputusan admin global");
assert.match(
  decisionBlock,
  /\{canDecide &&/,
  "blok keputusan harus digerbangi sinyal peran eksplisit `canDecide` (D11)",
);
assert.doesNotMatch(
  decisionBlock,
  /state\?\.canManage\s*&&/,
  "blok keputusan tidak boleh disimpulkan dari `state.canManage` (D11)",
);
assert.match(
  panel,
  /canDecide\?: boolean;/,
  "panel menerima sinyal peran approver sebagai prop tersendiri",
);
assert.match(
  panel,
  /canDecide = false/,
  "bawaan `canDecide` HARUS false: panel tidak pernah menawarkan keputusan tanpa pernyataan eksplisit",
);
assert.match(
  detail,
  /canDecide=\{canApprove\}/,
  "halaman menyalurkan peran approver sebenarnya (`canApprove`) ke panel (D11)",
);
assert.doesNotMatch(
  detail,
  /canDecide=\{program\.canWrite/,
  "sinyal approver tidak boleh disimpulkan dari `canWrite`/`canManage`",
);

/* Server tetap otoritatif: hanya Admin Global yang boleh memutuskan. */
assert.match(
  actions,
  /\{canApprove && status === "SUBMITTED" && \(/,
  "tombol keputusan di kartu status tetap memakai `canApprove`",
);

/* -------------------------------------------------------------------------- */
/* D15 — revisi ditolak terbaca pemilik, dan TIDAK mengunci revisi baru        */
/* -------------------------------------------------------------------------- */

const partition = section(panel, "const active = state?.active ?? [];", "const serverCanManage");
assert.match(
  partition,
  /const rejected =/,
  "panel harus membaca daftar revisi REJECTED yang dikirim server (D15)",
);
assert.match(
  partition,
  /const running = active\[0\] \?\? rejected\[0\] \?\? null;/,
  "baris yang ditolak menjadi subjek yang dapat diperbaiki, setelah revisi aktif",
);
/*
 * Tombol "Ajukan revisi" TIDAK boleh dihitung dari `running`, karena `running`
 * dapat berupa baris REJECTED. Kalau dihitung dari situ, revisi yang ditolak
 * justru memblokir pembuatan revisi perbaikan.
 */
assert.match(
  panel,
  /\{serverCanManage && !running \? \(/,
  "tombol buat revisi hanya tersembunyi bila ada revisi AKTIF (D15)",
);
assert.match(
  panel,
  /active\[0\] \?\? rejected\[0\]/,
  "revisi aktif menang atas baris yang ditolak sebagai subjek panel",
);

/* Jalur sunting + ajukan ulang pada baris yang SAMA. */
assert.match(
  panel,
  /"Perbaiki & ajukan ulang"/,
  "kontrol perbaikan pada baris yang ditolak harus terlihat (D15)",
);
assert.match(
  panel,
  /"Ajukan ulang ke admin global"/,
  "tombol pengajuan pada baris yang ditolak harus menyebut pengajuan ULANG (D15)",
);
assert.match(
  panel,
  /running\.rejectionReason \?\? "Tidak ada catatan yang tersimpan\."/,
  "alasan penolakan ditampilkan apa adanya agar perbaikan dapat ditindaklanjuti",
);
assert.match(
  panel,
  /Perbaiki revisi ini/,
  "pemilik punya jalur eksplisit untuk membuka penyuntingan baris yang ditolak (D15)",
);

/* -------------------------------------------------------------------------- */
/* OBS-1 — id dokumen di-namespace per cakupan panel                           */
/* -------------------------------------------------------------------------- */

assert.match(
  artifacts,
  /idPrefix = "proker"/,
  "panel dokumen menerima awalan id dengan bawaan cakupan live",
);
assert.match(
  artifacts,
  /idPrefix\?: string;/,
  "awalan id adalah prop tersendiri, bukan konstanta modul",
);
assert.match(
  artifacts,
  /id=\{`\$\{idPrefix\}-\$\{kind\}`\}/,
  "id input dokumen harus memakai awalan, sehingga tidak bentrok antar panel",
);
assert.match(
  artifacts,
  /htmlFor=\{`\$\{idPrefix\}-\$\{kind\}`\}/,
  "setiap `label for` harus menunjuk input di panelnya SENDIRI",
);
assert.match(
  artifacts,
  /aria-describedby=\{slotFieldError \? `\$\{idPrefix\}-\$\{kind\}-error` : undefined\}/,
  "`aria-describedby` tidak boleh menunjuk galat panel lain",
);
assert.match(
  artifacts,
  /aria-labelledby=\{`\$\{idPrefix\}-panel-dokumen`\}/,
  "judul panel juga di-namespace supaya aria-labelledby unik",
);
/*
 * Tidak boleh ada lagi id tetap tanpa awalan: itulah sumber duplikasi.
 */
assert.doesNotMatch(
  artifacts,
  /htmlFor=\{`proker-\$\{kind\}`\}/,
  "tidak boleh tersisa `label for` desain lama yang tidak ber-awalan",
);
assert.doesNotMatch(
  artifacts,
  /id="panel-dokumen"/,
  "judul panel tidak boleh memakai id tetap yang digandakan (OBS-1)",
);

assert.match(
  panel,
  /idPrefix=\{`proker-rev-\$\{editing\.id\}`\}/,
  "panel revisi memakai awalan id cakupan revisi yang unik (OBS-1)",
);

/* -------------------------------------------------------------------------- */
/* OBS-2 — galat transisi diumumkan ke pembaca layar                           */
/* -------------------------------------------------------------------------- */

const errorBlock = section(actions, "{error && (", ")}\n    </section>");
assert.match(
  errorBlock,
  /role="alert"/,
  "galat transisi `ProgramActions` harus diumumkan (role=alert / aria-live)",
);
assert.doesNotMatch(
  errorBlock,
  /^\s*<p\s+className=/m,
  "blok galat tidak boleh berupa <p> tanpa peran pengumuman",
);

/*
 * Galat di dalam panel revisi sendiri juga harus diumumkan; ini sudah benar dan
 * dipertahankan sebagai penjaga agar tidak mundur.
 */
assert.match(
  panel,
  /Gagal memuat keadaan revisi/,
  "kegagalan muat keadaan revisi tetap ditampilkan",
);
assert.ok(
  (panel.match(/role="alert"/g) ?? []).length >= 3,
  "galat muat, konflik, dan galat transisi panel semuanya diumumkan",
);

/* Ringkasan galat kolom tetap dapat difokuskan (a11y keyboard). */
assert.match(
  panel,
  /<ProgramErrorSummary/,
  "ringkasan galat kolom tetap dipakai sehingga fokus dapat dipindahkan ke kolomnya",
);

/* -------------------------------------------------------------------------- */
/* D14 (sisi klien) — revisi baru disemai dengan JADWAL versi terbit           */
/* -------------------------------------------------------------------------- */

/*
 * Cacat D14 punya akar di server (baris baru tidak menyalin jadwal), tetapi UI
 * juga tidak boleh mengirim `{}`: formulir sudah memegang jadwal versi terbit
 * sejak diinisialisasi, dan mengirimnya adalah cara paling langsung membuat
 * "ajukan tanpa mengetik ulang" benar juga untuk permintaan yang hanya lewat UI.
 */
const startBlock = section(panel, "const startRevision = () =>", "const saveRevision = () =>");
assert.match(
  startBlock,
  /createCmsProgramRevision\(program\.id, buildPayload\(\)\)/,
  "pembuatan revisi harus mengirim jadwal versi terbit, bukan payload kosong (D14)",
);
assert.doesNotMatch(
  startBlock,
  /createCmsProgramRevision\(program\.id, \{\}\)/,
  "payload kosong membuat revisi berjadwal teks tidak dapat diajukan tanpa retype (D14)",
);
assert.match(
  panel,
  /const formFrom = \(item: CmsProgramItem\): RevisionFormState => \(\{/,
  "formulir diinisialisasi dari baris versi terbit, sehingga jadwalnya ikut tersalin",
);
