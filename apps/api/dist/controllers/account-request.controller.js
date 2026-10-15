"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.rejectClientSecrets = exports.rejectAccountRequest = exports.approveAccountRequest = exports.listAccountRequestQueueHandler = exports.listOwnAccountRequestsHandler = exports.createAccountRequest = void 0;
const api_error_1 = require("../lib/api-error");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const private_no_store_middleware_1 = require("../middlewares/private-no-store.middleware");
const account_request_service_1 = require("../services/account-request.service");
/*
 * Pengajuan akun Sekretaris divisi (T05 / issue #119).
 *
 * Dua audiens dengan aturan berbeda:
 *
 *  - Sekretaris umum mengajukan akun untuk Divisi pada Komisariat–Periode
 *    penugasannya. Scope TIDAK PERNAH diambil dari client sebagai penentu
 *    kewenangan: field scope yang dikirim hanya divalidasi terhadap penugasan,
 *    dan nilai yang menyimpang ditolak 403 (bukan diabaikan diam-diam).
 *  - Admin Global memutuskan. Antreannya lintas scope, tetapi setiap keputusan
 *    memvalidasi ulang periode, Divisi, dan wewenang pengaju di dalam transaksi,
 *    sehingga persetujuan tidak pernah memakai snapshot halaman.
 *
 * Endpoint di sini TIDAK PERNAH mengembalikan password. Kredensial hanya keluar
 * lewat satu sesi penampilan T04 (`/v1/cms-accounts/credentials/:id/open`) yang
 * terikat penerima; pengaju melihat id delivery-nya di daftar ini.
 */
// Registri hook T02/T03 ditegaskan saat controller dimuat, mengikuti pola
// `master.controller#registerMembershipChangeInventory`: penutupan Periode tidak
// boleh melaporkan "tidak ada pekerjaan" hanya karena urutan impor route.
(0, account_request_service_1.registerAccountRequestHooks)();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Validasi bentuk ID di transport; nilai non-UUID tidak pernah sampai query. */
const requireRequestId = (value) => {
    if (typeof value !== "string" || !UUID_PATTERN.test(value))
        throw new api_error_1.ApiError("VALIDATION_ERROR", "ID pengajuan tidak valid.", 400, {
            requestId: ["INVALID_ID"],
        });
    return value;
};
const privateResponse = (res, payload) => {
    (0, private_no_store_middleware_1.setPrivateNoStore)(res);
    return (0, request_context_middleware_1.sendSuccess)(res, payload);
};
/** Ajukan akun Sekretaris divisi untuk satu Divisi pada penugasan pengaju. */
const createAccountRequest = async (req, res) => {
    const body = (req.body ?? {});
    const result = await (0, account_request_service_1.submitDivisionAccountRequest)(req.cmsSession, body);
    return privateResponse(res, result);
};
exports.createAccountRequest = createAccountRequest;
/** Daftar Divisi penugasan pengaju beserta status pengajuan masing-masing. */
const listOwnAccountRequestsHandler = async (req, res) => {
    const result = await (0, account_request_service_1.listOwnAccountRequests)(req.cmsSession);
    return privateResponse(res, result);
};
exports.listOwnAccountRequestsHandler = listOwnAccountRequestsHandler;
/** Antrean review lintas scope untuk Admin Global. */
const listAccountRequestQueueHandler = async (req, res) => {
    const query = (req.query ?? {});
    const result = await (0, account_request_service_1.listAccountRequestQueue)({
        status: query.status,
        commissariatId: query.commissariatId,
        periodId: query.periodId,
    });
    return privateResponse(res, result);
};
exports.listAccountRequestQueueHandler = listAccountRequestQueueHandler;
/**
 * Setujui pengajuan: satu akun scoped + kredensial sementara dibuat lewat
 * primitif T04, lalu ditautkan ke pengajuan.
 *
 * Keputusan yang sudah ada tidak ditulis ulang. Klik ulang / dua Admin
 * bersamaan menghasilkan satu pemenang; yang lain menerima hasil yang sama atau
 * 409 yang dapat dipulihkan — tidak pernah akun atau kredensial kedua.
 */
const approveAccountRequest = async (req, res) => {
    const requestId = requireRequestId(req.params.id);
    const result = await (0, account_request_service_1.decideAccountRequest)(req.cmsSession, requestId, {
        decision: "APPROVE",
    });
    return privateResponse(res, result);
};
exports.approveAccountRequest = approveAccountRequest;
/** Tolak pengajuan. Alasan wajib; histori keputusan lama tidak pernah diubah. */
const rejectAccountRequest = async (req, res) => {
    const requestId = requireRequestId(req.params.id);
    const body = (req.body ?? {});
    if (body.reason !== undefined && typeof body.reason !== "string")
        throw new api_error_1.ApiError("VALIDATION_ERROR", "Alasan penolakan harus berupa teks.", 400, {
            reason: ["INVALID_TYPE"],
        });
    const result = await (0, account_request_service_1.decideAccountRequest)(req.cmsSession, requestId, {
        decision: "REJECT",
        reason: body.reason,
    });
    return privateResponse(res, result);
};
exports.rejectAccountRequest = rejectAccountRequest;
/**
 * Password tidak pernah dikirim client pada alur pengajuan. Field rahasia
 * ditolak eksplisit supaya tidak ada jalur yang tampak menerimanya.
 */
const rejectClientSecrets = (body) => {
    const fields = ["password", "newPassword", "initialPassword", "temporaryPassword"];
    for (const field of fields)
        if (body?.[field] !== undefined && body[field] !== null && body[field] !== "")
            throw new api_error_1.ApiError("VALIDATION_ERROR", "Password tidak boleh dikirim dari client; sistem membuat password sementara acak.", 400, { [field]: ["NOT_ALLOWED"] });
};
exports.rejectClientSecrets = rejectClientSecrets;
