import Link from "next/link";
import { UserCog } from "lucide-react";
import { AdminForbiddenPanel } from "../../../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type { CmsAccountRequestQueue } from "@/lib/services/cms-account.service";
import { BTN_CLEAN_SECONDARY } from "../../../../ui";
import { AccountRequestQueue } from "./AccountRequestQueue";

export const metadata = { title: "Persetujuan Akun Divisi" };

/**
 * Antrean Persetujuan Akun Divisi untuk Admin Global (tiket #119 / T05).
 *
 * Terpisah dari halaman Akun Operator supaya "menyetujui pengajuan" tidak
 * tercampur dengan "membuat akun langsung": kedua jalur memakai primitif
 * provisioning yang sama, tetapi keputusannya berbeda arti. Tidak ada bulk
 * approve, dan menyetujui di sini tidak memakai kata "terbitkan" karena ini
 * bukan publikasi konten.
 *
 * `null` dari `cmsApiGet` dibedakan dari antrean kosong: kegagalan API tidak
 * boleh tampil sebagai "tidak ada pengajuan menunggu".
 */
export default async function AdminAccountRequestPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  const queue = await cmsApiGet<CmsAccountRequestQueue>(
    "/v1/cms-account-requests?status=PENDING",
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Persetujuan Akun Divisi
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Pengajuan akun Sekretaris divisi dari Sekretaris umum. Menyetujui
            membuat tepat satu akun pada Komisariat–Periode–Divisi yang diminta
            beserta password sementara yang wajib diganti saat login pertama;
            menolak wajib beralasan agar pengaju dapat memperbaiki dan mengajukan
            permintaan baru.
          </p>
        </div>
        <Link href="/admin/sistem/akun" className={BTN_CLEAN_SECONDARY}>
          <UserCog className="h-4 w-4" aria-hidden />
          Akun Operator
        </Link>
      </div>

      <AccountRequestQueue
        initial={queue}
        initialError={
          queue === null
            ? "Permintaan antrean pengajuan akun ke API tidak berhasil."
            : null
        }
      />
    </div>
  );
}
