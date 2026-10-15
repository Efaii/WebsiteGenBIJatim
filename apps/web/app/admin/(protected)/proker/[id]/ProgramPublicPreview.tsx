import Link from "next/link";
import { Eye, Info } from "lucide-react";

import { ProgramPublicView } from "@/components/program/ProgramPublicView";
import { cmsProgramToViewModel } from "@/components/program/program-public-view-model";
import type { CmsProgramScheduleFields } from "@/components/program/program-public-view-model";
import type { CmsProgramItem } from "@/lib/services/cms-program.service";
import { CMS_REVISION_STATUS_LABEL } from "@/lib/services/cms-program.service";
import { ADMIN_BADGE, BTN_CLEAN_SECONDARY, SURFACE, SURFACE_MUTED } from "../../../ui";
import { PROGRAM_STATUS_LABEL, programStatusClass } from "../status";

/**
 * Pratinjau tampilan publik Program Kerja (T09 / issue #123).
 *
 * Dirender oleh rute khusus `proker/[id]/pratinjau`, sehingga:
 * - alamatnya terpisah dari halaman kelola dan bisa dibuka di tab lain tanpa
 *   kehilangan isi formulir yang sedang disunting;
 * - reviewer internal dapat menerima tautannya tanpa harus membuka formulir.
 *
 * Kenapa lewat jalur CMS: `/program/[id]` menyaring `PUBLISHED`. Program Kerja
 * `DRAFT`/`SUBMITTED`/`REJECTED` tidak punya proyeksi publik, jadi datanya
 * diambil dari `cmsApiGet("/v1/programs?scope=all")` dengan sesi CMS. Filter di
 * permukaan publik TIDAK dilonggarkan sedikit pun — draft hanya bisa dilihat
 * dari dalam panel ini.
 *
 * Penyajiannya memakai `ProgramPublicView` yang sama dengan `/program/[id]` dan
 * view model yang sama, jadi bentuk yang dilihat operator identik dengan hasil
 * terbit. Satu-satunya beda adalah mode `preview`: field kosong ditampilkan
 * `Belum diisi` supaya kelengkapan data terlihat jujur, bukan dikarang.
 *
 * BANNER PRATINJAU HIDUP DI LUAR `ProgramPublicView`. Itulah yang menjaga agar
 * metadata admin (status publikasi, catatan "tidak diindeks", tautan kelola)
 * tidak pernah masuk ke tata letak publik. Proposal/LPJ juga tidak ditampilkan
 * di sini karena artefaknya privat.
 *
 * T12 (#128) menambahkan mode USULAN: `proposalLabel` diisi oleh rute pratinjau
 * revisi. Komponen publiknya tetap sama, jadi yang dilihat pengaju pada pratinjau
 * usulan adalah persis presentasi yang akan tayang bila revisinya disetujui —
 * sementara bannernya menyatakan dengan tegas bahwa ini BELUM terbit.
 */
export function ProgramPublicPreview({
  program,
  backHref,
  backLabel,
  proposal,
}: {
  program: CmsProgramItem;
  backHref: string;
  backLabel: string;
  /**
   * Diisi HANYA oleh pratinjau revisi: status revisi yang sedang dipratinjau.
   * `null` berarti pratinjau ini menampilkan isi program apa adanya.
   */
  proposal?: {
    revisionId: string;
    publicationStatus: keyof typeof CMS_REVISION_STATUS_LABEL;
  } | null;
}) {
  const statusLabel =
    PROGRAM_STATUS_LABEL[program.publicationStatus] ?? program.publicationStatus;
  const isPublished = program.publicationStatus === "PUBLISHED";
  const isProposal = Boolean(proposal);

  return (
    <div className="space-y-5">
      {/*
        Banner pratinjau: memakai primitif admin (SURFACE_MUTED + ADMIN_BADGE)
        supaya jelas ini bukan permukaan publik, dan tidak mungkin tertukar
        dengan halaman `/program/[id]` yang sesungguhnya.
      */}
      <div className={`${SURFACE_MUTED} p-5 md:p-6`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}
              >
                <Eye className="mr-1 h-3.5 w-3.5" aria-hidden />
                {isProposal
                  ? "Pratinjau — usulan revisi, BELUM terbit"
                  : isPublished
                    ? "Pratinjau — sudah terbit"
                    : "Pratinjau — belum terbit, privat"}
              </span>
              {isProposal ? (
                <span className={`${ADMIN_BADGE} border-amber-200 bg-amber-50 text-amber-800`}>
                  {CMS_REVISION_STATUS_LABEL[proposal!.publicationStatus]}
                </span>
              ) : null}
              <span
                className={`${ADMIN_BADGE} ${programStatusClass(
                  program.publicationStatus,
                )}`}
              >
                {statusLabel}
              </span>
              <span
                className={`${ADMIN_BADGE} border-slate-200 bg-white text-slate-600`}
              >
                Tidak diindeks
              </span>
            </div>
            <h1 className="mt-3 break-words font-heading text-xl font-bold tracking-tight text-slate-900 md:text-2xl">
              {isProposal ? "Pratinjau usulan revisi" : "Pratinjau tampilan publik"}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
              Bentuk di bawah sama dengan halaman publik Program Kerja. Data ini
              diambil lewat jalur CMS ber-sesi, jadi Program Kerja yang belum
              terbit pun bisa ditinjau; bagian yang belum diisi ditandai
              “Belum diisi”.
            </p>
            <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-slate-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              {isProposal
                ? "Yang ditampilkan adalah USULAN, bukan versi terbit. Halaman publik masih menampilkan versi yang sekarang tayang sampai admin global menyetujui revisi ini."
                : isPublished
                  ? "Program Kerja ini sudah terbit dan tampil di halaman komisariat."
                  : "Program Kerja ini belum terbit. Halaman ini hanya dapat dibuka dengan sesi CMS dan tidak pernah tampil di permukaan publik."}
            </p>
          </div>

          <Link href={backHref} className={BTN_CLEAN_SECONDARY}>
            {backLabel}
          </Link>
        </div>

        <p className="mt-4 border-t border-genbi-line pt-3 text-xs leading-relaxed text-slate-500">
          Ditampilkan: band judul, status pelaksanaan, jadwal, divisi, format,
          deskripsi, tujuan, galeri, serta panel KPI/Dampak/Evaluasi.
          Proposal/LPJ tidak termasuk karena artefaknya privat. Untuk melihat
          perubahan yang belum disimpan, simpan draft lebih dulu dari halaman
          kelola.
        </p>

        {/*
          T11 (#126): catatan dokumen privat.
          Sengaja hidup di banner ADMIN, bukan di dalam `ProgramPublicView`,
          sehingga tidak ada tautan Proposal/LPJ — dan tidak ada tautan apa pun —
          yang masuk ke tata letak publik. Dokumen hanya dapat dibuka dari panel
          dokumen halaman kelola, lewat endpoint bersesi `private, no-store`.
        */}
        <p className="mt-3 flex items-start gap-1.5 border-t border-genbi-line pt-3 text-xs leading-relaxed text-slate-500">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            <span className="font-semibold text-slate-700">
              Proposal dan LPJ bersifat privat
            </span>{" "}
            dan tidak pernah ditampilkan di sini maupun di halaman publik. Dokumen
            hanya dapat diunggah, diganti, dan diunduh dari panel dokumen pada{" "}
            <Link
              href={backHref}
              className="font-semibold text-genbi-blue underline-offset-2 hover:underline"
            >
              halaman kelola
            </Link>
            , melalui sesi CMS yang berhak.
          </span>
        </p>
      </div>

      {/*
        Pembungkus pratinjau: latar putih, garis tipis, offset kecil dari
        banner. Komponen publik mengurus seluruh tata letaknya sendiri.
      */}
      <div className={`${SURFACE} overflow-hidden`}>
        <ProgramPublicView
          program={cmsProgramToViewModel(program as CmsProgramScheduleFields)}
          preview
          backTo={{ label: backLabel, href: backHref }}
        />
      </div>
    </div>
  );
}

export default ProgramPublicPreview;
