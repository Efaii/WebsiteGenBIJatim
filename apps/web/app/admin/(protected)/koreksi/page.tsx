import Link from "next/link";
import { History, ShieldAlert } from "lucide-react";
import { AdminForbiddenPanel } from "../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type { CmsMasterCommissariat } from "@/lib/services/cms-master.service";
import type { CmsAdminCorrectionList } from "@/lib/services/cms-admin-correction.service";
import { BTN_CLEAN_SECONDARY } from "../../ui";
import { CorrectionManager } from "./CorrectionManager";

export const metadata = { title: "Koreksi Data Periode Tertutup" };

/**
 * Koreksi Admin Global pada Periode TERTUTUP (tiket #128 / T14).
 *
 * Halaman ini SENGAJA terpisah dari halaman Persetujuan, dan sengaja hanya
 * dapat dibuka Admin Global. Alasannya bukan kerapian: koreksi historis
 * berbeda artinya dari review biasa — review memutuskan pekerjaan yang sedang
 * berjalan, sedangkan koreksi memperbaiki catatan yang sudah menjadi sejarah.
 * Mencampurnya dalam satu layar akan membuat dua arti "setujui" berdampingan.
 *
 * `null` dari `cmsApiGet` dibedakan dari daftar kosong: kegagalan API tidak
 * boleh tampil sebagai "belum ada koreksi".
 */
export default async function AdminCorrectionPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  const [corrections, masters] = await Promise.all([
    cmsApiGet<CmsAdminCorrectionList>("/v1/cms-admin-corrections"),
    /*
     * Master Komisariat–Periode dipakai HANYA untuk menyusun pemilih Periode
     * tertutup. Ia daftar publik, jadi ia tidak pernah menjadi sumber wewenang:
     * server tetap memverifikasi peran, status CLOSED, dan scope pada setiap
     * permintaan koreksi.
     */
    cmsApiGet<CmsMasterCommissariat[]>("/v1/masters"),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Koreksi Data Periode Tertutup
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
            Memperbaiki data Awardee atau Program Kerja pada Periode yang sudah
            ditutup. Koreksi <strong>tidak</strong> membuka kembali Periode,
            tidak memberi hak tulis kepada sekretaris, dan tidak menerbitkan
            catatan yang belum pernah terbit. Setiap koreksi wajib beralasan dan
            tercatat di audit; data baru berubah setelah Anda menekan
            &ldquo;Terapkan&rdquo;.
          </p>
        </div>
        <Link href="/admin/data" className={BTN_CLEAN_SECONDARY}>
          <History className="h-4 w-4" aria-hidden />
          Data &amp; Periode
        </Link>
      </div>

      <div
        role="note"
        className="flex items-start gap-3 rounded-[10px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          Tindakan ini hanya tersedia untuk Admin Global dan hanya berlaku pada
          Periode berstatus <strong>ditutup</strong>. Sekretaris tetap melihat
          riwayat sebagai hanya-baca, dan tidak memiliki tombol maupun endpoint
          koreksi.
        </p>
      </div>

      <CorrectionManager
        initial={corrections}
        commissariats={masters}
        initialError={
          corrections === null
            ? "Permintaan daftar koreksi ke API tidak berhasil."
            : null
        }
      />
    </div>
  );
}
