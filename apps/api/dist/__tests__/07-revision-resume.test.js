"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const program_revision_1 = require("../domain/program-revision");
const program_revision_service_1 = require("../services/program-revision.service");
const program_controller_1 = require("../controllers/program.controller");
/*
 * T06 / issue #136 — pengajuan revisi tanpa mengetik ulang jadwal, dan
 * pengajuan ulang setelah ditolak pada baris yang sama.
 *
 * Dua cacat yang ditutup di sini punya bentuk berbeda:
 *
 *   D14  revisi dari Program Kerja berjadwal teks tidak menyalin jadwal versi
 *        terbit, sehingga pengajuan ditolak `400 "belum lengkap untuk
 *        diajukan"` sampai pengaju mengetik ulang jadwal yang tidak diubahnya;
 *   D15  baris revisi `REJECTED` tidak pernah muncul di permukaan baca pemilik,
 *        sehingga jalur "perbaiki lalu ajukan ulang pada baris yang sama" ada di
 *        server tetapi tidak pernah terlihat.
 *
 * Berkas ini membuktikan tiga lapis, berurutan:
 *
 *   1. GAP-nya nyata pada bentuk data: tanpa salinan jadwal, pengajuan revisi
 *      berjadwal teks memang ditolak `assertSubmittable` dengan pesan yang
 *      disebut acceptance criteria — jadi kesalahannya ada di seam, bukan di
 *      dugaan test;
 *   2. SEAM semai/pewarisan jadwal menutup gap itu TANPA mengubah mesin status;
 *   3. PARTISI baca memasukkan `REJECTED` ke permukaan pemilik tanpa
 *      memasukkannya ke `active` (yang akan memblokir revisi perbaikan).
 *
 * Uji ini murni (tanpa MySQL). Perilaku HTTP + DB dijalankan skenario testbench
 * `08-`; berkas ini tidak menggantikannya.
 */
const sourceRoot = [
    (0, node_path_1.resolve)(__dirname, '..', '..', 'src'),
    (0, node_path_1.resolve)(__dirname, '..'),
].find((candidate) => (0, node_fs_1.existsSync)((0, node_path_1.resolve)(candidate, 'controllers', 'program.controller.ts')));
strict_1.default.ok(sourceRoot, 'akar sumber API harus ditemukan');
const readSource = (...segments) => (0, node_fs_1.readFileSync)((0, node_path_1.resolve)(sourceRoot, ...segments), 'utf8');
const controllerRaw = readSource('controllers', 'program.controller.ts');
const serviceRaw = readSource('services', 'program-revision.service.ts');
/** Kode tanpa komentar, supaya pemeriksaan tidak menuduh dokumentasinya. */
const codeOnly = (source) => source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const controller = codeOnly(controllerRaw);
const service = codeOnly(serviceRaw);
/* -------------------------------------------------------------------------- */
/* 1. D14 nyata pada bentuk data: jadwal teks yang tidak disalin DITOLAK       */
/* -------------------------------------------------------------------------- */
/*
 * Bentuk baris revisi SEBELUM fix: teksnya lengkap, tetapi seluruh kolom jadwal
 * NULL. Ini bukan karangan — persis inilah yang lahir dari `revisionTextSnapshot`
 * yang tidak memuat kolom jadwal.
 */
const jadwalTeksProgram = {
    scheduleMode: 'TEXT',
    dateLabel: 'Setiap hari Senin',
    startDate: null,
    endDate: null,
    tanggalProker: null,
};
/**
 * Bentuk baris revisi apa adanya pada `programRevisionSubmissionContent`: nama
 * kolomnya sama dengan Program Kerja, jadi bentuk ini yang masuk ke
 * `assertSubmittable`.
 */
const submissionFrom = (row) => row;
const lengkap = {
    namaProker: 'Proker Rutin',
    deskripsiProker: 'Kegiatan mingguan divisi.',
    formatPelaksanaan: 'Offline',
    kpiTukTarget: '<p>4 sesi</p>',
};
strict_1.default.throws(() => (0, program_controller_1.assertSubmittable)(submissionFrom({
    ...lengkap,
    // Seluruh kolom jadwal kosong — inilah buah D14.
    scheduleMode: null,
    tanggalProker: null,
    dateLabel: null,
    startDate: null,
    endDate: null,
})), (error) => {
    const apiError = error;
    strict_1.default.equal(apiError.status, 400, 'pengajuan tanpa jadwal harus ditolak 400');
    strict_1.default.equal(apiError.code, 'VALIDATION_ERROR');
    strict_1.default.equal(apiError.message, 'Program Kerja belum lengkap untuk diajukan.', 'pesannya harus persis yang disebut acceptance criteria');
    return true;
}, 'SEBELUM fix, revisi berjadwal teks yang jadwalnya tidak disalin DITOLAK 400');
/*
 * Dan pembanding positifnya: begitu jadwal teksnya ikut tersalin, pengajuan
 * lolos TANPA satu pun tanggal dikarang. Ini yang membuat "tanpa mengetik ulang"
 * punya arti — bukan "diselamatkan dengan mengisi tanggal".
 */
strict_1.default.doesNotThrow(() => (0, program_controller_1.assertSubmittable)(submissionFrom({
    ...lengkap,
    ...jadwalTeksProgram,
})), 'revisi dengan jadwal teks yang tersalin harus dapat diajukan tanpa retype');
/* -------------------------------------------------------------------------- */
/* 2. Seam semai/pewarisan jadwal menutup D14                                  */
/* -------------------------------------------------------------------------- */
const live = {
    scheduleMode: 'TEXT',
    dateLabel: 'Setiap hari Senin',
    startDate: null,
    endDate: null,
    tanggalProker: null,
};
/* REVISI BARU tanpa field jadwal sama sekali → disalin apa adanya. */
const seeded = (0, program_revision_service_1.programRevisionScheduleMerge)({
    current: null,
    planned: {},
    inheritFrom: live,
});
strict_1.default.equal(seeded.scheduleMode, 'TEXT', 'mode jadwal terbit harus ikut disalin');
strict_1.default.equal(seeded.dateLabel, 'Setiap hari Senin', 'label teks harus tersalin apa adanya');
strict_1.default.equal(seeded.startDate, null, 'TEXT tidak boleh mendapat tanggal karangan');
strict_1.default.equal(seeded.endDate, null, 'TEXT tidak boleh mendapat tanggal karangan');
strict_1.default.equal(seeded.tanggalProker, null, 'tanggal kronologi tidak boleh dikarang untuk TEXT');
/* RENTANG juga apa adanya, termasuk penanda kronologi endDate (ADR 0009). */
const range = {
    scheduleMode: 'RANGE',
    dateLabel: '28-30 Januari 2026',
    startDate: new Date('2026-01-28T00:00:00.000Z'),
    endDate: new Date('2026-01-30T00:00:00.000Z'),
    tanggalProker: new Date('2026-01-30T00:00:00.000Z'),
};
const seededRange = (0, program_revision_service_1.programRevisionScheduleMerge)({
    current: null,
    planned: {},
    inheritFrom: range,
});
strict_1.default.deepEqual({
    scheduleMode: seededRange.scheduleMode,
    startDate: seededRange.startDate?.toISOString(),
    endDate: seededRange.endDate?.toISOString(),
    tanggalProker: seededRange.tanggalProker?.toISOString(),
    dateLabel: seededRange.dateLabel,
}, {
    scheduleMode: 'RANGE',
    startDate: '2026-01-28T00:00:00.000Z',
    endDate: '2026-01-30T00:00:00.000Z',
    tanggalProker: '2026-01-30T00:00:00.000Z',
    dateLabel: '28-30 Januari 2026',
}, 'rentang tersalin utuh, tanpa normalisasi');
/*
 * Klien yang BENAR-BENAR mengirim jadwal tetap menang — termasuk ketika ia
 * sengaja mengosongkannya. Semai tidak boleh "membatalkan" keputusan pengguna.
 */
const explicit = (0, program_revision_service_1.programRevisionScheduleMerge)({
    current: live,
    planned: { scheduleMode: 'SINGLE', startDate: new Date('2026-03-02T00:00:00.000Z') },
    inheritFrom: live,
});
strict_1.default.equal(explicit.scheduleMode, 'SINGLE', 'jadwal eksplisit klien menang atas semai');
strict_1.default.equal(explicit.dateLabel, undefined, 'semai TIDAK menimpa field yang tidak direncanakan klien');
/*
 * Menyunting revisi yang SUDAH punya jadwal tidak boleh menimpanya dengan versi
 * terbit: `{}` berarti "tidak ada yang ditulis".
 */
strict_1.default.deepEqual((0, program_revision_service_1.programRevisionScheduleMerge)({
    current: live,
    planned: {},
    inheritFrom: range,
}), {}, 'suntingan revisi berjadwal tidak boleh ditimpa jadwal versi terbit');
/*
 * Baris revisi lama yang jadwalnya kosong (mis. dibuat sebelum semai ada) tetap
 * dapat diajukan ulang tanpa mengetik ulang: pewarisan hanya mengisi kekosongan.
 */
const repaired = (0, program_revision_service_1.programRevisionScheduleMerge)({
    current: {
        scheduleMode: null,
        dateLabel: null,
        startDate: null,
        endDate: null,
        tanggalProker: null,
    },
    planned: {},
    inheritFrom: live,
});
strict_1.default.equal(repaired.dateLabel, 'Setiap hari Senin', 'revisi kosong mewarisi jadwal terbit');
/* Keduanya kosong: tetap `{}`, bukan jadwal karangan. */
strict_1.default.deepEqual((0, program_revision_service_1.programRevisionScheduleMerge)({
    current: null,
    planned: {},
    inheritFrom: {
        scheduleMode: null,
        dateLabel: null,
        startDate: null,
        endDate: null,
        tanggalProker: null,
    },
}), {}, 'tanpa jadwal di kedua sisi, tidak ada yang ditulis (tidak ada tebakan)');
strict_1.default.equal((0, program_revision_service_1.programScheduleIsEmpty)(live), false);
strict_1.default.equal((0, program_revision_service_1.programScheduleIsEmpty)({
    scheduleMode: null,
    dateLabel: '   ',
    startDate: null,
    endDate: null,
    tanggalProker: null,
}), true, 'label kosong/spasi dihitung belum punya jadwal');
/* -------------------------------------------------------------------------- */
/* 3. Seam jadwal di service, dan AKAR gap-nya di controller                   */
/* -------------------------------------------------------------------------- */
/*
 * Pemeriksaan ini source-level: controller memakai Prisma dan tidak dapat
 * dijalankan tanpa database.
 *
 * Snapshot teks sengaja terpisah dari jadwal. Karena itu controller HARUS
 * menyambung seam semai jadwal; tanpa penyambungan, payload kosong masih
 * terkena D14. Patch lintas-scope kini sudah diintegrasikan oleh lead dan
 * regresi HTTP skenario08 menguji perilakunya tanpa fallback seeding.
 */
strict_1.default.match(service, /export const programRevisionScheduleMerge = \(/, 'seam jadwal revisi harus diekspor dari service');
strict_1.default.match(service, /export const programRevisionOwn(?:er)?ReadPartition = </, 'partisi baca pemilik harus diekspor dari service');
strict_1.default.match(service, /export const programScheduleIsEmpty = \(/, 'predikat "belum punya jadwal" harus diekspor supaya jalur lain memakai aturan yang sama');
/* Akar D14: snapshot pembuatan revisi tidak menyentuh kolom jadwal. */
const snapshotBlock = controller.slice(controller.indexOf('const revisionTextSnapshot ='), controller.indexOf('const programPeriodScope ='));
strict_1.default.notEqual(snapshotBlock.length, 0, 'blok revisionTextSnapshot harus ditemukan');
strict_1.default.doesNotMatch(snapshotBlock, /scheduleMode|dateLabel|startDate|endDate|tanggalProker/, 'akar D14: snapshot revisi memang TIDAK memuat kolom jadwal, sehingga baris baru lahir tanpa jadwal');
/* Jalur buat revisi saat ini hanya menulis jadwal bila klien mengirimnya. */
const createBlock = controller.slice(controller.indexOf('export const createProgramRevision ='), controller.indexOf('export const saveProgramRevisionForCorrectionTx ='));
strict_1.default.match(createBlock, /scheduleWriteOrThrow\(program, input\)/, 'jalur buat revisi memakai perencana jadwal yang mengembalikan {} bila klien tidak mengirim jadwal');
strict_1.default.match(createBlock, /programRevisionScheduleMerge\(/, 'jalur buat revisi harus menyambung seam semai jadwal agar payload kosong tetap lengkap');
/* -------------------------------------------------------------------------- */
/* 4. D15: partisi baca pemilik memuat REJECTED, `active` tidak               */
/* -------------------------------------------------------------------------- */
const rows = [
    { id: 'a', publicationStatus: 'DRAFT' },
    { id: 'b', publicationStatus: 'SUBMITTED' },
    { id: 'c', publicationStatus: 'REJECTED' },
    { id: 'd', publicationStatus: 'PUBLISHED' },
    { id: 'e', publicationStatus: 'ARCHIVED' },
];
const partition = (0, program_revision_service_1.programRevisionOwnerReadPartition)(rows);
strict_1.default.deepEqual(partition.active.map((row) => row.id), ['a', 'b'], 'active hanya DRAFT/SUBMITTED/APPROVED — REJECTED tidak menahan revisi baru');
strict_1.default.deepEqual(partition.rejected.map((row) => row.id), ['c'], 'revisi REJECTED harus terbaca pemilik sebagai pekerjaan yang dapat diperbaiki');
strict_1.default.equal(program_revision_1.ACTIVE_PROGRAM_REVISION_STATUSES.includes('REJECTED'), false, 'mesin status server TIDAK diubah: REJECTED tetap bukan status aktif');
strict_1.default.deepEqual([...program_revision_service_1.OWNER_VISIBLE_PROGRAM_REVISION_STATUSES].sort(), ['APPROVED', 'DRAFT', 'REJECTED', 'SUBMITTED'], 'status yang terbaca pemilik = aktif + REJECTED');
strict_1.default.deepEqual([...program_revision_1.EDITABLE_PROGRAM_REVISION_STATUSES], ['DRAFT', 'REJECTED'], 'REJECTED dapat disunting (mesin status tidak diubah)');
strict_1.default.deepEqual([...program_revision_1.SUBMITTABLE_PROGRAM_REVISION_STATUSES], ['DRAFT', 'REJECTED'], 'REJECTED dapat diajukan ulang pada baris yang sama (mesin status tidak diubah)');
/*
 * Pesan penolakan tetap tersedia bagi pemilik: tanpa alasannya, jalur perbaikan
 * tidak dapat ditindaklanjuti.
 */
strict_1.default.match(controllerRaw, /rejectionReason: row\.rejectionReason/, 'permukaan baca revisi harus mengirim alasan penolakan apa adanya');
/* -------------------------------------------------------------------------- */
/* 5. Versi terbit tetap utuh selama revisi ditolak                            */
/* -------------------------------------------------------------------------- */
/*
 * `assertSubmittable` HANYA membaca kelengkapan; ia tidak menulis apa pun, dan
 * penolakan (`REJECTED`) hanya mengubah baris revisi. Kedua klaim itu diuji pada
 * perilaku runtime di skenario testbench `08-`; di sini yang dipastikan adalah
 * bentuknya: kelengkapan diperiksa dari VERSI USULAN, bukan dari baris terbit.
 */
strict_1.default.match(controller, /programRevisionSubmissionContent\(revision\)/, 'pengajuan diperiksa terhadap isi usulan, bukan versi terbit');
strict_1.default.equal((0, program_controller_1.visibleRichText)('<p><br></p>'), '', 'KPI yang hanya berisi paragraf kosong dihitung belum diisi');
