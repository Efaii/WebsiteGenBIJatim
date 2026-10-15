import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { cmsApiGet } from "@/lib/cms-api";
import { getCmsPageSession } from "@/lib/cms-guard";
import {
  cmsRevisionProposalToItem,
  type CmsProgramItem,
  type CmsProgramRevisionProposal,
  type CmsProgramRevisionState,
  type CmsProgramRevisionStatus,
} from "@/lib/services/cms-program.service";
import { BTN_CLEAN_SECONDARY, SURFACE } from "../../../../ui";
import { ProgramPublicPreview } from "../ProgramPublicPreview";

export const metadata = {
  title: "Pratinjau Program Kerja",
  /*
   * Pratinjau adalah halaman privat berisi draft. Ia tidak boleh masuk indeks
   * mesin pencari; `robots.ts` juga sudah menutup seluruh `/admin`.
   */
  robots: { index: false, follow: false },
};

/**
 * Rute pratinjau Program Kerja (T09 / issue #123, diperluas T12 / #128).
 *
 * Halaman ini SENGAJA terpisah dari halaman kelola, bukan sekadar mode query
 * (`?pratinjau=1`). Alasannya operasional: operator dapat membuka pratinjau di
 * tab lain atau membagikan tautannya ke reviewer internal tanpa meninggalkan
 * formulir yang sedang disunting — dan tanpa kehilangan isi formulir itu.
 *
 * Isi presentasinya memakai `ProgramPublicPreview`, komponen yang sama dengan
 * pratinjau di halaman kelola; jadi tidak ada dua bentuk pratinjau.
 *
 * Data diambil lewat jalur CMS ber-sesi. Endpoint publik
 * `/api/commissariats/proker/:id` TIDAK dilonggarkan, sehingga draft tetap
 * tidak punya proyeksi publik dan pratinjau tidak dapat diakses tanpa sesi
 * (dijaga oleh layout `(protected)` dan `getCmsPageSession`).
 *
 * T12 (#128): `?revisi=<id>` mempratinjau VERSI USULAN. Galeri, cover, dan teks
 * yang ditampilkan berasal dari cakupan revisi yang sama dengan yang akan
 * dipromosikan, sehingga pratinjau tidak dapat menampilkan komposisi yang
 * berbeda dari hasil penerbitan. Bacaannya memakai GET `revision-state`, jadi
 * membuka pratinjau TIDAK PERNAH menyimpan, mengajukan, atau menerbitkan apa pun.
 */
export default async function AdminProgramPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ revisi?: string }>;
}) {
  await getCmsPageSession();

  const { id } = await params;
  const { revisi } = await searchParams;
  /*
   * Daftar CMS memuat `APPROVED`/`PUBLISHED` lintas Komisariat DITAMBAH draft
   * milik akun ini pada scope penugasannya, jadi draft sendiri tetap dapat
   * ditinjau tanpa memperlebar visibilitas draft lintas scope.
   */
  const programs = await cmsApiGet<CmsProgramItem[]>("/v1/programs?scope=all");

  if (programs === null) {
    return (
      <div className="space-y-6">
        <Link
          href={`/admin/proker/${id}`}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition-colors hover:text-genbi-blue"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Kembali ke halaman kelola
        </Link>
        <div className={`${SURFACE} px-6 py-14 text-center`}>
          <p className="text-sm font-semibold text-slate-900">
            Gagal memuat data pratinjau
          </p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            Permintaan ke API tidak berhasil, jadi pratinjau ini tidak dapat
            dipastikan kosong. Periksa koneksi ke API lalu muat ulang.
          </p>
          <Link
            href={`/admin/proker/${id}/pratinjau`}
            className={`${BTN_CLEAN_SECONDARY} mt-5`}
          >
            Muat ulang
          </Link>
        </div>
      </div>
    );
  }

  const program = programs.find((candidate) => candidate.id === id);
  /*
   * Program Kerja di luar jangkauan akun ini memang tidak ada di daftar, dan
   * jawabannya 404 — sama seperti record yang benar-benar tidak ada. Ini
   * mencegah pratinjau menjadi jalan menebak keberadaan draft scope lain.
   */
  if (!program) notFound();

  /*
   * Mode usulan. Revisi yang diminta harus benar-benar milik program ini dan
   * masih berjalan; permintaan yang menunjuk revisi lain (atau revisi yang
   * sudah selesai) TIDAK ditampilkan sebagai usulan, karena menampilkan versi
   * yang sudah terbit sebagai "usulan" akan menyesatkan reviewer.
   */
  if (revisi) {
    /*
     * Dibaca lewat `cmsApiGet`, BUKAN `getCmsProgramRevisionState`.
     *
     * Fungsi itu memakai klien axios telanjang dengan `withCredentials`, yang
     * hanya berarti di peramban. Di server component tidak ada cookie yang
     * diteruskan, jadi permintaannya anonim, API menjawab 401, dan `.catch`
     * mengubahnya menjadi 404 — tautan "Pratinjau bentuk publik usulan" di panel
     * revisi karena itu SELALU mendarat di halaman 404. `cmsApiGet` meneruskan
     * cookie `genbi_cms_session` milik peramban, sama seperti pembacaan daftar
     * program di atas; itulah satu-satunya perbedaan yang diperlukan.
     */
    const state = await cmsApiGet<CmsProgramRevisionState>(
      `/v1/programs/${program.id}/revision-state`,
    );
    const row = state?.active.find((candidate) => candidate.id === revisi) ?? null;
    const proposal = row?.proposal as CmsProgramRevisionProposal | undefined;
    if (!row || !proposal) notFound();
    return (
      <ProgramPublicPreview
        program={cmsRevisionProposalToItem(program, proposal)}
        backHref={`/admin/proker/${program.id}`}
        backLabel="Kembali ke halaman kelola"
        proposal={{
          revisionId: row.id,
          publicationStatus: row.publicationStatus as CmsProgramRevisionStatus,
        }}
      />
    );
  }

  return (
    <ProgramPublicPreview
      program={program}
      backHref={`/admin/proker/${program.id}`}
      backLabel="Kembali ke halaman kelola"
    />
  );
}
