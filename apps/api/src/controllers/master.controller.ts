/*
 * Master data organisasi: periode dan divisi.
 *
 * Seluruh mutasi periode melewati gerbang lifecycle (`assertPeriodOpen`,
 * `periodClosureInventory`, `resolvePeriodWorkItem`): periode tertutup menolak
 * perubahan dengan 409, bukan 403. Inventaris penutupan mengumpulkan pekerjaan
 * yang belum selesai lintas modul lewat provider yang didaftarkan masing-masing
 * modul saat startup — menambah jenis pekerjaan baru berarti mendaftarkan
 * provider, bukan menyunting berkas ini.
 */import { Prisma } from "@prisma/client";
import { Response } from "express";
import { canonicalResourceIdSchema, divisionWriteSchema, periodWriteSchema } from "@repo/types";
import { prisma } from "../lib/prisma";
import { ApiError } from "../lib/api-error";
import {
  assertPeriodOpen,
  isPeriodWorkKind,
  periodClosureInventory,
  periodWorkKinds,
  resolvePeriodWorkItem,
} from "../services/period-lifecycle.service";
import { CmsRequest } from "../middlewares/cms-session.middleware";
import { sendSuccess } from "../middlewares/request-context.middleware";
import {
  copyDivisionNames,
  createScopedDivision,
  deleteScopedDivision,
  getDivisionSetup,
  renameScopedDivision,
} from "../services/division-master.service";
import {
  describePeriodUsage,
} from "../domain/master-data";
import { registerMembershipChangeInventory } from "../services/membership-change.service";

/*
 * Penutupan Periode WAJIB melihat pekerjaan Awardee yang belum selesai. Modul
 * usulan Awardee mendaftarkan provider inventarisnya sebagai efek samping
 * pemuatan modul, tetapi ketergantungan pada urutan impor itu rapuh: bila suatu
 * saat `master.route` dimuat tanpa `membership.route`, penutupan akan
 * melaporkan "tidak ada pekerjaan" secara diam-diam.
 *
 * Pemanggilannya idempoten (dijaga flag di modul pemilik), jadi menegaskannya di
 * sini hanya menutup celah urutan impor tanpa menggandakan provider.
 * Pendaftaran ini sengaja ada di controller, bukan di `period-lifecycle.service`,
 * supaya service lifecycle tidak bergantung pada modul domain Awardee.
 */
registerMembershipChangeInventory();

/*
 * Master data Komisariat → Periode → Divisi (keputusan pemilik produk:
 * periode baru harus dapat disiapkan lewat UI, tanpa coding).
 *
 * Baca daftar master tetap publik dan bentuknya tidak berubah supaya konsumen
 * lama (mis. scripts/e2e-smoke.mjs) tidak putus.
 *
 * Kewenangan tulis:
 * - Periode + lifecycle: hanya ADMIN_GLOBAL.
 * - Divisi (buat/salin/ubah nama/hapus): ADMIN_GLOBAL lintas scope dan
 *   SEKRETARIS_UMUM hanya pada Komisariat–Periode penugasannya. Scope tidak
 *   pernah dipercaya dari client; ia diturunkan dari assignment akun.
 * - SEKRETARIS_DIVISI tidak pernah menjadi pengelola master, bahkan bila UI
 *   dilewati dan API dipanggil langsung.
 *
 * Tidak ada operasi yang menghapus data turunan secara cascade: Periode/Divisi
 * yang masih dipakai ditolak dengan pesan yang menyebut pemakainya.
 */

const validationError = (message: string, fields?: Record<string, string[]>) =>
  new ApiError("VALIDATION_ERROR", message, 400, fields);

/**
 * Terjemahkan pelanggaran unique constraint Prisma (P2002) menjadi 409 yang
 * ramah.
 *
 * Cek `findFirst` sebelum menulis menangani alur normal, tetapi dua admin yang
 * menekan Simpan bersamaan bisa sama-sama lolos cek lalu bertabrakan di index
 * unik. Tanpa pemetaan ini, pengguna melihat pesan Inggris generik dari error
 * handler alih-alih penjelasan yang dapat ditindaklanjuti.
 */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { code?: unknown }).code === "P2002";

const createWithUniqueGuard = async <T>(
  operation: () => Promise<T>,
  conflictMessage: string,
): Promise<T> => {
  try {
    return await operation();
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ApiError("CONFLICT", conflictMessage, 409);
    throw error;
  }
};

const audit = async (
  req: CmsRequest,
  action: string,
  entity: string,
  entityId: string,
  scope: { commissariatId?: string; periodId?: string; divisionId?: string } = {},
  db: Prisma.TransactionClient = prisma,
) => {
  await db.auditEvent.create({
    data: {
      cmsAccountId: req.cmsSession!.cmsAccount.id,
      action,
      entity,
      entityId,
      ...scope,
    },
  });
};

export const getCanonicalMasters = async (_req: CmsRequest, res: Response) => {
  const commissariats = await prisma.commissariat.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    include: {
      periods: {
        orderBy: { label: "desc" },
        include: {
          divisions: {
            orderBy: { name: "asc" },
            select: { id: true, name: true },
          },
        },
      },
    },
  });
  return sendSuccess(
    res,
    commissariats.map((item) => ({
      id: item.id,
      slug: item.slug,
      name: item.name,
      periods: item.periods.map((period) => ({
        id: period.id,
        label: period.label,
        lifecycleStatus: period.lifecycleStatus,
        closedAt: period.closedAt,
        divisions: period.divisions,
      })),
    })),
  );
};

/** Buat Periode baru pada satu komisariat. */
export const createPeriod = async (req: CmsRequest, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;

  const commissariatId = canonicalResourceIdSchema.safeParse(
    body.commissariatId,
  );
  if (!commissariatId.success)
    throw validationError("commissariatId tidak valid.", {
      commissariatId: ["commissariatId harus berupa UUID komisariat."],
    });

  const parsed = periodWriteSchema.safeParse({ label: body.label });
  if (!parsed.success)
    throw validationError(
      "Label periode harus berformat YYYY/YYYY, mis. 2026/2027.",
      { label: ["Format label periode adalah YYYY/YYYY."] },
    );

  const commissariat = await prisma.commissariat.findUnique({
    where: { id: commissariatId.data },
    select: { id: true },
  });
  if (!commissariat)
    throw new ApiError("NOT_FOUND", "Komisariat tidak ditemukan.", 404);

  const label = parsed.data.label;
  const duplicate = await prisma.period.findFirst({
    where: { commissariatId: commissariat.id, label },
    select: { id: true },
  });
  if (duplicate)
    throw new ApiError(
      "CONFLICT",
      `Periode ${label} sudah ada pada komisariat ini.`,
      409,
    );

  const period = await createWithUniqueGuard(
    () =>
      prisma.period.create({
        data: { commissariatId: commissariat.id, label },
        select: { id: true, label: true, commissariatId: true },
      }),
    `Periode ${label} sudah ada pada komisariat ini.`,
  );
  await audit(req, "PERIOD_CREATED", "PERIOD", period.id, {
    commissariatId: commissariat.id,
    periodId: period.id,
  });
  return sendSuccess(res, period);
};

/** Hapus Periode hanya bila tidak ada satu pun data yang bergantung padanya. */
export const deletePeriod = async (req: CmsRequest, res: Response) => prisma.$transaction(async (tx) => {
  const period = await tx.period.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      label: true,
      commissariatId: true,
      _count: {
        select: {
          divisions: true,
          memberships: true,
          programs: true,
          importPreviews: true,
          assignments: true,
          importAliases: true,
        },
      },
    },
  });
  if (!period)
    throw new ApiError("NOT_FOUND", "Periode tidak ditemukan.", 404);
  await assertPeriodOpen(period.id, tx);

  const usage = describePeriodUsage({
    divisions: period._count.divisions,
    memberships: period._count.memberships,
    programs: period._count.programs,
    importPreviews: period._count.importPreviews,
    assignments: period._count.assignments,
    importAliases: period._count.importAliases,
  });
  if (usage)
    throw new ApiError(
      "CONFLICT",
      `Periode ${period.label} masih dipakai (${usage}). Hapus atau pindahkan data tersebut lebih dulu; penghapusan periode tidak menghapus data turunannya.`,
      409,
    );

  await tx.period.delete({ where: { id: period.id } });
  await audit(req, "PERIOD_DELETED", "PERIOD", period.id, {
    commissariatId: period.commissariatId,
  }, tx);
  return { id: period.id };
}).then((result) => sendSuccess(res, result));

/** Buat Divisi pada satu Periode; Periode wajib milik komisariat tersebut.
 *
 * Bentuk request tetap ketat: `name`, `commissariatId`, dan `periodId` wajib
 * dikirim. Sekretaris umum mengirim scope penugasannya sendiri, lalu service
 * memverifikasi bahwa scope itu memang penugasannya — scope dari client tidak
 * pernah menjadi dasar kewenangan. Admin Global tetap lintas scope.
 */
export const createDivision = async (req: CmsRequest, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const parsed = divisionWriteSchema.safeParse({
    name: body.name,
    commissariatId: body.commissariatId,
    periodId: body.periodId,
  });
  if (!parsed.success)
    throw validationError("name, commissariatId, dan periodId wajib valid.", {
      name: ["Nama Divisi wajib diisi."],
      commissariatId: ["commissariatId harus berupa UUID komisariat."],
      periodId: ["periodId harus berupa UUID periode."],
    });

  // Service yang menentukan scope yang sah dan memastikan Periode benar-benar
  // milik Komisariat tersebut di dalam transaksi ber-lock, sehingga permintaan
  // di luar penugasan tidak pernah membocorkan keberadaan scope lain.
  const division = await createScopedDivision(req.cmsSession!, parsed.data);
  return sendSuccess(res, division);
};

/** Ganti nama Divisi tanpa mengubah identitas/scope-nya (PATCH). */
export const renameDivision = async (req: CmsRequest, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const divisionId = canonicalResourceIdSchema.safeParse(req.params.id);
  if (!divisionId.success)
    throw validationError("ID Divisi tidak valid.", {
      id: ["ID Divisi harus berupa UUID."],
    });

  const division = await renameScopedDivision(req.cmsSession!, divisionId.data, {
    name: body.name,
    commissariatId: body.commissariatId,
    periodId: body.periodId,
    expectedNameKey: body.expectedNameKey,
  });
  return sendSuccess(res, division);
};

/** Hapus Divisi hanya bila tidak ada Membership/ProgramKerja/penugasan/alias/
 * pratinjau impor/histori keputusan yang menunjuknya.
 */
export const deleteDivision = async (req: CmsRequest, res: Response) => {
  const divisionId = canonicalResourceIdSchema.safeParse(req.params.id);
  if (!divisionId.success)
    throw validationError("ID Divisi tidak valid.", {
      id: ["ID Divisi harus berupa UUID."],
    });
  const result = await deleteScopedDivision(req.cmsSession!, divisionId.data);
  return sendSuccess(res, result);
};

/**
 * Salin NAMA Divisi dari satu Periode sumber ke Periode tujuan pada komisariat
 * yang sama. Idempoten: nama yang sudah ada di tujuan dilewati, tidak ditimpa,
 * dan nama baru tidak pernah dikarang.
 */
export const copyDivisions = async (req: CmsRequest, res: Response) => {
  const targetPeriodId = canonicalResourceIdSchema.safeParse(req.params.id);
  if (!targetPeriodId.success)
    throw validationError("ID Periode tujuan tidak valid.", {
      id: ["ID Periode harus berupa UUID."],
    });
  const body = (req.body ?? {}) as Record<string, unknown>;
  const result = await copyDivisionNames(req.cmsSession!, targetPeriodId.data, {
    fromPeriodId: body.fromPeriodId,
  });
  return sendSuccess(res, result);
};

/**
 * Setup/kesiapan Divisi ber-scope untuk halaman kepengurusan.
 *
 * Hanya memuat satu Komisariat–Periode: Sekretaris umum selalu mendapat
 * penugasannya, Admin Global memilih scope nyata. Panel kesiapan memisahkan
 * lifecycle, jumlah Divisi, akun, dan konten terbit — tidak ada satu badge
 * yang mencampur keempatnya.
 */
export const getDivisionSetupPayload = async (req: CmsRequest, res: Response) => {
  const query = (req.query ?? {}) as Record<string, unknown>;
  const periodId = typeof query.periodId === "string" ? query.periodId : undefined;
  const commissariatId =
    typeof query.commissariatId === "string" ? query.commissariatId : undefined;
  const payload = await getDivisionSetup(req.cmsSession!, { periodId, commissariatId });
  res.setHeader("Cache-Control", "private, no-store");
  return sendSuccess(res, payload);
};

/** Read-only inventory; closure re-reads it under the same lock as all writers.
 * Every item/record carries the resolver kind that owns it, so a
 * provider-registered blocker never renders as an unlabelled dead end.
 */
export const getPeriodClosureInventory = async (req: CmsRequest, res: Response) => {
  const result = await prisma.$transaction(async (tx) => {
    const period = await tx.period.findUnique({ where: { id: req.params.id } });
    if (!period) throw new ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
    return { period: { id: period.id, label: period.label, lifecycleStatus: period.lifecycleStatus, closedAt: period.closedAt }, ...await periodClosureInventory(tx, period.id) };
  });
  res.setHeader('Cache-Control', 'private, no-store');
  return sendSuccess(res, result);
};

export const closePeriod = async (req: CmsRequest, res: Response) => {
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!reason || reason.length > 2000) throw validationError('Alasan penutupan wajib diisi (maksimal 2000 karakter).', { reason: ['REQUIRED_MAX_2000'] });
  const result = await prisma.$transaction(async (tx) => {
    const period = await assertPeriodOpen(req.params.id, tx);
    const inventory = await periodClosureInventory(tx, period.id);
    if (inventory.unresolvedCount) throw new ApiError('CONFLICT', `Periode belum dapat ditutup: ${inventory.items.filter(item => item.count).map(item => `${item.label}: ${item.count}`).join('; ')}. Selesaikan pekerjaan atau tunggu pratinjau kedaluwarsa, lalu periksa lagi.`, 409);
    const closed = await tx.period.update({ where: { id: period.id }, data: { lifecycleStatus: 'CLOSED', closedAt: new Date(), closedByAccountId: req.cmsSession!.cmsAccountId, closureReason: reason } });
    await tx.auditEvent.create({ data: { cmsAccountId: req.cmsSession!.cmsAccountId, action: 'PERIOD_CLOSED', entity: 'PERIOD', entityId: period.id, commissariatId: period.commissariatId, periodId: period.id, oldStatus: 'OPEN', newStatus: 'CLOSED', metadata: { reason, before: { lifecycleStatus: 'OPEN' }, after: { lifecycleStatus: 'CLOSED', closedAt: closed.closedAt?.toISOString() ?? null }, inventory: inventory.items } } });
    return { id: closed.id, lifecycleStatus: closed.lifecycleStatus, closedAt: closed.closedAt };
  });
  return sendSuccess(res, result);
};

/** Explicit, per-record abandonment before closure; never changes live publication.
 * Submitted/approved work must go through its ordinary review/publish flow.
 *
 * The kind is NOT hardcoded here: `period-lifecycle.service` owns the resolver
 * registry, so a module that registers its own inventory provider (T05 account
 * requests, T07 Awardee proposals) also registers how its blocker is abandoned
 * and this controller needs no edit.
 */
export const resolvePeriodWork = async (req: CmsRequest, res: Response) => {
  const { kind, id } = req.body ?? {};
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (!isPeriodWorkKind(kind) || !canonicalResourceIdSchema.safeParse(id).success || !reason || reason.length > 2000)
    throw validationError(`Pilih pekerjaan (${periodWorkKinds().join(', ')}) dan isi alasan pengarsipan (maksimal 2000 karakter).`);
  const result = await prisma.$transaction(async (tx) => {
    const period = await assertPeriodOpen(req.params.id, tx);
    const outcome = await resolvePeriodWorkItem({ db: tx, kind, id, reason, periodId: period.id, accountId: req.cmsSession!.cmsAccountId });
    if (outcome.changed !== 1) throw new ApiError('CONFLICT', 'Pekerjaan berubah atau harus diproses melalui persetujuan biasa. Muat ulang inventaris.', 409);
    await tx.auditEvent.create({ data: { cmsAccountId: req.cmsSession!.cmsAccountId, action: 'PERIOD_WORK_RESOLVED', entity: outcome.entity, entityId: id, periodId: period.id, commissariatId: period.commissariatId, newStatus: outcome.nextStatus ?? null, metadata: { reason, kind, before: JSON.parse(JSON.stringify(outcome.before ?? null)), after: JSON.parse(JSON.stringify(outcome.after ?? null)) } } });
    return { id, kind };
  });
  return sendSuccess(res, result);
};

/** Assignment is immutable read context; a history filter never replaces it. */
export const getCmsPeriodContext = async (req: CmsRequest, res: Response) => {
  const account = req.cmsSession!.cmsAccount;
  const assignment = account.assignments[0];
  if (account.role === 'ADMIN_GLOBAL') return sendSuccess(res, { role: account.role, commissariat: null, period: null, division: null });
  if (!assignment?.commissariatId || !assignment.periodId) throw new ApiError('FORBIDDEN', 'No active CMS assignment.', 403);
  const [period, commissariat, division] = await Promise.all([
    prisma.period.findUnique({ where: { id: assignment.periodId }, select: { id: true, label: true, lifecycleStatus: true } }),
    prisma.commissariat.findUnique({ where: { id: assignment.commissariatId }, select: { id: true, name: true } }),
    assignment.divisionId ? prisma.division.findUnique({ where: { id: assignment.divisionId }, select: { id: true, name: true } }) : null,
  ]);
  res.setHeader('Cache-Control', 'private, no-store');
  return sendSuccess(res, { role: account.role, period, commissariat, division });
};
