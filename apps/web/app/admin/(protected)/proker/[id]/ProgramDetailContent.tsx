import { FileText, Image as ImageIcon, ListChecks } from "lucide-react";
import type { CmsProgramItem } from "@/lib/services/cms-program.service";
import { getCmsPageSession } from "@/lib/cms-guard";
import { SURFACE } from "../../../ui";
import { ProgramAdminMeta } from "./ProgramAdminMeta";
import { ProgramDetail } from "./ProgramDetail";
import { ProgramActions } from "../ProgramActions";
import { ProgramArtifacts } from "../ProgramArtifacts";
import { ProgramForm } from "../ProgramForm";
import { ProgramRevisionPanel } from "../ProgramRevisionPanel";
import { cmsProgramScheduleLabel } from "@/lib/services/cms-program.service";
import type { CmsPeriodContext } from "../../PeriodScopeContext";

/**
 * Isi detail Program Kerja untuk area admin.
 *
 * Detail baca selalu tersedia untuk semua peran, mengikuti kelengkapan detail
 * publik bila datanya ada. Formulir pengelolaan tetap hanya muncul sebagai
 * kewenangan pengelolaan: sekretaris divisi pada draft/penolakan, bukan sebagai
 * satu-satunya representasi detail. Galeri, periode, jadwal, KPI, dampak, dan
 * evaluasi dibaca dari kontrak CMS (bukan memanggil endpoint publik).
 *
 * `canWrite` dari API sudah memuat aturan server yang sebenarnya (pemilik akun
 * DAN periode penugasan terbuka), sehingga formulir tidak dirender ketika
 * server pasti menolak — misalnya setelah Periode ditutup.
 */
export default async function AdminProgramDetailContent({
  program,
  scopeContext,
}: {
  program: CmsProgramItem;
  /** Konteks penugasan terkunci untuk ditampilkan di formulir. */
  scopeContext?: CmsPeriodContext | null;
}) {
  const session = await getCmsPageSession();
  const canManage = session.role === "SEKRETARIS_DIVISI" && program.canWrite === true;
  const canApprove = session.role === "ADMIN_GLOBAL" && program.canWrite === true;
  const editable =
    canManage && ["DRAFT", "REJECTED"].includes(program.publicationStatus);
  const scheduleLabel = cmsProgramScheduleLabel(program);
  const periodOpen = scopeContext?.period?.lifecycleStatus === "OPEN";

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-6">
        <ProgramDetail program={program} scheduleLabel={scheduleLabel} />

        {editable && (
          <section>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ListChecks className="h-4 w-4 text-genbi-blue" aria-hidden />
              Kelola isi Program Kerja
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Tersedia selama status draft atau hasil penolakan. Rincian di atas
              adalah representasi baca dari data yang tersimpan.
            </p>
            <div className="mt-3">
              <ProgramForm
                program={program}
                canManage={canManage}
                scope={
                  scopeContext
                    ? {
                        commissariatName: scopeContext.commissariat?.name ?? null,
                        periodLabel: scopeContext.period?.label ?? null,
                        periodOpen:
                          scopeContext.period?.lifecycleStatus === "OPEN",
                        divisionName: scopeContext.division?.name ?? null,
                      }
                    : null
                }
              />
            </div>
          </section>
        )}

        {/*
          Galeri untuk program TERBIT.
          
          T10 (#124) menyiapkan jalur staging-nya (cakupan `revisionId`) tetapi
          TIDAK membuka sunting-langsung: halaman ini hanya mengarahkan operator
          ke revisi, karena mengubah media versi terbit di tempat akan merusak
          konten yang sedang tayang. UI permintaan revisi yang lengkap dimiliki
          T12 (#128) dan menyematkan pengelola yang sama pada cakupan revisi —
          lihat `ProgramRevisionPanel` di bawah.
        */}
        {!editable && program.publicationStatus === "PUBLISHED" && (
          <section className={`${SURFACE} p-5 md:p-6`}>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ImageIcon className="h-4 w-4 text-genbi-blue" aria-hidden />
              Dokumentasi versi terbit
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Galeri dan cover Program Kerja yang sudah terbit tidak diubah
              langsung dari layar ini. Perubahan dokumentasi diajukan sebagai
              revisi supaya gambar yang sedang tayang tetap utuh sampai revisinya
              disetujui.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              {(program.mediaImages?.length ?? program.gallery?.length ?? 0) > 0
                ? `${program.mediaImages?.length ?? program.gallery?.length ?? 0} gambar pada galeri terbit; covernya ditandai di bagian Galeri kegiatan di atas.`
                : "Belum ada dokumentasi pada versi terbit."}
            </p>
          </section>
        )}

        {/*
          T12 (#128): panel revisi.

          Ditempatkan SEBELUM panel dokumen supaya urutannya mengikuti alur
          kerja operator: lihat versi terbit -> ajukan revisi -> sunting usulan
          (termasuk galeri dan dokumen di dalam panel ini) -> ajukan -> putuskan.
        */}
        <ProgramRevisionPanel
          program={program}
          canManage={program.canWrite === true}
          /*
           * Sinyal peran approver dikirim EKSPLISIT dari sesi (T07 / #137).
           * Halaman inilah yang tahu peran sebenarnya; panel tidak boleh
           * menyimpulkannya dari `canManage`, karena pemilik Program Kerja juga
           * `canManage` tetapi keputusannya pasti ditolak 403.
           */
          canDecide={canApprove}
          disabledReason={
            !periodOpen
              ? "Periode penugasan sudah ditutup: revisi tidak dapat dibuat lagi, dan histori hanya dapat dibaca. Koreksi periode tertutup adalah tindakan Admin Global yang terpisah."
              : null
          }
        />

        <ProgramArtifacts
          program={program}
          canManage={canManage}
          role={session.role}
        />
      </div>

      <div className="space-y-6 xl:sticky xl:top-24">
        <ProgramActions
          program={program}
          canManage={canManage}
          canApprove={canApprove}
        />
        <ProgramAdminMeta program={program} />
        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-slate-400">
          <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Berkas Proposal/LPJ bersifat privat dan hanya dapat diunduh melalui
          akun CMS yang berhak.
        </p>
      </div>
    </div>
  );
}
