import { Response } from "express";
import { ApiError } from "../lib/api-error";
import { CmsRequest } from "../middlewares/cms-session.middleware";
import { sendSuccess } from "../middlewares/request-context.middleware";
import { setPrivateNoStore } from "../middlewares/private-no-store.middleware";
import {
  decideAccountRequest,
  listAccountRequestQueue,
  listOwnAccountRequests,
  registerAccountRequestHooks,
  submitDivisionAccountRequest,
} from "../services/account-request.service";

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
registerAccountRequestHooks();

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validasi bentuk ID di transport; nilai non-UUID tidak pernah sampai query. */
const requireRequestId = (value: unknown): string => {
  if (typeof value !== "string" || !UUID_PATTERN.test(value))
    throw new ApiError("VALIDATION_ERROR", "ID pengajuan tidak valid.", 400, {
      requestId: ["INVALID_ID"],
    });
  return value;
};

const privateResponse = (res: Response, payload: unknown) => {
  setPrivateNoStore(res);
  return sendSuccess(res, payload);
};

/** Ajukan akun Sekretaris divisi untuk satu Divisi pada penugasan pengaju. */
export const createAccountRequest = async (req: CmsRequest, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await submitDivisionAccountRequest(req.cmsSession!, body);
  return privateResponse(res, result);
};

/** Daftar Divisi penugasan pengaju beserta status pengajuan masing-masing. */
export const listOwnAccountRequestsHandler = async (req: CmsRequest, res: Response) => {
  const result = await listOwnAccountRequests(req.cmsSession!);
  return privateResponse(res, result);
};

/** Antrean review lintas scope untuk Admin Global. */
export const listAccountRequestQueueHandler = async (req: CmsRequest, res: Response) => {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const result = await listAccountRequestQueue({
    status: query.status,
    commissariatId: query.commissariatId,
    periodId: query.periodId,
  });
  return privateResponse(res, result);
};

/**
 * Setujui pengajuan: satu akun scoped + kredensial sementara dibuat lewat
 * primitif T04, lalu ditautkan ke pengajuan.
 *
 * Keputusan yang sudah ada tidak ditulis ulang. Klik ulang / dua Admin
 * bersamaan menghasilkan satu pemenang; yang lain menerima hasil yang sama atau
 * 409 yang dapat dipulihkan — tidak pernah akun atau kredensial kedua.
 */
export const approveAccountRequest = async (req: CmsRequest, res: Response) => {
  const requestId = requireRequestId(req.params.id);
  const result = await decideAccountRequest(req.cmsSession!, requestId, {
    decision: "APPROVE",
  });
  return privateResponse(res, result);
};

/** Tolak pengajuan. Alasan wajib; histori keputusan lama tidak pernah diubah. */
export const rejectAccountRequest = async (req: CmsRequest, res: Response) => {
  const requestId = requireRequestId(req.params.id);
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (body.reason !== undefined && typeof body.reason !== "string")
    throw new ApiError("VALIDATION_ERROR", "Alasan penolakan harus berupa teks.", 400, {
      reason: ["INVALID_TYPE"],
    });
  const result = await decideAccountRequest(req.cmsSession!, requestId, {
    decision: "REJECT",
    reason: body.reason,
  });
  return privateResponse(res, result);
};

/**
 * Password tidak pernah dikirim client pada alur pengajuan. Field rahasia
 * ditolak eksplisit supaya tidak ada jalur yang tampak menerimanya.
 */
export const rejectClientSecrets = (body: Record<string, unknown> | undefined): void => {
  const fields = ["password", "newPassword", "initialPassword", "temporaryPassword"];
  for (const field of fields)
    if (body?.[field] !== undefined && body[field] !== null && body[field] !== "")
      throw new ApiError(
        "VALIDATION_ERROR",
        "Password tidak boleh dikirim dari client; sistem membuat password sementara acak.",
        400,
        { [field]: ["NOT_ALLOWED"] },
      );
};
