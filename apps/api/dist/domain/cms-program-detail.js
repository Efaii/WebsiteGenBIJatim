"use strict";
/*
 * Domain murni untuk detail Program Kerja CMS.
 *
 * Berkas ini sengaja bebas I/O (tanpa Prisma/Express) supaya keputusan akses
 * dokumen privat, normalisasi galeri, dan pembacaan jadwal dapat diuji sebagai
 * fungsi murni.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.programScheduleReadModel = exports.hasProgramGallery = exports.programGallery = exports.programPeriodLabel = exports.canDownloadProgramArtifact = void 0;
const program_write_1 = require("./program-write");
const ADMIN_ROLE = 'ADMIN_GLOBAL';
const KNOWN_ROLES = ['ADMIN_GLOBAL', 'SEKRETARIS_UMUM', 'SEKRETARIS_DIVISI'];
/**
 * Boleh tidaknya Proposal/LPJ diunduh pada endpoint privat.
 *
 * Aturan (spec redesign CMS):
 * - tanpa sesi/peran (atau peran tak dikenal) → ditolak;
 * - ADMIN_GLOBAL boleh saat review (`SUBMITTED`), plus `APPROVED`/`PUBLISHED`;
 * - sekretaris lintas komisariat hanya setelah `APPROVED`/`PUBLISHED`.
 *
 * `DRAFT`, `REJECTED`, dan `ARCHIVED` tidak pernah dapat diunduh.
 *
 * Aturan ini SENGAJA tidak berubah untuk T11 (#126): ia menilai PERAN terhadap
 * STATUS PROGRAM. Pembatas tambahan untuk dokumen yang masih ditahap (`STAGED`)
 * hidup di `program-artifact.ts#canDownloadProgramArtifactRow`, yang memanggil
 * fungsi ini lebih dulu — sehingga perilaku lama tetap utuh untuk semua
 * pemanggil yang sudah ada.
 */
const canDownloadProgramArtifact = (role, publicationStatus) => {
    if (!role || !KNOWN_ROLES.includes(role))
        return false;
    const reviewable = publicationStatus === 'APPROVED' || publicationStatus === 'PUBLISHED';
    if (reviewable)
        return true;
    return role === ADMIN_ROLE && publicationStatus === 'SUBMITTED';
};
exports.canDownloadProgramArtifact = canDownloadProgramArtifact;
/** Label periode untuk ditampilkan di daftar/detail; `null` bila belum tertaut. */
const programPeriodLabel = (period) => (period?.label ? period.label : null);
exports.programPeriodLabel = programPeriodLabel;
/** Baris galeri legacy (`foto1`..`foto6`) dalam urutan tampil. */
const programGallery = (legacyPhotos, photos) => [
    ...new Set([...legacyPhotos, ...photos.map((photo) => photo.filePath)].filter((photo) => typeof photo === 'string' && photo.trim().length > 0)),
];
exports.programGallery = programGallery;
/** Apakah Program Kerja memiliki minimal satu dokumentasi. */
const hasProgramGallery = (legacyPhotos, photos) => (0, exports.programGallery)(legacyPhotos, photos).length > 0;
exports.hasProgramGallery = hasProgramGallery;
const programScheduleReadModel = (program) => ({
    scheduleMode: (0, program_write_1.inferScheduleMode)(program),
    startDate: (0, program_write_1.toCalendarDate)(program.startDate),
    endDate: (0, program_write_1.toCalendarDate)(program.endDate),
    dateLabel: program.dateLabel?.trim() || null,
    tanggalProker: (0, program_write_1.toCalendarDate)(program.tanggalProker),
});
exports.programScheduleReadModel = programScheduleReadModel;
