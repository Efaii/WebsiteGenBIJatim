import { Download } from "lucide-react";
import { AdminForbiddenPanel } from "../../AdminForbiddenPanel";
import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import {
  cmsAwardeeImportTemplateUrl,
  type CmsAwardeeOptions,
  type CmsImportGuide,
} from "@/lib/services/cms-membership.service";
import { BTN_CLEAN_SECONDARY, SURFACE, TABLE_HEAD, TABLE_ROW } from "../../../ui";
import { PeriodScopeContext, getCmsPeriodContext } from "../../PeriodScopeContext";
import { AwardeeImportManager } from "./AwardeeImportManager";

export const metadata = { title: "Impor Awardee" };

/**
 * Impor batch Awardee dari berkas Excel.
 *
 * Dipakai sekretaris umum untuk komisariatnya dan admin global untuk seluruh
 * scope. Alur: unduh template ber-scope, unggah berkas, tinjau pratinjau
 * (perubahan data DAN direktori publik), petakan Divisi yang belum dikenali,
 * simpan batch, lalu ajukan untuk disetujui admin global di halaman Persetujuan
 * Awardee.
 *
 * Panduan kolom TIDAK ditulis ulang di sini: ia dibaca dari endpoint
 * `/template/guide`, yaitu dokumen yang sama dengan yang dicetak ke dalam
 * berkas template. Dua salinan terpisah pasti menyimpang seiring waktu, dan
 * operator akan menulis berkas menurut layar lalu ditolak oleh server.
 */
export default async function AdminAwardeeImportPage() {
  const session = await getCmsPageSession();
  if (session.role !== "SEKRETARIS_UMUM" && session.role !== "ADMIN_GLOBAL")
    return <AdminForbiddenPanel session={session} />;

  const context = await getCmsPeriodContext();
  const [options, guide] = await Promise.all([
    cmsApiGet<CmsAwardeeOptions>("/v1/memberships/cms/options"),
    cmsApiGet<CmsImportGuide>("/v1/membership-imports/template/guide"),
  ]);

  const scope =
    options?.commissariat?.id && options?.period?.id
      ? {
          commissariatId: options.commissariat.id,
          periodId: options.period.id,
        }
      : null;
  const templateColumns = guide?.exampleHeaders ?? [
    "Komisariat",
    "Nama Lengkap",
    "Jabatan",
    "Divisi",
    "Prodi",
  ];
  const exampleRows = guide?.exampleRows ?? [];
  const divisionList = guide?.divisions ?? [];
  const approvedAliases = guide?.approvedAliases ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          Impor Awardee
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
          Baris yang lolos pratinjau tersimpan sebagai usulan, lalu diajukan
          untuk disetujui admin global. Data Awardee yang sudah terbit tidak
          berubah sampai batch disetujui.
        </p>
      </div>

      <section className={`${SURFACE} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">
              Berkas Excel yang diterima
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-500">
              Satu sheet bernama &quot;{guide?.dataSheet ?? "Data"}&quot; dengan
              kolom persis seperti contoh berikut. Berkas template yang diunduh
              sudah memuat daftar Divisi resmi periode Anda beserta lembar
              petunjuk; kolom tambahan seperti &quot;No.&quot; atau
              &quot;Periode&quot; akan ditolak.
            </p>
          </div>
          <a
            href={cmsAwardeeImportTemplateUrl(scope)}
            download
            className={BTN_CLEAN_SECONDARY}
          >
            <Download className="h-4 w-4" aria-hidden />
            Unduh template
          </a>
        </div>

        <div className="mt-4 overflow-x-auto rounded-[8px] border border-genbi-line">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className={`${TABLE_HEAD} text-[11px]`}>
              <tr>
                {templateColumns.map((column) => (
                  <th
                    key={column}
                    className="whitespace-nowrap px-4 py-2.5 font-semibold"
                  >
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-genbi-line">
              {exampleRows.map((row) => (
                <tr key={row.join("|")} className={TABLE_ROW}>
                  {row.map((cell, index) => (
                    <td
                      key={`${row[1]}-${index}`}
                      className="px-4 py-2.5 text-slate-600"
                    >
                      {cell || (
                        /* Kolom Divisi kosong memang sah. */
                        <span className="text-slate-400">(boleh kosong)</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {guide?.scope ? (
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            Template ini disiapkan untuk {guide.scope.commissariatName} periode{" "}
            {guide.scope.periodLabel}. Nilai kolom Komisariat wajib memakai nama
            tersebut.
          </p>
        ) : (
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            Pilih Komisariat dan Periode di halaman ini untuk mengunduh template
            yang sudah memuat daftar Divisi resminya.
          </p>
        )}

        {divisionList.length > 0 ? (
          <div className="mt-4 rounded-[8px] border border-genbi-line bg-genbi-soft px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Divisi resmi periode ini
            </p>
            <p className="mt-1 text-sm leading-relaxed text-slate-700">
              {divisionList.join(" · ")}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Nama di luar daftar ini tetap diterima, tetapi harus dipetakan
              secara eksplisit setelah berkas diunggah. Tidak ada pemetaan
              otomatis dan tidak ada Divisi baru yang dibuat.
            </p>
          </div>
        ) : null}

        {approvedAliases.length > 0 ? (
          <div className="mt-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Pemetaan yang sudah disetujui admin
            </p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600">
              {approvedAliases.map((alias) => (
                <li key={alias.rawValue}>
                  <span className="font-medium text-slate-800">
                    {alias.rawValue}
                  </span>{" "}
                  → {alias.divisionName}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <p className="mt-3 text-xs leading-relaxed text-slate-400">
          Nilai di atas hanya contoh. Template berisi baris header +{" "}
          {guide?.emptyRows ?? 50} baris kosong.
        </p>
      </section>

      {session.role !== "ADMIN_GLOBAL" && <PeriodScopeContext context={context} />}
      {options === null ? <p role="alert">Opsi impor gagal dimuat. Muat ulang halaman sebelum mengimpor.</p> : (session.role === "ADMIN_GLOBAL" || context?.period?.lifecycleStatus === "OPEN") && <AwardeeImportManager
        role={session.role}
        options={
          options ?? {
            period: null,
            commissariat: null,
            divisions: [],
            periods: [],
            commissariats: [],
          }
        }
      />}
    </div>
  );
}
