"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listCorrectionTargets = exports.cancelCorrection = exports.commitCorrection = exports.saveCorrection = exports.getCorrection = exports.listCorrections = exports.startCorrection = void 0;
const api_error_1 = require("../lib/api-error");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const admin_correction_service_1 = require("../services/admin-correction.service");
/*
 * Kontrak HTTP koreksi Admin pada periode tertutup (T14 / issue #128).
 *
 * Prefix-nya SENGAJA berbeda dari seluruh endpoint review biasa
 * (`/api/v1/cms-admin-corrections`, bukan `/api/v1/cms-memberships` atau
 * `/api/v1/programs`). Alasannya bukan kerapian: koreksi adalah tindakan yang
 * hanya terbuka untuk Admin Global pada periode TERTUTUP, dan menaruhnya di
 * jalur yang sama dengan alur review biasa akan membuat satu endpoint tampak
 * seperti bisa dipakai untuk keduanya. Dengan prefix terpisah, "sekretaris tidak
 * punya endpoint koreksi" menjadi fakta yang dapat diperiksa, bukan janji.
 *
 * Router memasang guard Origin/JSON (`cmsSensitiveMutationGuard`) dan `no-store`
 * sendiri, karena `requiresSensitiveMutationGuard` mencocokkan prefix secara
 * literal dan tidak mengenal prefix ini.
 */
/**
 * Koreksi selalu memuat alasan pada metadata audit, jadi tidak ada satu pun
 * endpoint di sini yang boleh menerima field rahasia dari klien.
 */
const rejectClientSecrets = (body) => {
    if (!body || typeof body !== 'object' || Array.isArray(body))
        return;
    for (const field of ['password', 'newPassword', 'temporaryPassword', 'token', 'secret']) {
        if (field in body) {
            throw new api_error_1.ApiError('VALIDATION_ERROR', 'Password tidak boleh dikirim dari client; koreksi tidak pernah menangani kredensial.', 400, { [field]: ['NOT_ALLOWED'] });
        }
    }
};
const startCorrection = async (req, res) => {
    rejectClientSecrets(req.body);
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, admin_correction_service_1.startAdminCorrection)(req.cmsSession, req.body ?? {}));
};
exports.startCorrection = startCorrection;
const listCorrections = async (req, res) => {
    const cms = req;
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, admin_correction_service_1.listAdminCorrections)(cms.cmsSession, {
        commissariatId: typeof req.query.commissariatId === 'string' ? req.query.commissariatId : undefined,
        periodId: typeof req.query.periodId === 'string' ? req.query.periodId : undefined,
        limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined,
    }));
};
exports.listCorrections = listCorrections;
const getCorrection = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, admin_correction_service_1.getAdminCorrection)(req.cmsSession, req.params.id));
exports.getCorrection = getCorrection;
const saveCorrection = async (req, res) => {
    rejectClientSecrets(req.body);
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, admin_correction_service_1.saveAdminCorrection)(req.cmsSession, req.params.id, req.body ?? {}));
};
exports.saveCorrection = saveCorrection;
const commitCorrection = async (req, res) => {
    rejectClientSecrets(req.body);
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, admin_correction_service_1.commitAdminCorrection)(req.cmsSession, req.params.id));
};
exports.commitCorrection = commitCorrection;
const cancelCorrection = async (req, res) => {
    rejectClientSecrets(req.body);
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, admin_correction_service_1.cancelAdminCorrection)(req.cmsSession, req.params.id, req.body ?? {}));
};
exports.cancelCorrection = cancelCorrection;
/**
 * Data yang boleh dikoreksi pada satu Komisariat–Periode tertutup.
 *
 * Terpisah dari `GET /` (riwayat koreksi) karena artinya berbeda: yang satu
 * menawarkan APA yang dapat diperbaiki, yang lain mencatat apa yang sudah
 * diputuskan. Hanya baris `PUBLISHED` pada Periode `CLOSED` yang ditawarkan,
 * sehingga daftar ini tidak pernah menampilkan sesuatu yang akan ditolak server.
 */
const listCorrectionTargets = async (req, res) => (0, request_context_middleware_1.sendSuccess)(res, await (0, admin_correction_service_1.listAdminCorrectionTargets)(req.cmsSession, {
    periodId: req.params.periodId,
    kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
}));
exports.listCorrectionTargets = listCorrectionTargets;
