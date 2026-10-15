import Link from "next/link";
import { ClipboardCheck, Undo2 } from "lucide-react";
import { AdminForbiddenPanel } from "../../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type {
  CmsAccountListMeta,
  CmsOperatorAccount,
} from "@/lib/services/cms-account.service";
import type { CmsMasterCommissariat } from "@/lib/services/cms-master.service";
import { BTN_CLEAN_SECONDARY } from "../../../ui";
import { AccountManager } from "./AccountManager";

export const metadata = { title: "Akun Operator" };

/**
 * Pengelolaan akun operator untuk admin global.
 *
 * Akun bersama berbasis scope: buat akun Sekretaris umum / Sekretaris divisi
 * dengan scope dari data master, serahkan kredensial sementara lewat satu sesi
 * penampilan, reset kredensial tanpa membuat ulang akun, serta nonaktifkan atau
 * aktifkan kembali. Akun Admin Global yang ada dipertahankan apa adanya.
 *
 * Kegagalan pemuatan dilaporkan spesifik — bukan daftar kosong yang tampak
 * seperti sukses.
 */
export default async function AdminAccountsPage() {
  const session = await getCmsPageSession();
  if (session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  /*
   * Selector memakai master kanonik (Komisariat → Periode → Divisi) dari
   * `/v1/masters`, bukan opsi membership: periode baru yang belum punya
   * membership tetap dapat diberikan akun.
   *
   * `cmsApiGet` mengembalikan null pada kegagalan apa pun; pesan yang
   * ditampilkan karena itu menyebut permintaan mana yang gagal alih-alih
   * menyajikan daftar kosong sebagai sukses.
   */
  const [accounts, masters] = await Promise.all([
    cmsApiGet<CmsOperatorAccount[]>("/v1/cms-accounts"),
    cmsApiGet<CmsMasterCommissariat[]>("/v1/masters"),
  ]);

  const loadErrors: string[] = [];
  if (accounts === null) loadErrors.push("daftar akun tidak dapat dimuat dari API");
  if (masters === null)
    loadErrors.push("data master Komisariat/Periode/Divisi tidak dapat dimuat");

  // Meta kesiapan/URL login diambil ulang oleh komponen klien saat mount;
  // halaman ini hanya menyediakan data awal agar tidak ada kedipan kosong.
  const initialMeta: CmsAccountListMeta = {};

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Akun Operator
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Kelola akun bersama per peran dan scope: buat akun Sekretaris umum atau Sekretaris
            divisi, serahkan kredensial sementara sekali tampil, reset kredensial tanpa membuat ulang
            akun, serta nonaktifkan atau aktifkan kembali. Akun baru wajib mengganti password saat
            login pertama.
          </p>
        </div>
        {/*
         * Jalur pengajuan (T05 / #119) dan jalur reset (T06 / #120) dipisahkan
         * dari pembuatan langsung: ketiganya memakai primitif kredensial T04
         * yang sama, tetapi keputusannya berbeda arti dan diaudit terpisah.
         */}
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/sistem/akun/pengajuan" className={BTN_CLEAN_SECONDARY}>
            <ClipboardCheck className="h-4 w-4" aria-hidden />
            Persetujuan Akun Divisi
          </Link>
          <Link href="/admin/sistem/akun/reset" className={BTN_CLEAN_SECONDARY}>
            <Undo2 className="h-4 w-4" aria-hidden />
            Persetujuan Reset Kredensial
          </Link>
        </div>
      </div>
      <AccountManager
        accounts={accounts ?? []}
        periods={masters}
        meta={initialMeta}
        loadError={loadErrors.length > 0 ? `${loadErrors.join("; ")}.` : null}
      />
    </div>
  );
}
