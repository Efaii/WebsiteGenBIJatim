import assert from 'node:assert/strict';
import {
  PROGRAM_SCHEDULE_MODES,
  calendarDateToUtc,
  inferScheduleMode,
  isCanonicalCalendarDate,
  looksLikeRichHtml,
  parseCalendarInput,
  planScheduleWrite,
  scheduleChronologyDate,
  toCalendarDate,
  validateSubmission,
} from '../domain/program-write';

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

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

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
assert.equal(isCanonicalCalendarDate('2026-11-10'), true);
assert.equal(isCanonicalCalendarDate('2026-02-30'), false, 'Februari 30 bukan tanggal nyata');
assert.equal(isCanonicalCalendarDate('2026-13-01'), false, 'bulan 13 tidak ada');
assert.equal(isCanonicalCalendarDate('2026-11-31'), false, 'November hanya 30 hari');
assert.equal(isCanonicalCalendarDate('2026-11-10T00:00:00Z'), false, 'timestamp bukan tanggal kanonik');
assert.equal(isCanonicalCalendarDate('10-11-2026'), false);
assert.equal(isCanonicalCalendarDate(''), false);
assert.equal(isCanonicalCalendarDate('1899-12-31'), false, 'tahun di luar rentang');
assert.equal(isCanonicalCalendarDate('3000-01-01'), false);

// Adapter batas: timestamp ISO dinormalkan ke tanggal UTC, teks bebas ditolak.
assert.deepEqual(parseCalendarInput('2026-11-10'), { ok: true, date: '2026-11-10' });
assert.deepEqual(parseCalendarInput(''), { ok: true, date: null });
assert.deepEqual(parseCalendarInput(null), { ok: true, date: null });
assert.deepEqual(parseCalendarInput('2026-11-10T15:30:00.000Z'), { ok: true, date: '2026-11-10' });
assert.deepEqual(parseCalendarInput('Setiap hari Senin'), { ok: false });
assert.deepEqual(parseCalendarInput('2026-02-30'), { ok: false });

assert.equal(toCalendarDate(day('2026-11-10')), '2026-11-10');
assert.equal(toCalendarDate(null), null);

/* -------------------------------------------------------------------------- */
/* Mode tersimpan menang                                                      */
/* -------------------------------------------------------------------------- */

for (const mode of PROGRAM_SCHEDULE_MODES) {
  assert.equal(
    inferScheduleMode({ ...EMPTY, scheduleMode: mode, dateLabel: 'apa pun' }),
    mode,
    'mode tersimpan tidak boleh ditimpa simpulan',
  );
}
// Nilai tak dikenal diperlakukan sebagai warisan dan disimpulkan ulang.
assert.equal(inferScheduleMode({ ...EMPTY, scheduleMode: 'HARIAN' }), null);

/* -------------------------------------------------------------------------- */
/* Simpulan warisan                                                           */
/* -------------------------------------------------------------------------- */

// Tanpa apa pun: tidak ada mode, dan tidak ada tanggal yang dikarang.
assert.equal(inferScheduleMode(EMPTY), null);
assert.equal(scheduleChronologyDate(EMPTY), null);

// Hanya tanggal kalender (104 baris rekonsiliasi berbentuk ini).
assert.equal(
  inferScheduleMode({ ...EMPTY, tanggalProker: day('2025-10-27') }),
  'SINGLE',
);
assert.equal(
  toCalendarDate(scheduleChronologyDate({ ...EMPTY, tanggalProker: day('2025-10-27') })),
  '2025-10-27',
);

// Rentang turunan: dua endpoint berbeda → RANGE, penanda = tanggal SELESAI.
const reconciledRange = {
  ...EMPTY,
  tanggalProker: day('2026-01-30'),
  dateLabel: '28-30 Januari 2026',
  startDate: day('2026-01-28'),
  endDate: day('2026-01-30'),
};
assert.equal(inferScheduleMode(reconciledRange), 'RANGE', 'label + rentang tetap RANGE');
assert.equal(toCalendarDate(scheduleChronologyDate(reconciledRange)), '2026-01-30');

// Rentang di mana tanggal kalender justru memakai tanggal MULAI tidak boleh
// membuat label hilang dan tidak boleh mengubah penanda menjadi tanggal mulai.
const rangeWithStartMarker = { ...reconciledRange, tanggalProker: day('2026-01-28') };
assert.equal(toCalendarDate(scheduleChronologyDate(rangeWithStartMarker)), '2026-01-30');

// Label tanpa tanggal kalender apa pun → TEXT, dan TIDAK masuk kronologi.
const recurring = { ...EMPTY, dateLabel: 'Setiap hari Senin' };
assert.equal(inferScheduleMode(recurring), 'TEXT');
assert.equal(scheduleChronologyDate(recurring), null, 'jadwal berkala tidak boleh masuk kronologi');

// Label rentang tanpa tanggal turunan juga TEXT (parsing runtime dilarang).
assert.equal(inferScheduleMode({ ...EMPTY, dateLabel: '28-30 Januari 2026' }), 'TEXT');
assert.equal(scheduleChronologyDate({ ...EMPTY, dateLabel: '28-30 Januari 2026' }), null);

/* -------------------------------------------------------------------------- */
/* PATCH non-destruktif                                                       */
/* -------------------------------------------------------------------------- */

// Payload kosong: tidak ada satu pun kolom jadwal yang berubah.
assert.deepEqual(planScheduleWrite({ current: reconciledRange }), { ok: true, data: {} });
assert.deepEqual(planScheduleWrite({ current: EMPTY }), { ok: true, data: {} });

// Field teks yang tidak dikirim juga tidak berubah: hanya nilai yang benar-benar
// dikirim yang muncul di rencana tulis.
const titleOnly = planScheduleWrite({ current: reconciledRange, dateLabel: undefined });
assert.deepEqual(titleOnly, { ok: true, data: {} });

/* -------------------------------------------------------------------------- */
/* SINGLE                                                                     */
/* -------------------------------------------------------------------------- */

const single = planScheduleWrite({
  current: reconciledRange,
  mode: 'SINGLE',
  startDate: '2026-03-05',
});
assert.equal(single.ok, true);
if (single.ok) {
  assert.equal(single.data.scheduleMode, 'SINGLE');
  assert.equal(toCalendarDate(single.data.tanggalProker), '2026-03-05');
  assert.equal(toCalendarDate(single.data.startDate), '2026-03-05');
  // SINGLE menyamakan mulai/selesai dan membersihkan label lama yang kini basi.
  assert.equal(toCalendarDate(single.data.endDate), '2026-03-05');
  assert.equal(single.data.dateLabel, null);
}

// SINGLE tanpa tanggal: mode tersimpan, endpoint dibiarkan apa adanya, dan
// tidak ada tanggal yang dikarang.
const singlePartial = planScheduleWrite({ current: EMPTY, mode: 'SINGLE' });
assert.equal(singlePartial.ok, true);
if (singlePartial.ok) {
  assert.equal(singlePartial.data.scheduleMode, 'SINGLE');
  assert.equal(singlePartial.data.tanggalProker, null);
}

/* -------------------------------------------------------------------------- */
/* RANGE                                                                      */
/* -------------------------------------------------------------------------- */

const range = planScheduleWrite({
  current: EMPTY,
  mode: 'RANGE',
  startDate: '2026-05-01',
  endDate: '2026-05-04',
});
assert.equal(range.ok, true);
if (range.ok) {
  assert.equal(range.data.scheduleMode, 'RANGE');
  assert.equal(toCalendarDate(range.data.startDate), '2026-05-01');
  assert.equal(toCalendarDate(range.data.endDate), '2026-05-04');
  // ADR 0009: penanda kalender adalah tanggal SELESAI.
  assert.equal(toCalendarDate(range.data.tanggalProker), '2026-05-04');
}

// Rentang terbalik ditolak dengan galat yang menempel pada kolom selesai.
const reversed = planScheduleWrite({
  current: EMPTY,
  mode: 'RANGE',
  startDate: '2026-05-10',
  endDate: '2026-05-01',
});
assert.equal(reversed.ok, false);
if (!reversed.ok) assert.deepEqual(Object.keys(reversed.fields), ['endDate']);

// Rentang parsial boleh disimpan (draft bertahap) tetapi TIDAK menghasilkan
// penanda kalender, dan endpoint yang belum diisi tidak dikarang.
const partialRange = planScheduleWrite({
  current: EMPTY,
  mode: 'RANGE',
  startDate: '2026-05-01',
  endDate: null,
});
assert.equal(partialRange.ok, true);
if (partialRange.ok) {
  assert.equal(toCalendarDate(partialRange.data.startDate), '2026-05-01');
  assert.equal(partialRange.data.endDate, null);
  assert.equal(partialRange.data.tanggalProker, null, 'rentang parsial tidak punya penanda');
}

// Label lama dipertahankan bila klien tidak mengirimnya.
const keepLabel = planScheduleWrite({
  current: { ...EMPTY, dateLabel: 'Rangkaian tiga sesi' },
  mode: 'RANGE',
  startDate: '2026-05-01',
  endDate: '2026-05-04',
});
assert.equal(keepLabel.ok, true);
if (keepLabel.ok) {
  /*
   * Kontrak `ScheduleWrite`: field yang `undefined` berarti TIDAK BERUBAH, jadi
   * `dateLabel` sengaja tidak disertakan dan baris tersimpan tetap memakai label
   * lamanya. Menyalin nilai lama ke `data` justru menulis ulang kolom yang
   * seharusnya tidak disentuh.
   */
  assert.equal(
    'dateLabel' in keepLabel.data,
    false,
    'label lama tidak ditulis ulang saat klien tidak mengirimnya',
  );
  assert.equal(toCalendarDate(keepLabel.data.endDate), '2026-05-04');
}
// ...dan tidak ada kunci `dateLabel` sama sekali bila tidak dikirim.
assert.equal('dateLabel' in (range.ok ? range.data : {}), false);

/* -------------------------------------------------------------------------- */
/* TEXT                                                                       */
/* -------------------------------------------------------------------------- */

const text = planScheduleWrite({
  current: reconciledRange,
  mode: 'TEXT',
  dateLabel: 'Setiap hari Senin',
});
assert.equal(text.ok, true);
if (text.ok) {
  assert.equal(text.data.scheduleMode, 'TEXT');
  assert.equal(text.data.dateLabel, 'Setiap hari Senin');
  // Kegiatan berkala tidak boleh menyisakan tanggal kalender apa pun.
  assert.equal(text.data.tanggalProker, null);
  assert.equal(text.data.startDate, null);
  assert.equal(text.data.endDate, null);
}

// TEXT kosong = jadwal belum diisi, bukan galat.
const emptyText = planScheduleWrite({ current: reconciledRange, mode: 'TEXT', dateLabel: '   ' });
assert.equal(emptyText.ok, true);
if (emptyText.ok) assert.equal(emptyText.data.dateLabel, null);

/* -------------------------------------------------------------------------- */
/* Tanggal tidak valid pada endpoint                                          */
/* -------------------------------------------------------------------------- */

const badDate = planScheduleWrite({ current: EMPTY, mode: 'SINGLE', startDate: 'besok' });
assert.equal(badDate.ok, false);
if (!badDate.ok) assert.deepEqual(Object.keys(badDate.fields), ['startDate']);

const badEnd = planScheduleWrite({
  current: EMPTY,
  mode: 'RANGE',
  startDate: '2026-05-01',
  endDate: '2026-02-30',
});
assert.equal(badEnd.ok, false);
if (!badEnd.ok) assert.deepEqual(Object.keys(badEnd.fields), ['endDate']);

/* -------------------------------------------------------------------------- */
/* Mode null: draft belum punya mode                                          */
/* -------------------------------------------------------------------------- */

const clearedMode = planScheduleWrite({ current: reconciledRange, mode: null });
assert.equal(clearedMode.ok, true);
if (clearedMode.ok) {
  assert.equal(clearedMode.data.scheduleMode, null);
  // Membersihkan mode TIDAK menghapus endpoint/label yang sudah ada.
  assert.equal('tanggalProker' in clearedMode.data, false);
  assert.equal('dateLabel' in clearedMode.data, false);
}

/* -------------------------------------------------------------------------- */
/* Kelengkapan submission                                                     */
/* -------------------------------------------------------------------------- */

const complete = {
  title: 'Pelatihan Literasi Digital',
  description: 'Kegiatan pelatihan untuk anggota baru.',
  format: 'Offline',
  kpiPlainText: '50 peserta hadir',
  scheduleMode: 'SINGLE' as const,
  startDate: '2026-11-10',
  endDate: '2026-11-10',
  dateLabel: null,
};

assert.deepEqual(validateSubmission(complete), {}, 'pengajuan lengkap tidak punya galat');

// Dampak/Evaluasi/foto/LPJ tidak pernah diwajibkan: tidak ada kuncinya di sini.
assert.deepEqual(
  Object.keys(validateSubmission(complete)).filter((key) =>
    ['dampak', 'evaluasi', 'gallery', 'foto', 'lpj', 'proposal'].includes(key),
  ),
  [],
);

// Draft kosong: setiap bidang yang kurang dilaporkan, dan hanya bidang wajib itu.
const emptyDraft = validateSubmission({
  title: '   ',
  description: '',
  format: '',
  kpiPlainText: '   ',
  scheduleMode: null,
  startDate: null,
  endDate: null,
  dateLabel: null,
});
assert.deepEqual(
  Object.keys(emptyDraft).sort(),
  ['description', 'format', 'kpiTukTarget', 'startDate', 'title'],
);

// Teks kaya yang hanya berisi markup kosong dianggap belum diisi; pemanggil
// mengirim hasil `visibleRichText` sehingga `<p><br></p>` menjadi string kosong.
assert.deepEqual(
  validateSubmission({ ...complete, kpiPlainText: '' }).kpiTukTarget,
  ['KPI/Target wajib diisi sebelum diajukan.'],
);

// Rentang terbalik pada pengajuan ditolak pada kolom tanggal selesai.
const reversedSubmission = validateSubmission({
  ...complete,
  scheduleMode: 'RANGE',
  startDate: '2026-05-10',
  endDate: '2026-05-01',
});
assert.deepEqual(Object.keys(reversedSubmission), ['endDate']);

// Jadwal teks wajib punya teksnya saat diajukan — dan TIDAK menuntut tanggal,
// supaya kegiatan berkala tidak dipaksa dibuatkan tanggal rekaan.
const textSubmission = validateSubmission({
  ...complete,
  scheduleMode: 'TEXT',
  startDate: null,
  endDate: null,
  dateLabel: 'Setiap hari Senin',
});
assert.deepEqual(textSubmission, {});
assert.deepEqual(
  Object.keys(
    validateSubmission({
      ...complete,
      scheduleMode: 'TEXT',
      startDate: null,
      endDate: null,
      dateLabel: '  ',
    }),
  ),
  ['dateLabel'],
  'jadwal teks kosong dilaporkan pada kolom label, bukan kolom tanggal',
);

/* -------------------------------------------------------------------------- */
/* Deteksi bentuk teks kaya hanya untuk memilih jalur render                  */
/* -------------------------------------------------------------------------- */

assert.equal(looksLikeRichHtml('<p>Halo</p>'), true);
assert.equal(looksLikeRichHtml('<ul><li>satu</li></ul>'), true);
assert.equal(looksLikeRichHtml('1. Poin pertama\n2. Poin kedua'), false);
assert.equal(looksLikeRichHtml('Deskripsi naratif biasa.'), false);

/* -------------------------------------------------------------------------- */
/* Pembantu konversi                                                          */
/* -------------------------------------------------------------------------- */

assert.equal(toCalendarDate(calendarDateToUtc('2026-11-10')), '2026-11-10');
assert.equal(calendarDateToUtc(null), null);
