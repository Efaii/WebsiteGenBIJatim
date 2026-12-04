/*
 * Daftar periode yang boleh tampil di permukaan publik.
 *
 * Menerima penyaring opsional `content` (`awardee` | `program`) dan
 * `commissariatSlug`. Nilai di luar itu ditolak 400 alih-alih diabaikan,
 * supaya salah ketik parameter tidak diam-diam mengembalikan periode yang
 * salah lingkup.
 */import { Request, Response } from 'express';
import { ApiError } from '../lib/api-error';
import { sendSuccess } from '../middlewares/request-context.middleware';
import { getPublicPeriodSelection } from '../services/public-periods.service';

export const listPublicPeriods = async (req: Request, res: Response) => {
  const content = req.query.content;
  if (content !== undefined && content !== 'awardee' && content !== 'program') {
    throw new ApiError('VALIDATION_ERROR', 'content harus awardee atau program.', 400);
  }
  const slug = req.query.commissariatSlug;
  if (slug !== undefined && (typeof slug !== 'string' || !slug.trim())) {
    throw new ApiError('VALIDATION_ERROR', 'commissariatSlug harus berupa teks.', 400);
  }
  return sendSuccess(res, await getPublicPeriodSelection({
    content,
    commissariatSlug: typeof slug === 'string' ? slug.trim() : undefined,
  }));
};
