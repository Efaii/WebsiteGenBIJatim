/*
 * Rute permintaan reset kredensial akun Divisi (T06 / #120).
 *
 * Prefix terpisah dari pengajuan akun baru (T05) supaya permukaan reset dapat
 * dicabut sendiri, walau keduanya memakai tabel yang SAMA (`AccountRequest`,
 * kind `CREDENTIAL_RESET`). Router memasang guard Origin/JSON dan
 * `private, no-store` sendiri karena prefix-nya tidak tercakup pencocokan
 * literal `cmsSensitiveMutationGuard`.
 */import { Router, type NextFunction, type Response } from "express";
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
  approveCredentialReset,
  createCredentialReset,
  listCredentialResetQueueHandler,
  listOwnResetTargetsHandler,
  rejectClientSecrets,
  rejectCredentialReset,
} from "../controllers/credential-reset.controller";

/*
 * Rute permintaan reset kredensial (T06 / issue #120).
 *
 * Dipasang pada `/api/v1/cms-credential-resets`. Prefix ini TIDAK tercakup
 * `requiresSensitiveMutationGuard` T04 (yang mencocokkan `/api/v1/cms-accounts`,
 * `/api/v1/cms-credentials`, dan dua rute auth secara literal), sehingga guard
 * dipasang EKSPLISIT di level router ini — sama seperti router pengajuan akun
 * T05 — supaya penulisan permintaan reset mendapat proteksi Origin/JSON yang
 * sama dan seluruh respons, termasuk galat, `private, no-store`.
 *
 * Dipisahkan dari `/api/v1/cms-account-requests` (T05) supaya permukaan reset
 * dapat diaudit, diuji, dan dicabut sendiri tanpa menyentuh alur pengajuan akun
 * baru. Tabelnya tetap SATU (`AccountRequest`, kind `CREDENTIAL_RESET`).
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

/** Sekretaris umum meminta; peran lain tidak punya jalur ini. */
const sekretarisOnly = [requireCmsSession, requireCmsRole(CmsRole.SEKRETARIS_UMUM)] as const;

const adminOnly = [requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL)] as const;

const router = Router();

router.use(cmsSensitiveMutationGuard);
// Setiap respons router ini menyentuh keputusan akun; tidak ada yang boleh di-cache.
router.use((_req, res, next) => {
  setPrivateNoStore(res);
  next();
});

/** Permintaan reset baru + daftar akun Divisi milik pengaju. */
router.post("/", ...sekretarisOnly, noClientSecrets, asyncHandler(createCredentialReset));
router.get("/mine", ...sekretarisOnly, asyncHandler(listOwnResetTargetsHandler));

/** Antrean review Admin Global; bukan bulk approve. */
router.get("/", ...adminOnly, asyncHandler(listCredentialResetQueueHandler));

/** Keputusan: satu permintaan per permintaan, selalu eksplisit. */
router.post("/:id/approve", ...adminOnly, noClientSecrets, asyncHandler(approveCredentialReset));
router.post("/:id/reject", ...adminOnly, asyncHandler(rejectCredentialReset));

export default router;

/** Diekspor untuk pengujian peran tanpa menjalankan server HTTP. */
export const credentialResetRouteRoles = {
  submit: CmsRole.SEKRETARIS_UMUM,
  review: CmsRole.ADMIN_GLOBAL,
} as const;
