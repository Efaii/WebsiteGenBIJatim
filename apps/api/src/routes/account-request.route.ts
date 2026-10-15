import { Router, type NextFunction, type Response } from "express";
import { CmsRole } from "@prisma/client";
import { asyncHandler } from "../middlewares/asyncHandler";
import {
  requireCmsRole,
  requireCmsSession,
  type CmsRequest,
} from "../middlewares/cms-session.middleware";
import { cmsSensitiveMutationGuard } from "../middlewares/cms-sensitive-mutation.middleware";
import { setPrivateNoStore } from "../middlewares/private-no-store.middleware";
import {
  approveAccountRequest,
  createAccountRequest,
  listAccountRequestQueueHandler,
  listOwnAccountRequestsHandler,
  rejectAccountRequest,
  rejectClientSecrets,
} from "../controllers/account-request.controller";

/*
 * Rute pengajuan akun Sekretaris divisi (T05 / issue #119).
 *
 * Dipasang pada `/api/v1/cms-account-requests`. Prefix ini TIDAK otomatis
 * terlindungi oleh guard T04: `requiresSensitiveMutationGuard` mencocokkan path
 * `/api/v1/cms-accounts`, `/api/v1/cms-credentials`, dan dua rute auth saja,
 * sehingga mount baru tidak masuk daftar itu. Guard karena itu dipasang eksplisit
 * di level router ini — sama seperti router akun T04 — supaya penulisan pengajuan
 * mendapat proteksi Origin/JSON yang sama dan seluruh respons, termasuk galat,
 * `private, no-store`.
 *
 * Otorisasi tidak pernah bergantung pada UI: setiap handler memeriksa peran dan
 * scope di server, bahkan bila URL ditebak langsung.
 */

/** Menolak field rahasia pada body sebelum handler menyentuh domain. */
const noClientSecrets = (req: CmsRequest, _res: Response, next: NextFunction) => {
  try {
    rejectClientSecrets(req.body as Record<string, unknown> | undefined);
    next();
  } catch (error) {
    next(error);
  }
};

/** Sekretaris umum mengajukan; peran lain tidak punya jalur ini. */
const sekretarisOnly = [
  requireCmsSession,
  requireCmsRole(CmsRole.SEKRETARIS_UMUM),
] as const;

const adminOnly = [requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL)] as const;

const router = Router();

router.use(cmsSensitiveMutationGuard);
// Setiap respons router ini menyentuh keputusan akun; tidak ada yang boleh di-cache.
router.use((_req, res, next) => {
  setPrivateNoStore(res);
  next();
});

/** Pengajuan baru + daftar milik pengaju. */
router.post("/", ...sekretarisOnly, noClientSecrets, asyncHandler(createAccountRequest));
router.get("/mine", ...sekretarisOnly, asyncHandler(listOwnAccountRequestsHandler));

/** Antrean review Admin Global; bukan bulk approve. */
router.get("/", ...adminOnly, asyncHandler(listAccountRequestQueueHandler));

/** Keputusan: satu pengajuan per permintaan, selalu eksplisit. */
router.post(
  "/:id/approve",
  ...adminOnly,
  noClientSecrets,
  asyncHandler(approveAccountRequest),
);
router.post("/:id/reject", ...adminOnly, asyncHandler(rejectAccountRequest));

export default router;

/** Diekspor untuk pengujian peran tanpa menjalankan server HTTP. */
export const accountRequestRouteRoles = {
  submit: CmsRole.SEKRETARIS_UMUM,
  review: CmsRole.ADMIN_GLOBAL,
} as const;
