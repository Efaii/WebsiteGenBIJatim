import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type { CmsProgramItem } from "@/lib/services/cms-program.service";
import { BTN_CLEAN_PRIMARY, SURFACE } from "../../../ui";
import { ProgramList } from "../ProgramList";

export const metadata = { title: "Program Kerja Lintas Komisariat" };

/**
 * Daftar Program Kerja lintas komisariat untuk ketiga peran (keputusan Korkom:
 * sekretaris umum dan sekretaris divisi punya akses yang sama).
 *
 * Admin Global dapat membuka Proposal saat pengajuan menunggu review; sekretaris
 * baru dapat mengunduh setelah Program Kerja disetujui. `null` dari API
 * dibedakan dari daftar kosong agar gangguan API tidak tampak seperti nol data.
 */
export default async function AdminProgramLintasPage() {
  await getCmsPageSession();
  const programs = await cmsApiGet<CmsProgramItem[]>("/v1/programs?scope=all");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          Program Kerja Lintas Komisariat
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
          Daftar Program Kerja seluruh komisariat dengan status publikasi dan
          status pelaksanaan terpisah. Proposal dan LPJ dapat diunduh pada
          Program Kerja yang sudah disetujui.
        </p>
      </div>

      {programs === null ? (
        <div className={`${SURFACE} px-6 py-12 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[8px] bg-red-50 text-red-600">
            <TriangleAlert className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            Gagal memuat daftar Program Kerja
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Permintaan ke API tidak berhasil, jadi daftar ini tidak dapat
            dipastikan kosong. Periksa koneksi ke API lalu muat ulang halaman.
          </p>
          <Link
            href="/admin/proker/lintas"
            className={`${BTN_CLEAN_PRIMARY} mt-5`}
          >
            Muat ulang
          </Link>
        </div>
      ) : (
        <ProgramList programs={programs} variant="cross" />
      )}
    </div>
  );
}
