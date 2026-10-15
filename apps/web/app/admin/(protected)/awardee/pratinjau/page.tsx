import Link from "next/link";
import { ArrowLeft, Eye, Info } from "lucide-react";
import { AdminForbiddenPanel } from "../../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type {
  CmsAwardeeDirectoryPreview,
  CmsAwardeeOptions,
} from "@/lib/services/cms-membership.service";
import { AwardeeDirectoryList } from "@/components/awardee/AwardeeDirectoryList";
import { ADMIN_BADGE, BTN_CLEAN_SECONDARY, SURFACE, SURFACE_MUTED } from "../../../ui";
import { PeriodScopeContext, getCmsPeriodContext } from "../../PeriodScopeContext";

export const metadata = { title: "Pratinjau Awardee" };

/**
 * Pratinjau direktori Awardee (T07 / #121).
 *
 * Komposisi datang dari API, bukan dirakit di klien:
 *
 * - presentasi memakai `AwardeeDirectoryList` yang SAMA dengan halaman publik,
 *   jadi bentuk pratinjau tidak mungkin berbeda dari hasil akhirnya;
 * - isinya adalah baris yang sudah memenuhi syarat publik DITAMBAH usulan yang
 *   di-overlay berdasarkan ID Membership, sehingga operator melihat hasil
 *   akhir yang sesungguhnya, bukan tabel input mentah;
 * - usulan yang belum akan tampil dipisahkan ke daftar tersendiri dan
 *   dijelaskan alasannya, bukan dicampur ke direktori seolah sudah terbit.
 *
 * Halaman ini privat: berada di bawah `/admin` (noindex dari layout), meminta
 * sesi lewat `getCmsPageSession`, dan TIDAK PERNAH menulis atau menerbitkan
 * apa pun. Endpoint publik `/awardee` tidak dilonggarkan sedikit pun.
 */
export default async function AdminAwardeePreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ periodId?: string; changeId?: string }>;
}) {
  const session = await getCmsPageSession();
  if (session.role !== "SEKRETARIS_UMUM" && session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  const context = await getCmsPeriodContext();
  const { periodId, changeId } = await searchParams;
  const selectedPeriodId = periodId || context?.period?.id || "";
  const historical = Boolean(
    context?.period?.id && selectedPeriodId !== context.period.id,
  );

  if (!selectedPeriodId)
    return (
      <div className="space-y-6">
        <BackLink />
        <p
          role="alert"
          className={`${SURFACE} px-4 py-3 text-sm leading-relaxed text-red-700`}
        >
          Periode belum dipilih, jadi pratinjau tidak dapat disusun. Pilih
          periode lebih dulu di halaman Data Awardee.
        </p>
      </div>
    );

  const query = new URLSearchParams({ periodId: selectedPeriodId });
  if (changeId) query.set("changeId", changeId);

  const [preview, options] = await Promise.all([
    cmsApiGet<CmsAwardeeDirectoryPreview>(
      `/v1/memberships/cms/directory-preview?${query.toString()}`,
    ),
    cmsApiGet<CmsAwardeeOptions>("/v1/memberships/cms/options"),
  ]);

  const periodLabel =
    preview?.scope.periodLabel ??
    options?.periods?.find((item) => item.id === selectedPeriodId)?.label ??
    "periode ini";
  const commissariatName =
    preview?.scope.commissariatName ??
    options?.commissariat?.name ??
    "komisariat Anda";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <BackLink />
          <h1 className="mt-3 font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Pratinjau direktori Awardee
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Susunan direktori {commissariatName} periode {periodLabel} bila
            usulan yang ditampilkan diterbitkan. Bentuknya memakai komponen yang
            sama dengan halaman publik Awardee.
          </p>
        </div>
        <p className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}>
          <Eye className="mr-1 h-3.5 w-3.5" aria-hidden />
          Pratinjau — belum diterbitkan
        </p>
      </div>

      <PeriodScopeContext context={context} historical={historical} />

      {preview === null ? (
        /* Gagal memuat ≠ direktori kosong. */
        <div className={`${SURFACE} px-6 py-10 text-center`} role="alert">
          <p className="text-sm font-semibold text-slate-900">
            Gagal memuat pratinjau
          </p>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">
            Permintaan ke API tidak berhasil, jadi susunan ini tidak dapat
            dipastikan kosong.
          </p>
          <Link
            href={`/admin/awardee/pratinjau?${query.toString()}`}
            className={`${BTN_CLEAN_SECONDARY} mt-4`}
          >
            Coba lagi
          </Link>
        </div>
      ) : (
        <>
          <section className={`${SURFACE} p-4`}>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Tampil di direktori publik
                </dt>
                <dd className="mt-0.5 text-slate-800">
                  {preview.counts.livePublished} baris live
                  {preview.counts.proposedIncluded > 0
                    ? ` + ${preview.counts.proposedIncluded} usulan`
                    : ""}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Belum akan tampil
                </dt>
                <dd className="mt-0.5 text-slate-800">
                  {preview.counts.pending} usulan
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Pemilihan usulan
                </dt>
                <dd className="mt-0.5 text-slate-800">
                  {preview.selection.policy === "EXPLICIT_CHANGE_IDS"
                    ? "Hanya usulan yang dipilih"
                    : "Semua usulan aktif periode ini"}
                </dd>
              </div>
            </dl>

            {preview.selection.warnings.length > 0 ? (
              <ul className={`${SURFACE_MUTED} mt-4 space-y-1 p-3`}>
                {preview.selection.warnings.map((warning) => (
                  <li
                    key={warning}
                    className="flex items-start gap-2 text-xs leading-relaxed text-amber-800"
                  >
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    {warning}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {preview.rows.length === 0 ? (
            <div className={`${SURFACE} px-6 py-10 text-center`}>
              <p className="text-sm font-semibold text-slate-900">
                Belum ada Awardee yang akan tampil
              </p>
              <p className="mt-1 text-sm leading-relaxed text-slate-500">
                Tidak ada baris terbit maupun usulan yang memenuhi syarat publik
                pada periode ini. Angka ini adalah hasil komposisi, bukan
                kegagalan memuat.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-[6px] border border-genbi-line bg-white shadow-[0_1px_2px_rgba(16,42,92,0.04)]">
              <AwardeeDirectoryList
                rows={preview.rows.map((row) => ({
                  id: row.id,
                  name: row.name,
                  commissariatName,
                  studyProgram: row.studyProgram,
                }))}
              />
            </div>
          )}

          {preview.pendingRows.length > 0 ? (
            <section className={`${SURFACE} p-4`}>
              <h2 className="text-sm font-semibold text-slate-900">
                Belum diterbitkan ({preview.pendingRows.length})
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Baris ini bukan bagian dari direktori publik sampai usulannya
                disetujui.
              </p>
              <ul className="mt-3 divide-y divide-genbi-line">
                {preview.pendingRows.map((row) => (
                  <li
                    key={`${row.id}-${row.name}`}
                    className="flex flex-wrap items-baseline justify-between gap-2 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">
                        {row.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {row.position} · {row.divisionName} · {row.studyProgram}
                      </p>
                    </div>
                    <span className={`${ADMIN_BADGE} border-slate-200 bg-slate-100 text-slate-600`}>
                      Belum terbit
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <p className={`${SURFACE_MUTED} p-3 text-xs leading-relaxed text-slate-500`}>
            Halaman ini hanya membaca. Tidak ada usulan yang diajukan atau
            diterbitkan dari sini, dan penutupan pratinjau tidak mengubah data
            apa pun.
          </p>
        </>
      )}
    </div>
  );
}

const BackLink = () => (
  <Link
    href="/admin/awardee"
    className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors hover:text-genbi-blue"
  >
    <ArrowLeft className="h-4 w-4" aria-hidden />
    Kembali ke Data Awardee
  </Link>
);
