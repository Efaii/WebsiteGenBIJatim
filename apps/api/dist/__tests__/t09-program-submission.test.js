"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const program_controller_1 = require("../controllers/program.controller");
const api_error_1 = require("../lib/api-error");
/*
 * Aturan pengajuan Program Kerja (T09 / issue #123) tanpa database.
 *
 * Yang diuji: Dampak/Evaluasi/foto/LPJ TIDAK PERNAH diwajibkan, teks kaya yang
 * hanya berisi markup kosong dianggap belum diisi, dan galat menyebut kolom yang
 * benar supaya formulir dapat menautkannya.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */
const day = (value) => new Date(`${value}T00:00:00.000Z`);
const base = {
    namaProker: 'Pelatihan Literasi Digital',
    deskripsiProker: 'Kegiatan pelatihan untuk anggota baru.',
    formatPelaksanaan: 'Offline',
    kpiTukTarget: '<p>50 peserta hadir</p>',
    scheduleMode: 'SINGLE',
    tanggalProker: day('2026-11-10'),
    dateLabel: null,
    startDate: day('2026-11-10'),
    endDate: day('2026-11-10'),
};
/** Jalankan `assertSubmittable` dan kembalikan `fields`, atau null bila lolos. */
const fieldsOf = (program) => {
    try {
        (0, program_controller_1.assertSubmittable)(program);
        return null;
    }
    catch (error) {
        strict_1.default.ok(error instanceof api_error_1.ApiError, 'galat harus ApiError agar envelope-nya benar');
        strict_1.default.equal(error.code, 'VALIDATION_ERROR');
        strict_1.default.equal(error.status, 400);
        return error.fields ?? {};
    }
};
/* -------------------------------------------------------------------------- */
/* Teks terlihat                                                              */
/* -------------------------------------------------------------------------- */
strict_1.default.equal((0, program_controller_1.visibleRichText)('<p>50 peserta</p>'), '50 peserta');
strict_1.default.equal((0, program_controller_1.visibleRichText)('<p><br></p>'), '', 'markup kosong bukan isi');
strict_1.default.equal((0, program_controller_1.visibleRichText)('<ul><li>satu</li><li>dua</li></ul>'), 'satu dua');
strict_1.default.equal((0, program_controller_1.visibleRichText)('A &amp; B'), 'A & B');
strict_1.default.equal((0, program_controller_1.visibleRichText)(null), '');
strict_1.default.equal((0, program_controller_1.visibleRichText)(''), '');
/* -------------------------------------------------------------------------- */
/* Pengajuan lengkap                                                          */
/* -------------------------------------------------------------------------- */
strict_1.default.equal(fieldsOf({ ...base }), null, 'program lengkap boleh diajukan');
/*
 * Kegiatan yang belum berlangsung: tanpa Dampak, tanpa Evaluasi, tanpa foto,
 * dan tanpa LPJ tetap boleh diajukan. Server tidak boleh memaksa outcome yang
 * belum ada.
 *
 * `assertSubmittable` sengaja hanya menerima kolom yang memang disyaratkan,
 * sehingga Dampak/Evaluasi tidak dapat dijadikan syarat tanpa mengubah tanda
 * tangannya. Nilai outcome di bawah dikirim lewat cast eksplisit: bentuk itu
 * memang bukan bagian dari kontrak pengajuan, dan itulah yang diuji.
 */
const withOutcomes = {
    ...base,
    dampak: null,
    evaluasi: null,
    foto: [],
    lpj: null,
};
strict_1.default.equal(fieldsOf(withOutcomes), null, 'Dampak/Evaluasi tidak diwajibkan sebelum kegiatan');
/* -------------------------------------------------------------------------- */
/* Kolom yang benar-benar kurang                                              */
/* -------------------------------------------------------------------------- */
const blankDraft = fieldsOf({
    namaProker: '   ',
    deskripsiProker: '',
    formatPelaksanaan: '',
    kpiTukTarget: '<p><br></p>',
    scheduleMode: null,
    tanggalProker: null,
    dateLabel: null,
    startDate: null,
    endDate: null,
});
strict_1.default.ok(blankDraft);
strict_1.default.deepEqual(Object.keys(blankDraft).sort(), ['description', 'format', 'kpiTukTarget', 'startDate', 'title']);
// KPI yang hanya markup kosong dilaporkan sebagai KPI, bukan sebagai konten aman.
strict_1.default.deepEqual(Object.keys(fieldsOf({ ...base, kpiTukTarget: '<p>&nbsp;</p>' }) ?? {}), ['kpiTukTarget']);
/* -------------------------------------------------------------------------- */
/* Jadwal                                                                     */
/* -------------------------------------------------------------------------- */
// Rentang terbalik ditolak pada kolom tanggal selesai.
strict_1.default.deepEqual(Object.keys(fieldsOf({
    ...base,
    scheduleMode: 'RANGE',
    startDate: day('2026-05-10'),
    endDate: day('2026-05-01'),
    tanggalProker: day('2026-05-01'),
}) ?? {}), ['endDate']);
// Jadwal teks: teksnya ADALAH jadwalnya, jadi tanggal tidak pernah dituntut.
strict_1.default.equal(fieldsOf({ ...base, scheduleMode: 'TEXT', startDate: null, endDate: null, tanggalProker: null, dateLabel: 'Setiap hari Senin' }), null, 'jadwal berkala bertanggal teks tetap boleh diajukan tanpa tanggal kalender');
strict_1.default.deepEqual(Object.keys(fieldsOf({ ...base, scheduleMode: 'TEXT', startDate: null, endDate: null, tanggalProker: null, dateLabel: '   ' }) ?? {}), ['dateLabel'], 'jadwal teks kosong dilaporkan pada kolom label, bukan pada kolom tanggal');
// Baris warisan yang hanya punya `tanggalProker` tetap lolos (tanggal dipakai
// sebagai pengganti `startDate`), sehingga data rekonsiliasi tidak dipaksa
// memiliki `startDate` yang tidak pernah ada.
strict_1.default.equal(fieldsOf({ ...base, startDate: null, endDate: null }), null, 'tanggalProker warisan memenuhi syarat jadwal');
/* -------------------------------------------------------------------------- */
/* Pesan galat dapat ditindaklanjuti                                          */
/* -------------------------------------------------------------------------- */
const missingTitle = fieldsOf({ ...base, namaProker: '' });
strict_1.default.ok(missingTitle?.title);
strict_1.default.match(missingTitle.title[0], /judul/i);
