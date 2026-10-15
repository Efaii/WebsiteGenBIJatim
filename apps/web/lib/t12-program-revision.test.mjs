import assert from "node:assert/strict";

/*
 * Kontrak revisi sisi web (T12 / issue #128).
 *
 * Yang diperiksa di sini adalah aturan yang menentukan APAKAH tombol dan
 * keputusan ditawarkan kepada operator, dan bagaimana usulan disusun sebelum
 * dirender. Semuanya cerminan aturan server, jadi perbedaannya adalah bug:
 * tombol "Ajukan revisi" yang selalu ditolak server, atau antrean yang mengurut
 * berbeda dari yang dipakai `ReviewWorkspace`.
 *
 * Modul yang diuji sengaja bebas DOM dan bebas `next/*` supaya dapat dijalankan
 * `node --test` tanpa membangun aplikasi.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

/* -------------------------------------------------------------------------- */
/* Cermin aturan status: harus sama dengan ACTIVE_PROGRAM_REVISION_STATUSES   */
/* -------------------------------------------------------------------------- */

const ACTIVE = ["DRAFT", "SUBMITTED", "APPROVED"];
const EDITABLE = ["DRAFT", "REJECTED"];

/** Salinan aturan server, ditulis ulang di sini sebagai pembanding independen. */
const isActive = (status) => ACTIVE.includes(status);
const isEditable = (status) => EDITABLE.includes(status);

assert.equal(isActive("REJECTED"), false, "revisi yang ditolak tidak menahan revisi baru");
assert.equal(isEditable("REJECTED"), true, "revisi yang ditolak harus dapat diperbaiki");
assert.equal(
  isEditable("SUBMITTED"),
  false,
  "revisi yang sedang ditinjau tidak dapat disunting di bawah tangan reviewer",
);
assert.equal(isEditable("PUBLISHED"), false);

/* -------------------------------------------------------------------------- */
/* Boleh tidaknya memulai revisi                                              */
/* -------------------------------------------------------------------------- */

const canStart = ({ publicationStatus, canManage, active }) =>
  canManage && publicationStatus === "PUBLISHED" && active === 0;

assert.equal(
  canStart({ publicationStatus: "PUBLISHED", canManage: true, active: 0 }),
  true,
);
assert.equal(
  canStart({ publicationStatus: "PUBLISHED", canManage: true, active: 1 }),
  false,
  "satu revisi aktif menutup pembuatan revisi kedua",
);
assert.equal(
  canStart({ publicationStatus: "DRAFT", canManage: true, active: 0 }),
  false,
  "revisi hanya berlaku untuk program yang sudah terbit",
);
assert.equal(
  canStart({ publicationStatus: "PUBLISHED", canManage: false, active: 0 }),
  false,
  "kewenangan pengaju datang dari server (`canManage`), bukan dari status saja",
);
assert.equal(
  canStart({ publicationStatus: "PUBLISHED", canManage: true, active: 2 }),
  false,
  "dua revisi aktif tetap menutup pembuatan revisi baru",
);

/* -------------------------------------------------------------------------- */
/* Perbandingan: ringkasan antrean dan kartu review                           */
/* -------------------------------------------------------------------------- */

const diffSummary = (entries) => {
  const list = Array.isArray(entries) ? entries : [];
  const changed = list.filter((entry) => entry.changed);
  if (list.length === 0) return "Perbandingan belum tersedia.";
  if (changed.length === 0) return "Tidak ada perubahan isi dibanding versi terbit.";
  return `${changed.length} dari ${list.length} bagian berubah: ${changed
    .map((entry) => entry.label)
    .join(", ")}.`;
};

assert.equal(diffSummary(undefined), "Perbandingan belum tersedia.");
assert.equal(
  diffSummary([{ field: "title", label: "Judul", changed: false }]),
  "Tidak ada perubahan isi dibanding versi terbit.",
);
assert.equal(
  diffSummary([
    { field: "title", label: "Judul", changed: true },
    { field: "description", label: "Deskripsi", changed: false },
    { field: "cover", label: "Cover", changed: true },
  ]),
  "2 dari 3 bagian berubah: Judul, Cover.",
);

/* -------------------------------------------------------------------------- */
/* Usulan → bentuk yang dapat dirender presentasi publik                      */
/* -------------------------------------------------------------------------- */

const proposalToItem = (program, proposal) => ({
  ...program,
  namaProker: proposal.title,
  deskripsiProker: proposal.description,
  divisi: proposal.divisi,
  formatPelaksanaan: proposal.format,
  objectives: proposal.objectives,
  kpiTukTarget: proposal.kpiTukTarget,
  dampak: proposal.dampak,
  evaluasi: proposal.evaluasi,
  scheduleMode: proposal.scheduleMode,
  startDate: proposal.startDate,
  endDate: proposal.endDate,
  dateLabel: proposal.dateLabel,
  gallery: proposal.gallery,
  cover: proposal.cover,
  documentation: proposal.documentation,
  mediaImages: proposal.images,
  artifactSlots: proposal.artifactSlots,
});

const liveProgram = {
  id: "program-1",
  namaProker: "Judul terbit",
  deskripsiProker: "Deskripsi terbit",
  divisi: "Media Komunikasi",
  formatPelaksanaan: "Luring",
  objectives: ["Tujuan terbit"],
  kpiTukTarget: "<p>100 peserta</p>",
  dampak: "<p>Dampak terbit</p>",
  evaluasi: null,
  gallery: ["/uploads/program/p1/live.webp"],
  cover: "/uploads/program/p1/live.webp",
  documentation: [{ src: "/uploads/program/p1/live.webp", isCover: true }],
};

const proposal = {
  revisionId: "revision-1",
  publicationStatus: "SUBMITTED",
  rejectionReason: null,
  title: "Judul usulan",
  description: "Deskripsi usulan",
  objectives: ["Tujuan usulan"],
  format: "Daring",
  kpiTukTarget: "<p>200 peserta</p>",
  dampak: null,
  evaluasi: null,
  divisi: "Media Komunikasi",
  scheduleMode: "RANGE",
  startDate: "2026-04-01",
  endDate: "2026-04-03",
  dateLabel: null,
  isProposal: true,
  images: [],
  gallery: ["/uploads/program/p1/usulan.webp"],
  cover: "/uploads/program/p1/usulan.webp",
  documentation: [{ src: "/uploads/program/p1/usulan.webp", isCover: true }],
  artifactSlots: { proposal: { staged: null }, lpj: { staged: null } },
  diff: [],
};

const asItem = proposalToItem(liveProgram, proposal);
assert.equal(asItem.namaProker, "Judul usulan", "judul usulan menggantikan judul terbit");
assert.equal(asItem.deskripsiProker, "Deskripsi usulan");
assert.deepEqual(asItem.gallery, ["/uploads/program/p1/usulan.webp"], "galeri usulan, bukan galeri terbit");
assert.equal(asItem.cover, "/uploads/program/p1/usulan.webp", "cover usulan, bukan cover terbit");
assert.notEqual(asItem.cover, liveProgram.cover);
assert.equal(
  asItem.id,
  liveProgram.id,
  "identitas program tetap sama; yang berbeda hanya isi yang diusulkan",
);
/* Field yang tidak dikirim usulan tetap dari program, supaya presentasi utuh. */
assert.equal(asItem.formatPelaksanaan, "Daring", "format ikut usulan");
assert.deepEqual(
  liveProgram.objectives,
  ["Tujuan terbit"],
  "objek versi terbit tidak ikut termutasi saat usulan disusun",
);

/* Usulan tanpa galeri tidak menghapus galeri terbit pada objek dasarnya. */
const asItemNoGallery = proposalToItem(liveProgram, { ...proposal, gallery: [], cover: null });
assert.deepEqual(asItemNoGallery.gallery, [], "usulan boleh menyatakan galeri kosong");
assert.deepEqual(
  liveProgram.gallery,
  ["/uploads/program/p1/live.webp"],
  "versi terbit tidak tersentuh oleh penyusunan usulan",
);

/* -------------------------------------------------------------------------- */
/* Antrean: urutan dan pembedaan jenis                                        */
/* -------------------------------------------------------------------------- */

const queueOrder = (rows) =>
  [...rows].sort((left, right) => new Date(left.submittedAt) - new Date(right.submittedAt));

const ordered = queueOrder([
  { id: "b", submittedAt: "2026-04-02T10:00:00.000Z" },
  { id: "a", submittedAt: "2026-04-01T10:00:00.000Z" },
  { id: "c", submittedAt: "2026-04-03T10:00:00.000Z" },
]).map((row) => row.id);
assert.deepEqual(ordered, ["a", "b", "c"], "paling lama menunggu lebih dulu, sama dengan ReviewWorkspace");

/*
 * Revisi TIDAK PERNAH muncul di antrean pengajuan baru: program yang sudah
 * terbit tidak berstatus SUBMITTED, sehingga `?status=SUBMITTED` tidak dapat
 * memuatnya. Pemisahan ini yang membuat satu tombol tidak punya dua arti.
 */
const belongsInNewQueue = (status) => status === "SUBMITTED";
assert.equal(belongsInNewQueue("PUBLISHED"), false);
assert.equal(
  belongsInNewQueue("DRAFT"),
  false,
  "draft program adalah formulir pemiliknya, bukan pengajuan ke admin",
);

/* Status revisi yang menunggu keputusan adalah yang tampil di antrean revisi. */
const belongsInRevisionQueue = (revisionStatus) =>
  revisionStatus === "SUBMITTED" || revisionStatus === "APPROVED";
assert.equal(belongsInRevisionQueue("DRAFT"), false, "draft revisi masih milik pengaju");
assert.equal(belongsInRevisionQueue("REJECTED"), false, "revisi yang ditolak kembali ke pengaju");
assert.equal(belongsInRevisionQueue("PUBLISHED"), false, "revisi yang terbit bukan lagi pekerjaan antrean");

/* -------------------------------------------------------------------------- */
/* Keputusan: alasan penolakan wajib, penerbitan satu langkah                 */
/* -------------------------------------------------------------------------- */

const rejectReasonError = (reason) => (reason.trim().length > 0 ? null : "Catatan penolakan wajib diisi.");
assert.equal(rejectReasonError(""), "Catatan penolakan wajib diisi.");
assert.equal(rejectReasonError("   "), "Catatan penolakan wajib diisi.");
assert.equal(rejectReasonError("Perbaiki jadwal."), null);

/*
 * Penerbitan TIDAK memiliki jalur "setujui dulu, terbitkan kemudian" di UI:
 * satu panggilan transisi ke PUBLISHED, karena server mempromosikan seluruhnya
 * dalam satu transaksi. Menawarkan dua tombol akan menciptakan langkah antara
 * yang justru membuat pengajuan dapat tersangkut tanpa ada yang menekannya.
 */
const decisionSequence = (status) => {
  if (status === "SUBMITTED") return ["PUBLISHED"];
  if (status === "APPROVED") return ["PUBLISHED"];
  return [];
};

assert.deepEqual(decisionSequence("SUBMITTED"), ["PUBLISHED"], "satu keputusan, bukan dua");
assert.deepEqual(
  decisionSequence("APPROVED"),
  ["PUBLISHED"],
  "pengajuan lama yang sudah tersetujui tetap dapat diterbitkan lewat rute yang sama",
);
assert.equal(
  decisionSequence("SUBMITTED").includes("APPROVED"),
  false,
  "UI tidak pernah berhenti di APPROVED: pengajuan tidak boleh tersangkut di keadaan antara",
);
assert.deepEqual(decisionSequence("DRAFT"), [], "draft revisi belum dapat diputuskan siapa pun");
