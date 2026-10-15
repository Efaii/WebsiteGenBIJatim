import {
  CalendarClock,
  Building2,
  History,
  Layers,
  RefreshCw,
  Tag,
} from "lucide-react";
import type { CmsProgramItem } from "@/lib/services/cms-program.service";
import {
  cmsProgramFormatLabel,
  cmsProgramScheduleLabel,
} from "@/lib/services/cms-program.service";
import { ADMIN_BADGE, SURFACE } from "../../../ui";
import {
  EMPTY_VALUE,
  PROGRAM_STATUS_LABEL,
  programStatusClass,
} from "../status";

/**
 * Ringkasan metadata admin Program Kerja: konteks organisasi, jadwal, dan status
 * review. Nilai yang belum ada ditandai "Belum diisi"; tidak menebak tanggal
 * dan tidak memakai periode lain sebagai fallback.
 */

const formatDateTime = (value: string | null | undefined): string | null =>
  value ? new Date(value).toLocaleString("id-ID") : null;

const Row = ({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof History;
  label: string;
  value: string | null;
}) => (
  <div className="flex gap-3 py-3">
    <Icon
      className="mt-0.5 h-4 w-4 shrink-0 text-slate-400"
      aria-hidden
    />
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
        {label}
      </dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-slate-900">
        {value && value.trim().length > 0 ? value : EMPTY_VALUE}
      </dd>
    </div>
  </div>
);

export function ProgramAdminMeta({ program }: { program: CmsProgramItem }) {
  return (
    <section className={`${SURFACE} p-5`}>
      <h2 className="text-sm font-semibold text-slate-900">Metadata admin</h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        Konteks organisasi dan jejak pembaruan untuk keperluan review.
      </p>

      <div className="mt-2">
        <span
          className={`${ADMIN_BADGE} ${programStatusClass(
            program.publicationStatus,
          )}`}
        >
          {PROGRAM_STATUS_LABEL[program.publicationStatus] ??
            program.publicationStatus}
        </span>
      </div>

      <dl className="mt-3 divide-y divide-genbi-line">
        <Row
          icon={Building2}
          label="Komisariat"
          value={program.commissariat?.name ?? null}
        />
        <Row icon={Layers} label="Divisi" value={program.divisi ?? null} />
        <Row icon={Tag} label="Periode" value={program.periodLabel ?? null} />
        <Row icon={CalendarClock} label="Jadwal" value={cmsProgramScheduleLabel(program)} />
        <Row
          icon={Tag}
          label="Format"
          value={cmsProgramFormatLabel(program.formatPelaksanaan)}
        />
        <Row
          icon={History}
          label="Diajukan oleh"
          value={program.authorAccountId ? "Akun CMS divisi" : "Data rekonsiliasi"}
        />
        <Row
          icon={RefreshCw}
          label="Terakhir diperbarui"
          value={formatDateTime(program.updatedAt)}
        />
      </dl>
    </section>
  );
}
