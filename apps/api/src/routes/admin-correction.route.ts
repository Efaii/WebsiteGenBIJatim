/*
 * Rute koreksi Admin Global pada Periode TERTUTUP (T14 / #128).
 *
 * Prefix sengaja terpisah dari alur review biasa: koreksi hanya terbuka untuk
 * Admin Global, hanya berlaku pada Periode yang sudah ditutup, dan wajib
 * menyertakan alasan tercatat. Router ini memasang guard Origin/JSON dan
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
  cancelCorrection,
  commitCorrection,
  getCorrection,
  listCorrectionTargets,
  listCorrections,
  saveCorrection,
  startCorrection,
} from "../controllers/admin-correction.controller";
import { rejectClientSecrets } from "../controllers/credential-reset.controller";

/*
 * Rute koreksi Admin Global pada periode tertutup (T14 / issue #128).
 *
 * Dipasang pada `/api/v1/cms-admin-corrections` — prefix yang SENGAJA berbeda
 * dari seluruh jalur review biasa. Koreksi hanya terbuka untuk Admin Global dan
 * hanya untuk Periode yang sudah DITUTUP; menaruhnya di prefix yang sama dengan
 * alur review akan menyamarkan perbedaan itu, dan menyamarkan justru yang paling
 * berbahaya di sini.
 *
 * Karena `requiresSensitiveMutationGuard` T04 mencocokkan prefix secara literal
 * (`/api/v1/cms-accounts`, `/api/v1/cms-credentials`, dan dua rute auth), prefix
 * ini TIDAK tercakup. Guard Origin/JSON karena itu dipasang EKSPLISIT di level
 * router, sama seperti router pengajuan akun (T05) dan permintaan reset (T06),
 * dan seluruh respons — termasuk galat — memakai `private, no-store`.
 *
 * HANYA SATU PERAN yang punya jalur ini. Tidak ada endpoint "koreksi" untuk
 * sekretaris, sehingga "sekretaris tidak dapat memulai koreksi" adalah fakta
 * yang dapat diperiksa pada routing, bukan janji pada UI.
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

/** Admin Global saja; koreksi tidak pernah tersedia untuk peran lain. */
const adminOnly = [requireCmsSession, requireCmsRole(CmsRole.ADMIN_GLOBAL)] as const;

const router = Router();

router.use(cmsSensitiveMutationGuard);
// Seluruh respons router ini memuat keputusan historis; tidak ada yang boleh di-cache.
router.use((_req, res, next) => {
  setPrivateNoStore(res);
  next();
});

/** Riwayat koreksi satu scope; dibatasi Komisariat–Periode pada query. */
router.get("/", ...adminOnly, asyncHandler(listCorrections));

/** Mulai koreksi: menulis jejak, BELUM mengubah data. */
router.post("/", ...adminOnly, noClientSecrets, asyncHandler(startCorrection));

/*
 * Data yang boleh dikoreksi pada satu Komisariat–Periode tertutup.
 *
 * WAJIB didaftarkan SEBELUM `/:id`, kalau tidak "periods" akan tertangkap
 * sebagai id koreksi dan permintaan ini selalu berakhir 404.
 */
router.get("/periods/:periodId/targets", ...adminOnly, asyncHandler(listCorrectionTargets));

/** Satu koreksi beserta before/after dan riwayat peristiwanya. */
router.get("/:id", ...adminOnly, asyncHandler(getCorrection));

/** Simpan perubahan sebagai USULAN; data terbit belum tersentuh. */
router.patch("/:id", ...adminOnly, noClientSecrets, asyncHandler(saveCorrection));

/** Terapkan: satu keputusan eksplisit, satu-satunya langkah yang menulis data. */
router.post("/:id/commit", ...adminOnly, noClientSecrets, asyncHandler(commitCorrection));

/** Batalkan koreksi yang belum diterapkan; data tidak pernah tersentuh. */
router.post("/:id/cancel", ...adminOnly, noClientSecrets, asyncHandler(cancelCorrection));

export default router;
