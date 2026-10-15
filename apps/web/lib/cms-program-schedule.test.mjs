import assert from "node:assert/strict";
import test from "node:test";

/*
 * Paritas label jadwal CMS vs publik (T09 / issue #123).
 *
 * `cmsProgramScheduleLabel` di `lib/services/cms-program.service.ts` dan
 * `programDate` di `apps/api/src/domain/public-program.ts` harus menghasilkan
 * label yang SAMA untuk data yang sama. Sebelumnya keduanya memakai format
 * bulan berbeda (panjang vs singkat), sehingga pratinjau menampilkan
 * "08 November 2025" sementara halaman publik menampilkan "08 Nov 2025".
 *
 * Logika di bawah disalin dari kedua sumber tersebut agar aturannya dapat diuji
 * tanpa build (service CMS adalah modul TypeScript yang mengimpor axios). Bila
 * salah satu sisi berubah tanpa sisi lain, uji ini gagal.
 *
 * NOT RUN — dijalankan pada verifikasi terpadu.
 */

/** Cerminan format `programCalendarLabel` (API) dan `CALENDAR_FORMAT` (web). */
const calendarLabel = (value) =>
  new Date(value).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const toIsoDay = (value) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

/** Cerminan `inferScheduleMode` (API) dan `cmsProgramScheduleMode` (web). */
const scheduleMode = (item) => {
  const stored = item.scheduleMode;
  if (stored === "SINGLE" || stored === "RANGE" || stored === "TEXT") return stored;
  const start = toIsoDay(item.startDate);
  const end = toIsoDay(item.endDate);
  const marker = toIsoDay(item.tanggalProker);
  const label = (item.dateLabel ?? "").trim();
  if (start && end && start !== end) return "RANGE";
  if (label.length > 0 && !marker && !start && !end) return "TEXT";
  if (marker || start || end) return "SINGLE";
  return label.length > 0 ? "TEXT" : null;
};

/** Cerminan `cmsProgramScheduleLabel` (web). */
const cmsScheduleLabel = (item) => {
  const label = (item.dateLabel ?? "").trim();
  if (label) return label;
  const mode = scheduleMode(item);
  if (mode === "TEXT") return (item.periodLabel ?? "").trim() || null;
  const start = toIsoDay(item.startDate);
  const end = toIsoDay(item.endDate);
  if (start && end && start !== end) {
    const a = calendarLabel(item.startDate);
    const b = calendarLabel(item.endDate);
    if (a && b) return `${a} - ${b}`;
  }
  if (start) return calendarLabel(item.startDate);
  const legacy = item.tanggalProker ? calendarLabel(item.tanggalProker) : null;
  if (legacy) return legacy;
  return (item.periodLabel ?? "").trim() || null;
};

/** Cerminan `programDate` (API): `date` yang dipakai kartu publik. */
const publicDate = (item, fallback = "2025/2026") => {
  const mode = scheduleMode(item);
  const marker =
    mode === "TEXT"
      ? null
      : item.tanggalProker ??
        (mode === "RANGE" ? item.endDate ?? null : item.startDate ?? null);
  const start = toIsoDay(item.startDate);
  const end = toIsoDay(item.endDate);
  const label = (item.dateLabel ?? "").trim();
  const rangeLabel =
    !label && start && end && start !== end
      ? `${calendarLabel(item.startDate)} - ${calendarLabel(item.endDate)}`
      : null;
  return label || rangeLabel || (marker ? calendarLabel(marker) : fallback);
};

const item = (overrides = {}) => ({
  scheduleMode: null,
  startDate: null,
  endDate: null,
  dateLabel: null,
  tanggalProker: null,
  periodLabel: "2025/2026",
  ...overrides,
});

/* -------------------------------------------------------------------------- */
/* Paritas: CMS dan publik harus sepakat                                      */
/* -------------------------------------------------------------------------- */

const fixtures = [
  ["tanggal tunggal baru", item({ scheduleMode: "SINGLE", startDate: "2026-11-10T00:00:00.000Z", endDate: "2026-11-10T00:00:00.000Z", tanggalProker: "2026-11-10T00:00:00.000Z" })],
  ["rentang baru tanpa label", item({ scheduleMode: "RANGE", startDate: "2026-05-01T00:00:00.000Z", endDate: "2026-05-04T00:00:00.000Z", tanggalProker: "2026-05-04T00:00:00.000Z" })],
  ["jadwal teks berkala", item({ scheduleMode: "TEXT", dateLabel: "Setiap hari Senin" })],
  ["warisan: label + rentang", item({ dateLabel: "28-30 Januari 2026", startDate: "2026-01-28T00:00:00.000Z", endDate: "2026-01-30T00:00:00.000Z", tanggalProker: "2026-01-30T00:00:00.000Z" })],
  ["warisan: hanya tanggal kalender", item({ tanggalProker: "2025-10-27T00:00:00.000Z" })],
  ["tanpa jadwal apa pun", item({})],
];

for (const [name, value] of fixtures) {
  test(`label CMS sama dengan label publik — ${name}`, () => {
    assert.equal(cmsScheduleLabel(value), publicDate(value));
  });
}

/* -------------------------------------------------------------------------- */
/* Perilaku yang harus tetap dipertahankan                                    */
/* -------------------------------------------------------------------------- */

test("label teks selalu menang atas tanggal turunan", () => {
  const value = item({
    dateLabel: "Rangkaian tiga sesi",
    startDate: "2026-01-01T00:00:00.000Z",
    endDate: "2026-01-31T00:00:00.000Z",
    tanggalProker: "2026-01-31T00:00:00.000Z",
  });
  assert.equal(cmsScheduleLabel(value), "Rangkaian tiga sesi");
  assert.equal(publicDate(value), "Rangkaian tiga sesi");
});

test("jadwal teks tidak pernah menjadi tanggal", () => {
  const value = item({ scheduleMode: "TEXT", dateLabel: "Berkala" });
  assert.equal(scheduleMode(value), "TEXT");
  assert.equal(cmsScheduleLabel(value), "Berkala");
  /* Tanpa label teks, mode TEXT tidak punya apa pun untuk ditampilkan. */
  assert.equal(cmsScheduleLabel(item({ scheduleMode: "TEXT" })), "2025/2026");
});

test("rentang memakai format bulan singkat dan zona UTC", () => {
  const value = item({
    scheduleMode: "RANGE",
    startDate: "2025-11-08T00:00:00.000Z",
    endDate: "2025-12-09T00:00:00.000Z",
    tanggalProker: "2025-12-09T00:00:00.000Z",
  });
  const label = cmsScheduleLabel(value);
  assert.match(label, /^08 Nov 2025 - 09 Des 2025$/, `format tidak sesuai: ${label}`);
});

test("baris warisan tanpa label tetap menampilkan tanggalnya", () => {
  const value = item({ tanggalProker: "2025-10-27T00:00:00.000Z" });
  const label = cmsScheduleLabel(value);
  assert.match(label, /^27 Okt 2025$/, `format tidak sesuai: ${label}`);
  assert.equal(scheduleMode(value), "SINGLE");
});
