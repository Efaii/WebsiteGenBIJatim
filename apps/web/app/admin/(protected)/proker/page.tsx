import Link from "next/link";
import { Plus, TriangleAlert } from "lucide-react";
import { AdminForbiddenPanel } from "../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type { CmsProgramItem } from "@/lib/services/cms-program.service";
import { BTN_CLEAN_PRIMARY, SURFACE } from "../../ui";
import { PeriodScopeContext, getCmsPeriodContext } from "../PeriodScopeContext";
import { ProgramList } from "./ProgramList";

export const metadata = { title: "Riwayat Program Kerja" };

/**
 * Riwayat Program Kerja divisi sekretaris divisi beserta status pengajuannya.
 *
 * Daftar dibatasi scope akun oleh API; Program Kerja lama hasil rekonsiliasi
 * ikut tampil sebagai riwayat divisi tetapi tanpa aksi ubah (formulir terkunci
 * untuk status non-draft). Kegagalan API dibedakan dari daftar kosong: sesi
 * sudah dipastikan ada, jadi `null` berarti permintaan gagal.
 */
export default async function AdminProgramHistoryPage() {
  const session = await getCmsPageSession();
  if (session.role !== "SEKRETARIS_DIVISI")
    return <AdminForbiddenPanel session={session} />;

  const context = await getCmsPeriodContext();
  const programs = await cmsApiGet<CmsProgramItem[]>("/v1/programs");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Riwayat Program Kerja
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Histori Program kerja Komisariat di seluruh periode dan draft milik akun Anda.
            Hanya Program kerja milik penugasan terbuka yang dapat diubah.
          </p>
        </div>
        {context?.period?.lifecycleStatus === "OPEN" && <Link href="/admin/proker/baru" className={BTN_CLEAN_PRIMARY}>
          <Plus className="h-4 w-4" aria-hidden />
          Tambah Program Kerja
        </Link>}
      </div>

      <PeriodScopeContext context={context} />
      {programs === null ? (
        <div className={`${SURFACE} px-6 py-12 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[8px] bg-red-50 text-red-600">
            <TriangleAlert className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            Gagal memuat riwayat Program Kerja
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Permintaan ke API tidak berhasil, jadi daftar ini tidak dapat
            dipastikan kosong. Periksa koneksi ke API lalu muat ulang halaman.
          </p>
          <Link href="/admin/proker" className={`${BTN_CLEAN_PRIMARY} mt-5`}>
            Muat ulang
          </Link>
        </div>
      ) : (
        <ProgramList programs={programs} variant="division" />
      )}
    </div>
  );
}
