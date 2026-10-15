"use client";

import { CalendarClock, CalendarDays, CalendarRange, Type } from "lucide-react";
import type { CmsProgramScheduleMode } from "@/lib/services/cms-program.service";
import { FIELD_CLEAN, LABEL_CLEAN } from "../../ui";
import { ProgramFieldError } from "./ProgramFormFeedback";

/*
 * Pemilih jadwal Program Kerja (T09 / issue #123).
 *
 * Tiga mode yang didukung, sesuai ADR 0008/0009:
 * - SINGLE — satu tanggal pasti;
 * - RANGE  — tanggal mulai dan selesai; tanggal SELESAI adalah penanda
 *            kronologi, jadi umpan "Kegiatan Terakhir" memakai tanggal itu;
 * - TEXT   — jadwal berkala/kondisional/relatif. Nilainya TIDAK PERNAH diubah
 *            menjadi tanggal dan tidak masuk kronologi.
 *
 * Pergantian mode BUKAN mode switch yang menghapus isi: endpoint dan label
 * disimpan terpisah, dan server hanya menulis kolom yang relevan untuk mode
 * terpilih. Kembali ke mode sebelumnya karena itu tidak memunculkan kembali
 * data yang sudah digantikan secara sengaja, tetapi tidak pernah menghapus isi
 * pada mode yang sedang dipakai.
 */

type ScheduleErrors = Record<string, string[]>;

const MODE_OPTIONS: Array<{
  value: Exclude<CmsProgramScheduleMode, null>;
  label: string;
  hint: string;
  icon: typeof CalendarDays;
}> = [
  {
    value: "SINGLE",
    label: "Tanggal tunggal",
    hint: "Satu tanggal pasti pelaksanaan.",
    icon: CalendarDays,
  },
  {
    value: "RANGE",
    label: "Rentang tanggal",
    hint: "Tanggal mulai dan selesai; tanggal selesai dipakai sebagai penanda kronologi.",
    icon: CalendarRange,
  },
  {
    value: "TEXT",
    label: "Jadwal teks",
    hint: "Untuk kegiatan berkala, kondisional, atau yang tanggalnya belum pasti. Tidak diubah menjadi tanggal.",
    icon: Type,
  },
];

export function ProgramScheduleFields({
  mode,
  startDate,
  endDate,
  dateLabel,
  disabled,
  errors,
  onChange,
}: {
  /** `null` berarti jadwal belum ditentukan (baris warisan atau draft baru). */
  mode: CmsProgramScheduleMode;
  startDate: string;
  endDate: string;
  dateLabel: string;
  disabled: boolean;
  errors: ScheduleErrors;
  onChange: (
    field: "scheduleMode" | "startDate" | "endDate" | "dateLabel",
    value: string | null,
  ) => void;
}) {
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className={`${LABEL_CLEAN} flex items-center gap-1.5`}>
        <CalendarClock className="h-3.5 w-3.5 text-genbi-blue" aria-hidden />
        Jadwal pelaksanaan
      </legend>

      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {MODE_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = mode === option.value;
          return (
            <button
              key={option.value}
              type="button"
              // Menekan mode yang sama tidak mengosongkan pilihan.
              onClick={() => onChange("scheduleMode", option.value)}
              aria-pressed={active}
              className={`flex items-start gap-2 rounded-[6px] border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-genbi-blue/50 ${
                active
                  ? "border-genbi-blue bg-genbi-light/60"
                  : "border-slate-300 bg-white hover:border-slate-400"
              }`}
            >
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  active ? "text-genbi-blue" : "text-slate-400"
                }`}
                aria-hidden
              />
              <span className="min-w-0">
                <span
                  className={`block text-sm font-semibold ${
                    active ? "text-genbi-blue" : "text-slate-700"
                  }`}
                >
                  {option.label}
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
                  {option.hint}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {mode === null && (
        <p className="mt-3 rounded-[6px] border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs leading-relaxed text-slate-600">
          Jadwal belum ditentukan. Pilih salah satu mode di atas; draft tetap
          dapat disimpan tanpa jadwal.
        </p>
      )}

      {mode === "SINGLE" && (
        <div className="mt-4 max-w-xs">
          <label className={LABEL_CLEAN} htmlFor="proker-startDate">
            Tanggal pelaksanaan
          </label>
          <input
            id="proker-startDate"
            type="date"
            value={startDate}
            aria-invalid={Boolean(errors.startDate) || undefined}
            aria-describedby={errors.startDate ? "proker-startDate-error" : undefined}
            onChange={(event) => onChange("startDate", event.target.value)}
            className={`${FIELD_CLEAN} mt-1`}
          />
          <ProgramFieldError id="proker-startDate-error" messages={errors.startDate} />
          {/*
            Mode SINGLE menyimpan tanggal yang sama untuk mulai dan selesai;
            `endDate` dibersihkan supaya tidak ada rentang lama yang tertinggal.
          */}
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Tanggal ini menjadi penanda kronologi kegiatan.
          </p>
        </div>
      )}

      {mode === "RANGE" && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-startDate">
              Tanggal mulai
            </label>
            <input
              id="proker-startDate"
              type="date"
              value={startDate}
              aria-invalid={Boolean(errors.startDate) || undefined}
              aria-describedby={errors.startDate ? "proker-startDate-error" : undefined}
              onChange={(event) => onChange("startDate", event.target.value)}
              className={`${FIELD_CLEAN} mt-1`}
            />
            <ProgramFieldError id="proker-startDate-error" messages={errors.startDate} />
          </div>
          <div>
            <label className={LABEL_CLEAN} htmlFor="proker-endDate">
              Tanggal selesai
            </label>
            <input
              id="proker-endDate"
              type="date"
              value={endDate}
              aria-invalid={Boolean(errors.endDate) || undefined}
              aria-describedby={errors.endDate ? "proker-endDate-error" : undefined}
              onChange={(event) => onChange("endDate", event.target.value)}
              className={`${FIELD_CLEAN} mt-1`}
            />
            <ProgramFieldError id="proker-endDate-error" messages={errors.endDate} />
          </div>
          <p className="text-xs leading-relaxed text-slate-400 sm:col-span-2">
            Tanggal selesai tidak boleh sebelum tanggal mulai. Rentang yang baru
            terisi sebagian tetap dapat disimpan; tanggal selesai dipakai sebagai
            penanda kronologi setelah keduanya lengkap.
          </p>
        </div>
      )}

      {mode === "TEXT" && (
        <div className="mt-4">
          <label className={LABEL_CLEAN} htmlFor="proker-dateLabel">
            Jadwal (teks)
          </label>
          <input
            id="proker-dateLabel"
            value={dateLabel}
            maxLength={200}
            placeholder="mis. Setiap hari Senin, atau Menyusul"
            aria-invalid={Boolean(errors.dateLabel) || undefined}
            aria-describedby={
              errors.dateLabel ? "proker-dateLabel-error" : "proker-dateLabel-hint"
            }
            onChange={(event) => onChange("dateLabel", event.target.value)}
            className={`${FIELD_CLEAN} mt-1`}
          />
          <p id="proker-dateLabel-hint" className="mt-1 text-xs leading-relaxed text-slate-400">
            Teks ini ditampilkan apa adanya dan tidak diubah menjadi tanggal,
            sehingga kegiatan berkala tidak masuk kronologi kegiatan selesai.
          </p>
          <ProgramFieldError id="proker-dateLabel-error" messages={errors.dateLabel} />
        </div>
      )}

      {mode === "RANGE" && (
        <div className="mt-4">
          <label className={LABEL_CLEAN} htmlFor="proker-dateLabel">
            Keterangan jadwal (opsional)
          </label>
          <input
            id="proker-dateLabel"
            value={dateLabel}
            maxLength={200}
            placeholder="mis. Kegiatan dibagi menjadi tiga sesi"
            onChange={(event) => onChange("dateLabel", event.target.value)}
            className={`${FIELD_CLEAN} mt-1`}
          />
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Bila diisi, keterangan ini tampil sebagai jadwal dan tanggal
            kalender tetap dipakai untuk kronologi.
          </p>
          <ProgramFieldError id="proker-dateLabel-error" messages={errors.dateLabel} />
        </div>
      )}
    </fieldset>
  );
}

export default ProgramScheduleFields;
