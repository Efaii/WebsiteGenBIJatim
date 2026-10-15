import { AdminForbiddenPanel } from "../../AdminForbiddenPanel";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { BTN_CLEAN_SECONDARY } from "@/app/admin/ui";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type {
  CmsProgramItem,
  CmsProgramRevisionQueueItem,
} from "@/lib/services/cms-program.service";
import { ProgramApprovalQueue } from "./ProgramApprovalQueue";
import { ProgramRevisionApprovalQueue } from "./ProgramRevisionApprovalQueue";

export const metadata = { title: "Persetujuan Program Kerja" };

/**
 * Antrean Persetujuan Program Kerja untuk admin global (#111, diperluas T12 / #128).
 *
 * Dua antrean yang SENGAJA dipisah, masing-masing dengan arti keputusan sendiri:
 *
 * 1. PENGAJUAN BARU (`status=SUBMITTED` pada program): Program Kerja yang belum
 *    pernah tayang. "Setujui & terbitkan" menerbitkannya untuk pertama kali.
 * 2. REVISI (`/v1/programs/revision-queue`): Program Kerja yang SUDAH tayang dan
 *    sedang diusulkan perubahannya. "Setujui & terbitkan" menggantikan versi yang
 *    sedang dilihat pengunjung, dan versi lamanya masuk riwayat.
 *
 * Menyatukan keduanya dalam satu daftar akan membuat satu tombol memiliki dua
 * akibat yang berbeda. Keduanya memakai permukaan review bersama
 * (`ReviewWorkspace`) supaya perilaku antrean - urut paling lama, filter,
 * pencarian, konfirmasi, catatan penolakan wajib, konflik 409 - tetap sama.
 *
 * `null` dari `cmsApiGet` dibedakan dari antrean kosong: kegagalan API tidak
 * boleh tampil sebagai "tidak ada pengajuan menunggu". Angka antrean juga muncul
 * sebagai badge di sidebar (`AdminSidebarNav`).
 */
export default async function AdminProgramApprovalPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  const [programs, revisions] = await Promise.all([
    cmsApiGet<CmsProgramItem[]>("/v1/programs?status=SUBMITTED&scope=all"),
    cmsApiGet<CmsProgramRevisionQueueItem[]>("/v1/programs/revision-queue"),
  ]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Persetujuan Program Kerja
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Antrean pengajuan Program Kerja dari seluruh komisariat. Tinjau detail
            dan berkas privatnya, lalu setujui untuk menerbitkan atau tolak dengan
            catatan untuk pengaju. Keputusan publikasi tidak mengubah status
            pelaksanaan program.
          </p>
        </div>
        {/*
          T14 / #128: jalan keluar yang jelas untuk data Periode TERTUTUP.
          Perbaikan Program Kerja yang Periode-nya sudah ditutup TIDAK dapat
          dilakukan dari antrean ini; ia memerlukan koreksi beralasan.
        */}
        <Link href="/admin/koreksi" className={BTN_CLEAN_SECONDARY}>
          <ShieldAlert className="h-4 w-4" aria-hidden />
          Koreksi periode tertutup
        </Link>
      </div>

      <section className="space-y-3" aria-labelledby="antrean-pengajuan-baru">
        <div>
          <h2
            id="antrean-pengajuan-baru"
            className="text-sm font-semibold text-slate-900"
          >
            Pengajuan Program Kerja baru
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
            Program Kerja yang belum pernah tayang. Menyetujui di sini
            menerbitkannya untuk pertama kali.
          </p>
        </div>
        <ProgramApprovalQueue
          programs={programs ?? []}
          loadError={
            programs === null
              ? "Permintaan antrean ke API tidak berhasil, jadi daftar ini tidak dapat dipastikan kosong. Periksa koneksi ke API lalu coba lagi."
              : null
          }
        />
      </section>

      <section className="space-y-3" aria-labelledby="antrean-revisi">
        <div>
          <h2 id="antrean-revisi" className="text-sm font-semibold text-slate-900">
            Revisi Program Kerja terbit
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
            Perbaikan Program Kerja yang sudah tayang. Versi yang sedang dilihat
            pengunjung tetap utuh sampai keputusan di sini diterbitkan; setelah
            itu versi lamanya tersimpan sebagai riwayat.
          </p>
        </div>
        <ProgramRevisionApprovalQueue
          revisions={revisions ?? []}
          loadError={
            revisions === null
              ? "Permintaan antrean revisi ke API tidak berhasil, jadi daftar ini tidak dapat dipastikan kosong. Periksa koneksi ke API lalu coba lagi."
              : null
          }
        />
      </section>
    </div>
  );
}
