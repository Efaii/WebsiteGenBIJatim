"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCmsPeriodContext = exports.resolvePeriodWork = exports.closePeriod = exports.getPeriodClosureInventory = exports.getDivisionSetupPayload = exports.copyDivisions = exports.deleteDivision = exports.renameDivision = exports.createDivision = exports.deletePeriod = exports.createPeriod = exports.getCanonicalMasters = void 0;
const types_1 = require("@repo/types");
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const period_lifecycle_service_1 = require("../services/period-lifecycle.service");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const division_master_service_1 = require("../services/division-master.service");
const master_data_1 = require("../domain/master-data");
const membership_change_service_1 = require("../services/membership-change.service");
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
(0, membership_change_service_1.registerMembershipChangeInventory)();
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
const validationError = (message, fields) => new api_error_1.ApiError("VALIDATION_ERROR", message, 400, fields);
/**
 * Terjemahkan pelanggaran unique constraint Prisma (P2002) menjadi 409 yang
 * ramah.
 *
 * Cek `findFirst` sebelum menulis menangani alur normal, tetapi dua admin yang
 * menekan Simpan bersamaan bisa sama-sama lolos cek lalu bertabrakan di index
 * unik. Tanpa pemetaan ini, pengguna melihat pesan Inggris generik dari error
 * handler alih-alih penjelasan yang dapat ditindaklanjuti.
 */
const isUniqueViolation = (error) => typeof error === "object" &&
    error !== null &&
    error.code === "P2002";
const createWithUniqueGuard = async (operation, conflictMessage) => {
    try {
        return await operation();
    }
    catch (error) {
        if (isUniqueViolation(error))
            throw new api_error_1.ApiError("CONFLICT", conflictMessage, 409);
        throw error;
    }
};
const audit = async (req, action, entity, entityId, scope = {}, db = prisma_1.prisma) => {
    await db.auditEvent.create({
        data: {
            cmsAccountId: req.cmsSession.cmsAccount.id,
            action,
            entity,
            entityId,
            ...scope,
        },
    });
};
const getCanonicalMasters = async (_req, res) => {
    const commissariats = await prisma_1.prisma.commissariat.findMany({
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
    return (0, request_context_middleware_1.sendSuccess)(res, commissariats.map((item) => ({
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
    })));
};
exports.getCanonicalMasters = getCanonicalMasters;
/** Buat Periode baru pada satu komisariat. */
const createPeriod = async (req, res) => {
    const body = (req.body ?? {});
    const commissariatId = types_1.canonicalResourceIdSchema.safeParse(body.commissariatId);
    if (!commissariatId.success)
        throw validationError("commissariatId tidak valid.", {
            commissariatId: ["commissariatId harus berupa UUID komisariat."],
        });
    const parsed = types_1.periodWriteSchema.safeParse({ label: body.label });
    if (!parsed.success)
        throw validationError("Label periode harus berformat YYYY/YYYY, mis. 2026/2027.", { label: ["Format label periode adalah YYYY/YYYY."] });
    const commissariat = await prisma_1.prisma.commissariat.findUnique({
        where: { id: commissariatId.data },
        select: { id: true },
    });
    if (!commissariat)
        throw new api_error_1.ApiError("NOT_FOUND", "Komisariat tidak ditemukan.", 404);
    const label = parsed.data.label;
    const duplicate = await prisma_1.prisma.period.findFirst({
        where: { commissariatId: commissariat.id, label },
        select: { id: true },
    });
    if (duplicate)
        throw new api_error_1.ApiError("CONFLICT", `Periode ${label} sudah ada pada komisariat ini.`, 409);
    const period = await createWithUniqueGuard(() => prisma_1.prisma.period.create({
        data: { commissariatId: commissariat.id, label },
        select: { id: true, label: true, commissariatId: true },
    }), `Periode ${label} sudah ada pada komisariat ini.`);
    await audit(req, "PERIOD_CREATED", "PERIOD", period.id, {
        commissariatId: commissariat.id,
        periodId: period.id,
    });
    return (0, request_context_middleware_1.sendSuccess)(res, period);
};
exports.createPeriod = createPeriod;
/** Hapus Periode hanya bila tidak ada satu pun data yang bergantung padanya. */
const deletePeriod = async (req, res) => prisma_1.prisma.$transaction(async (tx) => {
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
        throw new api_error_1.ApiError("NOT_FOUND", "Periode tidak ditemukan.", 404);
    await (0, period_lifecycle_service_1.assertPeriodOpen)(period.id, tx);
    const usage = (0, master_data_1.describePeriodUsage)({
        divisions: period._count.divisions,
        memberships: period._count.memberships,
        programs: period._count.programs,
        importPreviews: period._count.importPreviews,
        assignments: period._count.assignments,
        importAliases: period._count.importAliases,
    });
    if (usage)
        throw new api_error_1.ApiError("CONFLICT", `Periode ${period.label} masih dipakai (${usage}). Hapus atau pindahkan data tersebut lebih dulu; penghapusan periode tidak menghapus data turunannya.`, 409);
    await tx.period.delete({ where: { id: period.id } });
    await audit(req, "PERIOD_DELETED", "PERIOD", period.id, {
        commissariatId: period.commissariatId,
    }, tx);
    return { id: period.id };
}).then((result) => (0, request_context_middleware_1.sendSuccess)(res, result));
exports.deletePeriod = deletePeriod;
/** Buat Divisi pada satu Periode; Periode wajib milik komisariat tersebut.
 *
 * Bentuk request tetap ketat: `name`, `commissariatId`, dan `periodId` wajib
 * dikirim. Sekretaris umum mengirim scope penugasannya sendiri, lalu service
 * memverifikasi bahwa scope itu memang penugasannya — scope dari client tidak
 * pernah menjadi dasar kewenangan. Admin Global tetap lintas scope.
 */
const createDivision = async (req, res) => {
    const body = (req.body ?? {});
    const parsed = types_1.divisionWriteSchema.safeParse({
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
    const division = await (0, division_master_service_1.createScopedDivision)(req.cmsSession, parsed.data);
    return (0, request_context_middleware_1.sendSuccess)(res, division);
};
exports.createDivision = createDivision;
/** Ganti nama Divisi tanpa mengubah identitas/scope-nya (PATCH). */
const renameDivision = async (req, res) => {
    const body = (req.body ?? {});
    const divisionId = types_1.canonicalResourceIdSchema.safeParse(req.params.id);
    if (!divisionId.success)
        throw validationError("ID Divisi tidak valid.", {
            id: ["ID Divisi harus berupa UUID."],
        });
    const division = await (0, division_master_service_1.renameScopedDivision)(req.cmsSession, divisionId.data, {
        name: body.name,
        commissariatId: body.commissariatId,
        periodId: body.periodId,
        expectedNameKey: body.expectedNameKey,
    });
    return (0, request_context_middleware_1.sendSuccess)(res, division);
};
exports.renameDivision = renameDivision;
/** Hapus Divisi hanya bila tidak ada Membership/ProgramKerja/penugasan/alias/
 * pratinjau impor/histori keputusan yang menunjuknya.
 */
const deleteDivision = async (req, res) => {
    const divisionId = types_1.canonicalResourceIdSchema.safeParse(req.params.id);
    if (!divisionId.success)
        throw validationError("ID Divisi tidak valid.", {
            id: ["ID Divisi harus berupa UUID."],
        });
    const result = await (0, division_master_service_1.deleteScopedDivision)(req.cmsSession, divisionId.data);
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.deleteDivision = deleteDivision;
/**
 * Salin NAMA Divisi dari satu Periode sumber ke Periode tujuan pada komisariat
 * yang sama. Idempoten: nama yang sudah ada di tujuan dilewati, tidak ditimpa,
 * dan nama baru tidak pernah dikarang.
 */
const copyDivisions = async (req, res) => {
    const targetPeriodId = types_1.canonicalResourceIdSchema.safeParse(req.params.id);
    if (!targetPeriodId.success)
        throw validationError("ID Periode tujuan tidak valid.", {
            id: ["ID Periode harus berupa UUID."],
        });
    const body = (req.body ?? {});
    const result = await (0, division_master_service_1.copyDivisionNames)(req.cmsSession, targetPeriodId.data, {
        fromPeriodId: body.fromPeriodId,
    });
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.copyDivisions = copyDivisions;
/**
 * Setup/kesiapan Divisi ber-scope untuk halaman kepengurusan.
 *
 * Hanya memuat satu Komisariat–Periode: Sekretaris umum selalu mendapat
 * penugasannya, Admin Global memilih scope nyata. Panel kesiapan memisahkan
 * lifecycle, jumlah Divisi, akun, dan konten terbit — tidak ada satu badge
 * yang mencampur keempatnya.
 */
const getDivisionSetupPayload = async (req, res) => {
    const query = (req.query ?? {});
    const periodId = typeof query.periodId === "string" ? query.periodId : undefined;
    const commissariatId = typeof query.commissariatId === "string" ? query.commissariatId : undefined;
    const payload = await (0, division_master_service_1.getDivisionSetup)(req.cmsSession, { periodId, commissariatId });
    res.setHeader("Cache-Control", "private, no-store");
    return (0, request_context_middleware_1.sendSuccess)(res, payload);
};
exports.getDivisionSetupPayload = getDivisionSetupPayload;
/** Read-only inventory; closure re-reads it under the same lock as all writers.
 * Every item/record carries the resolver kind that owns it, so a
 * provider-registered blocker never renders as an unlabelled dead end.
 */
const getPeriodClosureInventory = async (req, res) => {
    const result = await prisma_1.prisma.$transaction(async (tx) => {
        const period = await tx.period.findUnique({ where: { id: req.params.id } });
        if (!period)
            throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
        return { period: { id: period.id, label: period.label, lifecycleStatus: period.lifecycleStatus, closedAt: period.closedAt }, ...await (0, period_lifecycle_service_1.periodClosureInventory)(tx, period.id) };
    });
    res.setHeader('Cache-Control', 'private, no-store');
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.getPeriodClosureInventory = getPeriodClosureInventory;
const closePeriod = async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason || reason.length > 2000)
        throw validationError('Alasan penutupan wajib diisi (maksimal 2000 karakter).', { reason: ['REQUIRED_MAX_2000'] });
    const result = await prisma_1.prisma.$transaction(async (tx) => {
        const period = await (0, period_lifecycle_service_1.assertPeriodOpen)(req.params.id, tx);
        const inventory = await (0, period_lifecycle_service_1.periodClosureInventory)(tx, period.id);
        if (inventory.unresolvedCount)
            throw new api_error_1.ApiError('CONFLICT', `Periode belum dapat ditutup: ${inventory.items.filter(item => item.count).map(item => `${item.label}: ${item.count}`).join('; ')}. Selesaikan pekerjaan atau tunggu pratinjau kedaluwarsa, lalu periksa lagi.`, 409);
        const closed = await tx.period.update({ where: { id: period.id }, data: { lifecycleStatus: 'CLOSED', closedAt: new Date(), closedByAccountId: req.cmsSession.cmsAccountId, closureReason: reason } });
        await tx.auditEvent.create({ data: { cmsAccountId: req.cmsSession.cmsAccountId, action: 'PERIOD_CLOSED', entity: 'PERIOD', entityId: period.id, commissariatId: period.commissariatId, periodId: period.id, oldStatus: 'OPEN', newStatus: 'CLOSED', metadata: { reason, before: { lifecycleStatus: 'OPEN' }, after: { lifecycleStatus: 'CLOSED', closedAt: closed.closedAt?.toISOString() ?? null }, inventory: inventory.items } } });
        return { id: closed.id, lifecycleStatus: closed.lifecycleStatus, closedAt: closed.closedAt };
    });
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.closePeriod = closePeriod;
/** Explicit, per-record abandonment before closure; never changes live publication.
 * Submitted/approved work must go through its ordinary review/publish flow.
 *
 * The kind is NOT hardcoded here: `period-lifecycle.service` owns the resolver
 * registry, so a module that registers its own inventory provider (T05 account
 * requests, T07 Awardee proposals) also registers how its blocker is abandoned
 * and this controller needs no edit.
 */
const resolvePeriodWork = async (req, res) => {
    const { kind, id } = req.body ?? {};
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!(0, period_lifecycle_service_1.isPeriodWorkKind)(kind) || !types_1.canonicalResourceIdSchema.safeParse(id).success || !reason || reason.length > 2000)
        throw validationError(`Pilih pekerjaan (${(0, period_lifecycle_service_1.periodWorkKinds)().join(', ')}) dan isi alasan pengarsipan (maksimal 2000 karakter).`);
    const result = await prisma_1.prisma.$transaction(async (tx) => {
        const period = await (0, period_lifecycle_service_1.assertPeriodOpen)(req.params.id, tx);
        const outcome = await (0, period_lifecycle_service_1.resolvePeriodWorkItem)({ db: tx, kind, id, reason, periodId: period.id, accountId: req.cmsSession.cmsAccountId });
        if (outcome.changed !== 1)
            throw new api_error_1.ApiError('CONFLICT', 'Pekerjaan berubah atau harus diproses melalui persetujuan biasa. Muat ulang inventaris.', 409);
        await tx.auditEvent.create({ data: { cmsAccountId: req.cmsSession.cmsAccountId, action: 'PERIOD_WORK_RESOLVED', entity: outcome.entity, entityId: id, periodId: period.id, commissariatId: period.commissariatId, newStatus: outcome.nextStatus ?? null, metadata: { reason, kind, before: JSON.parse(JSON.stringify(outcome.before ?? null)), after: JSON.parse(JSON.stringify(outcome.after ?? null)) } } });
        return { id, kind };
    });
    return (0, request_context_middleware_1.sendSuccess)(res, result);
};
exports.resolvePeriodWork = resolvePeriodWork;
/** Assignment is immutable read context; a history filter never replaces it. */
const getCmsPeriodContext = async (req, res) => {
    const account = req.cmsSession.cmsAccount;
    const assignment = account.assignments[0];
    if (account.role === 'ADMIN_GLOBAL')
        return (0, request_context_middleware_1.sendSuccess)(res, { role: account.role, commissariat: null, period: null, division: null });
    if (!assignment?.commissariatId || !assignment.periodId)
        throw new api_error_1.ApiError('FORBIDDEN', 'No active CMS assignment.', 403);
    const [period, commissariat, division] = await Promise.all([
        prisma_1.prisma.period.findUnique({ where: { id: assignment.periodId }, select: { id: true, label: true, lifecycleStatus: true } }),
        prisma_1.prisma.commissariat.findUnique({ where: { id: assignment.commissariatId }, select: { id: true, name: true } }),
        assignment.divisionId ? prisma_1.prisma.division.findUnique({ where: { id: assignment.divisionId }, select: { id: true, name: true } }) : null,
    ]);
    res.setHeader('Cache-Control', 'private, no-store');
    return (0, request_context_middleware_1.sendSuccess)(res, { role: account.role, period, commissariat, division });
};
exports.getCmsPeriodContext = getCmsPeriodContext;
