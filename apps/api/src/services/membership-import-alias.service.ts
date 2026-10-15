import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { assertPeriodMutationAccess } from './period-lifecycle.service';
import { ApiError } from '../lib/api-error';
import { CmsSession } from '../middlewares/cms-session.middleware';
import {
  importRawValueKey,
  normalizeImportRawValue,
  planImportAliasPromotion,
  type ImportAliasPromotion,
  type ImportApprovedAlias,
  type ImportDivisionCatalogEntry,
  type ImportPreviewMapping,
} from '../domain/membership-import';

/*
 * Alias pemetaan nilai impor (T08 / #122).
 *
 * DUA JALUR, DENGAN KEWENANGAN YANG BERBEDA — dan perbedaannya disengaja:
 *
 * 1. `reviewImportAlias` — kewenangan review Admin Global yang SUDAH ADA,
 *    dipertahankan apa adanya. Admin dapat menyetujui pemetaan kapan saja,
 *    termasuk sebelum ada batch. Ini bukan prasyarat terselubung bagi
 *    Sekretaris umum: batch dapat disimpan dan diajukan tanpa langkah ini.
 *
 * 2. `promoteImportMappingsTx` — promosi otomatis dari pilihan yang DISETUJUI
 *    bersama batch. Hanya dipanggil dari jalur persetujuan batch, di dalam
 *    transaksi yang sama. Pilihan draft/ditolak tidak pernah melewatinya,
 *    sehingga tidak pernah menjadi alias tepercaya untuk impor berikutnya
 *    maupun untuk scope lain.
 *
 * Alias SELALU terikat Komisariat–Periode. Alias lintas scope (dua kolom
 * `null`) hanya dapat lahir dari review Admin eksplisit di jalur 1; promosi
 * otomatis tidak pernah membuatnya.
 */

type Database = Prisma.TransactionClient;

const ALIAS_KIND_DIVISION = 'DIVISION';

const scopeValuesOrThrow = (input: {
  commissariatId?: string | null;
  periodId?: string | null;
}): { commissariatId: string; periodId: string } => {
  if (!input.commissariatId || !input.periodId)
    throw new ApiError(
      'VALIDATION_ERROR',
      'Division mappings require commissariat and period scope.',
      400,
      { scope: ['INVALID_SCOPE'] },
    );
  return { commissariatId: input.commissariatId, periodId: input.periodId };
};

/**
 * Review pemetaan oleh Admin Global (kontrak lama, dipertahankan).
 *
 * Satu-satunya jalur yang boleh membuat alias tanpa scope Komisariat–Periode,
 * dan hanya karena Admin memintanya secara eksplisit.
 */
export const reviewImportAlias = async (
  session: CmsSession,
  input: {
    kind: string;
    rawValue: string;
    commissariatId?: string;
    periodId?: string;
    divisionId?: string;
  },
) => {
  if (session.cmsAccount.role !== 'ADMIN_GLOBAL')
    throw new ApiError('FORBIDDEN', 'Only ADMIN_GLOBAL can review import mappings.', 403);
  const rawValue = normalizeImportRawValue(input.rawValue);
  if (!rawValue)
    throw new ApiError(
      'VALIDATION_ERROR',
      'Nilai mentah pemetaan tidak boleh kosong.',
      400,
      { rawValue: ['REQUIRED'] },
    );
  return prisma.$transaction(async (tx) => {
    if (input.periodId)
      await assertPeriodMutationAccess(
        session,
        { commissariatId: input.commissariatId, periodId: input.periodId },
        tx,
      );
    if (input.kind === ALIAS_KIND_DIVISION) {
      if (!input.commissariatId || !input.periodId || !input.divisionId)
        throw new ApiError('VALIDATION_ERROR', 'Division mappings require commissariat, period, and division scope.', 400, { scope: ['INVALID_SCOPE'] });
      const division = await tx.division.findFirst({ where: { id: input.divisionId, commissariatId: input.commissariatId, periodId: input.periodId } });
      if (!division) throw new ApiError('VALIDATION_ERROR', 'Division mapping is outside the selected scope.', 400, { divisionId: ['INVALID_DIVISION'] });
    }
    if (input.periodId && input.commissariatId) {
      const period = await tx.period.findFirst({ where: { id: input.periodId, commissariatId: input.commissariatId } });
      if (!period) throw new ApiError('VALIDATION_ERROR', 'Alias scope is invalid.', 400, { scope: ['INVALID_SCOPE'] });
    }
    const where = { kind: input.kind, rawValue, commissariatId: input.commissariatId ?? null, periodId: input.periodId ?? null };
    const existing = await tx.membershipImportAlias.findFirst({ where });
    const alias = existing
      ? await tx.membershipImportAlias.update({ where: { id: existing.id }, data: { divisionId: input.divisionId, approved: true, reviewedBy: session.cmsAccount.id, reviewedAt: new Date() } })
      : await tx.membershipImportAlias.create({ data: { ...input, rawValue, approved: true, reviewedBy: session.cmsAccount.id, reviewedAt: new Date() } });
    await tx.auditEvent.create({ data: { cmsAccountId: session.cmsAccount.id, action: 'IMPORT_MAPPING_REVIEWED', entity: 'MEMBERSHIP_IMPORT_ALIAS', entityId: alias.id, newStatus: 'APPROVED' } });
    return alias;
  });
};

/**
 * Alias DISETUJUI yang berlaku untuk satu scope impor.
 *
 * Hanya dua bentuk yang dibaca, dan keduanya dijelaskan ke pemanggil:
 * - alias terikat Komisariat–Periode ini (`scoped: true`);
 * - alias lintas scope yang dibuat Admin secara eksplisit (`scoped: false`).
 *
 * Alias milik Komisariat atau Periode lain TIDAK PERNAH ikut terbaca: pemetaan
 * tidak boleh bocor antar scope.
 */
export const readApprovedImportAliases = async (
  db: Database,
  input: { commissariatId: string; periodId: string },
): Promise<ImportApprovedAlias[]> => {
  const aliases = await db.membershipImportAlias.findMany({
    where: {
      kind: ALIAS_KIND_DIVISION,
      approved: true,
      divisionId: { not: null },
      OR: [
        { commissariatId: input.commissariatId, periodId: input.periodId },
        { commissariatId: null, periodId: null },
      ],
    },
    select: { rawValue: true, divisionId: true, commissariatId: true, periodId: true },
  });
  return aliases.map((alias) => ({
    rawValue: alias.rawValue,
    divisionId: alias.divisionId,
    scoped: Boolean(alias.commissariatId && alias.periodId),
  }));
};

/**
 * Promosikan pilihan pratinjau menjadi alias scope.
 *
 * SYARAT, dan sebabnya:
 * - hanya dipanggil dari jalur persetujuan batch, di dalam transaksi yang sama;
 * - target wajib Divisi scope ini (diperiksa lewat katalog yang diberikan),
 *   sehingga alias tidak pernah menunjuk Komisariat–Periode lain;
 * - `upsert`-nya idempoten: menyetujui ulang batch yang sama tidak menggandakan
 *   alias dan tidak menghapus keputusan Admin yang lebih baru.
 *
 * Nilai yang tujuannya di luar scope DIBUANG dan dilaporkan lewat `skipped`,
 * bukan ditulis sebagai alias: alias lintas scope adalah kebocoran yang tidak
 * dapat ditarik kembali oleh operator.
 */
export const promoteImportMappingsTx = async (
  tx: Database,
  session: CmsSession,
  input: {
    commissariatId: string;
    periodId: string;
    mappings: readonly ImportPreviewMapping[];
    catalog: readonly ImportDivisionCatalogEntry[];
  },
): Promise<{ promotions: ImportAliasPromotion[]; skipped: string[] }> => {
  const { commissariatId, periodId } = scopeValuesOrThrow(input);
  const promotions = planImportAliasPromotion({
    mappings: input.mappings,
    catalog: input.catalog,
  });
  const skipped = input.mappings
    .filter(
      (mapping) =>
        !promotions.some(
          (promotion) =>
            importRawValueKey(promotion.rawValue) ===
            importRawValueKey(mapping.rawValue),
        ),
    )
    .map((mapping) => normalizeImportRawValue(mapping.rawValue))
    .filter(Boolean);

  for (const promotion of promotions) {
    const existing = await tx.membershipImportAlias.findFirst({
      where: {
        kind: promotion.kind,
        rawValue: promotion.rawValue,
        commissariatId,
        periodId,
      },
      select: { id: true },
    });
    if (existing) {
      await tx.membershipImportAlias.update({
        where: { id: existing.id },
        data: {
          divisionId: promotion.divisionId,
          approved: true,
          reviewedBy: session.cmsAccount.id,
          reviewedAt: new Date(),
        },
      });
      continue;
    }
    await tx.membershipImportAlias.create({
      data: {
        kind: promotion.kind,
        rawValue: promotion.rawValue,
        commissariatId,
        periodId,
        divisionId: promotion.divisionId,
        approved: true,
        reviewedBy: session.cmsAccount.id,
        reviewedAt: new Date(),
      },
    });
  }

  if (promotions.length)
    await tx.auditEvent.create({
      data: {
        cmsAccountId: session.cmsAccount.id,
        action: 'IMPORT_MAPPING_PROMOTED',
        entity: 'MEMBERSHIP_IMPORT_ALIAS',
        entityId: promotions[0].divisionId,
        commissariatId,
        periodId,
        newStatus: 'APPROVED',
        metadata: {
          promoted: promotions.map((promotion) => ({
            rawValue: promotion.rawValue,
            divisionName: promotion.divisionName,
          })),
          skipped,
        },
      },
    });

  return { promotions, skipped };
};

/**
 * Tandai pilihan pratinjau sudah dipromosikan.
 *
 * Dipisahkan dari promosi supaya jejaknya terlihat pada pratinjau: reviewer
 * dapat melihat bahwa pilihan inilah yang menjadi alias tepercaya.
 */
export const markImportMappingsPromotedTx = async (
  tx: Database,
  previewId: string,
  now: Date,
): Promise<number> =>
  (
    await tx.membershipImportMapping.updateMany({
      where: { previewId, promotedAt: null },
      data: { promotedAt: now },
    })
  ).count;
