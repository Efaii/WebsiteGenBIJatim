"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.approvalFor = approvalFor;
exports.buildPlan = buildPlan;
/**
 * Membuka satu Periode baru untuk SEMUA Komisariat aktif, lalu menyalin NAMA
 * Divisi dari Periode sebelumnya pada Komisariat yang sama.
 *
 * Latar belakang: awal tahun kepengurusan menuntut setiap Komisariat punya
 * Periode baru (mis. `2026/2027`) sebelum Divisi, akun Sekretaris, dan impor
 * Awardee bisa dipakai. Melakukannya lewat UI untuk 9 Komisariat berarti 9 kali
 * "Tambah periode" + 9 kali "Salin Divisi"; skrip ini melakukan hal yang SAMA
 * dengan aturan yang sama, bukan aturan kedua.
 *
 * Sifat operasi:
 * - **Idempoten.** Periode yang sudah ada dilaporkan "ada" dan tidak dibuat
 *   ulang; Divisi yang namanya sudah ada di periode tujuan dilewati. Eksekusi
 *   ulang tidak mengubah apa pun dan tidak menggandakan baris.
 * - **Tidak mengarang nama.** Seluruh Divisi berasal dari `planDivisionCopy`
 *   atas nama Divisi periode sumber pada Komisariat yang sama; nama yang tidak
 *   lolos validasi dilewati dan dihitung, bukan ditulis apa adanya.
 * - **Hanya nama.** Akun, Membership, program, dokumen, alias, dan histori
 *   keputusan tidak pernah ikut tersalin (sama seperti `copyDivisionNames`).
 * - **Gagal nyaring sebelum menulis.** Bila satu Komisariat saja tidak punya
 *   Periode sumber, atau label sumber = label tujuan, skrip berhenti tanpa
 *   menulis satu baris pun dan melaporkan seluruh masalahnya.
 * - **Bergerbang.** Hanya untuk database pada `ALLOWED_DATABASES`; default
 *   adalah mode kering; penulisan menuntut `PRODUCTION_PERIOD_APPROVAL` sama
 *   dengan hash yang dicetak.
 *
 * Pakai di dalam container API:
 *   docker compose --env-file .env.production exec -T api \
 *     node dist/scripts/open_period.js --label 2026/2027 --from 2025/2026
 *   docker compose --env-file .env.production exec -T \
 *     -e PRODUCTION_PERIOD_APPROVAL=<hash> api \
 *     node dist/scripts/open_period.js --label 2026/2027 --from 2025/2026 --apply
 */
const node_crypto_1 = require("node:crypto");
const client_1 = require("@prisma/client");
const master_data_1 = require("../domain/master-data");
const public_periods_1 = require("../domain/public-periods");
const ALLOWED_DATABASES = ['genbi_jatim_initial_production'];
const prisma = new client_1.PrismaClient();
function databaseName() {
    const url = process.env.DATABASE_URL ?? '';
    try {
        return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    }
    catch {
        throw new Error('DATABASE_URL tidak valid.');
    }
}
function argument(flag) {
    const index = process.argv.indexOf(flag);
    if (index < 0)
        return null;
    const value = process.argv[index + 1];
    return value && !value.startsWith('--') ? value.trim() : null;
}
/** Hash persetujuan mengikat label tujuan, label sumber, dan database. */
function approvalFor(label, fromLabel, database) {
    return (0, node_crypto_1.createHash)('sha256')
        .update(`open-period:${label}:${fromLabel}:${database}`)
        .digest('hex');
}
const isUniqueViolation = (error) => typeof error === 'object' && error !== null && error.code === 'P2002';
/**
 * Rencana lengkap, dihitung tanpa menulis apa pun.
 *
 * Dipisah dari eksekusi supaya mode kering dan mode tulis memakai perhitungan
 * yang sama persis (tidak ada "rencana berbeda saat apply").
 */
async function buildPlan(label, fromLabel) {
    const problems = [];
    if ((0, public_periods_1.parsePeriodLabel)(label) === null)
        problems.push(`Label tujuan "${label}" harus berformat YYYY/YYYY dengan tahun kedua lebih besar.`);
    if ((0, public_periods_1.parsePeriodLabel)(fromLabel) === null)
        problems.push(`Label sumber "${fromLabel}" harus berformat YYYY/YYYY dengan tahun kedua lebih besar.`);
    if (label === fromLabel)
        problems.push(master_data_1.PERIOD_COPY_REJECTION_MESSAGES.SAME_PERIOD);
    const commissariats = await prisma.commissariat.findMany({
        where: { isActive: true },
        select: { id: true, slug: true, name: true },
        orderBy: { slug: 'asc' },
    });
    if (commissariats.length === 0)
        problems.push('Tidak ada Komisariat aktif; tidak ada yang dibuka.');
    const plans = [];
    for (const commissariat of commissariats) {
        const [target, source] = await Promise.all([
            prisma.period.findFirst({
                where: { commissariatId: commissariat.id, label },
                select: { id: true },
            }),
            prisma.period.findFirst({
                where: { commissariatId: commissariat.id, label: fromLabel },
                select: { id: true, label: true },
            }),
        ]);
        if (!source) {
            problems.push(`${commissariat.slug}: Periode sumber ${fromLabel} tidak ada; Divisi tidak dapat disalin.`);
            continue;
        }
        const rejection = (0, master_data_1.validatePeriodCopy)({
            targetPeriodId: target?.id ?? `new:${commissariat.id}`,
            sourcePeriodId: source.id,
            targetCommissariatId: commissariat.id,
            sourceCommissariatId: commissariat.id,
        });
        if (rejection) {
            problems.push(`${commissariat.slug}: ${master_data_1.PERIOD_COPY_REJECTION_MESSAGES[rejection]}`);
            continue;
        }
        const [sourceDivisions, targetDivisions] = await Promise.all([
            prisma.division.findMany({
                where: { periodId: source.id },
                select: { name: true },
                orderBy: [{ name: 'asc' }, { id: 'asc' }],
            }),
            target
                ? prisma.division.findMany({
                    where: { periodId: target.id },
                    select: { name: true },
                    orderBy: [{ name: 'asc' }, { id: 'asc' }],
                })
                : Promise.resolve([]),
        ]);
        const copyPlan = (0, master_data_1.planDivisionCopy)(sourceDivisions.map((division) => division.name), targetDivisions.map((division) => division.name));
        plans.push({
            slug: commissariat.slug,
            name: commissariat.name,
            commissariatId: commissariat.id,
            periodExists: Boolean(target),
            targetPeriodId: target?.id ?? null,
            sourcePeriodId: source.id,
            sourceLabel: source.label,
            sourceDivisionCount: sourceDivisions.length,
            toCreate: copyPlan.toCreate,
            create: copyPlan.create,
            skipped: copyPlan.skipped,
            ignoredInvalid: copyPlan.ignoredInvalid,
        });
    }
    return { problems, plans };
}
const main = async () => {
    const apply = process.argv.includes('--apply');
    const label = argument('--label');
    const fromLabel = argument('--from');
    const database = databaseName();
    if (!ALLOWED_DATABASES.includes(database))
        throw new Error(`Database "${database}" tidak diizinkan. Skrip ini hanya untuk: ${ALLOWED_DATABASES.join(', ')}.`);
    if (!label || !fromLabel)
        throw new Error('Wajib menyebut --label <YYYY/YYYY> dan --from <YYYY/YYYY> secara eksplisit.');
    const approval = approvalFor(label, fromLabel, database);
    const { problems, plans } = await buildPlan(label, fromLabel);
    const report = {
        mode: apply ? 'apply' : 'dry-run',
        database,
        label,
        fromLabel,
        approvalRequired: approval,
        approvalProvided: process.env.PRODUCTION_PERIOD_APPROVAL === approval,
        problems,
        commissariats: plans,
        totals: {
            periodsToCreate: plans.filter((plan) => !plan.periodExists).length,
            divisionsToCreate: plans.reduce((sum, plan) => sum + plan.toCreate.length, 0),
            divisionsSkipped: plans.reduce((sum, plan) => sum + plan.skipped.length, 0),
        },
    };
    if (!apply) {
        console.log(JSON.stringify(report, null, 2));
        return;
    }
    if (problems.length > 0)
        throw new Error(`Rencana belum aman; tidak ada yang ditulis. Masalah:\n- ${problems.join('\n- ')}`);
    if (process.env.PRODUCTION_PERIOD_APPROVAL !== approval)
        throw new Error('PRODUCTION_PERIOD_APPROVAL tidak cocok; jalankan tanpa --apply untuk melihat nilai yang diperlukan.');
    // Akun pelaku audit: satu ADMIN_GLOBAL aktif. Skrip tidak membuat akun.
    const actor = await prisma.cmsAccount.findFirst({
        where: { role: client_1.CmsRole.ADMIN_GLOBAL, status: 'ACTIVE' },
        select: { id: true, user: { select: { username: true } } },
        orderBy: { createdAt: 'asc' },
    });
    if (!actor)
        throw new Error('Tidak ada akun ADMIN_GLOBAL aktif untuk dicatat sebagai pelaku audit.');
    const result = await prisma.$transaction(async (tx) => {
        const createdPeriods = [];
        const createdDivisions = {};
        for (const plan of plans) {
            let targetPeriodId = plan.targetPeriodId;
            let targetPeriodLabel = label;
            if (!targetPeriodId) {
                const period = await tx.period.create({
                    data: { label, commissariatId: plan.commissariatId },
                    select: { id: true, label: true },
                });
                targetPeriodId = period.id;
                targetPeriodLabel = period.label;
                createdPeriods.push(`${plan.slug}:${period.label}`);
                await tx.auditEvent.create({
                    data: {
                        cmsAccountId: actor.id,
                        action: 'PERIOD_CREATED',
                        entity: 'PERIOD',
                        entityId: period.id,
                        commissariatId: plan.commissariatId,
                        periodId: period.id,
                        metadata: { source: 'OPEN_PERIOD_SCRIPT', label: period.label },
                    },
                });
            }
            const made = [];
            for (const item of plan.create) {
                try {
                    const row = await tx.division.create({
                        data: {
                            name: item.name,
                            nameKey: item.nameKey,
                            commissariatId: plan.commissariatId,
                            periodId: targetPeriodId,
                        },
                        select: { name: true },
                    });
                    made.push(row.name);
                }
                catch (error) {
                    const message = (0, master_data_1.DIVISION_DUPLICATE_MESSAGE)(item.name, targetPeriodLabel);
                    if (isUniqueViolation(error))
                        throw new Error(`${plan.slug}: ${message}`);
                    throw error;
                }
            }
            createdDivisions[plan.slug] = made;
            await tx.auditEvent.create({
                data: {
                    cmsAccountId: actor.id,
                    action: 'PERIOD_DIVISIONS_COPIED',
                    entity: 'PERIOD',
                    entityId: targetPeriodId,
                    commissariatId: plan.commissariatId,
                    periodId: targetPeriodId,
                    metadata: {
                        source: 'COPY_NAMES',
                        sourcePeriodId: plan.sourcePeriodId,
                        sourceLabel: plan.sourceLabel,
                        createdNames: made,
                        skippedNames: plan.skipped,
                        ignoredInvalid: plan.ignoredInvalid,
                        copied: 'NAMES_ONLY',
                    },
                },
            });
        }
        return { createdPeriods, createdDivisions };
    });
    const verify = await prisma.period.findMany({
        where: { label },
        select: {
            label: true,
            lifecycleStatus: true,
            commissariat: { select: { slug: true } },
            _count: { select: { divisions: true } },
        },
        orderBy: { commissariat: { slug: 'asc' } },
    });
    console.log(JSON.stringify({
        ...report,
        actor: actor.user.username,
        result,
        verification: {
            periods: verify.length,
            lifecycle: [...new Set(verify.map((row) => row.lifecycleStatus))],
            divisions: verify.reduce((sum, row) => sum + row._count.divisions, 0),
            perCommissariat: verify.map((row) => ({
                slug: row.commissariat.slug,
                divisions: row._count.divisions,
            })),
        },
    }, null, 2));
};
/*
 * Hanya berjalan bila berkas ini dieksekusi langsung. Uji penjaga mengimpor
 * `approvalFor` dari modul ini; tanpa penjaga, impor itu akan menjalankan
 * seluruh skrip terhadap database yang sedang dipakai uji.
 */
if (require.main === module) {
    main()
        .catch((error) => {
        console.error('OPEN_PERIOD_FAILED: ' + (error instanceof Error ? error.message : String(error)));
        process.exitCode = 1;
    })
        .finally(() => prisma.$disconnect());
}
