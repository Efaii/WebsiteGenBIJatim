import { AdminForbiddenPanel } from "../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type {
  CmsAwardee,
  CmsAwardeeOptions,
  CmsAwardeeScope,
} from "@/lib/services/cms-membership.service";
import { BTN_CLEAN_SECONDARY } from "../../ui";
import { PeriodScopeContext, getCmsPeriodContext } from "../PeriodScopeContext";
import { AwardeeManager } from "./AwardeeManager";

export const metadata = { title: "Data Awardee" };

/**
 * Pengelolaan Awardee manual untuk sekretaris umum (T07 / #121).
 *
 * Tiga hal yang membedakan halaman ini dari versi sebelumnya:
 *
 * 1. Periode terpilih adalah KONTEKS BACA. Memilih periode histori tidak
 *    memindahkan penugasan dan tidak memberi hak tulis; `canWrite` dihitung
 *    server dan dikirim bersama daftar.
 * 2. Kegagalan memuat dibedakan dari histori kosong. `null` dari `cmsApiGet`
 *    tidak pernah ditampilkan sebagai "belum ada data".
 * 3. Label periode diambil dari periode yang benar-benar dipilih, bukan
 *    disamakan dengan periode penugasan.
 */
export default async function AdminAwardeePage({
  searchParams,
}: {
  searchParams: Promise<{ periodId?: string }>;
}) {
  const session = await getCmsPageSession();
  if (session.role !== "SEKRETARIS_UMUM")
    return <AdminForbiddenPanel session={session} />;

  const context = await getCmsPeriodContext();
  const { periodId } = await searchParams;
  const selectedPeriodId = periodId || context?.period?.id || "";
  const historical = Boolean(
    context?.period?.id && selectedPeriodId !== context.period.id,
  );

  const [items, options] = await Promise.all([
    cmsApiGet<CmsAwardee[]>(
      selectedPeriodId
        ? `/v1/memberships/cms?periodId=${encodeURIComponent(selectedPeriodId)}`
        : "/v1/memberships/cms",
    ),
    cmsApiGet<CmsAwardeeOptions>("/v1/memberships/cms/options"),
  ]);

  /*
   * Scope awal diturunkan dari penugasan. Nilai `canWrite` yang mengikat tetap
   * milik server per periode terpilih; turunan ini hanya dipakai agar banner
   * hanya-baca tidak pernah berbohong saat daftar gagal dimuat.
   */
  const scope: CmsAwardeeScope = {
    commissariatId: context?.commissariat?.id ?? null,
    assignedPeriodId: context?.period?.id ?? null,
    selectedPeriodId: selectedPeriodId || null,
    canWrite:
      context !== null &&
      selectedPeriodId === context.period?.id &&
      context.period?.lifecycleStatus === "OPEN",
    readOnlyReason:
      context?.period?.lifecycleStatus !== "OPEN"
        ? "Periode penugasan sudah ditutup: histori hanya-baca."
        : historical
          ? "Periode ini adalah konteks histori; penugasan tulis Anda tidak berpindah."
          : null,
  };

  const periodLabel =
    options?.periods?.find((item) => item.id === selectedPeriodId)?.label ??
    options?.period?.label ??
    "periode ini";
  const commissariatName = options?.commissariat?.name ?? "komisariat Anda";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          Data Awardee
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
          Kelola Awardee {commissariatName} periode {periodLabel}. Perubahan
          pada entri yang sudah terbit disimpan sebagai usulan, sehingga halaman
          publik tetap menampilkan versi lama sampai admin global menyetujui.
        </p>
      </div>

      <PeriodScopeContext context={context} historical={historical} />

      <form method="get" className="flex flex-wrap items-end gap-3">
        <div>
          <label
            htmlFor="awardee-histori"
            className="block text-xs font-semibold text-slate-600"
          >
            Periode
          </label>
          <select
            id="awardee-histori"
            name="periodId"
            defaultValue={selectedPeriodId}
            className="mt-1 rounded-[6px] border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {options?.periods?.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
                {item.lifecycleStatus === "CLOSED" ? " (ditutup)" : ""}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={BTN_CLEAN_SECONDARY}>
          Tampilkan
        </button>
        <p className="text-xs text-slate-500">
          Seluruh periode Komisariat Anda dapat dibaca; hanya periode penugasan
          yang terbuka dapat diubah.
        </p>
      </form>

      {items === null || options === null ? (
        /* Kegagalan API tidak pernah ditampilkan sebagai histori kosong. */
        <p
          role="alert"
          className="rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700"
        >
          Data Awardee gagal dimuat, jadi daftar ini tidak dapat dinyatakan
          kosong. Periksa koneksi ke API lalu muat ulang halaman.
        </p>
      ) : (
        <AwardeeManager
          items={items ?? []}
          options={
            options ?? { period: null, commissariat: null, divisions: [] }
          }
          scope={scope}
          readOnly={!scope.canWrite}
          periodId={selectedPeriodId}
        />
      )}
    </div>
  );
}
