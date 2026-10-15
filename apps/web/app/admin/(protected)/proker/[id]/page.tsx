import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Eye, TriangleAlert } from "lucide-react";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type { CmsProgramItem } from "@/lib/services/cms-program.service";
import {
  ADMIN_BADGE,
  BTN_CLEAN_PRIMARY,
  BTN_CLEAN_SECONDARY,
  SURFACE,
} from "../../../ui";
import {
  PROGRAM_EXECUTION_LABEL,
  PROGRAM_STATUS_LABEL,
  programExecutionClass,
  programStatusClass,
} from "../status";
import ProgramDetailContent from "./ProgramDetailContent";
import { PeriodScopeContext, getCmsPeriodContext } from "../../PeriodScopeContext";
export const metadata = { title: "Kelola Program Kerja" };

/**
 * Detail Program Kerja untuk ketiga peran.
 *
 * Semua peran melihat detail baca selengkap detail publik (periode, jadwal,
 * format, deskripsi, tujuan, galeri, KPI, dampak, evaluasi) ditambah metadata
 * admin dan status review. Sekretaris divisi pada draft/penolakan tetap dapat
 * menyunting lewat formulir pengelolaan; peran lain hanya membaca.
 *
 * `null` dari API dibedakan dari Program Kerja yang tidak ada: permintaan gagal
 * menampilkan error dengan tindakan muat ulang, bukan halaman 404 yang keliru.
 *
 * Akses: daftar CMS memuat `APPROVED`/`PUBLISHED` lintas Komisariat DITAMBAH
 * draft milik akun ini pada scope penugasannya. Karena itu `scope=all` di sini
 * tetap aman — draft Komisariat lain tidak pernah ikut terkirim. Sebelumnya
 * penyaringan hanya mengizinkan `APPROVED`/`PUBLISHED`, sehingga penulis tidak
 * dapat membuka draft-nya sendiri dari halaman ini.
 *
 * Pratinjau publik kini punya rute sendiri (`[id]/pratinjau`) supaya alamatnya
 * dapat dibuka di tab lain dan dibagikan ke reviewer tanpa kehilangan isi
 * formulir yang sedang disunting.
 */
export default async function AdminProgramDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getCmsPageSession();
  const canManage = session.role === "SEKRETARIS_DIVISI";
  const context = await getCmsPeriodContext();

  const { id } = await params;
  const programs = await cmsApiGet<CmsProgramItem[]>("/v1/programs?scope=all");

  const backHref = canManage ? "/admin/proker" : "/admin/proker/lintas";
  const backLabel = canManage
    ? "Riwayat Program Kerja"
    : "Program Kerja Lintas Komisariat";

  if (programs === null) {
    return (
      <div className="space-y-6">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors duration-200 hover:text-genbi-blue"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {backLabel}
        </Link>
        <div className={`${SURFACE} px-6 py-14 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[8px] bg-red-50 text-red-600">
            <TriangleAlert className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            Gagal memuat Program Kerja
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Permintaan ke API tidak berhasil, jadi detail ini tidak dapat
            dipastikan tidak ada. Periksa koneksi ke API lalu muat ulang.
          </p>
          <Link href={`/admin/proker/${id}`} className={`${BTN_CLEAN_PRIMARY} mt-5`}>
            Muat ulang
          </Link>
        </div>
      </div>
    );
  }

  const program = programs.find((candidate) => candidate.id === id);
  if (!program) notFound();

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors duration-200 hover:text-genbi-blue"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {backLabel}
        </Link>
        <h1 className="mt-3 break-words font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          {program.namaProker || "Program Kerja tanpa judul"}
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span
            className={`${ADMIN_BADGE} ${programStatusClass(
              program.publicationStatus,
            )}`}
          >
            {PROGRAM_STATUS_LABEL[program.publicationStatus] ??
              program.publicationStatus}
          </span>
          <span
            className={`${ADMIN_BADGE} ${programExecutionClass(
              program.executionStatus,
            )}`}
          >
            {PROGRAM_EXECUTION_LABEL[program.executionStatus] ??
              program.executionStatus}
          </span>
          <span className="text-xs text-slate-500">
            {program.commissariat?.name ?? "Komisariat belum tertaut"}
            {program.periodLabel ? ` - ${program.periodLabel}` : ""}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Link
            href={`/admin/proker/${id}/pratinjau`}
            className={BTN_CLEAN_PRIMARY}
          >
            <Eye className="h-4 w-4" aria-hidden />
            Pratinjau tampilan publik
          </Link>
          {program.publicationStatus === "PUBLISHED" && (
            <a
              href={`/program/${id}`}
              target="_blank"
              rel="noreferrer"
              className={BTN_CLEAN_SECONDARY}
            >
              Lihat halaman publik
            </a>
          )}
        </div>
      </div>

      <PeriodScopeContext context={context} historical={program.canWrite !== true} />
      <ProgramDetailContent program={program} scopeContext={context} />
    </div>
  );
}
