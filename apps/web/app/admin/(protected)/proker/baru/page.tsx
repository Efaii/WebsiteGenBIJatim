import { AdminForbiddenPanel } from "../../AdminForbiddenPanel";
import { getCmsPageSession } from "@/lib/cms-guard";
import { PeriodScopeContext, getCmsPeriodContext } from "../../PeriodScopeContext";
import { ProgramForm } from "../ProgramForm";

export const metadata = { title: "Program Kerja Baru" };

/**
 * Formulir Program Kerja baru (T09 / issue #123).
 *
 * Program Kerja diinput MANUAL: tidak ada unggahan Excel di layar ini maupun di
 * endpoint mana pun. Konteks Komisariat–Periode–Divisi terkunci dari akun dan
 * ditampilkan sebagai keterangan, bukan pilihan.
 *
 * Formulir hanya dirender saat Periode penugasan terbuka; Periode yang sudah
 * ditutup akan ditolak server pada setiap penulisan, jadi menampilkan formulir
 * hanya akan menghasilkan galat yang membingungkan.
 */
export default async function AdminProgramNewPage() {
  const session = await getCmsPageSession();
  if (session.role !== "SEKRETARIS_DIVISI")
    return <AdminForbiddenPanel session={session} />;

  const context = await getCmsPeriodContext();
  const periodOpen = context?.period?.lifecycleStatus === "OPEN";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          Program Kerja Baru
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Diisi manual lewat formulir ini. Draft dapat disimpan walau belum
          lengkap; pengajuan ke admin global dilakukan setelah isinya siap dan
          hanya mewajibkan judul, deskripsi, KPI/Target, format, serta jadwal.
        </p>
      </div>
      <PeriodScopeContext context={context} />
      {periodOpen ? (
        <ProgramForm
          scope={
            context
              ? {
                  commissariatName: context.commissariat?.name ?? null,
                  periodLabel: context.period?.label ?? null,
                  periodOpen: true,
                  divisionName: context.division?.name ?? null,
                }
              : null
          }
        />
      ) : (
        <p
          role="status"
          className="rounded-[10px] border border-amber-200 bg-amber-50 px-5 py-4 text-sm leading-relaxed text-amber-800"
        >
          Periode penugasan Anda sudah ditutup, sehingga Program Kerja baru tidak
          dapat dibuat. Histori tetap dapat dibaca dan Berita tetap berjalan.
        </p>
      )}
    </div>
  );
}
