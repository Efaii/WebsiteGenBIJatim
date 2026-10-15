import { Response } from "express";
import { ApiError } from "../lib/api-error";
import { CmsRequest } from "../middlewares/cms-session.middleware";
import { sendSuccess } from "../middlewares/request-context.middleware";
import { setPrivateNoStore } from "../middlewares/private-no-store.middleware";
import {
  decideCredentialReset,
  listCredentialResetQueue,
  listOwnResetTargets,
  registerCredentialResetHooks,
  submitCredentialResetRequest,
} from "../services/credential-reset.service";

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
registerCredentialResetHooks();

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validasi bentuk ID di transport; nilai non-UUID tidak pernah sampai query. */
const requireRequestId = (value: unknown): string => {
  if (typeof value !== "string" || !UUID_PATTERN.test(value))
    throw new ApiError("VALIDATION_ERROR", "ID permintaan reset tidak valid.", 400, {
      requestId: ["INVALID_ID"],
    });
  return value;
};

const privateResponse = (res: Response, payload: unknown) => {
  setPrivateNoStore(res);
  return sendSuccess(res, payload);
};

/** Sekretaris umum meminta reset untuk satu akun Divisi pada penugasannya. */
export const createCredentialReset = async (req: CmsRequest, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await submitCredentialResetRequest(req.cmsSession!, body);
  return privateResponse(res, result);
};

/** Daftar akun Divisi penugasan pengaju beserta status kredensial dan reset. */
export const listOwnResetTargetsHandler = async (req: CmsRequest, res: Response) => {
  const result = await listOwnResetTargets(req.cmsSession!);
  return privateResponse(res, result);
};

/** Antrean review reset lintas scope untuk Admin Global; bukan bulk approve. */
export const listCredentialResetQueueHandler = async (req: CmsRequest, res: Response) => {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const result = await listCredentialResetQueue({
    status: query.status,
    commissariatId: query.commissariatId,
    periodId: query.periodId,
  });
  return privateResponse(res, result);
};

/**
 * Setujui permintaan reset: satu transaksi mengganti kredensial akun target,
 * mencabut sesi dan material delivery lama, lalu menautkan delivery baru ke
 * pengaju. Akun TIDAK dibuat ulang.
 */
export const approveCredentialReset = async (req: CmsRequest, res: Response) => {
  const requestId = requireRequestId(req.params.id);
  const result = await decideCredentialReset(req.cmsSession!, requestId, { decision: "APPROVE" });
  return privateResponse(res, result);
};

/** Tolak permintaan reset. Alasan wajib; histori keputusan lama tidak diubah. */
export const rejectCredentialReset = async (req: CmsRequest, res: Response) => {
  const requestId = requireRequestId(req.params.id);
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (body.reason !== undefined && typeof body.reason !== "string")
    throw new ApiError("VALIDATION_ERROR", "Alasan penolakan harus berupa teks.", 400, {
      reason: ["INVALID_TYPE"],
    });
  const result = await decideCredentialReset(req.cmsSession!, requestId, {
    decision: "REJECT",
    reason: body.reason,
  });
  return privateResponse(res, result);
};

/**
 * Password tidak pernah dikirim client pada alur reset: password sementara
 * dibuat server. Field rahasia ditolak eksplisit supaya tidak ada jalur yang
 * tampak menerimanya.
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
