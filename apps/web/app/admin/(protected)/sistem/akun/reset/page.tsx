import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AdminForbiddenPanel } from "../../../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type { CmsResetRequestQueue as ResetQueuePayload } from "@/lib/services/cms-account.service";
import { BTN_CLEAN_SECONDARY } from "../../../../ui";
import { CredentialResetQueue } from "./CredentialResetQueue";

export const metadata = { title: "Persetujuan Reset Kredensial" };

/**
 * Antrean Persetujuan Reset Kredensial (T06 / #120) untuk Admin Global.
 *
 * Dipisahkan dari antrean pengajuan akun (`.../pengajuan`) karena keputusannya
 * berbeda arti: di sana sebuah AKUN dibuat, di sini kredensial akun yang SUDAH
 * ada diganti. Keduanya memakai permukaan review bersama dan tabel pengajuan
 * yang sama (`AccountRequest`, kind berbeda).
 *
 * Pemuatan awal dilakukan di server lewat kontrak CMS kanonik; `null` dari
 * `cmsApiGet` dibedakan dari antrean kosong supaya kegagalan API tidak tampil
 * sebagai "tidak ada permintaan menunggu".
 */
export default async function AdminCredentialResetApprovalPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL") return <AdminForbiddenPanel session={session} />;

  const queue = await cmsApiGet<ResetQueuePayload>("/v1/cms-credential-resets?status=PENDING");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Persetujuan Reset Kredensial
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Permintaan reset dari Sekretaris umum untuk akun Sekretaris divisi pada
            Komisariat–Periode penugasannya. Menyetujui berarti mengganti password akun yang sudah
            ada: password lama langsung tidak berlaku, sesi lama dicabut, dan kredensial sementara
            baru hanya dapat dibuka pengaju satu sesi. Password lama tidak dapat ditampilkan
            kembali. Akun, username, peran, dan scope tidak berubah, dan tidak ada akun baru yang
            dibuat.
          </p>
        </div>
        <Link href="/admin/sistem/akun" className={BTN_CLEAN_SECONDARY}>
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Akun Operator
        </Link>
      </div>

      <CredentialResetQueue
        initial={queue ?? null}
        initialError={
          queue === null
            ? "Permintaan antrean ke API tidak berhasil, jadi daftar ini tidak dapat dipastikan kosong. Periksa koneksi ke API lalu coba lagi."
            : null
        }
      />
    </div>
  );
}
