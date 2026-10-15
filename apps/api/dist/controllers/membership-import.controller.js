"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.listMembershipImports = exports.reviewMembershipImportAlias = exports.rejectMembershipImport = exports.approveMembershipImport = exports.submitMembershipImport = exports.getMembershipImportDirectoryPreview = exports.getMembershipImport = exports.updateMembershipImportMappings = exports.commitMembershipImport = exports.previewMembershipImport = exports.getMembershipImportTemplateGuide = exports.downloadMembershipImportTemplate = void 0;
const api_error_1 = require("../lib/api-error");
const membership_import_service_1 = require("../services/membership-import.service");
const membership_import_template_1 = require("../services/membership-import-template");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const membership_import_alias_service_1 = require("../services/membership-import-alias.service");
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
const readTemplateScope = async (session, query) => {
    const commissariatId = typeof query.commissariatId === "string" ? query.commissariatId : "";
    const periodId = typeof query.periodId === "string" ? query.periodId : "";
    if (!commissariatId && !periodId)
        return null;
    if (!commissariatId || !periodId)
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Template scope memerlukan commissariatId dan periodId sekaligus.", 400, { scope: ["INCOMPLETE_SCOPE"] });
    /*
     * Scope template memakai gerbang yang sama dengan pratinjau: template tidak
     * boleh menjadi jalur belakang untuk membaca daftar Divisi scope lain.
     */
    return (0, membership_import_service_1.readDivisionCatalogForImport)(session, commissariatId, periodId);
};
const downloadMembershipImportTemplate = async (req, res) => {
    const scope = await readTemplateScope(req.cmsSession, req.query);
    const buffer = (0, membership_import_template_1.buildMembershipImportTemplate)(scope);
    res
        .status(200)
        .set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .set("Content-Disposition", `attachment; filename="${(0, membership_import_template_1.membershipImportTemplateFilename)(scope)}"`)
        .send(buffer);
};
exports.downloadMembershipImportTemplate = downloadMembershipImportTemplate;
/** Panduan kolom + daftar Divisi resmi, dokumen yang sama dengan di berkas. */
const getMembershipImportTemplateGuide = async (req, res) => {
    const scope = await readTemplateScope(req.cmsSession, req.query);
    return (0, request_context_middleware_1.sendSuccess)(res, (0, membership_import_template_1.membershipImportGuidePayload)(scope));
};
exports.getMembershipImportTemplateGuide = getMembershipImportTemplateGuide;
const previewMembershipImport = async (req, res) => {
    if (!req.file)
        throw new api_error_1.ApiError("VALIDATION_ERROR", "An XLSX file is required.", 400, {
            file: ["INVALID_FILE"],
        });
    const { commissariatId, periodId } = req.body;
    if (typeof commissariatId !== "string" || typeof periodId !== "string")
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Target commissariat and period are required.", 400, { scope: ["INVALID_SCOPE"] });
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_service_1.createMembershipPreview)(req.cmsSession, req.file.buffer, req.file.originalname, commissariatId, periodId));
};
exports.previewMembershipImport = previewMembershipImport;
const commitMembershipImport = async (req, res) => {
    if (typeof req.body.previewId !== "string")
        throw new api_error_1.ApiError("VALIDATION_ERROR", "previewId is required.", 400);
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_service_1.commitMembershipPreview)(req.cmsSession, req.body.previewId, {
        confirmLargeImport: req.body.confirmLargeImport === true,
        backupEvidenceId: req.body.backupEvidenceId,
    }));
};
exports.commitMembershipImport = commitMembershipImport;
/**
 * Simpan pilihan pemetaan Divisi pada pratinjau.
 *
 * Mengembalikan ringkasan lengkap yang sudah dinilai ulang, sehingga pemanggil
 * tidak perlu menebak keadaan sesudahnya — dan angka yang dilihat operator sama
 * dengan yang akan disimpan.
 */
const updateMembershipImportMappings = async (req, res) => {
    const mappings = Array.isArray(req.body?.mappings)
        ? req.body.mappings
        : null;
    if (!mappings)
        throw new api_error_1.ApiError("VALIDATION_ERROR", "mappings harus berupa daftar { rawValue, divisionId }.", 400, { mappings: ["INVALID"] });
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_service_1.updateMembershipImportMappings)(req.cmsSession, req.params.id, {
        mappings,
    }));
};
exports.updateMembershipImportMappings = updateMembershipImportMappings;
const getMembershipImport = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_service_1.readMembershipImportDetail)(req.cmsSession, req.params.id));
exports.getMembershipImport = getMembershipImport;
/**
 * Pratinjau direktori PUBLIK untuk satu batch.
 *
 * Respons privat dan no-store: isinya adalah data Awardee yang belum terbit,
 * dan tidak boleh masuk cache bersama mana pun. Halaman yang memakainya berada
 * di bawah `/admin` (noindex dari layout) dan tetap memerlukan sesi.
 */
const getMembershipImportDirectoryPreview = async (req, res) => {
    const preview = await (0, membership_import_service_1.readMembershipImportDirectoryPreview)(req.cmsSession, req.params.id);
    res.setHeader("Cache-Control", "private, no-store");
    return (0, request_context_middleware_1.sendSuccess)(res, preview);
};
exports.getMembershipImportDirectoryPreview = getMembershipImportDirectoryPreview;
const submitMembershipImport = async (req, res) => {
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_service_1.transitionMembershipImport)(req.cmsSession, req.params.id, "SUBMITTED"));
};
exports.submitMembershipImport = submitMembershipImport;
const approveMembershipImport = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_service_1.transitionMembershipImport)(req.cmsSession, req.params.id, "APPROVED"));
exports.approveMembershipImport = approveMembershipImport;
const rejectMembershipImport = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_service_1.transitionMembershipImport)(req.cmsSession, req.params.id, "REJECTED", req.body.reason));
exports.rejectMembershipImport = rejectMembershipImport;
const reviewMembershipImportAlias = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, membership_import_alias_service_1.reviewImportAlias)(req.cmsSession, req.body));
exports.reviewMembershipImportAlias = reviewMembershipImportAlias;
/** Antrean batch impor untuk admin global, default status SUBMITTED. */
const listMembershipImports = async (req, res) => {
    const { prisma } = await Promise.resolve().then(() => __importStar(require("../lib/prisma")));
    const requested = typeof req.query.status === "string" ? req.query.status : "SUBMITTED";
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
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Status filter is invalid.", 400, {
            status: ["INVALID_STATUS"],
        });
    const previews = await prisma.membershipImportPreview.findMany({
        where: { status: requested },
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
    return (0, request_context_middleware_1.sendSuccess)(res, previews.map((preview) => ({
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
        uploaderName: preview.cmsAccount.user.name || preview.cmsAccount.user.username,
        commissariatName: preview.commissariat.name,
        periodLabel: preview.period.label,
        mappings: preview.mappings.map((mapping) => ({
            rawValue: mapping.rawValue,
            divisionName: mapping.divisionName,
        })),
    })));
};
exports.listMembershipImports = listMembershipImports;
