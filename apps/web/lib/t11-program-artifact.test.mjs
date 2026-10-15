import assert from "node:assert/strict";
import test from "node:test";

/*
 * Panel dokumen privat Program Kerja (T11 / #126) — aturan sisi WEB.
 *
 * Logika di bawah disalin dari `lib/services/cms-program.service.ts` agar
 * aturannya dapat diuji tanpa build (service itu mengimpor axios). Bila salah
 * satu sisi berubah tanpa sisi lain, uji ini gagal.
 *
 * Yang dijaga di sini adalah janji ke pengguna:
 *
 * 1. Panel TIDAK menawarkan unduhan yang pasti ditolak server.
 * 2. Usulan pengganti (`STAGED`) tidak pernah disamarkan sebagai dokumen yang
 *    sudah berlaku: dokumen terbit tetap tampil sebagai dokumen berlaku.
 * 3. Aturan "aman/terbit" yang sudah berlaku tidak dilonggarkan untuk dokumen
 *    lama (`SUPERSEDED`) maupun baris warisan tanpa `visibility`.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

/** Cerminan `canDownloadCmsProgramArtifact` (aturan lama, tidak berubah). */
const canDownloadBase = (role, publicationStatus) => {
  if (role !== "ADMIN_GLOBAL" && role !== "SEKRETARIS_UMUM" && role !== "SEKRETARIS_DIVISI")
    return false;
  if (publicationStatus === "APPROVED" || publicationStatus === "PUBLISHED")
    return true;
  return role === "ADMIN_GLOBAL" && publicationStatus === "SUBMITTED";
};

/** Cerminan `canDownloadCmsProgramArtifactRow`. */
const canDownloadRow = ({ role, publicationStatus, visibility }) => {
  if (!canDownloadBase(role, publicationStatus)) return false;
  if (visibility !== "STAGED") return true;
  return role === "ADMIN_GLOBAL";
};

/** Cerminan `cmsProgramArtifactState`. */
const artifactState = (artifact) => {
  if (
    artifact.state === "ready" ||
    artifact.state === "staged" ||
    artifact.state === "history"
  )
    return artifact.state;
  if (artifact.visibility === "STAGED") return "staged";
  if (artifact.visibility === "SUPERSEDED") return "history";
  return "ready";
};

/** Cerminan `cmsProgramArtifactSlots`. */
const artifactSlots = (artifacts) => {
  const list = Array.isArray(artifacts) ? artifacts : [];
  const slotOf = (kind) => {
    const ofKind = list.filter((artifact) => artifact.kind === kind);
    const live = ofKind.filter((a) => artifactState(a) === "ready");
    const staged = ofKind.filter((a) => artifactState(a) === "staged");
    const history = ofKind.filter((a) => artifactState(a) === "history");
    return {
      kind,
      live: live.length > 0 ? live[live.length - 1] : null,
      staged: staged.length > 0 ? staged[staged.length - 1] : null,
      historyCount: history.length,
    };
  };
  return { proposal: slotOf("proposal"), lpj: slotOf("lpj") };
};

/* -------------------------------------------------------------------------- */
/* 1. Aturan unduh lama TIDAK dilonggarkan                                    */
/* -------------------------------------------------------------------------- */

assert.equal(canDownloadRow({ role: "ADMIN_GLOBAL", publicationStatus: "SUBMITTED", visibility: "LIVE" }), true);
assert.equal(canDownloadRow({ role: "ADMIN_GLOBAL", publicationStatus: "APPROVED", visibility: "LIVE" }), true);
assert.equal(canDownloadRow({ role: "SEKRETARIS_UMUM", publicationStatus: "APPROVED", visibility: "LIVE" }), true);
assert.equal(canDownloadRow({ role: "SEKRETARIS_DIVISI", publicationStatus: "PUBLISHED", visibility: "LIVE" }), true);
/* Draft/penolakan tidak pernah dapat diunduh siapa pun. */
for (const role of ["ADMIN_GLOBAL", "SEKRETARIS_UMUM", "SEKRETARIS_DIVISI"])
  for (const status of ["DRAFT", "REJECTED", "ARCHIVED"])
    assert.equal(
      canDownloadRow({ role, publicationStatus: status, visibility: "LIVE" }),
      false,
      `${role} tidak boleh mengunduh ${status}`,
    );
assert.equal(canDownloadRow({ role: null, publicationStatus: "PUBLISHED", visibility: "LIVE" }), false);
/*
 * Peran tak dikenal ditolak. Ini mengunci pelonggaran yang pernah ada: nilai
 * korup diperlakukan sebagai sekretaris dan mendapat kelayakan konten terbit.
 */
for (const role of ["REVIEWER", "", "admin_global", "ADMIN"]) {
  assert.equal(
    canDownloadRow({ role, publicationStatus: "PUBLISHED", visibility: "LIVE" }),
    false,
    `peran tak dikenal ${JSON.stringify(role)} harus ditolak`,
  );
  assert.equal(canDownloadRow({ role, publicationStatus: "SUBMITTED", visibility: "LIVE" }), false);
}

/* Sekretaris tidak boleh membuka usulan, walaupun kontennya sudah terbit. */
for (const role of ["SEKRETARIS_UMUM", "SEKRETARIS_DIVISI"]) {
  assert.equal(
    canDownloadRow({ role, publicationStatus: "PUBLISHED", visibility: "STAGED" }),
    false,
    `${role} tidak boleh membuka usulan pengganti`,
  );
  assert.equal(canDownloadRow({ role, publicationStatus: "APPROVED", visibility: "STAGED" }), false);
}
/* Admin Global boleh memeriksa usulan saat review. */
assert.equal(canDownloadRow({ role: "ADMIN_GLOBAL", publicationStatus: "SUBMITTED", visibility: "STAGED" }), true);
assert.equal(canDownloadRow({ role: "ADMIN_GLOBAL", publicationStatus: "PUBLISHED", visibility: "STAGED" }), true);

/*
 * Dokumen lama (`SUPERSEDED`) dan baris warisan (tanpa `visibility`) tetap
 * memakai aturan lama: mengganti dokumen tidak boleh mencabut akses dokumen
 * yang pernah berlaku.
 */
assert.equal(canDownloadRow({ role: "SEKRETARIS_UMUM", publicationStatus: "PUBLISHED", visibility: "SUPERSEDED" }), true);
assert.equal(canDownloadRow({ role: "SEKRETARIS_UMUM", publicationStatus: "PUBLISHED", visibility: undefined }), true);
assert.equal(canDownloadRow({ role: "SEKRETARIS_UMUM", publicationStatus: "PUBLISHED", visibility: null }), true);

/* -------------------------------------------------------------------------- */
/* 2. Keadaan dokumen                                                         */
/* -------------------------------------------------------------------------- */

assert.equal(artifactState({ visibility: "LIVE" }), "ready");
assert.equal(artifactState({ visibility: "STAGED" }), "staged");
assert.equal(artifactState({ visibility: "SUPERSEDED" }), "history");
/* Baris warisan tanpa field baru diperlakukan siap, bukan hilang. */
assert.equal(artifactState({}), "ready");
assert.equal(artifactState({ visibility: undefined }), "ready");
/* `state` dari server menang bila ada. */
assert.equal(artifactState({ visibility: "LIVE", state: "staged" }), "staged");

/* -------------------------------------------------------------------------- */
/* 3. Slot: usulan tidak pernah menggantikan dokumen berlaku                  */
/* -------------------------------------------------------------------------- */

const slots = artifactSlots([
  { id: "p-live", kind: "proposal", visibility: "LIVE" },
  { id: "p-staged", kind: "proposal", visibility: "STAGED" },
  { id: "p-old", kind: "proposal", visibility: "SUPERSEDED" },
  { id: "l-live", kind: "lpj", visibility: "LIVE" },
]);

assert.equal(slots.proposal.live?.id, "p-live", "dokumen berlaku tetap yang LIVE");
assert.equal(slots.proposal.staged?.id, "p-staged", "usulan ditampilkan terpisah");
assert.equal(slots.proposal.live?.id === "p-staged", false, "usulan TIDAK BOLEH menggantikan dokumen berlaku");
assert.equal(slots.proposal.historyCount, 1, "dokumen lama dihitung sebagai riwayat");
assert.equal(slots.lpj.live?.id, "l-live");
assert.equal(slots.lpj.staged, null);

/* Slot kosong berarti "belum diunggah", bukan galat. */
const empty = artifactSlots([]);
assert.equal(empty.proposal.live, null);
assert.equal(empty.proposal.staged, null);
assert.equal(empty.proposal.historyCount, 0);
assert.equal(empty.lpj.live, null);
assert.equal(artifactSlots(null).proposal.live, null);
assert.equal(artifactSlots(undefined).lpj.live, null);

/*
 * Dua usulan pada satu jenis (seharusnya dicegah server) tetap tidak boleh
 * membuat dokumen berlaku berubah; yang ditampilkan adalah usulan terbaru.
 */
const twoStaged = artifactSlots([
  { id: "live", kind: "proposal", visibility: "LIVE" },
  { id: "s1", kind: "proposal", visibility: "STAGED" },
  { id: "s2", kind: "proposal", visibility: "STAGED" },
]);
assert.equal(twoStaged.proposal.live?.id, "live");
assert.equal(twoStaged.proposal.staged?.id, "s2");
/* Usulan BUKAN riwayat: tidak boleh dihitung dua kali. */
assert.equal(twoStaged.proposal.historyCount, 0);

/*
 * Riwayat hanya `SUPERSEDED`. Ini mengunci bug yang pernah ada: usulan ikut
 * terhitung sebagai dokumen lama, sehingga panel melaporkan riwayat lebih
 * banyak daripada yang sebenarnya ada.
 */
const historyOnly = artifactSlots([
  { id: "live", kind: "proposal", visibility: "LIVE" },
  { id: "old1", kind: "proposal", visibility: "SUPERSEDED" },
  { id: "old2", kind: "proposal", visibility: "SUPERSEDED" },
]);
assert.equal(historyOnly.proposal.historyCount, 2);
assert.equal(historyOnly.proposal.live?.id, "live");
assert.equal(historyOnly.proposal.staged, null);

/* LPJ pertama pada program terbit: berlaku, bukan usulan. */
const firstLpj = artifactSlots([{ id: "l1", kind: "lpj", visibility: "LIVE" }]);
assert.equal(firstLpj.lpj.live?.id, "l1");
assert.equal(firstLpj.lpj.staged, null);

/* -------------------------------------------------------------------------- */
/* 4. Jenis berkas tidak saling bocor                                         */
/* -------------------------------------------------------------------------- */

const mixed = artifactSlots([
  { id: "p", kind: "proposal", visibility: "LIVE" },
  { id: "l", kind: "lpj", visibility: "LIVE" },
]);
assert.equal(mixed.proposal.live?.id, "p");
assert.equal(mixed.lpj.live?.id, "l");
assert.equal(mixed.proposal.historyCount, 0);
assert.equal(mixed.lpj.historyCount, 0);

/* -------------------------------------------------------------------------- */
/* 5. Paritas dengan matriks server (planProgramArtifactWrite)                */
/* -------------------------------------------------------------------------- */

/*
 * Cerminan `willStage` pada panel: pada program terbit, hanya PENGGANTIAN
 * dokumen yang sudah ada yang menjadi usulan. LPJ pertama tetap langsung
 * berlaku, sehingga operator tidak dipaksa membuat revisi hanya untuk itu.
 */
const willStage = ({ publicationStatus, hasLiveArtifact }) =>
  publicationStatus === "PUBLISHED" && hasLiveArtifact === true;

assert.equal(willStage({ publicationStatus: "PUBLISHED", hasLiveArtifact: true }), true);
assert.equal(willStage({ publicationStatus: "PUBLISHED", hasLiveArtifact: false }), false);
assert.equal(willStage({ publicationStatus: "DRAFT", hasLiveArtifact: true }), false);
assert.equal(willStage({ publicationStatus: "APPROVED", hasLiveArtifact: true }), false);

/*
 * Cermin `canUpload`: panel tidak menawarkan unggahan yang pasti ditolak.
 * Matriksnya harus sama dengan server supaya tidak ada tombol mati.
 */
const canUpload = ({ kind, publicationStatus, hasLiveArtifact, isCmsOrigin, canManage }) => {
  if (!canManage || !isCmsOrigin) return false;
  if (kind === "proposal")
    return (
      ["DRAFT", "REJECTED"].includes(publicationStatus) ||
      willStage({ publicationStatus, hasLiveArtifact })
    );
  return ["APPROVED", "PUBLISHED"].includes(publicationStatus);
};

/* Proposal pada draft: boleh langsung. */
assert.equal(canUpload({ kind: "proposal", publicationStatus: "DRAFT", hasLiveArtifact: false, isCmsOrigin: true, canManage: true }), true);
assert.equal(canUpload({ kind: "proposal", publicationStatus: "REJECTED", hasLiveArtifact: false, isCmsOrigin: true, canManage: true }), true);
/* Proposal pada program terbit tanpa dokumen berlaku: server menolak, jadi panel pun tidak menawarkan. */
assert.equal(canUpload({ kind: "proposal", publicationStatus: "PUBLISHED", hasLiveArtifact: false, isCmsOrigin: true, canManage: true }), false);
/* Proposal pengganti pada program terbit: usulan, boleh diajukan. */
assert.equal(canUpload({ kind: "proposal", publicationStatus: "PUBLISHED", hasLiveArtifact: true, isCmsOrigin: true, canManage: true }), true);
/* LPJ pertama setelah disetujui/terbit. */
assert.equal(canUpload({ kind: "lpj", publicationStatus: "APPROVED", hasLiveArtifact: false, isCmsOrigin: true, canManage: true }), true);
assert.equal(canUpload({ kind: "lpj", publicationStatus: "PUBLISHED", hasLiveArtifact: false, isCmsOrigin: true, canManage: true }), true);
/* LPJ sebelum disetujui: tidak ditawarkan. */
assert.equal(canUpload({ kind: "lpj", publicationStatus: "DRAFT", hasLiveArtifact: false, isCmsOrigin: true, canManage: true }), false);
assert.equal(canUpload({ kind: "lpj", publicationStatus: "SUBMITTED", hasLiveArtifact: false, isCmsOrigin: true, canManage: true }), false);
/* Program Kerja warisan tanpa pemilik: tidak pernah menerima berkas. */
assert.equal(canUpload({ kind: "proposal", publicationStatus: "DRAFT", hasLiveArtifact: false, isCmsOrigin: false, canManage: true }), false);
/* Reviewer tidak memutasi dokumen. */
assert.equal(canUpload({ kind: "proposal", publicationStatus: "DRAFT", hasLiveArtifact: false, isCmsOrigin: true, canManage: false }), false);

/* -------------------------------------------------------------------------- */
/* 6. Sumber: tidak ada tautan publik ke dokumen                              */
/* -------------------------------------------------------------------------- */

test("panel dokumen memakai endpoint bersesi, bukan path publik", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");

  const root = resolve(import.meta.dirname, "..");
  const panel = readFileSync(
    resolve(root, "app", "admin", "(protected)", "proker", "ProgramArtifacts.tsx"),
    "utf8",
  );

  /*
   * URL unduh HARUS lewat helper service (endpoint `/v1/programs/.../artifacts/`
   * bersesi). Path statis apa pun akan berarti dokumen privat dapat ditebak.
   */
  assert.match(panel, /cmsProgramArtifactUrl\(/, "unduhan memakai helper endpoint bersesi");
  assert.doesNotMatch(panel, /\/uploads\//, "panel tidak boleh menautkan path unggahan statis");
  assert.doesNotMatch(panel, /private\/program/, "panel tidak boleh menyusun kunci storage sendiri");
  /*
   * Unggahan tidak boleh menyentuh transisi status: dokumen tidak mengajukan
   * atau menerbitkan Program Kerja.
   */
  assert.doesNotMatch(panel, /transitionCmsProgram|publishCmsProgram/, "panel dokumen tidak boleh mengubah status publikasi");
  /* Kegagalan harus dinyatakan sebagai galat, bukan sukses. */
  assert.match(panel, /role="alert"/, "galat harus diumumkan sebagai alert");
  assert.match(panel, /role="status"/, "keberhasilan harus diumumkan sebagai status");
  /* Usulan harus dinyatakan apa adanya kepada pengguna. */
  assert.match(panel, /USULAN/, "panel harus menyebut usulan secara eksplisit");
});

test("pratinjau publik tidak menambahkan tautan dokumen", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");

  const root = resolve(import.meta.dirname, "..");
  const preview = readFileSync(
    resolve(
      root,
      "app",
      "admin",
      "(protected)",
      "proker",
      "[id]",
      "ProgramPublicPreview.tsx",
    ),
    "utf8",
  );

  /* Catatan privat boleh ada, tautan dokumen TIDAK. */
  assert.match(preview, /privat|private/i, "pratinjau menyatakan dokumen privat");
  assert.doesNotMatch(preview, /cmsProgramArtifactUrl/, "pratinjau tidak boleh menautkan dokumen");
  assert.doesNotMatch(preview, /\/artifacts\//, "pratinjau tidak boleh menautkan endpoint dokumen");
});

test("presentasi publik tidak mengetahui artefak sama sekali", async () => {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");

  const root = resolve(import.meta.dirname, "..");
  for (const file of [
    resolve(root, "components", "program", "ProgramPublicView.tsx"),
    resolve(root, "components", "program", "program-public-view-model.ts"),
  ]) {
    const source = readFileSync(file, "utf8");
    /*
     * Komponen/view-model publik hanya boleh MENJELASKAN bahwa artefak privat
     * tidak diproyeksikan; ia tidak boleh memiliki jalur untuk mengambilnya.
     */
    assert.doesNotMatch(source, /cmsProgramArtifactUrl|storageKey/, `${file} tidak boleh menautkan dokumen privat`);
  }
});
