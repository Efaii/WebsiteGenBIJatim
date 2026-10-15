import assert from 'node:assert/strict';
import {
  isCancelledProgramStatus,
  isPublicProgram,
  orderProgramsDocumentationFirst,
  programCalendarLabel,
  programDate,
  programGallery,
  projectPublicProgram,
  publicProgramWhere,
} from '../domain/public-program';
import { programScheduleReadModel } from '../domain/cms-program-detail';

/*
 * Proyeksi publik Program Kerja (T09 / issue #123) tanpa database.
 *
 * Fokus tugas ini: `objectives` ikut diproyeksikan, jadwal rentang dan label
 * teks konsisten antara CMS dan publik, penanda kronologi memakai tanggal
 * SELESAI, dan perilaku baris warisan yang hanya punya label teks TIDAK berubah.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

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
  photos: [] as Array<{ filePath: string }>,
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
const dated = programDate({ ...base, tanggalProker: day('2026-05-08') });
assert.equal(dated.dateIso, '2026-05-08');
assert.equal(dated.dateLabel, null, 'baris lama dengan tanggal tanpa label tetap null');
assert.equal(dated.date, programCalendarLabel(day('2026-05-08')));
assert.equal(dated.scheduleMode, 'SINGLE');

// Label teks menang dan diteruskan apa adanya, termasuk saat tanggal ada.
const labelled = programDate({
  ...base,
  tanggalProker: day('2026-01-30'),
  dateLabel: '28-30 Januari 2026',
  startDate: day('2026-01-28'),
  endDate: day('2026-01-30'),
});
assert.equal(labelled.date, '28-30 Januari 2026');
assert.equal(labelled.dateLabel, '28-30 Januari 2026');
assert.equal(labelled.dateIso, '2026-01-30', 'penanda kronologi tetap tanggal tersimpan');
assert.equal(labelled.scheduleMode, 'RANGE');

// Hanya label teks tanpa tanggal: label menang, dan TIDAK ada tanggal rekaan.
const textOnly = programDate({ ...base, dateLabel: 'Setiap hari Senin' });
assert.equal(textOnly.date, 'Setiap hari Senin');
assert.equal(textOnly.dateLabel, 'Setiap hari Senin');
assert.equal(textOnly.dateIso, null, 'jadwal berkala tidak pernah masuk kronologi');
assert.equal(textOnly.scheduleMode, 'TEXT');

// Tanpa apa pun: jatuh ke label Periode, bukan tanggal karangan.
const undated = programDate(base);
assert.equal(undated.date, '2025/2026');
assert.equal(undated.dateIso, null);
assert.equal(undated.dateLabel, '2025/2026');
assert.equal(undated.scheduleMode, null);

// Bentuk pemanggilan lama `programDate(date, label)` tetap bekerja supaya
// konsumen/tes yang sudah ada tidak putus.
const legacyCall = programDate(day('2026-05-08'), '8 Mei 2026');
assert.equal(legacyCall.dateIso, '2026-05-08');
assert.equal(legacyCall.dateLabel, '8 Mei 2026');
const legacyUndated = programDate(null, null);
assert.equal(legacyUndated.date, 'Periode 2025/2026');
assert.equal(legacyUndated.dateIso, null);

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
const rangeDate = programDate(newRange);
assert.equal(rangeDate.dateIso, '2026-05-04', 'rentang memakai tanggal SELESAI');
assert.equal(
  rangeDate.date,
  `${programCalendarLabel(day('2026-05-01'))} - ${programCalendarLabel(day('2026-05-04'))}`,
);
assert.equal(rangeDate.dateLabel, rangeDate.date, 'label rentang ikut dikirim ke kartu');
assert.equal(rangeDate.scheduleMode, 'RANGE');

// Rentang yang belum punya penanda tersimpan tetap memakai tanggal SELESAI.
const rangeWithoutMarker = programDate({ ...newRange, tanggalProker: null });
assert.equal(rangeWithoutMarker.dateIso, '2026-05-04');

// Rentang terbalik tidak pernah menjadi penanda yang lebih awal.
const reversedRange = programDate({
  ...base,
  scheduleMode: 'RANGE',
  startDate: day('2026-05-10'),
  endDate: day('2026-05-01'),
  tanggalProker: null,
});
assert.equal(reversedRange.dateIso, '2026-05-01');

// Rentang parsial tidak menghasilkan tanggal rekaan pada permukaan publik.
const partialRange = programDate({
  ...base,
  scheduleMode: 'RANGE',
  startDate: day('2026-05-01'),
  endDate: null,
  tanggalProker: null,
});
assert.equal(partialRange.dateIso, null);
assert.equal(partialRange.date, '2025/2026', 'tanpa penanda, jatuh ke label Periode');

/* -------------------------------------------------------------------------- */
/* Paritas kontrak baca CMS                                                   */
/* -------------------------------------------------------------------------- */

// Model baca CMS menyimpulkan mode dan meneruskan endpoint sebagai tanggal.
assert.deepEqual(programScheduleReadModel(newRange), {
  scheduleMode: 'RANGE',
  startDate: '2026-05-01',
  endDate: '2026-05-04',
  dateLabel: null,
  tanggalProker: '2026-05-04',
});
assert.deepEqual(programScheduleReadModel({ ...base, dateLabel: ' Setiap hari Senin ' }), {
  scheduleMode: 'TEXT',
  startDate: null,
  endDate: null,
  dateLabel: 'Setiap hari Senin',
  tanggalProker: null,
});

/* -------------------------------------------------------------------------- */
/* Proyeksi lengkap                                                           */
/* -------------------------------------------------------------------------- */

const projected = projectPublicProgram({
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
assert.deepEqual(projected.objectives, [
  'Meningkatkan literasi digital',
  'Memperluas jejaring',
]);
assert.equal(projected.dateIso, '2026-05-04');
assert.equal(projected.scheduleMode, 'RANGE');
assert.equal(projected.commissariatSlug, 'test-commissariat');
assert.deepEqual(projected.gallery, [
  '/uploads/proker/a/foto1.webp',
  '/uploads/proker/a/foto2.webp',
]);
assert.equal(projected.kpiTukTarget, '<p>50 peserta</p>');

// `objectives` yang bukan array (mis. null warisan) menjadi daftar kosong,
// bukan galat dan bukan nilai karangan.
assert.deepEqual(projectPublicProgram({ ...base, objectives: null }).objectives, []);
assert.deepEqual(projectPublicProgram({ ...base, objectives: 'bukan array' }).objectives, []);

/* -------------------------------------------------------------------------- */
/* Filter publik tidak berubah                                                */
/* -------------------------------------------------------------------------- */

assert.deepEqual(publicProgramWhere(), {
  publicationStatus: 'PUBLISHED',
  executionStatus: { not: 'CANCELLED' },
  status: { not: { contains: 'cancel' } },
});
assert.equal(isPublicProgram({ publicationStatus: 'PUBLISHED', executionStatus: 'COMPLETED', status: 'Completed' }), true);
assert.equal(isPublicProgram({ publicationStatus: 'ARCHIVED', executionStatus: 'COMPLETED', status: 'Completed' }), false);
assert.equal(isPublicProgram({ publicationStatus: 'PUBLISHED', executionStatus: 'CANCELLED', status: 'Completed' }), false);
assert.equal(isPublicProgram({ publicationStatus: 'PUBLISHED', executionStatus: 'COMPLETED', status: 'cancelled' }), false);
assert.equal(isCancelledProgramStatus(' Cancelled by source '), true);

/* -------------------------------------------------------------------------- */
/* Galeri                                                                     */
/* -------------------------------------------------------------------------- */

assert.deepEqual(
  programGallery(['/a.webp', null, '/a.webp'], [{ filePath: '/b.webp' }]),
  ['/a.webp', '/b.webp'],
  'galeri tetap menggabungkan foto1..foto6 dan tabel foto tanpa duplikat',
);
const documented = { foto1: '/one.webp', foto2: null, foto3: null, foto4: null, foto5: null, foto6: null, photos: [] };
const undocumented = { foto1: null, foto2: null, foto3: null, foto4: null, foto5: null, foto6: null, photos: [] };
assert.deepEqual(
  orderProgramsDocumentationFirst([undocumented, documented]).map((program) => program.foto1),
  ['/one.webp', null],
);
