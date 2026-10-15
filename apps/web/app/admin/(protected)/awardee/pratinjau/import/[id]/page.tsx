import Link from "next/link";
import { ArrowLeft, Eye, Info } from "lucide-react";
import { AdminForbiddenPanel } from "../../../../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import type { CmsImportDirectoryPreview } from "@/lib/services/cms-membership.service";
import { AwardeeDirectoryList } from "@/components/awardee/AwardeeDirectoryList";
import {
  ADMIN_BADGE,
  BTN_CLEAN_SECONDARY,
  SURFACE,
  SURFACE_MUTED,
} from "../../../../../ui";

export const metadata = { title: "Pratinjau direktori batch impor" };

/**
 * Pratinjau DIREKTORI PUBLIK untuk satu batch impor (T08 / #122).
 *
 * Sekretaris umum harus meninjau DUA hal sebelum menyimpan batch: perubahan
 * datanya, dan bagaimana direktori publik akan terlihat. Yang kedua tidak dapat
 * disimpulkan dari tabel input mentah — karena itu halaman ini memakai
 * KOMPOSISI YANG SAMA dengan halaman publik (lewat `readMembershipDirectoryPreview`
 * milik T07), sehingga bentuk pratinjaunya tidak mungkin berbeda dari hasil
 * akhirnya.
 *
 * Halaman ini privat: berada di bawah `/admin` (noindex dari layout), meminta
 * sesi lewat `getCmsPageSession`, dan TIDAK PERNAH menulis atau menerbitkan apa
 * pun. Endpoint publik `/awardee` tidak dilonggarkan sedikit pun.
 */
export default async function AdminImportDirectoryPreviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getCmsPageSession();
  if (session.role !== "SEKRETARIS_UMUM" && session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  const { id } = await params;
  const preview = await cmsApiGet<CmsImportDirectoryPreview>(
    `/v1/membership-imports/${id}/directory-preview`,
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link
            href="/admin/awardee/impor"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 transition-colors hover:text-genbi-blue"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Kembali ke Impor Awardee
          </Link>
          <h1 className="mt-3 font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
            Pratinjau direktori publik
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
            Susunan direktori Awardee bila batch impor ini disetujui. Bentuknya
            memakai komponen yang sama dengan halaman publik.
          </p>
        </div>
        <p
          className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}
        >
          <Eye className="mr-1 h-3.5 w-3.5" aria-hidden />
          Pratinjau — belum diterbitkan
        </p>
      </div>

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
            href={`/admin/awardee/pratinjau/import/${id}`}
            className={`${BTN_CLEAN_SECONDARY} mt-4`}
          >
            Coba lagi
          </Link>
        </div>
      ) : (
        <>
          <section className={`${SURFACE} p-4 md:p-5`}>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Sumber berkas
                </dt>
                <dd className="mt-0.5 text-sm text-slate-800">
                  {preview.batch.sourceFilename}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Scope
                </dt>
                <dd className="mt-0.5 text-sm text-slate-800">
                  {preview.scope.commissariatName ?? "Komisariat"} —{" "}
                  {preview.scope.periodLabel ?? "Periode"}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Status batch
                </dt>
                <dd className="mt-0.5 text-sm text-slate-800">
                  {preview.batch.status}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Usulan dihitung
                </dt>
                <dd className="mt-0.5 text-sm text-slate-800">
                  {preview.batch.proposedChangeCount} usulan
                </dd>
              </div>
            </dl>

            {/*
              * Batch tanpa usulan tidak mengubah direktori sama sekali. Itu
              * dinyatakan terang-terangan, bukan dibiarkan tampak seperti
              * "tidak ada perubahan karena kesalahan".
              */}
            {!preview.batch.changesPublicDirectory ? (
              <p className="mt-4 flex items-start gap-2 rounded-[6px] border border-genbi-line bg-genbi-soft px-3.5 py-2.5 text-xs leading-relaxed text-slate-600">
                <Info
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-genbi-blue"
                  aria-hidden
                />
                <span>
                  Batch ini belum memiliki usulan perubahan, jadi direktori
                  publik tidak berubah bila disetujui. Baris baru dari batch
                  akan terbit setelah batch disetujui.
                </span>
              </p>
            ) : null}

            {preview.batch.mappings.length > 0 ? (
              <div className="mt-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Pemetaan Divisi yang dipakai
                </p>
                <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
                  {preview.batch.mappings.map((mapping) => (
                    <li key={mapping.rawValue}>
                      <span className="font-medium text-slate-800">
                        {mapping.rawValue}
                      </span>{" "}
                      → {mapping.divisionName}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {preview.selection.warnings.length > 0 ? (
            <div className="rounded-[8px] border border-amber-200 bg-amber-50 px-4 py-3">
              <ul className="space-y-1 text-xs leading-relaxed text-amber-800">
                {preview.selection.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <section className="overflow-hidden rounded-[10px] border border-genbi-line bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-genbi-line px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                Direktori publik
              </h2>
              <p className="text-xs text-slate-500">
                {preview.counts.livePublished} sudah terbit ·{" "}
                {preview.counts.proposedIncluded} usulan dihitung
              </p>
            </div>
            {preview.rows.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-500">
                Belum ada Awardee yang memenuhi syarat publik pada periode ini.
              </p>
            ) : (
              <AwardeeDirectoryList
                rows={preview.rows.map((row) => ({
                  id: row.id,
                  name: row.name,
                  commissariatName: preview.scope.commissariatName ?? "-",
                  studyProgram: row.studyProgram,
                }))}
              />
            )}
          </section>

          {preview.pendingRows.length > 0 ? (
            <section className={`${SURFACE_MUTED} p-4 md:p-5`}>
              <h2 className="text-sm font-semibold text-slate-900">
                Belum akan tampil ({preview.pendingRows.length})
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Baris ini terlihat operator tetapi belum akan muncul di direktori
                publik. Alasannya dinyatakan per baris, bukan disembunyikan.
              </p>
              <ul className="mt-3 divide-y divide-genbi-line/60">
                {preview.pendingRows.map((row) => (
                  <li key={row.id} className="py-2.5">
                    <p className="text-sm font-medium text-slate-800">
                      {row.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {row.studyProgram} · {row.divisionName} — {row.reason}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
