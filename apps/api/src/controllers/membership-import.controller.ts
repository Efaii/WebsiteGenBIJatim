import { Request, Response } from "express";
import { CmsRequest } from "../middlewares/cms-session.middleware";
import { ApiError } from "../lib/api-error";
import {
  commitMembershipPreview,
  createMembershipPreview,
  readDivisionCatalogForImport,
  readMembershipImportDetail,
  readMembershipImportDirectoryPreview,
  transitionMembershipImport,
  /*
   * Alias: handler HTTP di berkas ini memakai nama yang sama dengan fungsi
   * service-nya (`updateMembershipImportMappings`). Tanpa alias, deklarasi
   * handler menimpa import dan pemanggilan di dalamnya menjadi rekursi tanpa
   * tipe — bug yang tertangkap typecheck, bukan saat dijalankan.
   */
  updateMembershipImportMappings as updateMembershipImportMappingsService,
} from "../services/membership-import.service";
import {
  buildMembershipImportTemplate,
  membershipImportGuidePayload,
  membershipImportTemplateFilename,
  type MembershipImportTemplateScope,
} from "../services/membership-import-template";
import { sendSuccess } from "../middlewares/request-context.middleware";
import { reviewImportAlias } from "../services/membership-import-alias.service";

/*
 * Kontrak HTTP impor Awardee (T08 / #122).
 *
 * Yang berubah dari versi sebelumnya, dan alasannya:
 *
 *  - `/template` menerima `commissariatId` + `periodId`, sehingga berkas yang
 *    diunduh membawa daftar Divisi RESMI milik scope penugasan operator. Tanpa
 *    parameter, berkasnya tetap persis seperti dulu (satu sheet) karena ada
 *    pemanggil lama dan tautan lama.
 *  - `/template/guide` mengirim dokumen kolom yang SAMA dengan yang ada di dalam
 *    berkas, supaya penjelasan di layar dan di workbook tidak dapat menyimpang.
 *  - `/preview` mengembalikan keputusan pemetaan yang harus diambil operator;
 *  - `PATCH /:id/mappings` menyimpan pilihan itu PADA PRATINJAU, lalu menilai
 *    ulang berkasnya, sehingga validasi dan simpan-draft selesai tanpa ronde
 *    persetujuan alias terselubung;
 *  - `GET /:id` mengembalikan ringkasan lengkap (masalah per baris, sebelum →
 *    sesudah, gerbang aksi) alih-alih baris database mentah.
 *
 * Otorisasi tidak berubah: semua endpoint tetap memerlukan sesi CMS, dan
 * service tetap memeriksa kepemilikan pratinjau serta scope penugasan.
 */

/**
 * Scope template dari query/body.
 *
 * `null` berarti "tanpa scope" — bukan kesalahan: tautan lama dan pemanggil lama
 * harus tetap mendapat berkas dasar yang sama seperti sebelumnya.
 */
const readTemplateScope = async (
  session: CmsRequest["cmsSession"],
  query: Record<string, unknown>,
): Promise<MembershipImportTemplateScope | null> => {
  const commissariatId =
    typeof query.commissariatId === "string" ? query.commissariatId : "";
  const periodId = typeof query.periodId === "string" ? query.periodId : "";
  if (!commissariatId && !periodId) return null;
  if (!commissariatId || !periodId)
    throw new ApiError(
      "VALIDATION_ERROR",
      "Template scope memerlukan commissariatId dan periodId sekaligus.",
      400,
      { scope: ["INCOMPLETE_SCOPE"] },
    );
  /*
   * Scope template memakai gerbang yang sama dengan pratinjau: template tidak
   * boleh menjadi jalur belakang untuk membaca daftar Divisi scope lain.
   */
  return readDivisionCatalogForImport(session!, commissariatId, periodId);
};

export const downloadMembershipImportTemplate = async (
  req: CmsRequest,
  res: Response,
) => {
  const scope = await readTemplateScope(
    req.cmsSession,
    req.query as Record<string, unknown>,
  );
  const buffer = buildMembershipImportTemplate(scope);
  res
    .status(200)
    .set(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    .set(
      "Content-Disposition",
      `attachment; filename="${membershipImportTemplateFilename(scope)}"`,
    )
    .send(buffer);
};

/** Panduan kolom + daftar Divisi resmi, dokumen yang sama dengan di berkas. */
export const getMembershipImportTemplateGuide = async (
  req: CmsRequest,
  res: Response,
) => {
  const scope = await readTemplateScope(
    req.cmsSession,
    req.query as Record<string, unknown>,
  );
  return sendSuccess(res, membershipImportGuidePayload(scope));
};

export const previewMembershipImport = async (
  req: CmsRequest,
  res: Response,
) => {
  if (!req.file)
    throw new ApiError("VALIDATION_ERROR", "An XLSX file is required.", 400, {
      file: ["INVALID_FILE"],
    });
  const { commissariatId, periodId } = req.body;
  if (typeof commissariatId !== "string" || typeof periodId !== "string")
    throw new ApiError(
      "VALIDATION_ERROR",
      "Target commissariat and period are required.",
      400,
      { scope: ["INVALID_SCOPE"] },
    );
  return sendSuccess(
    res,
    await createMembershipPreview(
      req.cmsSession!,
      req.file.buffer,
      req.file.originalname,
      commissariatId,
      periodId,
    ),
  );
};

export const commitMembershipImport = async (
  req: CmsRequest,
  res: Response,
) => {
  if (typeof req.body.previewId !== "string")
    throw new ApiError("VALIDATION_ERROR", "previewId is required.", 400);
  return sendSuccess(
    res,
    await commitMembershipPreview(req.cmsSession!, req.body.previewId, {
      confirmLargeImport: req.body.confirmLargeImport === true,
      backupEvidenceId: req.body.backupEvidenceId,
    }),
  );
};

/**
 * Simpan pilihan pemetaan Divisi pada pratinjau.
 *
 * Mengembalikan ringkasan lengkap yang sudah dinilai ulang, sehingga pemanggil
 * tidak perlu menebak keadaan sesudahnya — dan angka yang dilihat operator sama
 * dengan yang akan disimpan.
 */
export const updateMembershipImportMappings = async (
  req: CmsRequest,
  res: Response,
) => {
  const mappings = Array.isArray(req.body?.mappings)
    ? (req.body.mappings as Array<{ rawValue: unknown; divisionId: unknown }>)
    : null;
  if (!mappings)
    throw new ApiError(
      "VALIDATION_ERROR",
      "mappings harus berupa daftar { rawValue, divisionId }.",
      400,
      { mappings: ["INVALID"] },
    );
  return sendSuccess(
    res,
    await updateMembershipImportMappingsService(req.cmsSession!, req.params.id, {
      mappings,
    }),
  );
};

export const getMembershipImport = async (req: CmsRequest, res: Response) =>
  sendSuccess(
    res,
    await readMembershipImportDetail(req.cmsSession!, req.params.id),
  );

/**
 * Pratinjau direktori PUBLIK untuk satu batch.
 *
 * Respons privat dan no-store: isinya adalah data Awardee yang belum terbit,
 * dan tidak boleh masuk cache bersama mana pun. Halaman yang memakainya berada
 * di bawah `/admin` (noindex dari layout) dan tetap memerlukan sesi.
 */
export const getMembershipImportDirectoryPreview = async (
  req: CmsRequest,
  res: Response,
) => {
  const preview = await readMembershipImportDirectoryPreview(
    req.cmsSession!,
    req.params.id,
  );
  res.setHeader("Cache-Control", "private, no-store");
  return sendSuccess(res, preview);
};

export const submitMembershipImport = async (
  req: CmsRequest,
  res: Response,
) => {
  return sendSuccess(
    res,
    await transitionMembershipImport(
      req.cmsSession!,
      req.params.id,
      "SUBMITTED",
    ),
  );
};

export const approveMembershipImport = async (req: CmsRequest, res: Response) =>
  sendSuccess(
    res,
    await transitionMembershipImport(
      req.cmsSession!,
      req.params.id,
      "APPROVED",
    ),
  );
export const rejectMembershipImport = async (req: CmsRequest, res: Response) =>
  sendSuccess(
    res,
    await transitionMembershipImport(
      req.cmsSession!,
      req.params.id,
      "REJECTED",
      req.body.reason,
    ),
  );
export const reviewMembershipImportAlias = async (
  req: CmsRequest,
  res: Response,
) => sendSuccess(res, await reviewImportAlias(req.cmsSession!, req.body));

/** Antrean batch impor untuk admin global, default status SUBMITTED. */
export const listMembershipImports = async (req: CmsRequest, res: Response) => {
  const { prisma } = await import("../lib/prisma");
  const requested =
    typeof req.query.status === "string" ? req.query.status : "SUBMITTED";
  const allowed = [
    "PREVIEW_READY",
    "COMMITTED",
    "SUBMITTED",
    "APPROVED",
    "REJECTED",
    "EXPIRED",
    "FAILED",
    "STALE",
  ];
  if (!allowed.includes(requested))
    throw new ApiError("VALIDATION_ERROR", "Status filter is invalid.", 400, {
      status: ["INVALID_STATUS"],
    });
  const previews = await prisma.membershipImportPreview.findMany({
    where: { status: requested as never },
    include: {
      cmsAccount: {
        select: { user: { select: { name: true, username: true } } },
      },
      commissariat: { select: { name: true } },
      period: { select: { label: true } },
      /*
       * Pemetaan ikut dikirim bersama batch: Admin harus melihat pemetaan
       * "nilai di berkas → Divisi resmi" BERDAMPINGAN dengan datanya, bukan di
       * layar terpisah yang bisa terlewat. Hanya nama tampilan yang dikirim.
       */
      mappings: {
        select: { rawValue: true, divisionName: true },
        orderBy: { rawValue: "asc" },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return sendSuccess(
    res,
    previews.map((preview) => ({
      id: preview.id,
      sourceFilename: preview.sourceFilename,
      status: preview.status,
      totalRows: preview.totalRows,
      newCount: preview.newCount,
      updatedCount: preview.updatedCount,
      unchangedCount: preview.unchangedCount,
      invalidCount: preview.invalidCount,
      ambiguousCount: preview.ambiguousCount,
      duplicateCount: preview.duplicateCount,
      committedAt: preview.committedAt,
      createdAt: preview.createdAt,
      uploaderName:
        preview.cmsAccount.user.name || preview.cmsAccount.user.username,
      commissariatName: preview.commissariat.name,
      periodLabel: preview.period.label,
      mappings: preview.mappings.map((mapping) => ({
        rawValue: mapping.rawValue,
        divisionName: mapping.divisionName,
      })),
    })),
  );
};
