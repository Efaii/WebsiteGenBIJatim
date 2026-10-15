import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/*
 * ============================================================================
 * Kontrak layar koreksi Admin Global (T14 / issue #128)
 * ============================================================================
 *
 * Uji ini menjaga hal-hal yang membuat layar koreksi BERBEDA dari kartu review
 * biasa, dan yang membuatnya tidak dapat menjadi pintu belakang:
 *
 *  1. Hanya Admin Global yang dapat membuka halaman; sekretaris melihat panel
 *     terlarang, dan tidak ada aksi koreksi yang dirender untuknya.
 *  2. Empat keadaan (gagal memuat / belum ada / tidak cocok saringan / ada isi)
 *     dibedakan — daftar kosong tidak pernah menyamar sebagai "tidak ada".
 *  3. Banner tetap menyebut Periode TERTUTUP dan wewenang Admin Global.
 *  4. Alasan wajib pada setiap langkah yang mengubah data, dan tombolnya
 *     dinonaktifkan selama alasan belum sah.
 *  5. Menerapkan menuntut konfirmasi eksplisit yang menyebut akibatnya.
 *  6. Tidak ada aksi borongan.
 *  7. Klien memakai token baseline DARI SERVER, tidak pernah mengarangnya.
 *
 * Uji ini membaca sumber sebagai teks karena komponennya React/TSX dan tidak
 * dapat dirender tanpa build Next. Perilaku runtime diperiksa pada verifikasi
 * terpadu.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

const here = dirname(fileURLToPath(import.meta.url));
/** Berkas ini ada di `lib/services/`, jadi akar web dua tingkat di atasnya. */
const webRoot = resolve(here, "..", "..");

const read = (...segments) => readFileSync(resolve(webRoot, ...segments), "utf8");

const codeOnly = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

const page = read("app", "admin", "(protected)", "koreksi", "page.tsx");
const manager = read("app", "admin", "(protected)", "koreksi", "CorrectionManager.tsx");
const service = read("lib", "services", "cms-admin-correction.service.ts");
const nav = read("app", "admin", "nav.ts");

const pageCode = codeOnly(page);
const managerCode = codeOnly(manager);
const serviceCode = codeOnly(service);

/* -------------------------------------------------------------------------- */
/* 1. Hanya Admin Global                                                      */
/* -------------------------------------------------------------------------- */

test("halaman koreksi menolak peran selain Admin Global", () => {
  assert.match(
    pageCode,
    /session\.role\s*!==\s*"ADMIN_GLOBAL"/,
    "halaman harus membandingkan peran sesi dengan ADMIN_GLOBAL",
  );
  assert.match(
    pageCode,
    /AdminForbiddenPanel/,
    "peran lain harus melihat panel terlarang, bukan layar koreksi",
  );
});

test("menu koreksi hanya tersedia untuk Admin Global", () => {
  assert.match(nav, /href:\s*"\/admin\/koreksi"/, "menu koreksi harus terdaftar");
  const entry = /href:\s*"\/admin\/koreksi"[\s\S]{0,200}?roles:\s*([A-Za-z_]+)/.exec(nav);
  assert.ok(entry, "entri menu koreksi harus menyebut perannya");
  assert.equal(
    entry[1],
    "GLOBAL_ONLY",
    "menu koreksi harus memakai GLOBAL_ONLY, bukan daftar peran lain",
  );
  assert.ok(
    /const GLOBAL_ONLY: AdminRole\[\] = \["ADMIN_GLOBAL"\]/.test(nav),
    "GLOBAL_ONLY harus benar-benar hanya berisi ADMIN_GLOBAL",
  );
});

test("tidak ada aksi koreksi untuk peran non-Admin di layar", () => {
  /*
   * Halaman yang sudah menolak peran lain tidak boleh tetap merender tombol
   * koreksi: pengguna yang ditolak akan melihat kendali yang akan gagal.
   */
  const forbiddenIndex = pageCode.indexOf("AdminForbiddenPanel");
  const managerIndex = pageCode.indexOf("<CorrectionManager");
  assert.ok(forbiddenIndex >= 0 && managerIndex >= 0, "kedua cabang harus ada");
  assert.ok(
    pageCode.indexOf("return <AdminForbiddenPanel") < managerIndex,
    "penolakan peran harus lebih dulu daripada render pengelola koreksi",
  );
});

/* -------------------------------------------------------------------------- */
/* 2. Empat keadaan dibedakan                                                 */
/* -------------------------------------------------------------------------- */

test("daftar kosong, gagal memuat, dan saringan kosong dibedakan", () => {
  /*
   * Kegagalan API TIDAK BOLEH tampil sebagai "belum ada koreksi": Admin akan
   * menyimpulkan tidak ada yang perlu diperiksa padahal daftarnya tidak terbaca.
   */
  assert.match(
    managerCode,
    /initialError\s*\?/,
    "keadaan gagal memuat harus punya cabangnya sendiri",
  );
  assert.match(
    managerCode,
    /items\.length\s*===\s*0\s*\?/,
    "keadaan belum ada koreksi harus dibedakan",
  );
  assert.match(
    managerCode,
    /filtered\.length\s*===\s*0\s*\?/,
    "keadaan tidak cocok saringan harus dibedakan",
  );
  /* Pesan saringan kosong menyebut JUMLAH yang ada, supaya tidak menyesatkan. */
  assert.match(
    managerCode,
    /tidak ada yang cocok dengan/i,
    "pesan saringan kosong harus menyatakan bahwa datanya ada tetapi tidak cocok",
  );
});

test("keadaan memuat ditampilkan saat permintaan berjalan", () => {
  assert.match(managerCode, /targetsLoading/, "harus ada keadaan memuat target");
  assert.match(managerCode, /animate-spin/, "keadaan sibuk harus terlihat, bukan diam");
  assert.match(managerCode, /\bbusy\b/, "harus ada penanda sibuk untuk mutasi");
});

/* -------------------------------------------------------------------------- */
/* 3. Banner tetap menyebut Periode tertutup & wewenang Admin                 */
/* -------------------------------------------------------------------------- */

test("banner menyebut periode tertutup dan wewenang Admin Global", () => {
  assert.match(
    managerCode,
    /Periode tertutup/i,
    "banner harus menyebut bahwa ini tentang Periode tertutup",
  );
  assert.match(
    managerCode,
    /Admin Global/,
    "banner harus menyebut wewenang Admin Global",
  );
  /* Batas yang dijanjikan ke operator harus dinyatakan, bukan disiratkan. */
  assert.match(
    managerCode,
    /tidak dibuka kembali/i,
    "banner harus menyatakan Periode tidak dibuka kembali",
  );
  assert.match(
    managerCode,
    /tidak menerima hak tulis baru|tidak menerima hak tulis/i,
    "banner harus menyatakan sekretaris tidak menerima hak tulis",
  );
  assert.match(
    managerCode,
    /belum pernah terbit/i,
    "banner harus menyatakan catatan yang belum pernah terbit tidak menjadi terbit",
  );
  assert.match(
    managerCode,
    /role="note"/,
    "banner harus dikenali pembaca layar sebagai catatan",
  );
});

test("menerapkan dinyatakan sebagai satu-satunya langkah yang mengubah data publik", () => {
  assert.match(
    managerCode,
    /setelah Anda menekan .Terapkan.|hanya berubah setelah/i,
    "layar harus menyatakan kapan data publik benar-benar berubah",
  );
});

/* -------------------------------------------------------------------------- */
/* 4. Alasan wajib pada setiap langkah yang mengubah data                     */
/* -------------------------------------------------------------------------- */

test("alasan divalidasi di klien dengan aturan yang sama seperti server", () => {
  assert.match(managerCode, /const reasonProblem\s*=/, "harus ada pemeriksa alasan");
  assert.match(managerCode, /Alasan koreksi wajib diisi/, "alasan kosong harus ditolak");
  assert.match(managerCode, /REASON_MIN\s*=\s*8/, "batas minimum harus sama dengan server (8)");
  assert.match(managerCode, /REASON_MAX\s*=\s*2000/, "batas maksimum harus sama dengan server (2000)");
});

test("setiap langkah yang mengubah data meminta alasan dan memeriksanya", () => {
  /* Buka koreksi. */
  assert.match(managerCode, /reasonProblem\(startReason\)/, "membuka koreksi harus memeriksa alasan");
  /* Simpan perubahan (menulis usulan/revisi). */
  assert.match(managerCode, /reasonProblem\(saveReason\)/, "menyimpan harus memeriksa alasan");
  /* Terapkan (menulis data publik). */
  assert.match(managerCode, /reasonProblem\(commitReason\)/, "menerapkan harus memeriksa alasan");
  /* Ketiganya dikirim ke server, bukan hanya diperiksa di layar. */
  assert.match(managerCode, /reason:\s*startReason/, "alasan harus dikirim saat membuka koreksi");
  assert.match(managerCode, /reason:\s*saveReason/, "alasan harus dikirim saat menyimpan");
});

test("tombol keputusan nonaktif selama alasan belum sah", () => {
  assert.match(
    managerCode,
    /disabled=\{busy \|\| reasonProblem\(commitReason\) !== null\}/,
    "tombol terapkan harus nonaktif selama alasan belum sah",
  );
  assert.match(
    managerCode,
    /disabled=\{busy \|\| reasonProblem\(saveReason\) !== null\}/,
    "tombol simpan harus nonaktif selama alasan belum sah",
  );
});

test("layar mengingatkan agar alasan tidak memuat kredensial", () => {
  /*
   * Alasan ikut ke audit, dan operator yang buru-buru dapat menempelkan kata
   * sandi sementara ke dalamnya. Peringatannya ada di layar — tempat operator
   * benar-benar membacanya — sedangkan penolakannya ditegakkan server.
   */
  assert.match(
    managerCode,
    /jangan menuliskan kata sandi|kata sandi atau token/i,
    "operator harus diingatkan bahwa alasan masuk audit",
  );
  /* Bentuk kredensial dikenali di layar, bukan hanya di server. */
  assert.match(
    managerCode,
    /SECRET_REASON_SHAPES/,
    "layar harus mengenali bentuk kredensial di dalam alasan",
  );
  assert.match(
    managerCode,
    /tidak boleh memuat kata sandi, token, atau kunci rahasia/,
    "alasan yang memuat kredensial harus ditolak dengan pesan yang jelas",
  );
  /* Aturan yang sama dengan server: cookie sesi dan JWT dikenali. */
  assert.match(managerCode, /genbi_cms_session/, "nama cookie sesi harus dikenali");
  assert.match(managerCode, /eyJ\[A-Za-z0-9_-\]\{8,\}/, "bentuk JWT harus dikenali");
});

/* -------------------------------------------------------------------------- */
/* 5. Perbandingan sebelum/sesudah & konfirmasi eksplisit                     */
/* -------------------------------------------------------------------------- */

test("perbandingan sebelum dan sesudah selalu terlihat", () => {
  assert.match(managerCode, /Sebelum \(versi publik\)/, "kolom sebelum harus diberi label jelas");
  assert.match(managerCode, /Sesudah/, "kolom sesudah harus ada");
  assert.match(managerCode, /selected\.diff\.map/, "seluruh baris diff harus dirender");
  assert.match(
    managerCode,
    /row\.changed/,
    "baris yang benar-benar berubah harus dapat dibedakan",
  );
});

test("menerapkan menuntut konfirmasi yang menyebut akibatnya", () => {
  assert.match(managerCode, /confirmingCommit/, "harus ada keadaan konfirmasi");
  assert.match(managerCode, /Terapkan koreksi ini\?/, "konfirmasi harus berupa pertanyaan tegas");
  assert.match(
    managerCode,
    /diarsipkan/,
    "konfirmasi harus menyebut bahwa versi lama diarsipkan",
  );
  assert.match(
    managerCode,
    /bersifat final|memerlukan koreksi baru/,
    "konfirmasi harus menyatakan bahwa koreksi yang diterapkan bersifat final",
  );
  /* Konfirmasi tidak boleh menjadi satu klik yang sama dengan aksi. */
  assert.match(
    managerCode,
    /setConfirmingCommit\(true\)/,
    "klik pertama hanya membuka konfirmasi, bukan menerapkan",
  );
});

test("koreksi yang sudah selesai tidak menawarkan keputusan lagi", () => {
  assert.match(
    managerCode,
    /tidak ada keputusan yang tersisa/,
    "koreksi final harus menyatakan tidak ada keputusan tersisa",
  );
  assert.match(
    managerCode,
    /buka koreksi <strong>baru<\/strong>|koreksi baru/,
    "perbaikan lanjutan harus diarahkan ke koreksi baru, bukan undo",
  );
});

/* -------------------------------------------------------------------------- */
/* 6. Tidak ada aksi borongan                                                 */
/* -------------------------------------------------------------------------- */

test("layar tidak pernah menawarkan aksi borongan", () => {
  for (const forbidden of [
    /pilih semua/i,
    /select all/i,
    /\bbulk\b/i,
    /terapkan semua/i,
    /koreksi semua/i,
    /hapus semua/i,
  ]) {
    assert.doesNotMatch(
      managerCode,
      forbidden,
      `layar koreksi tidak boleh menawarkan aksi borongan: ${forbidden}`,
    );
  }
  /* Setiap koreksi menamai tepat satu target. */
  assert.match(
    managerCode,
    /targetId:\s*selectedTarget\.id/,
    "permintaan koreksi harus menamai satu target",
  );
});

/* -------------------------------------------------------------------------- */
/* 7. Baseline dari server, bukan karangan klien                              */
/* -------------------------------------------------------------------------- */

test("token baseline selalu berasal dari daftar target milik server", () => {
  assert.match(
    managerCode,
    /baselineVersion:\s*selectedTarget\.baselineVersion/,
    "klien harus meneruskan token baseline yang dibaca dari server",
  );
  /*
   * Klien TIDAK BOLEH menyusun token sendiri: `contentVersion:`/`updatedAt:`
   * adalah bentuk milik server, dan menyalinnya di sini berarti layar dapat
   * memulai koreksi dari baseline yang tidak pernah ada.
   */
  assert.doesNotMatch(
    managerCode,
    /`contentVersion:\$\{|`updatedAt:\$\{/,
    "klien tidak boleh mengarang token baseline",
  );
});

test("klien memuat target lewat endpoint koreksi, bukan endpoint review biasa", () => {
  assert.match(
    serviceCode,
    /\/v1\/cms-admin-corrections\/periods\/\$\{periodId\}\/targets/,
    "daftar target harus dibaca dari prefiks koreksi",
  );
  assert.doesNotMatch(
    serviceCode,
    /\/v1\/memberships|\/v1\/programs/,
    "klien koreksi tidak boleh memakai endpoint review biasa",
  );
});

test("permintaan koreksi tidak di-cache dan membawa kredensial sesi", () => {
  assert.match(serviceCode, /cache:\s*"no-store"/, "permintaan koreksi tidak boleh di-cache");
  assert.match(serviceCode, /credentials:\s*"include"/, "permintaan harus membawa cookie sesi");
});

/* -------------------------------------------------------------------------- */
/* 8. Keadaan record dibedakan dengan jujur                                   */
/* -------------------------------------------------------------------------- */

test("keadaan 'tersimpan belum diterapkan' dibedakan dari 'belum ada perubahan'", () => {
  /*
   * Tanpa pembedaan ini, tombol Terapkan tidak pernah aktif (koreksi selalu
   * tampak kosong), atau justru aktif untuk koreksi yang belum menyimpan apa pun.
   */
  assert.match(
    serviceCode,
    /"SAVED"/,
    "kontrak klien harus mengenal keadaan SAVED",
  );
  assert.match(
    serviceCode,
    /cmsCorrectionCanCommit\s*=/,
    "harus ada pemeriksa boleh-tidaknya menerapkan",
  );
  assert.match(
    serviceCode,
    /outcome === "SAVED"/,
    "boleh-tidaknya menerapkan harus bersandar pada SAVED",
  );
  assert.match(managerCode, /CMS_CORRECTION_OUTCOME_LABEL/, "label keadaan harus dipakai layar");
});

test("kegagalan API dikembalikan sebagai pesan, bukan disimpulkan berhasil", () => {
  assert.match(serviceCode, /ok:\s*false/, "kegagalan harus punya bentuk eksplisit");
  assert.match(
    serviceCode,
    /Tidak dapat menghubungi API/,
    "kegagalan jaringan harus dapat ditampilkan",
  );
  assert.match(
    serviceCode,
    /respons daftar data koreksi tidak memuat data|tidak memuat data yang dapat dibaca/i,
    "respons yang tidak terbaca tidak boleh disimpulkan sebagai daftar kosong",
  );
});

/* -------------------------------------------------------------------------- */
/* 9. Kepadatan & aksesibilitas dasar                                         */
/* -------------------------------------------------------------------------- */

test("layar dapat dioperasikan dengan papan ketik", () => {
  /* Semua kendali berupa button/select/input/textarea, bukan div ber-onClick. */
  assert.doesNotMatch(
    managerCode,
    /<div[^>]*onClick=/,
    "kendali tidak boleh berupa div yang dapat diklik; pakai button agar dapat dijangkau papan ketik",
  );
  assert.match(managerCode, /<button/, "aksi harus berupa button");
  /* Setiap kendali isian punya label yang terhubung. */
  const htmlFor = (managerCode.match(/htmlFor="/g) ?? []).length;
  assert.ok(htmlFor >= 5, "kendali isian harus punya label yang terhubung");
});

test("tata letak satu kolom pada layar kecil", () => {
  assert.match(
    managerCode,
    /lg:grid-cols-/,
    "tata letak dua kolom harus dimulai dari breakpoint besar, sehingga ponsel satu kolom",
  );
  assert.match(
    managerCode,
    /md:grid-cols-2/,
    "formulir boleh dua kolom pada layar sedang ke atas",
  );
});

/* -------------------------------------------------------------------------- */
/* 10. Isi koreksi benar-benar dapat disunting (D2a)                          */
/* -------------------------------------------------------------------------- */

const apiCorrectionSource = readFileSync(
  resolve(webRoot, "..", "api", "src", "services", "admin-correction.service.ts"),
  "utf8",
);

/** Daftar field yang boleh dikoreksi menurut SERVER. */
const serverCorrectableFields = (constantName) => {
  const match = new RegExp(`const ${constantName} = \\[([\\s\\S]*?)\\] as const;`).exec(
    apiCorrectionSource,
  );
  assert.ok(match, `${constantName} harus ada di kontrak server`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((item) => item[1]).sort();
};

/** Daftar field yang ditawarkan LAYAR untuk satu jenis koreksi. */
const screenFields = (kind) => {
  const match = new RegExp(`${kind}: \\[([\\s\\S]*?)\\n  \\],`).exec(managerCode);
  assert.ok(match, `CORRECTION_FIELDS.${kind} harus ada di layar`);
  return [...match[1].matchAll(/name: "([^"]+)"/g)].map((item) => item[1]).sort();
};

test("layar menawarkan field koreksi yang SAMA PERSIS dengan kontrak server", () => {
  /*
   * Server MENOLAK field yang tidak dikenal, dan menolak payload yang tidak
   * mengubah apa pun. Kalau layar menawarkan field yang tidak ada di kontrak —
   * atau melewatkan salah satunya — koreksi tidak akan pernah dapat disimpan
   * dari layar, walaupun API-nya benar.
   */
  assert.deepEqual(
    screenFields("AWARDEE"),
    serverCorrectableFields("AWARDEE_CORRECTABLE_FIELDS"),
    "field koreksi Awardee di layar harus sama dengan kontrak server",
  );
  assert.deepEqual(
    screenFields("PROGRAM"),
    serverCorrectableFields("PROGRAM_CORRECTABLE_FIELDS"),
    "field koreksi Program di layar harus sama dengan kontrak server",
  );
});

test("layar mengirim HANYA field yang berubah, bukan seluruh record", () => {
  /*
   * Inilah cacat D2a: layar dulu mengirim `selected.after` apa adanya, sehingga
   * koreksi Awardee selalu ditolak "tidak ada perubahan" dan koreksi Program
   * ditolak karena payload ikut membawa field yang bukan field koreksi.
   */
  assert.match(managerCode, /const draftPayload\s*=/, "harus ada penyusun payload koreksi");
  assert.match(
    managerCode,
    /if \(next === baseline\) continue;/,
    "field yang tidak berubah tidak boleh ikut dikirim",
  );
  assert.doesNotMatch(
    managerCode,
    /selected\.after\b/,
    "payload tidak boleh lagi disusun dari selected.after (seluruh record)",
  );
  /* Menyimpan tanpa perubahan ditolak di layar, bukan dibiarkan menjadi galat server. */
  assert.match(
    managerCode,
    /Object\.keys\(payload\)\.length === 0/,
    "menyimpan tanpa perubahan harus ditolak di layar",
  );
});

test("draf diisi dari versi terbit dan dapat dikembalikan", () => {
  assert.match(managerCode, /const seedDraft\s*=/, "draf harus disemai dari versi terbit");
  assert.match(
    managerCode,
    /correction\.before\[field\.name\]/,
    "nilai awal draf harus berasal dari `before`, bukan dari usulan yang sudah ada",
  );
  assert.match(managerCode, /const discardDraft\s*=/, "harus ada cara mengembalikan draf");
  assert.match(
    managerCode,
    /Pratinjau perubahan yang belum disimpan/,
    "draf yang belum disimpan harus terlihat terpisah dari yang sudah tersimpan",
  );
});

/* -------------------------------------------------------------------------- */
/* 11. Galat tidak boleh menjatuhkan halaman admin (D2b)                      */
/* -------------------------------------------------------------------------- */

test("pesan galat API selalu berupa teks, bukan objek", () => {
  /*
   * Cacat D2b: `payload?.error` adalah OBJEK pada envelope
   * `{ error: { code, message, fields }, meta }`. Nilai itu diteruskan sebagai
   * "pesan" lalu dirender React sebagai child, yang melempar
   * "Objects are not valid as a React child" dan menjatuhkan seluruh halaman.
   */
  assert.match(serviceCode, /readApiErrorMessage\s*=/, "harus ada pembaca pesan galat");
  assert.match(
    serviceCode,
    /typeof envelope\.error === "string"/,
    "pembaca harus memeriksa bahwa nilai galat benar-benar teks",
  );
  assert.doesNotMatch(
    serviceCode,
    /message:\s*payload\?\.message\s*\?\?/,
    "pesan galat tidak boleh diambil mentah dari envelope",
  );
  assert.doesNotMatch(
    serviceCode,
    /payload\?\.error\s*\?\?/,
    "objek `error` tidak boleh dipakai langsung sebagai pesan",
  );
  /* Kedua pemanggil memakai pembaca itu — termasuk daftar target yang laten. */
  const uses = (serviceCode.match(/readApiErrorMessage\(/g) ?? []).length;
  assert.equal(
    uses,
    2,
    "pembaca pesan harus dipakai di KEDUA tempat yang menampilkan galat API: mutate() dan daftar target",
  );
});

test("kegagalan pada route admin tidak menampilkan kerangka publik", () => {
  const adminError = read("app", "admin", "(protected)", "error.tsx");
  assert.match(adminError, /reset/, "batas galat admin harus menyediakan cara mengulang");
  assert.match(
    adminError,
    /Kembali ke Dasbor Admin|Kembali ke Dasbor/,
    "operator harus dapat kembali ke panel admin",
  );
  assert.doesNotMatch(
    adminError,
    /components\/navbar|components\/footer|RouteError/,
    "batas galat admin tidak boleh merender kerangka publik",
  );
});
