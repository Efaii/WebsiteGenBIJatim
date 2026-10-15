import Link from "next/link";
import { Award, KeyRound, Network, Undo2 } from "lucide-react";
import { AdminForbiddenPanel } from "../AdminForbiddenPanel";
import { getCmsPageSession } from "@/lib/cms-guard";
import { BTN_CLEAN_SECONDARY } from "../../ui";
import { AccountRequestPanel } from "./AccountRequestPanel";
import { CredentialResetPanel } from "./CredentialResetPanel";
import { DivisionManager } from "./DivisionManager";

export const metadata = { title: "Divisi Kepengurusan" };

/**
 * Halaman kepengurusan Divisi untuk Sekretaris umum.
 *
 * Hanya memuat Komisariat–Periode penugasan akun. Admin Global tetap memakai
 * halaman `Komisariat & Periode` untuk pengelolaan lintas scope; Sekretaris
 * divisi tidak menjadi pengelola master.
 */
export default async function AdminKepengurusanPage() {
  const session = await getCmsPageSession();
  if (session.role !== "SEKRETARIS_UMUM")
    return <AdminForbiddenPanel session={session} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Divisi Kepengurusan
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Siapkan Divisi resmi {session.commissariatName ?? "komisariat Anda"}{" "}
            pada Komisariat–Periode penugasan: mulai dari nol atau salin nama dari
            periode lain pada komisariat yang sama. Nama Divisi dapat dikoreksi
            tanpa memutus akun, Awardee, dan program yang terhubung.
          </p>
        </div>
        <Link href="/admin/awardee" className={BTN_CLEAN_SECONDARY}>
          <Award className="h-4 w-4" aria-hidden />
          Data Awardee
        </Link>
      </div>

      <section className="rounded-[10px] border border-genbi-line bg-white p-4">
        <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
          <Network className="mt-0.5 h-4 w-4 shrink-0 text-genbi-blue" aria-hidden />
          <span>
            Divisi adalah milik satu Komisariat–Periode. Sistem tidak pernah
            menyimpulkan kesinambungan antar-periode dari kemiripan nama, dan
            tidak menggabungkan nama Divisi antar-Komisariat.
          </span>
        </p>
      </section>

      {/*
       * Scope penugasan diturunkan server dari sesi; halaman tidak mengirim
       * `periodId` supaya tidak ada scope client yang dapat disalahartikan
       * sebagai kewenangan.
       */}
      <DivisionManager />

      {/*
       * Pengajuan akun Sekretaris divisi (T05 / #119) berdiri sebagai bagian
       * tersendiri: pengelolaan Divisi di atas tidak direstrukturisasi, dan
       * panel ini tidak pernah menentukan scope sendiri — ia membaca penugasan
       * akun dari server. Urutannya sengaja setelah Divisi, karena akun hanya
       * dapat diajukan untuk Divisi yang sudah ada.
       */}
      <section className="space-y-4 pt-2" aria-labelledby="pengajuan-akun-divisi">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="pengajuan-akun-divisi"
              className="flex items-center gap-2 font-heading text-xl font-bold tracking-tight text-slate-900"
            >
              <KeyRound className="h-5 w-5 text-genbi-blue" aria-hidden />
              Akun Sekretaris divisi
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600">
              Ajukan satu akun untuk setiap Divisi di atas. Admin Global
              menyetujui atau menolak dengan alasan; setelah disetujui, password
              sementara hanya dapat Anda tampilkan satu sesi lalu serahkan ke
              Sekretaris divisi.
            </p>
          </div>
          <Link href="/admin/awardee" className={BTN_CLEAN_SECONDARY}>
            <Award className="h-4 w-4" aria-hidden />
            Data Awardee
          </Link>
        </div>
        <AccountRequestPanel />
      </section>

      {/*
       * Pemulihan kredensial (T06 / #120) berdiri sebagai bagian tersendiri dan
       * hanya menyentuh akun yang SUDAH ada. Urutannya sengaja setelah panel
       * pengajuan: reset tidak masuk akal sebelum ada akun yang disetujui, dan
       * pemisahan itu menjaga "membuat akun" tetap terpisah dari "mengganti
       * kredensial akun".
       */}
      <section className="space-y-4 pt-2" aria-labelledby="reset-kredensial-divisi">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="reset-kredensial-divisi"
              className="flex items-center gap-2 font-heading text-xl font-bold tracking-tight text-slate-900"
            >
              <Undo2 className="h-5 w-5 text-genbi-blue" aria-hidden />
              Pemulihan kredensial akun Divisi
            </h2>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600">
              Kredensial hilang? Minta reset untuk akun Divisi yang sudah ada. Admin Global
              menyetujui, password lama langsung tidak berlaku, dan password sementara baru hanya
              dapat Anda tampilkan satu sesi untuk diserahkan ke Sekretaris divisi — yang tetap
              wajib menggantinya pada login pertama.
            </p>
          </div>
        </div>
        <CredentialResetPanel />
      </section>
    </div>
  );
}
