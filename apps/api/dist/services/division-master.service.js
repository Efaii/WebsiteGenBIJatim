"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDivisionSetup = exports.readContentReadiness = exports.readAccountsReadiness = exports.registerDivisionAccountRequestProvider = exports.nameKeyCoverage = exports.copyDivisionNames = exports.deleteScopedDivision = exports.renameScopedDivision = exports.createScopedDivision = exports.withScopeMutation = exports.divisionScopeById = exports.resolveReadScope = exports.resolveManageScope = exports.requireDivisionMasterRole = exports.canManageDivisions = exports.requireDivisionName = exports.requireResourceId = exports.divisionReferenceCount = exports.countDivisionUsage = void 0;
const client_1 = require("@prisma/client");
const prisma_1 = require("../lib/prisma");
const api_error_1 = require("../lib/api-error");
const master_data_1 = require("../domain/master-data");
const cms_scope_service_1 = require("./cms-scope.service");
const period_lifecycle_service_1 = require("./period-lifecycle.service");
const EMPTY_USAGE = {
    memberships: 0,
    programs: 0,
    assignments: 0,
    importAliases: 0,
    importRows: 0,
    membershipChanges: 0,
    description: null,
};
const countDivisionUsage = async (db, divisionId) => {
    const [memberships, programs, assignments, importAliases, importRows, membershipChanges] = await Promise.all([
        db.membership.count({ where: { divisionId } }),
        db.programKerja.count({ where: { divisionId } }),
        // Penugasan yang sudah nonaktif tetap dihitung: histori akun tidak boleh
        // kehilangan rujukan Divisi-nya.
        db.cmsAssignment.count({ where: { divisionId } }),
        db.membershipImportAlias.count({ where: { divisionId } }),
        // `MembershipImportRow.mappedDivisionId` bukan foreign key, jadi baris
        // pratinjau harus dihitung eksplisit agar pemetaan lama tidak menggantung.
        db.membershipImportRow.count({ where: { mappedDivisionId: divisionId } }),
        db.membershipChange.count({ where: { divisionId } }),
    ]);
    return {
        memberships,
        programs,
        assignments,
        importAliases,
        importRows,
        membershipChanges,
        description: (0, master_data_1.describeDivisionUsage)({
            memberships,
            programs,
            assignments,
            importAliases,
            importRows,
            membershipChanges,
        }),
    };
};
exports.countDivisionUsage = countDivisionUsage;
const divisionReferenceCount = (usage) => usage.memberships +
    usage.programs +
    usage.assignments +
    usage.importAliases +
    usage.importRows +
    usage.membershipChanges;
exports.divisionReferenceCount = divisionReferenceCount;
const IN_USE_MESSAGE = (name, usage) => `Divisi "${name}" masih dipakai (${usage}). Pindahkan atau ganti data tersebut lebih dulu; penghapusan Divisi tidak pernah menghapus akun, Awardee, program, pratinjau, pemetaan, atau histori keputusannya.`;
const isUniqueViolation = (error) => typeof error === 'object' && error !== null && error.code === 'P2002';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Validasi bentuk ID di transport; nilai bukan UUID tidak pernah sampai ke query. */
const requireResourceId = (value, field) => {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value))
        throw new api_error_1.ApiError('VALIDATION_ERROR', `${field} tidak valid.`, 400, {
            [field]: [`${field} harus berupa UUID.`],
        });
    return value;
};
exports.requireResourceId = requireResourceId;
/** Validasi nama Divisi dan kembalikan nama tampilan + kunci normalisasinya. */
const requireDivisionName = (rawName, field = 'name') => {
    const inspection = (0, master_data_1.inspectDivisionName)(typeof rawName === 'string' ? rawName : '');
    if (inspection.problem) {
        const message = master_data_1.DIVISION_NAME_PROBLEM_MESSAGES[inspection.problem];
        throw new api_error_1.ApiError('VALIDATION_ERROR', message, 400, { [field]: [message] });
    }
    return inspection;
};
exports.requireDivisionName = requireDivisionName;
/** Akun yang boleh mengelola master Divisi: Admin Global dan Sekretaris umum. */
const canManageDivisions = (session) => session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL ||
    session.cmsAccount.role === client_1.CmsRole.SEKRETARIS_UMUM;
exports.canManageDivisions = canManageDivisions;
const requireDivisionMasterRole = (session) => {
    if (!(0, exports.canManageDivisions)(session))
        throw new api_error_1.ApiError('FORBIDDEN', 'Hanya Admin Global dan Sekretaris umum yang boleh mengelola master Divisi. Akun Sekretaris divisi tidak memiliki wewenang master.', 403);
};
exports.requireDivisionMasterRole = requireDivisionMasterRole;
/**
 * Tentukan scope tulis yang sah.
 *
 * Sekretaris umum SELALU memakai periode penugasannya; ID apa pun yang dikirim
 * client diabaikan dan scope yang menyimpang ditolak. Admin Global wajib
 * menyebut scope nyata secara eksplisit karena ia memang lintas komisariat.
 */
const resolveManageScope = (session, requested) => {
    (0, exports.requireDivisionMasterRole)(session);
    const periodId = typeof requested.periodId === 'string' ? requested.periodId : undefined;
    const commissariatId = typeof requested.commissariatId === 'string' ? requested.commissariatId : undefined;
    if (session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL) {
        if (!periodId || !commissariatId)
            throw new api_error_1.ApiError('VALIDATION_ERROR', 'Admin Global wajib memilih Komisariat dan Periode secara eksplisit.', 400, {
                periodId: ['Pilih Periode yang akan dikelola.'],
                commissariatId: ['Pilih Komisariat yang akan dikelola.'],
            });
        return { commissariatId, periodId };
    }
    const assignment = session.cmsAccount.assignments[0];
    if (!assignment?.commissariatId || !assignment.periodId)
        throw new api_error_1.ApiError('FORBIDDEN', 'Tidak ada penugasan Komisariat–Periode yang aktif.', 403);
    const assigned = {
        commissariatId: assignment.commissariatId,
        periodId: assignment.periodId,
    };
    if ((periodId && periodId !== assigned.periodId) ||
        (commissariatId && commissariatId !== assigned.commissariatId))
        throw new api_error_1.ApiError('FORBIDDEN', 'Scope yang diminta berada di luar penugasan akun ini. Master Divisi hanya dapat diubah pada Komisariat–Periode penugasan.', 403);
    return assigned;
};
exports.resolveManageScope = resolveManageScope;
/**
 * Scope baca: Admin Global bebas memilih, sekretaris tetap terikat penugasan.
 *
 * Sengaja tidak memakai `assertScopeAccess` untuk Admin Global, tetapi tetap
 * memvalidasi bahwa Periode benar-benar ada supaya tidak ada pembacaan scope
 * yang tidak nyata.
 */
const resolveReadScope = async (session, requested) => {
    (0, exports.requireDivisionMasterRole)(session);
    if (session.cmsAccount.role !== client_1.CmsRole.ADMIN_GLOBAL)
        return (0, exports.resolveManageScope)(session, requested);
    const periodId = typeof requested.periodId === 'string' ? requested.periodId : undefined;
    if (!periodId)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Pilih Periode yang akan diperiksa.', 400, {
            periodId: ['periodId wajib diisi.'],
        });
    const period = await prisma_1.prisma.period.findUnique({
        where: { id: periodId },
        select: { id: true, commissariatId: true },
    });
    if (!period)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan.', 404);
    if (typeof requested.commissariatId === 'string' &&
        requested.commissariatId !== period.commissariatId)
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Periode tersebut bukan milik Komisariat yang dipilih.', 400, { periodId: ['Periode milik komisariat lain.'] });
    return { commissariatId: period.commissariatId, periodId: period.id };
};
exports.resolveReadScope = resolveReadScope;
/**
 * Batasi pencarian ke scope yang boleh dilihat aktor ini.
 *
 * Sekretaris tidak boleh dapat membedakan "Divisi ada di scope lain" (403) dari
 * "Divisi tidak ada" (404); keduanya harus tampak sama. Karena itu pencariannya
 * langsung dibatasi ke penugasan akun, bukan disaring setelah baris terbaca.
 * Admin Global memang lintas scope dan tidak dibatasi.
 */
const scopeFilterFor = (session) => {
    if (session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL)
        return {};
    const assignment = session.cmsAccount.assignments[0];
    // Tanpa penugasan, filter sengaja tidak cocok dengan apa pun sehingga hasilnya
    // 404, bukan pembacaan lintas scope.
    return {
        commissariatId: assignment?.commissariatId ?? '__none__',
        periodId: assignment?.periodId ?? '__none__',
    };
};
/**
 * Batasi pencarian PERIODE ke jangkauan aktor.
 *
 * `scopeFilterFor` sengaja tidak dipakai di sini. Ia menyaring dengan kolom
 * `periodId`, yang dimiliki Divisi/Program/Membership tetapi TIDAK dimiliki
 * Periode: memakainya pada kueri Periode membuat Prisma menolak kueri
 * (`Unknown argument periodId`) sehingga permintaan yang sah gagal sebagai 400.
 *
 * Identitas scope sebuah Periode adalah barisnya sendiri, jadi target hanya
 * cocok bila ia memang periode penugasan aktor. Kunci `id` hanya dikembalikan
 * saat target TIDAK cocok — supaya `id` target yang diminta tetap menang saat
 * cocok, dan hasilnya tetap 404 (bukan 403) saat tidak cocok.
 */
const periodScopeFilterFor = (session, targetPeriodId) => {
    if (session.cmsAccount.role === client_1.CmsRole.ADMIN_GLOBAL)
        return {};
    const assignment = session.cmsAccount.assignments[0];
    if (!assignment?.periodId ||
        !assignment.commissariatId ||
        assignment.periodId !== targetPeriodId)
        return { id: '__none__' };
    return { commissariatId: assignment.commissariatId };
};
/** Scope canonical sebuah Divisi, sudah dibatasi ke jangkauan aktor. */
const divisionScopeById = async (divisionId, session) => {
    const division = await prisma_1.prisma.division.findFirst({
        where: { id: divisionId, ...scopeFilterFor(session) },
        select: { id: true, name: true, nameKey: true, commissariatId: true, periodId: true },
    });
    if (!division)
        throw new api_error_1.ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);
    return { commissariatId: division.commissariatId, periodId: division.periodId };
};
exports.divisionScopeById = divisionScopeById;
/**
 * Jalankan penulisan master Divisi di dalam SATU transaksi yang juga memegang
 * row lock Periode. Scope diperiksa lebih dulu supaya permintaan di luar
 * penugasan ditolak tanpa menahan lock Periode milik scope lain.
 */
const withScopeMutation = async (session, scope, operation) => {
    (0, cms_scope_service_1.assertScopeAccess)(session, scope, 'write');
    return prisma_1.prisma.$transaction(async (tx) => {
        // Row lock Periode dan seluruh penulisan callback berada di transaksi ini.
        const period = await (0, period_lifecycle_service_1.assertPeriodOpen)(scope.periodId, tx);
        if (period.commissariatId !== scope.commissariatId)
            throw new api_error_1.ApiError('VALIDATION_ERROR', 'Periode tersebut bukan milik Komisariat yang dipilih.', 400, { periodId: ['Periode milik komisariat lain.'] });
        return operation(tx, { id: period.id, label: period.label });
    });
};
exports.withScopeMutation = withScopeMutation;
const toDivisionView = (division, scope, usage, activeAccounts = 0) => ({
    id: division.id,
    name: division.name,
    nameKey: division.nameKey,
    effectiveNameKey: division.nameKey ?? (0, master_data_1.inspectDivisionName)(division.name).nameKey,
    commissariatId: scope.commissariatId,
    periodId: scope.periodId,
    usage,
    account: { activeAccounts },
    referenceCount: (0, exports.divisionReferenceCount)(usage),
});
const nameOwnersInScope = async (db, scope) => db.division.findMany({
    where: { commissariatId: scope.commissariatId, periodId: scope.periodId },
    select: { id: true, name: true, nameKey: true },
});
/**
 * Tolak permintaan yang menyebut Komisariat/Periode lain saat rename.
 *
 * Divisi tidak pernah berpindah scope — bahkan ketika belum dipakai — karena
 * tidak ada alur pemindahan dalam scope tiket ini. Permintaan seperti itu
 * ditolak eksplisit alih-alih diabaikan diam-diam.
 */
const rejectRelocation = (body, division) => {
    if ((typeof body.commissariatId === 'string' && body.commissariatId !== division.commissariatId) ||
        (typeof body.periodId === 'string' && body.periodId !== division.periodId))
        throw new api_error_1.ApiError('VALIDATION_ERROR', master_data_1.DIVISION_RELOCATION_MESSAGE, 400, {
            periodId: [master_data_1.DIVISION_RELOCATION_MESSAGE],
        });
};
/** Buat Divisi baru pada scope penugasan; tidak ada identitas yang disalin. */
const createScopedDivision = async (session, requested) => {
    const scope = (0, exports.resolveManageScope)(session, requested);
    const inspection = (0, exports.requireDivisionName)(requested.name);
    return (0, exports.withScopeMutation)(session, scope, async (tx, period) => {
        const owners = await nameOwnersInScope(tx, scope);
        if ((0, master_data_1.findDivisionNameConflict)({
            name: inspection.name,
            nameKey: inspection.nameKey,
            candidates: owners,
        })) {
            const message = (0, master_data_1.DIVISION_DUPLICATE_MESSAGE)(inspection.name, period.label);
            throw new api_error_1.ApiError('CONFLICT', message, 409, { name: [message] });
        }
        let created;
        try {
            created = await tx.division.create({
                data: {
                    name: inspection.name,
                    nameKey: inspection.nameKey,
                    commissariatId: scope.commissariatId,
                    periodId: scope.periodId,
                },
                select: { id: true, name: true, nameKey: true },
            });
        }
        catch (error) {
            // Unique index adalah penjaga sebenarnya terhadap dua permintaan bersamaan.
            const message = (0, master_data_1.DIVISION_DUPLICATE_MESSAGE)(inspection.name, period.label);
            if (isUniqueViolation(error))
                throw new api_error_1.ApiError('CONFLICT', message, 409, { name: [message] });
            throw error;
        }
        await tx.auditEvent.create({
            data: {
                cmsAccountId: session.cmsAccount.id,
                action: 'DIVISION_CREATED',
                entity: 'DIVISION',
                entityId: created.id,
                commissariatId: scope.commissariatId,
                periodId: scope.periodId,
                divisionId: created.id,
                metadata: {
                    source: 'SCRATCH',
                    after: { name: created.name, nameKey: created.nameKey },
                },
            },
        });
        return toDivisionView(created, scope, EMPTY_USAGE);
    });
};
exports.createScopedDivision = createScopedDivision;
/**
 * Ganti nama Divisi tanpa mengubah identitasnya.
 *
 * Nama adalah satu-satunya hal yang berubah: `id`, `commissariatId`, dan
 * `periodId` tidak pernah ditulis, sehingga akun, Membership, program, alias,
 * dan histori keputusan tetap menunjuk Divisi yang sama. Tidak ada
 * kesinambungan lintas periode yang disimpulkan dari kemiripan nama.
 */
const renameScopedDivision = async (session, divisionId, body) => {
    (0, exports.requireDivisionMasterRole)(session);
    // Pencarian sudah dibatasi ke jangkauan aktor: Divisi di scope lain tampak
    // "tidak ditemukan", bukan "terlarang", sehingga tidak ada kebocoran scope.
    const existing = await prisma_1.prisma.division.findFirst({
        where: { id: divisionId, ...scopeFilterFor(session) },
        select: { id: true, name: true, nameKey: true, commissariatId: true, periodId: true },
    });
    if (!existing)
        throw new api_error_1.ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);
    const scope = {
        commissariatId: existing.commissariatId,
        periodId: existing.periodId,
    };
    // Pemindahan scope ditolak di luar transaksi supaya permintaan seperti itu
    // tidak pernah menahan lock Periode. Pemeriksaan yang sama diulang di dalam
    // transaksi di bawah.
    rejectRelocation(body, existing);
    return (0, exports.withScopeMutation)(session, scope, async (tx, period) => {
        const current = await tx.division.findUnique({
            where: { id: divisionId },
            select: { id: true, name: true, nameKey: true, commissariatId: true, periodId: true },
        });
        if (!current)
            throw new api_error_1.ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);
        rejectRelocation(body, current);
        const inspection = (0, exports.requireDivisionName)(body.name);
        const currentKey = current.nameKey ?? (0, master_data_1.inspectDivisionName)(current.name).nameKey;
        // Simpan tanpa perubahan bukan kegagalan, tetapi juga tidak diaudit.
        if (inspection.name === current.name && current.nameKey === inspection.nameKey) {
            const usage = await (0, exports.countDivisionUsage)(tx, current.id);
            return toDivisionView(current, scope, usage);
        }
        const conflict = (0, master_data_1.findDivisionNameConflict)({
            name: inspection.name,
            nameKey: inspection.nameKey,
            candidates: await nameOwnersInScope(tx, scope),
            ignoreId: current.id,
        });
        // Kandidat `LEGACY_KEY` sengaja dibiarkan lewat: baris itu memakai nama
        // tampilan yang persis sama dan justru dirapikan oleh penulisan ini, jadi
        // unique index-lah yang memutuskan. `MISMATCH` adalah nama lain yang sudah
        // dipakai dan ditolak ramah sebelum menyentuh database.
        if (conflict?.kind === 'MISMATCH') {
            const message = (0, master_data_1.DIVISION_RENAME_CONFLICT_MESSAGE)(inspection.name, period.label);
            throw new api_error_1.ApiError('CONFLICT', message, 409, { name: [message] });
        }
        // Optimistic guard: nama yang sudah diubah orang lain tidak ditimpa.
        if (typeof body.expectedNameKey === 'string' && body.expectedNameKey !== currentKey)
            throw new api_error_1.ApiError('CONFLICT', master_data_1.DIVISION_STALE_WRITE_MESSAGE, 409);
        let updated;
        try {
            updated = await tx.division.update({
                where: { id: current.id },
                data: { name: inspection.name, nameKey: inspection.nameKey },
                select: { id: true, name: true, nameKey: true },
            });
        }
        catch (error) {
            const message = (0, master_data_1.DIVISION_RENAME_CONFLICT_MESSAGE)(inspection.name, period.label);
            if (isUniqueViolation(error))
                throw new api_error_1.ApiError('CONFLICT', message, 409, { name: [message] });
            throw error;
        }
        await tx.auditEvent.create({
            data: {
                cmsAccountId: session.cmsAccount.id,
                action: 'DIVISION_RENAMED',
                entity: 'DIVISION',
                entityId: updated.id,
                commissariatId: current.commissariatId,
                periodId: current.periodId,
                divisionId: updated.id,
                metadata: {
                    reason: 'Koreksi penamaan resmi setempat',
                    before: { name: current.name, nameKey: current.nameKey },
                    after: { name: updated.name, nameKey: updated.nameKey },
                    // Identitas dan scope dicatat sebagai bukti bahwa rename tidak
                    // memindahkan Divisi maupun memutus relasinya.
                    unchanged: {
                        id: current.id,
                        commissariatId: current.commissariatId,
                        periodId: current.periodId,
                    },
                },
            },
        });
        return toDivisionView(updated, scope, await (0, exports.countDivisionUsage)(tx, updated.id));
    });
};
exports.renameScopedDivision = renameScopedDivision;
/**
 * Hapus Divisi hanya bila benar-benar tidak dipakai.
 *
 * Pemakai dihitung di dalam transaksi yang sama dengan penghapusan supaya
 * referensi yang muncul bersamaan tidak menghasilkan Divisi menggantung.
 */
const deleteScopedDivision = async (session, divisionId) => {
    (0, exports.requireDivisionMasterRole)(session);
    const scope = await (0, exports.divisionScopeById)(divisionId, session);
    return (0, exports.withScopeMutation)(session, scope, async (tx) => {
        const current = await tx.division.findUnique({
            where: { id: divisionId },
            select: { id: true, name: true, commissariatId: true, periodId: true },
        });
        // Divisinya bisa hilang di antara pembacaan scope dan perolehan lock.
        if (!current)
            throw new api_error_1.ApiError('NOT_FOUND', 'Divisi tidak ditemukan.', 404);
        const usage = await (0, exports.countDivisionUsage)(tx, current.id);
        if (usage.description)
            throw new api_error_1.ApiError('CONFLICT', IN_USE_MESSAGE(current.name, usage.description), 409);
        // FK ber-`Restrict` adalah penjaga terakhir terhadap referensi yang muncul
        // setelah hitungan di atas; kegagalannya tidak boleh menjadi 500 generik.
        try {
            await tx.division.delete({ where: { id: current.id } });
        }
        catch (error) {
            if (isUniqueViolation(error))
                throw error;
            const code = error.code;
            if (code === 'P2003' || code === 'P2014')
                throw new api_error_1.ApiError('CONFLICT', IN_USE_MESSAGE(current.name, 'relasi baru yang muncul saat penghapusan'), 409);
            throw error;
        }
        await tx.auditEvent.create({
            data: {
                cmsAccountId: session.cmsAccount.id,
                action: 'DIVISION_DELETED',
                entity: 'DIVISION',
                entityId: current.id,
                commissariatId: current.commissariatId,
                periodId: current.periodId,
                divisionId: current.id,
                metadata: { before: { name: current.name }, usage },
            },
        });
        return { id: current.id, name: current.name };
    });
};
exports.deleteScopedDivision = deleteScopedDivision;
/**
 * Salin NAMA Divisi dari periode lain pada Komisariat yang sama.
 *
 * Yang dibuat hanya baris Divisi baru dengan ID baru; akun, Membership,
 * program, dokumen, alias, dan histori keputusan tidak pernah ikut tersalin.
 * Periode sumber boleh sudah ditutup karena hanya dibaca. Baris dibuat satu per
 * satu supaya bentrok unique index menjadi 409 yang ramah, bukan kegagalan
 * massal yang tidak jelas.
 */
const copyDivisionNames = async (session, targetPeriodId, body) => {
    (0, exports.requireDivisionMasterRole)(session);
    const fromPeriodId = (0, exports.requireResourceId)(body.fromPeriodId, 'fromPeriodId');
    // Pencarian tujuan dibatasi ke jangkauan aktor: periode tujuan di scope lain
    // tampak "tidak ditemukan", bukan "terlarang".
    const target = await prisma_1.prisma.period.findFirst({
        where: { id: targetPeriodId, ...periodScopeFilterFor(session, targetPeriodId) },
        select: { id: true, label: true, commissariatId: true },
    });
    if (!target)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tujuan tidak ditemukan.', 404);
    const scope = {
        commissariatId: target.commissariatId,
        periodId: target.id,
    };
    return (0, exports.withScopeMutation)(session, scope, async (tx, period) => {
        const source = await tx.period.findUnique({
            where: { id: fromPeriodId },
            select: { id: true, label: true, commissariatId: true },
        });
        if (!source)
            throw new api_error_1.ApiError('NOT_FOUND', 'Periode sumber tidak ditemukan.', 404);
        const rejection = (0, master_data_1.validatePeriodCopy)({
            targetPeriodId: period.id,
            sourcePeriodId: source.id,
            targetCommissariatId: scope.commissariatId,
            sourceCommissariatId: source.commissariatId,
        });
        if (rejection)
            throw new api_error_1.ApiError('VALIDATION_ERROR', master_data_1.PERIOD_COPY_REJECTION_MESSAGES[rejection], 400, {
                fromPeriodId: [master_data_1.PERIOD_COPY_REJECTION_MESSAGES[rejection]],
            });
        const [sourceDivisions, targetDivisions] = await Promise.all([
            tx.division.findMany({
                where: { periodId: source.id },
                select: { name: true },
                orderBy: [{ name: 'asc' }, { id: 'asc' }],
            }),
            tx.division.findMany({
                where: { periodId: period.id },
                select: { name: true },
                orderBy: [{ name: 'asc' }, { id: 'asc' }],
            }),
        ]);
        const plan = (0, master_data_1.planDivisionCopy)(sourceDivisions.map((division) => division.name), targetDivisions.map((division) => division.name));
        const created = [];
        for (const item of plan.create) {
            try {
                const row = await tx.division.create({
                    data: {
                        name: item.name,
                        nameKey: item.nameKey,
                        commissariatId: scope.commissariatId,
                        periodId: period.id,
                    },
                    select: { id: true, name: true },
                });
                created.push(row.name);
            }
            catch (error) {
                const message = (0, master_data_1.DIVISION_DUPLICATE_MESSAGE)(item.name, period.label);
                if (isUniqueViolation(error))
                    throw new api_error_1.ApiError('CONFLICT', message, 409, { name: [message] });
                throw error;
            }
        }
        await tx.auditEvent.create({
            data: {
                cmsAccountId: session.cmsAccount.id,
                action: 'PERIOD_DIVISIONS_COPIED',
                entity: 'PERIOD',
                entityId: period.id,
                commissariatId: scope.commissariatId,
                periodId: period.id,
                metadata: {
                    source: 'COPY_NAMES',
                    sourcePeriodId: source.id,
                    sourceLabel: source.label,
                    createdNames: created,
                    skippedNames: plan.skipped,
                    ignoredInvalid: plan.ignoredInvalid,
                    // Bukti eksplisit bahwa hanya nama yang disalin.
                    copied: 'NAMES_ONLY',
                },
            },
        });
        return {
            targetPeriodId: period.id,
            targetLabel: period.label,
            sourcePeriodId: source.id,
            sourceLabel: source.label,
            created: created.length,
            skipped: plan.skipped.length,
            ignoredInvalid: plan.ignoredInvalid,
            createdNames: created,
            skippedNames: plan.skipped,
        };
    });
};
exports.copyDivisionNames = copyDivisionNames;
/** Cakupan `nameKey` pada satu Komisariat–Periode; `missing > 0` berarti
 * unique index belum menjaga seluruh baris dan backfill belum dijalankan.
 */
const nameKeyCoverage = async (db, scope) => {
    const where = { commissariatId: scope.commissariatId, periodId: scope.periodId };
    const [total, missing] = await Promise.all([
        db.division.count({ where }),
        db.division.count({ where: { ...where, nameKey: null } }),
    ]);
    return { total, keyed: total - missing, missing, complete: missing === 0 };
};
exports.nameKeyCoverage = nameKeyCoverage;
let accountRequestProvider = null;
const registerDivisionAccountRequestProvider = (provider) => {
    if (accountRequestProvider)
        throw new Error('Division account request provider is already registered.');
    accountRequestProvider = provider;
};
exports.registerDivisionAccountRequestProvider = registerDivisionAccountRequestProvider;
const ACCOUNT_FACT_NOTE = 'Akun dihitung dari penugasan CMS aktif pada Komisariat–Periode ini. Persetujuan pengajuan, ketersediaan kredensial, dan penggantian password pertama adalah fakta terpisah yang belum termasuk di sini.';
const countActiveDivisionAccounts = async (db, scope) => db.cmsAssignment.findMany({
    where: {
        commissariatId: scope.commissariatId,
        periodId: scope.periodId,
        active: true,
        cmsAccount: { status: 'ACTIVE', role: client_1.CmsRole.SEKRETARIS_DIVISI },
    },
    select: { divisionId: true, cmsAccountId: true },
});
const readAccountsReadiness = async (db, scope, divisions) => {
    try {
        const rows = await countActiveDivisionAccounts(db, scope);
        const activeAccounts = new Set(rows.map((row) => row.cmsAccountId)).size;
        let pendingRequests = null;
        if (accountRequestProvider) {
            const facts = await accountRequestProvider(db, scope);
            pendingRequests = facts.pendingRequests;
        }
        const summary = (0, master_data_1.summarizeAccountReadiness)(divisions, divisions.map((division) => ({
            divisionId: division.id,
            activeAccounts: new Set(rows.filter((row) => row.divisionId === division.id).map((row) => row.cmsAccountId)).size,
            pendingRequests,
            unavailable: false,
        })), { periodAccountCount: activeAccounts, pendingRequests });
        return {
            approvedDivisions: summary.count,
            activeAccounts,
            pendingRequests: summary.pendingRequests,
            unavailable: false,
            divisionsWithoutAccount: summary.divisionsWithoutAccount,
            note: ACCOUNT_FACT_NOTE,
        };
    }
    catch {
        // Pembacaan yang gagal TIDAK boleh menjadi angka nol yang terlihat seperti
        // "belum ada akun".
        return {
            approvedDivisions: null,
            activeAccounts: null,
            pendingRequests: null,
            unavailable: true,
            divisionsWithoutAccount: [],
            note: ACCOUNT_FACT_NOTE,
        };
    }
};
exports.readAccountsReadiness = readAccountsReadiness;
const readContentReadiness = async (db, scope, periodLabel) => {
    const periodSlug = periodLabel.replace('/', '-');
    const [publishedAwardee, publishedPrograms, profil] = await Promise.all([
        db.membership.count({
            where: {
                periodId: scope.periodId,
                publicationStatus: 'PUBLISHED',
                membershipStatus: 'ACTIVE',
            },
        }),
        db.programKerja.count({
            where: {
                periodId: scope.periodId,
                publicationStatus: 'PUBLISHED',
                executionStatus: { not: 'CANCELLED' },
                status: { not: { contains: 'cancel' } },
            },
        }),
        db.profileContent.findUnique({ where: { periodSlug }, select: { id: true } }),
    ]);
    return {
        publishedAwardee,
        publishedPrograms,
        profil: { labelScoped: true, periodSlug, available: Boolean(profil) },
    };
};
exports.readContentReadiness = readContentReadiness;
/**
 * Rakitan baca untuk halaman kepengurusan Divisi.
 *
 * Fakta lifecycle, jumlah Divisi, akun, dan konten publik sengaja dipisah dan
 * tidak pernah diturunkan satu dari yang lain.
 */
const getDivisionSetup = async (session, requested) => {
    var _a;
    const scope = await (0, exports.resolveReadScope)(session, requested);
    const [commissariat, period] = await Promise.all([
        prisma_1.prisma.commissariat.findUnique({
            where: { id: scope.commissariatId },
            select: { id: true, name: true, slug: true },
        }),
        prisma_1.prisma.period.findUnique({
            where: { id: scope.periodId },
            select: {
                id: true,
                label: true,
                commissariatId: true,
                lifecycleStatus: true,
                closedAt: true,
                closureReason: true,
            },
        }),
    ]);
    if (!commissariat)
        throw new api_error_1.ApiError('NOT_FOUND', 'Komisariat tidak ditemukan.', 404);
    if (!period || period.commissariatId !== commissariat.id)
        throw new api_error_1.ApiError('NOT_FOUND', 'Periode tidak ditemukan pada Komisariat tersebut.', 404);
    const [divisions, coverage, copySources] = await Promise.all([
        prisma_1.prisma.division.findMany({
            where: { commissariatId: scope.commissariatId, periodId: scope.periodId },
            select: { id: true, name: true, nameKey: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
        }),
        (0, exports.nameKeyCoverage)(prisma_1.prisma, scope),
        prisma_1.prisma.period.findMany({
            where: { commissariatId: scope.commissariatId, id: { not: scope.periodId } },
            select: {
                id: true,
                label: true,
                lifecycleStatus: true,
                _count: { select: { divisions: true } },
            },
            orderBy: [{ label: 'desc' }, { id: 'asc' }],
        }),
    ]);
    const sourcePeriodIds = copySources
        .filter((source) => source._count.divisions > 0)
        .map((source) => source.id);
    const sourceRows = sourcePeriodIds.length
        ? await prisma_1.prisma.division.findMany({
            where: { periodId: { in: sourcePeriodIds } },
            select: { id: true, name: true, periodId: true },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
        })
        : [];
    const sourceDivisions = {};
    for (const row of sourceRows)
        (sourceDivisions[_a = row.periodId] ?? (sourceDivisions[_a] = [])).push({ id: row.id, name: row.name });
    const usageRows = await Promise.all(divisions.map(async (division) => ({
        division,
        usage: await (0, exports.countDivisionUsage)(prisma_1.prisma, division.id),
    })));
    const [accounts, content] = await Promise.all([
        (0, exports.readAccountsReadiness)(prisma_1.prisma, scope, divisions),
        (0, exports.readContentReadiness)(prisma_1.prisma, scope, period.label),
    ]);
    const activeAccountsByDivision = new Map();
    if (!accounts.unavailable) {
        const rows = await countActiveDivisionAccounts(prisma_1.prisma, scope);
        for (const division of divisions)
            activeAccountsByDivision.set(division.id, new Set(rows.filter((row) => row.divisionId === division.id).map((row) => row.cmsAccountId)).size);
    }
    const closed = period.lifecycleStatus !== 'OPEN';
    return {
        context: {
            role: session.cmsAccount.role,
            commissariat,
            period: {
                id: period.id,
                label: period.label,
                lifecycleStatus: period.lifecycleStatus,
                closedAt: period.closedAt ? period.closedAt.toISOString() : null,
                closureReason: period.closureReason,
            },
            canManageDivisions: (0, exports.canManageDivisions)(session),
            writeBlockedReason: closed ? 'Periode ditutup: master Divisi hanya-baca.' : null,
        },
        divisions: usageRows.map(({ division, usage }) => toDivisionView(division, scope, usage, activeAccountsByDivision.get(division.id) ?? 0)),
        readiness: {
            lifecycle: {
                status: period.lifecycleStatus,
                closedAt: period.closedAt ? period.closedAt.toISOString() : null,
                note: closed
                    ? 'Periode ditutup. Histori tetap dapat dibaca; tidak ada penulisan master dari sekretaris.'
                    : 'Periode terbuka. Penulisan tetap dibatasi scope penugasan akun.',
            },
            divisions: {
                count: divisions.length,
                nameKeyComplete: coverage.complete,
                nameKeyMissing: coverage.missing,
                referenceCardinality: 6,
            },
            accounts,
            content,
        },
        copySources: copySources.map((source) => ({
            id: source.id,
            label: source.label,
            lifecycleStatus: source.lifecycleStatus,
            divisionCount: source._count.divisions,
            isOpen: source.lifecycleStatus === 'OPEN',
        })),
        sourceDivisions,
    };
};
exports.getDivisionSetup = getDivisionSetup;
