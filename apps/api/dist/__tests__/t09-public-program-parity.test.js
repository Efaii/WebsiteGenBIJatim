"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const public_program_1 = require("../domain/public-program");
const cms_program_detail_1 = require("../domain/cms-program-detail");
/*
 * Proyeksi publik Program Kerja (T09 / issue #123) tanpa database.
 *
 * Fokus tugas ini: `objectives` ikut diproyeksikan, jadwal rentang dan label
 * teks konsisten antara CMS dan publik, penanda kronologi memakai tanggal
 * SELESAI, dan perilaku baris warisan yang hanya punya label teks TIDAK berubah.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */
const day = (value) => new Date(`${value}T00:00:00.000Z`);
const base = {
    id: 'program-1',
    programKe: 1,
    namaProker: 'Program contoh',
    divisi: 'Pendidikan',
    formatPelaksanaan: 'Offline',
    status: 'Completed',
    deskripsiProker: 'Deskripsi',
    kpiTukTarget: null,
    dampak: null,
    evaluasi: null,
    objectives: null,
    foto1: null,
    foto2: null,
    foto3: null,
    foto4: null,
    foto5: null,
    foto6: null,
    photos: [],
    publicationStatus: 'PUBLISHED',
    executionStatus: 'COMPLETED',
    scheduleMode: null,
    tanggalProker: null,
    dateLabel: null,
    startDate: null,
    endDate: null,
    commissariat: { name: 'Test Commissariat', slug: 'test-commissariat' },
    period: { label: '2025/2026' },
};
/* -------------------------------------------------------------------------- */
/* Perilaku warisan yang harus tetap sama                                     */
/* -------------------------------------------------------------------------- */
// Tanggal kalender tanpa label: label tetap null (perilaku lama), tanggal terisi.
const dated = (0, public_program_1.programDate)({ ...base, tanggalProker: day('2026-05-08') });
strict_1.default.equal(dated.dateIso, '2026-05-08');
strict_1.default.equal(dated.dateLabel, null, 'baris lama dengan tanggal tanpa label tetap null');
strict_1.default.equal(dated.date, (0, public_program_1.programCalendarLabel)(day('2026-05-08')));
strict_1.default.equal(dated.scheduleMode, 'SINGLE');
// Label teks menang dan diteruskan apa adanya, termasuk saat tanggal ada.
const labelled = (0, public_program_1.programDate)({
    ...base,
    tanggalProker: day('2026-01-30'),
    dateLabel: '28-30 Januari 2026',
    startDate: day('2026-01-28'),
    endDate: day('2026-01-30'),
});
strict_1.default.equal(labelled.date, '28-30 Januari 2026');
strict_1.default.equal(labelled.dateLabel, '28-30 Januari 2026');
strict_1.default.equal(labelled.dateIso, '2026-01-30', 'penanda kronologi tetap tanggal tersimpan');
strict_1.default.equal(labelled.scheduleMode, 'RANGE');
// Hanya label teks tanpa tanggal: label menang, dan TIDAK ada tanggal rekaan.
const textOnly = (0, public_program_1.programDate)({ ...base, dateLabel: 'Setiap hari Senin' });
strict_1.default.equal(textOnly.date, 'Setiap hari Senin');
strict_1.default.equal(textOnly.dateLabel, 'Setiap hari Senin');
strict_1.default.equal(textOnly.dateIso, null, 'jadwal berkala tidak pernah masuk kronologi');
strict_1.default.equal(textOnly.scheduleMode, 'TEXT');
// Tanpa apa pun: jatuh ke label Periode, bukan tanggal karangan.
const undated = (0, public_program_1.programDate)(base);
strict_1.default.equal(undated.date, '2025/2026');
strict_1.default.equal(undated.dateIso, null);
strict_1.default.equal(undated.dateLabel, '2025/2026');
strict_1.default.equal(undated.scheduleMode, null);
// Bentuk pemanggilan lama `programDate(date, label)` tetap bekerja supaya
// konsumen/tes yang sudah ada tidak putus.
const legacyCall = (0, public_program_1.programDate)(day('2026-05-08'), '8 Mei 2026');
strict_1.default.equal(legacyCall.dateIso, '2026-05-08');
strict_1.default.equal(legacyCall.dateLabel, '8 Mei 2026');
const legacyUndated = (0, public_program_1.programDate)(null, null);
strict_1.default.equal(legacyUndated.date, 'Periode 2025/2026');
strict_1.default.equal(legacyUndated.dateIso, null);
/* -------------------------------------------------------------------------- */
/* Rentang tanpa label teks: publik dan CMS harus sama                        */
/* -------------------------------------------------------------------------- */
const newRange = {
    ...base,
    scheduleMode: 'RANGE',
    startDate: day('2026-05-01'),
    endDate: day('2026-05-04'),
    // Penanda kalender yang ditulis server untuk rentang adalah tanggal SELESAI.
    tanggalProker: day('2026-05-04'),
};
const rangeDate = (0, public_program_1.programDate)(newRange);
strict_1.default.equal(rangeDate.dateIso, '2026-05-04', 'rentang memakai tanggal SELESAI');
strict_1.default.equal(rangeDate.date, `${(0, public_program_1.programCalendarLabel)(day('2026-05-01'))} - ${(0, public_program_1.programCalendarLabel)(day('2026-05-04'))}`);
strict_1.default.equal(rangeDate.dateLabel, rangeDate.date, 'label rentang ikut dikirim ke kartu');
strict_1.default.equal(rangeDate.scheduleMode, 'RANGE');
// Rentang yang belum punya penanda tersimpan tetap memakai tanggal SELESAI.
const rangeWithoutMarker = (0, public_program_1.programDate)({ ...newRange, tanggalProker: null });
strict_1.default.equal(rangeWithoutMarker.dateIso, '2026-05-04');
// Rentang terbalik tidak pernah menjadi penanda yang lebih awal.
const reversedRange = (0, public_program_1.programDate)({
    ...base,
    scheduleMode: 'RANGE',
    startDate: day('2026-05-10'),
    endDate: day('2026-05-01'),
    tanggalProker: null,
});
strict_1.default.equal(reversedRange.dateIso, '2026-05-01');
// Rentang parsial tidak menghasilkan tanggal rekaan pada permukaan publik.
const partialRange = (0, public_program_1.programDate)({
    ...base,
    scheduleMode: 'RANGE',
    startDate: day('2026-05-01'),
    endDate: null,
    tanggalProker: null,
});
strict_1.default.equal(partialRange.dateIso, null);
strict_1.default.equal(partialRange.date, '2025/2026', 'tanpa penanda, jatuh ke label Periode');
/* -------------------------------------------------------------------------- */
/* Paritas kontrak baca CMS                                                   */
/* -------------------------------------------------------------------------- */
// Model baca CMS menyimpulkan mode dan meneruskan endpoint sebagai tanggal.
strict_1.default.deepEqual((0, cms_program_detail_1.programScheduleReadModel)(newRange), {
    scheduleMode: 'RANGE',
    startDate: '2026-05-01',
    endDate: '2026-05-04',
    dateLabel: null,
    tanggalProker: '2026-05-04',
});
strict_1.default.deepEqual((0, cms_program_detail_1.programScheduleReadModel)({ ...base, dateLabel: ' Setiap hari Senin ' }), {
    scheduleMode: 'TEXT',
    startDate: null,
    endDate: null,
    dateLabel: 'Setiap hari Senin',
    tanggalProker: null,
});
/* -------------------------------------------------------------------------- */
/* Proyeksi lengkap                                                           */
/* -------------------------------------------------------------------------- */
const projected = (0, public_program_1.projectPublicProgram)({
    ...base,
    tanggalProker: day('2026-05-04'),
    startDate: day('2026-05-01'),
    endDate: day('2026-05-04'),
    scheduleMode: 'RANGE',
    objectives: ['Meningkatkan literasi digital', '  ', 'Memperluas jejaring'],
    foto1: '/uploads/proker/a/foto1.webp',
    photos: [{ filePath: '/uploads/proker/a/foto2.webp' }],
    kpiTukTarget: '<p>50 peserta</p>',
});
// Objectives kini benar-benar diproyeksikan; entri kosong dibuang.
strict_1.default.deepEqual(projected.objectives, [
    'Meningkatkan literasi digital',
    'Memperluas jejaring',
]);
strict_1.default.equal(projected.dateIso, '2026-05-04');
strict_1.default.equal(projected.scheduleMode, 'RANGE');
strict_1.default.equal(projected.commissariatSlug, 'test-commissariat');
strict_1.default.deepEqual(projected.gallery, [
    '/uploads/proker/a/foto1.webp',
    '/uploads/proker/a/foto2.webp',
]);
strict_1.default.equal(projected.kpiTukTarget, '<p>50 peserta</p>');
// `objectives` yang bukan array (mis. null warisan) menjadi daftar kosong,
// bukan galat dan bukan nilai karangan.
strict_1.default.deepEqual((0, public_program_1.projectPublicProgram)({ ...base, objectives: null }).objectives, []);
strict_1.default.deepEqual((0, public_program_1.projectPublicProgram)({ ...base, objectives: 'bukan array' }).objectives, []);
/* -------------------------------------------------------------------------- */
/* Filter publik tidak berubah                                                */
/* -------------------------------------------------------------------------- */
strict_1.default.deepEqual((0, public_program_1.publicProgramWhere)(), {
    publicationStatus: 'PUBLISHED',
    executionStatus: { not: 'CANCELLED' },
    status: { not: { contains: 'cancel' } },
});
strict_1.default.equal((0, public_program_1.isPublicProgram)({ publicationStatus: 'PUBLISHED', executionStatus: 'COMPLETED', status: 'Completed' }), true);
strict_1.default.equal((0, public_program_1.isPublicProgram)({ publicationStatus: 'ARCHIVED', executionStatus: 'COMPLETED', status: 'Completed' }), false);
strict_1.default.equal((0, public_program_1.isPublicProgram)({ publicationStatus: 'PUBLISHED', executionStatus: 'CANCELLED', status: 'Completed' }), false);
strict_1.default.equal((0, public_program_1.isPublicProgram)({ publicationStatus: 'PUBLISHED', executionStatus: 'COMPLETED', status: 'cancelled' }), false);
strict_1.default.equal((0, public_program_1.isCancelledProgramStatus)(' Cancelled by source '), true);
/* -------------------------------------------------------------------------- */
/* Galeri                                                                     */
/* -------------------------------------------------------------------------- */
strict_1.default.deepEqual((0, public_program_1.programGallery)(['/a.webp', null, '/a.webp'], [{ filePath: '/b.webp' }]), ['/a.webp', '/b.webp'], 'galeri tetap menggabungkan foto1..foto6 dan tabel foto tanpa duplikat');
const documented = { foto1: '/one.webp', foto2: null, foto3: null, foto4: null, foto5: null, foto6: null, photos: [] };
const undocumented = { foto1: null, foto2: null, foto3: null, foto4: null, foto5: null, foto6: null, photos: [] };
strict_1.default.deepEqual((0, public_program_1.orderProgramsDocumentationFirst)([undocumented, documented]).map((program) => program.foto1), ['/one.webp', null]);
