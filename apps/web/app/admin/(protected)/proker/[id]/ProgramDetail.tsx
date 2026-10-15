import {
  ClipboardList,
  FileText,
  Image as ImageIcon,
  ListChecks,
  Target,
  Trophy,
} from "lucide-react";
import { ProgramGallery } from "@/components/program/ProgramGallery";
import { ProgramRichText } from "@/components/program/ProgramRichText";
import { programMediaSrc } from "@/lib/utils";
import {
  cmsProgramFormatLabel,
  type CmsProgramItem,
} from "@/lib/services/cms-program.service";
import type { GalleryImage } from "@/types/news-gallery.types";
import { ADMIN_BADGE, SURFACE, SURFACE_MUTED } from "../../../ui";
import {
  EMPTY_VALUE,
  PROGRAM_EXECUTION_LABEL,
  programExecutionClass,
} from "../status";

/**
 * Detail baca Program Kerja untuk area admin (kelengkapan setara detail publik,
 * tanpa hero/navbar publik).
 *
 * Aturan tampilan:
 * - Informasi kosong ditandai jujur ("Belum diisi"), bukan dikarang atau
 *   digantikan periode lain.
 * - Galeri memakai komponen yang sama dengan halaman publik; dokumentasi yang
 *   belum ada tidak menampilkan slot kosong.
 * - Deskripsi dan teks panjang dirapikan dari baris kaku hasil tempelan.
 * - KPI/Dampak/Evaluasi memakai `ProgramRichText`, renderer yang SAMA dengan
 *   halaman publik dan pratinjau: markup teks kaya tampil konsisten, sedangkan
 *   teks polos warisan tetap lewat jalur lamanya (penomoran manual + paragraf).
 * - Metadata admin (komisariat, divisi, periode, jadwal, format, terakhir
 *   diperbarui) tetap terpisah dari status review.
 */

const unwrapSoftLineBreaks = (value: string | null | undefined): string => {
  const text = (value ?? "").trim();
  if (text.length === 0) return "";
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim())
    .join("\n\n");
};

const MetaRow = ({ label, value }: { label: string; value: string | null }) => (
  <div>
    <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
      {label}
    </dt>
    <dd className="mt-0.5 text-sm font-medium text-slate-900">
      {value && value.trim().length > 0 ? value : EMPTY_VALUE}
    </dd>
  </div>
);

export function ProgramDetail({
  program,
  scheduleLabel,
}: {
  program: CmsProgramItem;
  scheduleLabel: string | null;
}) {
  /**
   * Galeri detail CMS memakai `documentation` dari server (T10 / #124) supaya
   * urutannya sama dengan yang dilihat publik dan cover ikut sebagai anggota.
   * `gallery` lama tetap menjadi cadangan bila server belum mengiriminya.
   */
  const gallery: GalleryImage[] =
    (program.documentation?.length ?? 0) > 0
      ? (program.documentation ?? []).map((item, index) => ({
          src: programMediaSrc(item.src),
          alt:
            item.alt?.trim() ||
            `Dokumentasi ${program.namaProker}, foto ${index + 1} dari ${program.documentation?.length ?? 0}`,
        }))
      : (program.gallery ?? []).map((src, index, all) => ({
          src: programMediaSrc(src),
          alt: `Dokumentasi ${program.namaProker}, foto ${index + 1} dari ${all.length}`,
        }));

  const coverImage = gallery.find(
    (_image, index) => program.documentation?.[index]?.isCover === true,
  );

  const objectives = program.objectives ?? [];
  const detailSections = [
    { key: "kpi", label: "KPI / Target", icon: Target, content: program.kpiTukTarget },
    { key: "dampak", label: "Dampak", icon: Trophy, content: program.dampak },
    { key: "evaluasi", label: "Evaluasi", icon: ClipboardList, content: program.evaluasi },
  ];

  return (
    <div className="min-w-0 space-y-6">
      <section className={`${SURFACE} p-5 md:p-6`}>
        <h2 className="text-sm font-semibold text-slate-900">
          Informasi kegiatan
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-500">
          Kelengkapan mengikuti data yang tersimpan; bagian kosong ditandai jujur.
        </p>

        <dl className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <MetaRow
            label="Komisariat"
            value={program.commissariat?.name ?? null}
          />
          <MetaRow label="Divisi" value={program.divisi ?? null} />
          <MetaRow label="Periode" value={program.periodLabel ?? null} />
          <MetaRow label="Jadwal" value={scheduleLabel} />
          <MetaRow
            label="Format pelaksanaan"
            value={cmsProgramFormatLabel(program.formatPelaksanaan)}
          />
          <div>
            <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Status pelaksanaan
            </dt>
            <dd className="mt-1">
              <span
                className={`${ADMIN_BADGE} ${programExecutionClass(
                  program.executionStatus,
                )}`}
              >
                {PROGRAM_EXECUTION_LABEL[program.executionStatus] ??
                  program.executionStatus}
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section className={`${SURFACE} p-5 md:p-6`}>
        <h2 className="text-sm font-semibold text-slate-900">Deskripsi</h2>
        <p className="mt-3 max-w-[76ch] whitespace-pre-line text-sm leading-relaxed text-slate-700">
          {unwrapSoftLineBreaks(program.deskripsiProker) || "Belum diisi."}
        </p>
      </section>

      <section className={`${SURFACE} p-5 md:p-6`}>
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <ListChecks className="h-4 w-4 text-genbi-blue" aria-hidden />
          Tujuan
        </h2>
        {objectives.length === 0 ? (
          <p className="mt-3 text-sm italic text-slate-400">
            Belum diisi oleh pengaju.
          </p>
        ) : (
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
            {objectives.map((objective, index) => (
              <li key={`${index}-${objective}`}>{objective}</li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${SURFACE} p-5 md:p-6`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ImageIcon className="h-4 w-4 text-genbi-blue" aria-hidden />
            Galeri kegiatan
          </h2>
          {gallery.length > 0 && (
            <p className="text-xs font-semibold text-slate-500">
              {gallery.length} foto
            </p>
          )}
        </div>
        {/*
          Cover disebut eksplisit di sini karena ia adalah anggota galeri yang
          dipilih, dan itulah gambar yang dipakai kartu daftar publik. Tanpa
          penanda ini, operator tidak dapat memastikan pilihan covernya berlaku.
        */}
        {coverImage && (
          <p className="mt-3 flex flex-wrap items-center gap-2 rounded-[6px] border border-genbi-line bg-genbi-soft/60 px-3 py-2 text-xs text-slate-600">
            <span className={`${ADMIN_BADGE} border-genbi-blue bg-genbi-blue text-white`}>
              Cover
            </span>
            <span className="min-w-0 break-all">
              {program.documentation?.find((item) => item.isCover)?.filename ??
                "Gambar pilihan"}
            </span>
            <span className="text-slate-400">
              — gambar ini dipakai pada kartu daftar Program Kerja.
            </span>
          </p>
        )}
        {gallery.length > 0 ? (
          <ProgramGallery images={gallery} className="mt-4" />
        ) : (
          <div
            className={`${SURFACE_MUTED} mt-4 flex flex-col items-center justify-center border-dashed px-6 py-10 text-center`}
          >
            <ImageIcon className="h-7 w-7 text-slate-300" aria-hidden />
            <p className="mt-3 text-sm font-medium text-slate-500">
              Belum ada foto dokumentasi untuk program ini.
            </p>
          </div>
        )}
      </section>

      <section className={`${SURFACE} p-5 md:p-6`}>
        <h2 className="text-sm font-semibold text-slate-900">
          KPI, dampak, dan evaluasi
        </h2>
        <div className="mt-4 divide-y divide-genbi-line">
          {detailSections.map(({ key, label, icon: Icon, content }) => (
            <div key={key} className="py-4 first:pt-0 last:pb-0">
              <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-600">
                <Icon className="h-4 w-4 text-genbi-blue" aria-hidden />
                {label}
              </h3>
              <div className="mt-2">
                <ProgramRichText
                  content={content}
                  emptyText="Belum diisi oleh pengaju."
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={`${SURFACE} p-5 md:p-6`}>
        <h2 className="text-sm font-semibold text-slate-900">Catatan review</h2>
        <div className="mt-3 space-y-2 text-xs leading-relaxed text-slate-500">
          <p>
            Status publikasi dan pelaksanaan ditampilkan terpisah; keputusan
            publikasi tidak mengubah status pelaksanaan.
          </p>
          {program.publicationStatus === "REJECTED" &&
          program.rejectionReason ? (
            <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-800">
              Catatan penolakan: {program.rejectionReason}
            </p>
          ) : null}
          {program.publicationStatus === "REJECTED" &&
          !program.rejectionReason ? (
            <p className="rounded-[6px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-800">
              Program Kerja ditolak tanpa catatan tertulis.
            </p>
          ) : null}
          {program.rejectionReason &&
          program.publicationStatus !== "REJECTED" ? (
            <p className="rounded-[6px] border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-600">
              Catatan penolakan terakhir: {program.rejectionReason}
            </p>
          ) : null}
        </div>
      </section>

      <p className="flex items-center gap-1.5 text-xs text-slate-400">
        <FileText className="h-3.5 w-3.5" aria-hidden />
        Proposal/LPJ diunduh dari panel dokumen; berkas kosong ditandai Belum
        diunggah.
      </p>
    </div>
  );
}
