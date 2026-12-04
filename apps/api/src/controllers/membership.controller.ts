/*
 * Proyeksi membership/Awardee untuk permukaan publik.
 *
 * Pasangan dari `membership-cms.controller.ts`, yang menangani sisi CMS dan
 * alur usulan perubahan. Berkas ini hanya membaca baris yang sudah terbit;
 * `projectPublicMembership` di `domain/public-membership.ts` yang menentukan
 * bentuk keluarannya dan diuji terpisah untuk stabilitas proyeksi.
 */import { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { sendSuccess } from '../middlewares/request-context.middleware';
import { projectPublicMembership } from '../domain/public-membership';
import { ApiError } from '../lib/api-error';
import { getPublicPeriodSelection, listRegisteredPeriodLabels } from '../services/public-periods.service';

export const listPublishedMemberships = async (req: Request, res: Response) => {
  const periodId = typeof req.query.periodId === 'string' ? req.query.periodId : undefined;
  const requested = typeof req.query.periodLabel === 'string' ? req.query.periodLabel.trim() : '';
  if (!periodId && requested && !(await listRegisteredPeriodLabels()).includes(requested)) {
    throw new ApiError('VALIDATION_ERROR', 'Periode tidak dikenal.', 400);
  }
  const periodLabel = requested || (periodId ? null : (await getPublicPeriodSelection({
    content: 'awardee',
    commissariatSlug: typeof req.query.commissariatSlug === 'string' ? req.query.commissariatSlug : undefined,
  })).defaultPeriod);
  const periodFilter = periodId ? { periodId } : periodLabel ? { period: { label: periodLabel } } : { id: { in: [] } };
  const items = await prisma.membership.findMany({
    where: {
      publicationStatus: 'PUBLISHED',
      membershipStatus: 'ACTIVE',
      ...(typeof req.query.commissariatId === 'string' ? { commissariatId: req.query.commissariatId } : {}),
      ...periodFilter,
      ...(typeof req.query.commissariatSlug === 'string' ? { commissariat: { slug: req.query.commissariatSlug } } : {}),
    },
    select: { id: true, name: true, position: true, studyProgram: true, division: { select: { name: true } }, commissariat: { select: { slug: true, name: true } }, period: { select: { label: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return sendSuccess(res, items.map(projectPublicMembership));
};
