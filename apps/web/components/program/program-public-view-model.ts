import type { ProkerData } from "@repo/types";

import {
  cmsProgramFormatLabel,
  cmsProgramScheduleLabel,
  type CmsProgramItem,
  type CmsProgramMediaDocumentation,
} from "@/lib/services/cms-program.service";
import { programDateLabel, programGalleryItems } from "@/lib/program-presentation.mjs";
import { normalizeAssetUrl, programMediaSrc } from "@/lib/utils";
import { divisionLabel } from "@/app/commissariat/[slug]/display";

/**
 * View model presentasi publik Program Kerja.
 *
 * Dua sumber data memakai halaman publik yang SAMA:
 * - `/program/[id]` membaca proyeksi API publik (`ProkerData`).
 * - pratinjau admin membaca kontrak CMS (`CmsProgramItem`) lewat sesi, sehingga
 *   Program Kerja `DRAFT`/`SUBMITTED`/`REJECTED` pun bisa ditinjau.
 *
 * Karena bentuk keduanya berbeda, keduanya dipetakan ke satu view model di sini
 * dan hanya ada SATU komponen penyajian (`ProgramPublicView`). Presentasi jadi
 * tidak mungkin berbeda antara pratinjau dan hasil terbit.
 *
 * Aturan kejujuran data:
 * - Field kosong tetap `null`/array kosong; TIDAK diisi karangan. Komponen yang
 *   memutuskan menampilkan `MISSING_VALUE` (mode pratinjau) atau menyembunyikan
 *   bagiannya (mode publik).
 * - Jadwal disamakan dengan ADR 0009 SEKALIGUS dengan proyeksi API publik.
 *   Untuk proyeksi publik, `programDateLabel` (`dateLabel || date`) sudah
 *   memuat hasil keputusan API, jadi sumber itu yang dipakai. Untuk kontrak
 *   CMS, `cmsProgramScheduleLabel` memakai urutan yang sama: label teks, lalu
 *   rentang, lalu tanggal kalender, lalu label Periode.
 */

/**
 * `tanggalProker` kini sudah menjadi bagian resmi `CmsProgramItem`, jadi alias
 * ini dipertahankan hanya demi kompatibilitas pemanggil lama dan tetap setara
 * dengan tipe dasarnya.
 */
export type CmsProgramScheduleFields = CmsProgramItem;

/** Penanda jujur untuk field yang belum diisi (dipakai mode pratinjau). */
export const MISSING_VALUE = "Belum diisi";

export type ProgramExecutionTone = "done" | "ongoing" | "upcoming" | "cancelled";

export type ProgramDetailSectionKey = "kpi" | "dampak" | "evaluasi";

export type ProgramDetailSection = {
  key: ProgramDetailSectionKey;
  content: string | null;
};

export type ProgramGalleryImage = { src: string; alt: string };

export type ProgramPublicViewModel = {
  title: string;
  executionLabel: string;
  executionTone: ProgramExecutionTone;
  schedule: string | null;
  format: string | null;
  division: string | null;
  description: string | null;
  objectives: string[];
  gallery: ProgramGalleryImage[];
  detailSections: ProgramDetailSection[];
  /** Tautan berkas; API publik maupun kontrak CMS tidak memproyeksikannya. */
  proposalUrl: string | null;
  driveUrl: string | null;
};

const toNullableText = (value: string | null | undefined): string | null => {
  const text = (value ?? "").trim();
  return text.length > 0 ? text : null;
};

const toTextList = (value: string[] | null | undefined): string[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === "string" && item.trim().length > 0,
      )
    : [];

/**
 * Alt tiap foto diberi nomor urut supaya pembaca layar tahu posisinya di
 * galeri.
 *
 * T10 (#124): urutan dan teks alternatif sekarang datang dari proyeksi server
 * (`documentation`), sehingga galeri DETAIL berisi cover ditambah gambar lain
 * sesuai urutan yang dipilih operator — bukan urutan penyimpanan. `gallery`
 * lama tetap dipakai sebagai cadangan untuk pemanggil yang belum mengirim
 * dokumentasi (mis. fixture/mock), supaya tidak ada kartu yang kosong.
 */
const buildGallery = (
  title: string,
  items: string[] | null | undefined,
  documentation?: CmsProgramMediaDocumentation[] | null,
): ProgramGalleryImage[] => {
  if (Array.isArray(documentation) && documentation.length > 0) {
    const total = documentation.length;
    return documentation.map((item, index) => ({
      /*
       * Galeri kelolaan CMS ditulis API (`/uploads/program/...`), jadi pathnya
       * harus dijadikan absolut untuk `next/image`; foto warisan tetap relatif
       * karena dilayani web. `programMediaSrc` menangani keduanya.
       */
      src: programMediaSrc(item.src),
      /*
       * Teks alternatif operator dipakai apa adanya; hanya bila kosong kami
       * menyusun keterangan bernomor supaya pembaca layar tetap mendapat
       * konteks posisi.
       */
      alt: item.alt?.trim() || `Dokumentasi ${title}, foto ${index + 1} dari ${total}`,
    }));
  }
  return programGalleryItems({ gallery: items ?? undefined }).map(
    (src, index, all) => ({
      src: normalizeAssetUrl(src),
      alt: `Dokumentasi ${title}, foto ${index + 1} dari ${all.length}`,
    }),
  );
};

/**
 * Status pelaksanaan dari proyeksi publik (teks bebas dari DB rekonsiliasi).
 * Pemetaannya sama persis dengan chip yang sudah tayang di `/program/[id]`.
 */
const executionFromLegacyStatus = (
  status: string,
): { label: string; tone: ProgramExecutionTone } => {
  const value = status.trim().toLowerCase();
  if (value === "done" || value === "completed")
    return { label: "Terlaksana", tone: "done" };
  if (["on progress", "on-going", "on going", "ongoing"].includes(value))
    return { label: "Sedang Berjalan", tone: "ongoing" };
  if (value.includes("cancel")) return { label: "Dibatalkan", tone: "cancelled" };
  return { label: "Akan Datang", tone: "upcoming" };
};

/** Status pelaksanaan dari enum CMS (`ExecutionStatus`). */
const executionFromCmsStatus = (
  status: string,
): { label: string; tone: ProgramExecutionTone } => {
  switch (status) {
    case "COMPLETED":
      return { label: "Terlaksana", tone: "done" };
    case "ONGOING":
      return { label: "Sedang Berjalan", tone: "ongoing" };
    case "CANCELLED":
      return { label: "Dibatalkan", tone: "cancelled" };
    default:
      return { label: "Akan Datang", tone: "upcoming" };
  }
};

/**
 * Status pelaksanaan yang dipakai untuk pratinjau.
 *
 * Chip publik dibentuk dari kolom legacy `status` ("Completed", "On-going",
 * dst.), sedangkan kontrak CMS tidak mengirim kolom itu — yang ada hanya
 * `executionStatus`. Karena `status` legacy di DB selalu serempak dengan
 * `executionStatus` (158/158 baris cocok: 139 COMPLETED, 12 CANCELLED yang
 * semuanya ARCHIVED, dan sisanya), kedua sumber menghasilkan chip yang sama.
 * Bila suatu saat keduanya berbeda, `status` legacy menang supaya pratinjau
 * tidak pernah menjanjikan bentuk yang berbeda dari hasil terbit.
 */
const executionForPreview = (
  program: CmsProgramScheduleFields,
): { label: string; tone: ProgramExecutionTone } => {
  const legacyStatus = (program.status ?? "").trim();
  return legacyStatus.length > 0
    ? executionFromLegacyStatus(legacyStatus)
    : executionFromCmsStatus(String(program.executionStatus));
};

/**
 * Jadwal publik dari kontrak CMS.
 *
 * `cmsProgramScheduleLabel` memakai urutan yang sama dengan proyeksi API publik
 * (label teks → rentang → tanggal kalender → label Periode), sehingga satu
 * logika jadwal dipakai bersama dan tidak ada dua hasil yang bisa menyimpang.
 */
const cmsScheduleLabel = (program: CmsProgramScheduleFields): string | null =>
  cmsProgramScheduleLabel(program);

const detailSectionsOf = (input: {
  kpi: string | null | undefined;
  dampak: string | null | undefined;
  evaluasi: string | null | undefined;
}): ProgramDetailSection[] => [
  { key: "kpi", content: toNullableText(input.kpi) },
  { key: "dampak", content: toNullableText(input.dampak) },
  { key: "evaluasi", content: toNullableText(input.evaluasi) },
];

/** Proyeksi publik (`/api/commissariats/proker/:id`) → view model. */
export const publicProgramToViewModel = (
  program: ProkerData,
): ProgramPublicViewModel => {
  const execution = executionFromLegacyStatus(String(program.status ?? ""));
  const title = program.title;

  return {
    title,
    executionLabel: execution.label,
    executionTone: execution.tone,
    schedule: toNullableText(programDateLabel(program)),
    format: toNullableText(cmsProgramFormatLabel(program.format)),
    division: toNullableText(divisionLabel(program.divisi)),
    description: toNullableText(program.description),
    objectives: toTextList(program.objectives),
    gallery: buildGallery(title, program.gallery, program.documentation),
    detailSections: detailSectionsOf({
      kpi: program.kpiTukTarget,
      dampak: program.dampak,
      evaluasi: program.evaluasi,
    }),
    proposalUrl: toNullableText(program.linkProposalPdf),
    driveUrl: toNullableText(program.dokumentasiDrive),
  };
};

/**
 * Kontrak CMS (`/v1/programs?scope=all`) → view model.
 *
 * Dipakai HANYA oleh pratinjau admin; Program Kerja belum terbit tetap bisa
 * dipetakan karena tidak ada filter status di sini. Tautan Proposal/LPJ tidak
 * ikut karena artefaknya privat (bukan bagian dari tampilan publik).
 *
 * Hasilnya harus SAMA dengan `publicProgramToViewModel` untuk Program Kerja
 * yang terbit — itulah yang menjaga janji "pratinjau = bentuk publik".
 */
export const cmsProgramToViewModel = (
  program: CmsProgramScheduleFields,
): ProgramPublicViewModel => {
  const execution = executionForPreview(program);
  const title = program.namaProker;

  return {
    title,
    executionLabel: execution.label,
    executionTone: execution.tone,
    schedule: cmsScheduleLabel(program),
    format: toNullableText(cmsProgramFormatLabel(program.formatPelaksanaan)),
    division: toNullableText(divisionLabel(program.divisi)),
    description: toNullableText(program.deskripsiProker),
    objectives: toTextList(program.objectives),
    gallery: buildGallery(title, program.gallery, program.documentation),
    detailSections: detailSectionsOf({
      kpi: program.kpiTukTarget,
      dampak: program.dampak,
      evaluasi: program.evaluasi,
    }),
    proposalUrl: null,
    driveUrl: null,
  };
};

/**
 * Deskripsi dan sebagian teks KPI di database tersimpan dengan baris keras
 * (hasil tempel dari dokumen), sehingga `whitespace-pre-line` memaksa baris
 * pendek walau kolom masih lebar ("kelihatan setengah"). Baris tunggal digabung
 * kembali menjadi satu paragraf; jarak antarparagraf (baris kosong) tetap
 * dipertahankan.
 */
export const unwrapSoftLineBreaks = (value: string | null | undefined): string => {
  const text = (value ?? "").trim();
  if (text.length === 0) return "";
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim())
    .join("\n\n");
};
