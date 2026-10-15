import { cache } from "react";
import { cmsApiGet } from "@/lib/cms-api";
import { SURFACE_MUTED } from "@/app/admin/ui";

export type CmsPeriodContext = {
  role: "ADMIN_GLOBAL" | "SEKRETARIS_UMUM" | "SEKRETARIS_DIVISI";
  commissariat: { id: string; name: string } | null;
  period: { id: string; label: string; lifecycleStatus: "OPEN" | "CLOSED" } | null;
  division: { id: string; name: string } | null;
};
export const getCmsPeriodContext = cache(() => cmsApiGet<CmsPeriodContext>("/v1/masters/context"));
export function PeriodScopeContext({ context, historical = false }: { context: CmsPeriodContext | null; historical?: boolean }) {
  if (!context) return <p role="alert" className="rounded-[10px] border border-red-200 p-4 text-sm text-red-700">Konteks penugasan gagal dimuat. Muat ulang sebelum mengubah data.</p>;
  const readOnly = historical || (context.role !== "ADMIN_GLOBAL" && context.period?.lifecycleStatus !== "OPEN");
  return <section aria-label="Konteks penugasan" className={`${SURFACE_MUTED} p-4 text-sm`}>
    <p className="font-semibold">{context.role === "SEKRETARIS_UMUM" ? "Sekretaris umum" : context.role === "SEKRETARIS_DIVISI" ? "Sekretaris divisi" : "Admin Global"} · {context.commissariat?.name ?? "Lintas Komisariat"} · Penugasan {context.period?.label ?? "tanpa periode"}{context.division ? ` · ${context.division.name}` : ""}{context.period ? ` · ${context.period.lifecycleStatus === "OPEN" ? "Terbuka" : "Ditutup"}` : ""}</p>
    <p className="mt-1 text-slate-600">{readOnly ? "Hanya-baca: histori tidak mengubah penugasan. Awardee dan Program kerja tidak dapat diubah di luar periode penugasan terbuka." : "Periode penugasan terbuka. Hak tulis tetap mengikuti Komisariat dan Divisi akun."} Berita tetap berjalan selama akun aktif.</p>
  </section>;
}
