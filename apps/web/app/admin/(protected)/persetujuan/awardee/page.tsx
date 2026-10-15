import { AdminForbiddenPanel } from "../../AdminForbiddenPanel";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { BTN_CLEAN_SECONDARY } from "@/app/admin/ui";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type {
  CmsImportBatch,
  CmsMembershipReviewItem,
} from "@/lib/services/cms-membership.service";
import { AwardeeApprovalQueue } from "./AwardeeApprovalQueue";

export const metadata = { title: "Persetujuan Awardee" };

/**
 * Antrean Persetujuan Awardee untuk admin global (#112, diperbarui T07 / #121).
 *
 * Dua jenis pengajuan dimuat paralel di server lewat kontrak CMS kanonik:
 * pengajuan manual per USULAN (`/v1/memberships/cms/review`) dan batch impor
 * berstatus SUBMITTED (`/v1/membership-imports?status=SUBMITTED`).
 *
 * Yang berubah dari versi sebelumnya: antrean manual kini berisi USULAN, bukan
 * baris Membership. Itu penting karena keputusan atas Membership mentah tidak
 * dapat membedakan pengajuan mana yang sedang diputuskan — klik yang tertinggal
 * bisa menerbitkan pengajuan berikutnya. Setiap item membawa `id` usulan dan
 * `editVersion`-nya sendiri.
 *
 * `null` dari `cmsApiGet` dibedakan dari antrean kosong: kegagalan API tidak
 * boleh tampil sebagai "tidak ada pengajuan menunggu", dan salah satu antrean
 * yang gagal tidak diisi dengan data karangan dari antrean lain.
 */
export default async function AdminAwardeeApprovalPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  const [memberships, batches] = await Promise.all([
    cmsApiGet<CmsMembershipReviewItem[]>("/v1/memberships/cms/review"),
    cmsApiGet<CmsImportBatch[]>("/v1/membership-imports?status=SUBMITTED"),
  ]);

  const failedQueues: string[] = [];
  if (memberships === null) failedQueues.push("pengajuan manual");
  if (batches === null) failedQueues.push("batch impor");
  const loadError =
    failedQueues.length > 0
      ? `Permintaan antrean ${failedQueues.join(" dan ")} ke API tidak berhasil, jadi daftar ini tidak dapat dipastikan kosong. Periksa koneksi ke API lalu coba lagi.`
      : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Persetujuan Awardee
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Antrean batch impor dan usulan manual dari sekretaris umum. Setujui
            untuk menayangkan ke halaman Awardee publik, atau tolak dengan catatan
            untuk pengaju. Menolak tidak menghapus data yang sudah terbit maupun
            riwayat usulannya.
          </p>
        </div>
        {/*
          T14 / #128: jalan keluar yang jelas untuk data Periode TERTUTUP.
          Tanpa tautan ini, Admin yang perlu memperbaiki catatan lama akan
          mencari cara di halaman ini — dan halaman ini memang tidak dapat
          melakukannya, karena Periode tertutup ditolak oleh jalur review.
        */}
        <Link href="/admin/koreksi" className={BTN_CLEAN_SECONDARY}>
          <ShieldAlert className="h-4 w-4" aria-hidden />
          Koreksi periode tertutup
        </Link>
      </div>

      <AwardeeApprovalQueue
        memberships={memberships ?? []}
        batches={batches ?? []}
        loadError={loadError}
      />
    </div>
  );
}
