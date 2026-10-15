"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.rejectClientSecrets = exports.rejectCredentialReset = exports.approveCredentialReset = exports.listCredentialResetQueueHandler = exports.listOwnResetTargetsHandler = exports.createCredentialReset = void 0;
const api_error_1 = require("../lib/api-error");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const credential_reset_service_1 = require("../services/credential-reset.service");
/*
 * Permintaan reset kredensial akun Divisi (T06 / issue #120).
 *
 * Dua audiens, aturan berbeda:
 *
 *  - Sekretaris umum meminta reset untuk akun Sekretaris divisi pada
 *    Komisariat–Periode penugasannya. Scope TIDAK PERNAH ditentukan client:
 *    akun target dibaca server, dan field scope yang dikirim hanya dapat
 *    MENOLAK permintaan (403 `TARGET_OUTSIDE_ASSIGNMENT_SCOPE`).
 *  - Admin Global memutuskan. Setiap keputusan membaca ulang periode, akun
 *    target, penugasan target, dan wewenang pengaju di dalam transaksi, sehingga
 *    tidak pernah memakai snapshot halaman.
 *
 * Endpoint di sini TIDAK PERNAH mengembalikan password. Kredensial baru keluar
 * hanya lewat satu sesi penampilan T04
 * (`/v1/cms-accounts/credentials/:id/open`) yang terikat penerima — yaitu akun
 * Sekretaris umum pengaju. Tidak ada endpoint pembaca password di sini.
 */
// Registri hook T02 ditegaskan saat controller dimuat, mengikuti pola T05:
// inventaris penutupan tidak boleh melaporkan "tidak ada pekerjaan" hanya karena
// urutan impor route.
(0, credential_reset_service_1.registerCredentialResetHooks)();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Validasi bentuk ID di transport; nilai non-UUID tidak pernah sampai query. */
const requireRequestId = (value) => {
    if (typeof value !== "string" || !UUID_PATTERN.test(value))
        throw new api_error_1.ApiError("VALIDATION_ERROR", "ID permintaan reset tidak valid.", 400, {
            requestId: ["INVALID_ID"],
        });
    return value;
};
const privateResponse = (res, payload) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    return (0, request_context_middleware_1.sendSuccess)(res, payload);
};
/** Sekretaris umum meminta reset untuk satu akun Divisi pada penugasannya. */
const createCredentialReset = async (req, res) => {
    const body = (req.body ?? {});
    const result = await (0, credential_reset_service_1.submitCredentialResetRequest)(req.cmsSession, body);
    return privateResponse(res, result);
};
exports.createCredentialReset = createCredentialReset;
/** Daftar akun Divisi penugasan pengaju beserta status kredensial dan reset. */
const listOwnResetTargetsHandler = async (req, res) => {
    const result = await (0, credential_reset_service_1.listOwnResetTargets)(req.cmsSession);
    return privateResponse(res, result);
};
exports.listOwnResetTargetsHandler = listOwnResetTargetsHandler;
/** Antrean review reset lintas scope untuk Admin Global; bukan bulk approve. */
const listCredentialResetQueueHandler = async (req, res) => {
    const query = (req.query ?? {});
    const result = await (0, credential_reset_service_1.listCredentialResetQueue)({
        status: query.status,
        commissariatId: query.commissariatId,
        periodId: query.periodId,
    });
    return privateResponse(res, result);
};
exports.listCredentialResetQueueHandler = listCredentialResetQueueHandler;
/**
 * Setujui permintaan reset: satu transaksi mengganti kredensial akun target,
 * mencabut sesi dan material delivery lama, lalu menautkan delivery baru ke
 * pengaju. Akun TIDAK dibuat ulang.
 */
const approveCredentialReset = async (req, res) => {
    const requestId = requireRequestId(req.params.id);
    const result = await (0, credential_reset_service_1.decideCredentialReset)(req.cmsSession, requestId, { decision: "APPROVE" });
    return privateResponse(res, result);
};
exports.approveCredentialReset = approveCredentialReset;
/** Tolak permintaan reset. Alasan wajib; histori keputusan lama tidak diubah. */
const rejectCredentialReset = async (req, res) => {
    const requestId = requireRequestId(req.params.id);
    const body = (req.body ?? {});
    if (body.reason !== undefined && typeof body.reason !== "string")
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Alasan penolakan harus berupa teks.", 400, {
            reason: ["INVALID_TYPE"],
        });
    const result = await (0, credential_reset_service_1.decideCredentialReset)(req.cmsSession, requestId, {
        decision: "REJECT",
        reason: body.reason,
    });
    return privateResponse(res, result);
};
exports.rejectCredentialReset = rejectCredentialReset;
/**
 * Password tidak pernah dikirim client pada alur reset: password sementara
 * dibuat server. Field rahasia ditolak eksplisit supaya tidak ada jalur yang
 * tampak menerimanya.
 */
const rejectClientSecrets = (body) => {
    const fields = ["password", "newPassword", "initialPassword", "temporaryPassword"];
    for (const field of fields)
        if (body?.[field] !== undefined && body[field] !== null && body[field] !== "")
            throw new api_error_1.ApiError("VALIDATION_ERROR", "Password tidak boleh dikirim dari client; sistem membuat password sementara acak.", 400, { [field]: ["NOT_ALLOWED"] });
};
exports.rejectClientSecrets = rejectClientSecrets;
