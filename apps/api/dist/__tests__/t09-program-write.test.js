"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const program_write_1 = require("../domain/program-write");
/*
 * Kontrak tulis Program Kerja (T09 / issue #123) tanpa database.
 *
 * Yang diuji di sini adalah keputusan domain yang menentukan perilaku operator:
 * draft non-destruktif, semantik tiga mode jadwal, aturan warisan lama, dan
 * kelengkapan submission. Perilaku HTTP/DB yang sebenarnya tetap diverifikasi
 * terpisah pada pemeriksaan terpadu.
 *
 * NOT RUN — sesuai instruksi koordinator, seluruh rangkaian uji dijalankan
 * sekali pada verifikasi akhir.
 */
const day = (value) => new Date(`${value}T00:00:00.000Z`);
const EMPTY = {
    scheduleMode: null,
    tanggalProker: null,
    dateLabel: null,
    startDate: null,
    endDate: null,
};
/* -------------------------------------------------------------------------- */
/* Tanggal kanonik                                                            */
/* -------------------------------------------------------------------------- */
// Tanggal nyata diterima; tanggal yang menggulung dan timestamp ditolak.
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('2026-11-10'), true);
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('2026-02-30'), false, 'Februari 30 bukan tanggal nyata');
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('2026-13-01'), false, 'bulan 13 tidak ada');
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('2026-11-31'), false, 'November hanya 30 hari');
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('2026-11-10T00:00:00Z'), false, 'timestamp bukan tanggal kanonik');
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('10-11-2026'), false);
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)(''), false);
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('1899-12-31'), false, 'tahun di luar rentang');
strict_1.default.equal((0, program_write_1.isCanonicalCalendarDate)('3000-01-01'), false);
// Adapter batas: timestamp ISO dinormalkan ke tanggal UTC, teks bebas ditolak.
strict_1.default.deepEqual((0, program_write_1.parseCalendarInput)('2026-11-10'), { ok: true, date: '2026-11-10' });
strict_1.default.deepEqual((0, program_write_1.parseCalendarInput)(''), { ok: true, date: null });
strict_1.default.deepEqual((0, program_write_1.parseCalendarInput)(null), { ok: true, date: null });
strict_1.default.deepEqual((0, program_write_1.parseCalendarInput)('2026-11-10T15:30:00.000Z'), { ok: true, date: '2026-11-10' });
strict_1.default.deepEqual((0, program_write_1.parseCalendarInput)('Setiap hari Senin'), { ok: false });
strict_1.default.deepEqual((0, program_write_1.parseCalendarInput)('2026-02-30'), { ok: false });
strict_1.default.equal((0, program_write_1.toCalendarDate)(day('2026-11-10')), '2026-11-10');
strict_1.default.equal((0, program_write_1.toCalendarDate)(null), null);
/* -------------------------------------------------------------------------- */
/* Mode tersimpan menang                                                      */
/* -------------------------------------------------------------------------- */
for (const mode of program_write_1.PROGRAM_SCHEDULE_MODES) {
    strict_1.default.equal((0, program_write_1.inferScheduleMode)({ ...EMPTY, scheduleMode: mode, dateLabel: 'apa pun' }), mode, 'mode tersimpan tidak boleh ditimpa simpulan');
}
// Nilai tak dikenal diperlakukan sebagai warisan dan disimpulkan ulang.
strict_1.default.equal((0, program_write_1.inferScheduleMode)({ ...EMPTY, scheduleMode: 'HARIAN' }), null);
/* -------------------------------------------------------------------------- */
/* Simpulan warisan                                                           */
/* -------------------------------------------------------------------------- */
// Tanpa apa pun: tidak ada mode, dan tidak ada tanggal yang dikarang.
strict_1.default.equal((0, program_write_1.inferScheduleMode)(EMPTY), null);
strict_1.default.equal((0, program_write_1.scheduleChronologyDate)(EMPTY), null);
// Hanya tanggal kalender (104 baris rekonsiliasi berbentuk ini).
strict_1.default.equal((0, program_write_1.inferScheduleMode)({ ...EMPTY, tanggalProker: day('2025-10-27') }), 'SINGLE');
strict_1.default.equal((0, program_write_1.toCalendarDate)((0, program_write_1.scheduleChronologyDate)({ ...EMPTY, tanggalProker: day('2025-10-27') })), '2025-10-27');
// Rentang turunan: dua endpoint berbeda → RANGE, penanda = tanggal SELESAI.
const reconciledRange = {
    ...EMPTY,
    tanggalProker: day('2026-01-30'),
    dateLabel: '28-30 Januari 2026',
    startDate: day('2026-01-28'),
    endDate: day('2026-01-30'),
};
strict_1.default.equal((0, program_write_1.inferScheduleMode)(reconciledRange), 'RANGE', 'label + rentang tetap RANGE');
strict_1.default.equal((0, program_write_1.toCalendarDate)((0, program_write_1.scheduleChronologyDate)(reconciledRange)), '2026-01-30');
// Rentang di mana tanggal kalender justru memakai tanggal MULAI tidak boleh
// membuat label hilang dan tidak boleh mengubah penanda menjadi tanggal mulai.
const rangeWithStartMarker = { ...reconciledRange, tanggalProker: day('2026-01-28') };
strict_1.default.equal((0, program_write_1.toCalendarDate)((0, program_write_1.scheduleChronologyDate)(rangeWithStartMarker)), '2026-01-30');
// Label tanpa tanggal kalender apa pun → TEXT, dan TIDAK masuk kronologi.
const recurring = { ...EMPTY, dateLabel: 'Setiap hari Senin' };
strict_1.default.equal((0, program_write_1.inferScheduleMode)(recurring), 'TEXT');
strict_1.default.equal((0, program_write_1.scheduleChronologyDate)(recurring), null, 'jadwal berkala tidak boleh masuk kronologi');
// Label rentang tanpa tanggal turunan juga TEXT (parsing runtime dilarang).
strict_1.default.equal((0, program_write_1.inferScheduleMode)({ ...EMPTY, dateLabel: '28-30 Januari 2026' }), 'TEXT');
strict_1.default.equal((0, program_write_1.scheduleChronologyDate)({ ...EMPTY, dateLabel: '28-30 Januari 2026' }), null);
/* -------------------------------------------------------------------------- */
/* PATCH non-destruktif                                                       */
/* -------------------------------------------------------------------------- */
// Payload kosong: tidak ada satu pun kolom jadwal yang berubah.
strict_1.default.deepEqual((0, program_write_1.planScheduleWrite)({ current: reconciledRange }), { ok: true, data: {} });
strict_1.default.deepEqual((0, program_write_1.planScheduleWrite)({ current: EMPTY }), { ok: true, data: {} });
// Field teks yang tidak dikirim juga tidak berubah: hanya nilai yang benar-benar
// dikirim yang muncul di rencana tulis.
const titleOnly = (0, program_write_1.planScheduleWrite)({ current: reconciledRange, dateLabel: undefined });
strict_1.default.deepEqual(titleOnly, { ok: true, data: {} });
/* -------------------------------------------------------------------------- */
/* SINGLE                                                                     */
/* -------------------------------------------------------------------------- */
const single = (0, program_write_1.planScheduleWrite)({
    current: reconciledRange,
    mode: 'SINGLE',
    startDate: '2026-03-05',
});
strict_1.default.equal(single.ok, true);
if (single.ok) {
    strict_1.default.equal(single.data.scheduleMode, 'SINGLE');
    strict_1.default.equal((0, program_write_1.toCalendarDate)(single.data.tanggalProker), '2026-03-05');
    strict_1.default.equal((0, program_write_1.toCalendarDate)(single.data.startDate), '2026-03-05');
    // SINGLE menyamakan mulai/selesai dan membersihkan label lama yang kini basi.
    strict_1.default.equal((0, program_write_1.toCalendarDate)(single.data.endDate), '2026-03-05');
    strict_1.default.equal(single.data.dateLabel, null);
}
// SINGLE tanpa tanggal: mode tersimpan, endpoint dibiarkan apa adanya, dan
// tidak ada tanggal yang dikarang.
const singlePartial = (0, program_write_1.planScheduleWrite)({ current: EMPTY, mode: 'SINGLE' });
strict_1.default.equal(singlePartial.ok, true);
if (singlePartial.ok) {
    strict_1.default.equal(singlePartial.data.scheduleMode, 'SINGLE');
    strict_1.default.equal(singlePartial.data.tanggalProker, null);
}
/* -------------------------------------------------------------------------- */
/* RANGE                                                                      */
/* -------------------------------------------------------------------------- */
const range = (0, program_write_1.planScheduleWrite)({
    current: EMPTY,
    mode: 'RANGE',
    startDate: '2026-05-01',
    endDate: '2026-05-04',
});
strict_1.default.equal(range.ok, true);
if (range.ok) {
    strict_1.default.equal(range.data.scheduleMode, 'RANGE');
    strict_1.default.equal((0, program_write_1.toCalendarDate)(range.data.startDate), '2026-05-01');
    strict_1.default.equal((0, program_write_1.toCalendarDate)(range.data.endDate), '2026-05-04');
    // ADR 0009: penanda kalender adalah tanggal SELESAI.
    strict_1.default.equal((0, program_write_1.toCalendarDate)(range.data.tanggalProker), '2026-05-04');
}
// Rentang terbalik ditolak dengan galat yang menempel pada kolom selesai.
const reversed = (0, program_write_1.planScheduleWrite)({
    current: EMPTY,
    mode: 'RANGE',
    startDate: '2026-05-10',
    endDate: '2026-05-01',
});
strict_1.default.equal(reversed.ok, false);
if (!reversed.ok)
    strict_1.default.deepEqual(Object.keys(reversed.fields), ['endDate']);
// Rentang parsial boleh disimpan (draft bertahap) tetapi TIDAK menghasilkan
// penanda kalender, dan endpoint yang belum diisi tidak dikarang.
const partialRange = (0, program_write_1.planScheduleWrite)({
    current: EMPTY,
    mode: 'RANGE',
    startDate: '2026-05-01',
    endDate: null,
});
strict_1.default.equal(partialRange.ok, true);
if (partialRange.ok) {
    strict_1.default.equal((0, program_write_1.toCalendarDate)(partialRange.data.startDate), '2026-05-01');
    strict_1.default.equal(partialRange.data.endDate, null);
    strict_1.default.equal(partialRange.data.tanggalProker, null, 'rentang parsial tidak punya penanda');
}
// Label lama dipertahankan bila klien tidak mengirimnya.
const keepLabel = (0, program_write_1.planScheduleWrite)({
    current: { ...EMPTY, dateLabel: 'Rangkaian tiga sesi' },
    mode: 'RANGE',
    startDate: '2026-05-01',
    endDate: '2026-05-04',
});
strict_1.default.equal(keepLabel.ok, true);
if (keepLabel.ok) {
    /*
     * Kontrak `ScheduleWrite`: field yang `undefined` berarti TIDAK BERUBAH, jadi
     * `dateLabel` sengaja tidak disertakan dan baris tersimpan tetap memakai label
     * lamanya. Menyalin nilai lama ke `data` justru menulis ulang kolom yang
     * seharusnya tidak disentuh.
     */
    strict_1.default.equal('dateLabel' in keepLabel.data, false, 'label lama tidak ditulis ulang saat klien tidak mengirimnya');
    strict_1.default.equal((0, program_write_1.toCalendarDate)(keepLabel.data.endDate), '2026-05-04');
}
// ...dan tidak ada kunci `dateLabel` sama sekali bila tidak dikirim.
strict_1.default.equal('dateLabel' in (range.ok ? range.data : {}), false);
/* -------------------------------------------------------------------------- */
/* TEXT                                                                       */
/* -------------------------------------------------------------------------- */
const text = (0, program_write_1.planScheduleWrite)({
    current: reconciledRange,
    mode: 'TEXT',
    dateLabel: 'Setiap hari Senin',
});
strict_1.default.equal(text.ok, true);
if (text.ok) {
    strict_1.default.equal(text.data.scheduleMode, 'TEXT');
    strict_1.default.equal(text.data.dateLabel, 'Setiap hari Senin');
    // Kegiatan berkala tidak boleh menyisakan tanggal kalender apa pun.
    strict_1.default.equal(text.data.tanggalProker, null);
    strict_1.default.equal(text.data.startDate, null);
    strict_1.default.equal(text.data.endDate, null);
}
// TEXT kosong = jadwal belum diisi, bukan galat.
const emptyText = (0, program_write_1.planScheduleWrite)({ current: reconciledRange, mode: 'TEXT', dateLabel: '   ' });
strict_1.default.equal(emptyText.ok, true);
if (emptyText.ok)
    strict_1.default.equal(emptyText.data.dateLabel, null);
/* -------------------------------------------------------------------------- */
/* Tanggal tidak valid pada endpoint                                          */
/* -------------------------------------------------------------------------- */
const badDate = (0, program_write_1.planScheduleWrite)({ current: EMPTY, mode: 'SINGLE', startDate: 'besok' });
strict_1.default.equal(badDate.ok, false);
if (!badDate.ok)
    strict_1.default.deepEqual(Object.keys(badDate.fields), ['startDate']);
const badEnd = (0, program_write_1.planScheduleWrite)({
    current: EMPTY,
    mode: 'RANGE',
    startDate: '2026-05-01',
    endDate: '2026-02-30',
});
strict_1.default.equal(badEnd.ok, false);
if (!badEnd.ok)
    strict_1.default.deepEqual(Object.keys(badEnd.fields), ['endDate']);
/* -------------------------------------------------------------------------- */
/* Mode null: draft belum punya mode                                          */
/* -------------------------------------------------------------------------- */
const clearedMode = (0, program_write_1.planScheduleWrite)({ current: reconciledRange, mode: null });
strict_1.default.equal(clearedMode.ok, true);
if (clearedMode.ok) {
    strict_1.default.equal(clearedMode.data.scheduleMode, null);
    // Membersihkan mode TIDAK menghapus endpoint/label yang sudah ada.
    strict_1.default.equal('tanggalProker' in clearedMode.data, false);
    strict_1.default.equal('dateLabel' in clearedMode.data, false);
}
/* -------------------------------------------------------------------------- */
/* Kelengkapan submission                                                     */
/* -------------------------------------------------------------------------- */
const complete = {
    title: 'Pelatihan Literasi Digital',
    description: 'Kegiatan pelatihan untuk anggota baru.',
    format: 'Offline',
    kpiPlainText: '50 peserta hadir',
    scheduleMode: 'SINGLE',
    startDate: '2026-11-10',
    endDate: '2026-11-10',
    dateLabel: null,
};
strict_1.default.deepEqual((0, program_write_1.validateSubmission)(complete), {}, 'pengajuan lengkap tidak punya galat');
// Dampak/Evaluasi/foto/LPJ tidak pernah diwajibkan: tidak ada kuncinya di sini.
strict_1.default.deepEqual(Object.keys((0, program_write_1.validateSubmission)(complete)).filter((key) => ['dampak', 'evaluasi', 'gallery', 'foto', 'lpj', 'proposal'].includes(key)), []);
// Draft kosong: setiap bidang yang kurang dilaporkan, dan hanya bidang wajib itu.
const emptyDraft = (0, program_write_1.validateSubmission)({
    title: '   ',
    description: '',
    format: '',
    kpiPlainText: '   ',
    scheduleMode: null,
    startDate: null,
    endDate: null,
    dateLabel: null,
});
strict_1.default.deepEqual(Object.keys(emptyDraft).sort(), ['description', 'format', 'kpiTukTarget', 'startDate', 'title']);
// Teks kaya yang hanya berisi markup kosong dianggap belum diisi; pemanggil
// mengirim hasil `visibleRichText` sehingga `<p><br></p>` menjadi string kosong.
strict_1.default.deepEqual((0, program_write_1.validateSubmission)({ ...complete, kpiPlainText: '' }).kpiTukTarget, ['KPI/Target wajib diisi sebelum diajukan.']);
// Rentang terbalik pada pengajuan ditolak pada kolom tanggal selesai.
const reversedSubmission = (0, program_write_1.validateSubmission)({
    ...complete,
    scheduleMode: 'RANGE',
    startDate: '2026-05-10',
    endDate: '2026-05-01',
});
strict_1.default.deepEqual(Object.keys(reversedSubmission), ['endDate']);
// Jadwal teks wajib punya teksnya saat diajukan — dan TIDAK menuntut tanggal,
// supaya kegiatan berkala tidak dipaksa dibuatkan tanggal rekaan.
const textSubmission = (0, program_write_1.validateSubmission)({
    ...complete,
    scheduleMode: 'TEXT',
    startDate: null,
    endDate: null,
    dateLabel: 'Setiap hari Senin',
});
strict_1.default.deepEqual(textSubmission, {});
strict_1.default.deepEqual(Object.keys((0, program_write_1.validateSubmission)({
    ...complete,
    scheduleMode: 'TEXT',
    startDate: null,
    endDate: null,
    dateLabel: '  ',
})), ['dateLabel'], 'jadwal teks kosong dilaporkan pada kolom label, bukan kolom tanggal');
/* -------------------------------------------------------------------------- */
/* Deteksi bentuk teks kaya hanya untuk memilih jalur render                  */
/* -------------------------------------------------------------------------- */
strict_1.default.equal((0, program_write_1.looksLikeRichHtml)('<p>Halo</p>'), true);
strict_1.default.equal((0, program_write_1.looksLikeRichHtml)('<ul><li>satu</li></ul>'), true);
strict_1.default.equal((0, program_write_1.looksLikeRichHtml)('1. Poin pertama\n2. Poin kedua'), false);
strict_1.default.equal((0, program_write_1.looksLikeRichHtml)('Deskripsi naratif biasa.'), false);
/* -------------------------------------------------------------------------- */
/* Pembantu konversi                                                          */
/* -------------------------------------------------------------------------- */
strict_1.default.equal((0, program_write_1.toCalendarDate)((0, program_write_1.calendarDateToUtc)('2026-11-10')), '2026-11-10');
strict_1.default.equal((0, program_write_1.calendarDateToUtc)(null), null);
