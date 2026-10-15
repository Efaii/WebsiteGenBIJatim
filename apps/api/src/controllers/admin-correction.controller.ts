import { Request, Response } from 'express';
import { ApiError } from '../lib/api-error';
import { CmsRequest } from '../middlewares/cms-session.middleware';
import { sendSuccess } from '../middlewares/request-context.middleware';
import {
  cancelAdminCorrection,
  commitAdminCorrection,
  getAdminCorrection,
  listAdminCorrectionTargets,
  listAdminCorrections,
  saveAdminCorrection,
  startAdminCorrection,
} from '../services/admin-correction.service';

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
const rejectClientSecrets = (body: unknown): void => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  for (const field of ['password', 'newPassword', 'temporaryPassword', 'token', 'secret']) {
    if (field in (body as Record<string, unknown>)) {
      throw new ApiError(
        'VALIDATION_ERROR',
        'Password tidak boleh dikirim dari client; koreksi tidak pernah menangani kredensial.',
        400,
        { [field]: ['NOT_ALLOWED'] },
      );
    }
  }
};

export const startCorrection = async (req: CmsRequest, res: Response) => {
  rejectClientSecrets(req.body);
  return sendSuccess(res, await startAdminCorrection(req.cmsSession!, req.body ?? {}));
};

export const listCorrections = async (req: Request, res: Response) => {
  const cms = req as CmsRequest;
  return sendSuccess(
    res,
    await listAdminCorrections(cms.cmsSession!, {
      commissariatId: typeof req.query.commissariatId === 'string' ? req.query.commissariatId : undefined,
      periodId: typeof req.query.periodId === 'string' ? req.query.periodId : undefined,
      limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined,
    }),
  );
};

export const getCorrection = async (req: CmsRequest, res: Response) =>
  sendSuccess(res, await getAdminCorrection(req.cmsSession!, req.params.id));

export const saveCorrection = async (req: CmsRequest, res: Response) => {
  rejectClientSecrets(req.body);
  return sendSuccess(res, await saveAdminCorrection(req.cmsSession!, req.params.id, req.body ?? {}));
};

export const commitCorrection = async (req: CmsRequest, res: Response) => {
  rejectClientSecrets(req.body);
  return sendSuccess(res, await commitAdminCorrection(req.cmsSession!, req.params.id));
};

export const cancelCorrection = async (req: CmsRequest, res: Response) => {
  rejectClientSecrets(req.body);
  return sendSuccess(res, await cancelAdminCorrection(req.cmsSession!, req.params.id, req.body ?? {}));
};

/**
 * Data yang boleh dikoreksi pada satu Komisariat–Periode tertutup.
 *
 * Terpisah dari `GET /` (riwayat koreksi) karena artinya berbeda: yang satu
 * menawarkan APA yang dapat diperbaiki, yang lain mencatat apa yang sudah
 * diputuskan. Hanya baris `PUBLISHED` pada Periode `CLOSED` yang ditawarkan,
 * sehingga daftar ini tidak pernah menampilkan sesuatu yang akan ditolak server.
 */
export const listCorrectionTargets = async (req: CmsRequest, res: Response) =>
  sendSuccess(
    res,
    await listAdminCorrectionTargets(req.cmsSession!, {
      periodId: req.params.periodId,
      kind: typeof req.query.kind === 'string' ? req.query.kind : undefined,
    }),
  );
