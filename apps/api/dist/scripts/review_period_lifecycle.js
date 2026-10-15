"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reviewPeriodLifecycle = void 0;
const prisma_1 = require("../lib/prisma");
const period_lifecycle_service_1 = require("../services/period-lifecycle.service");
/** Read-only lifecycle backfill review. Explicit IDs only; no calendar inference,
 * no UPDATE, no session/account changes. Apply reviewed closure through Admin UI.
 * Usage (after coordinator migration/client generation):
 * npx ts-node src/scripts/review_period_lifecycle.ts --period-id <uuid> [--period-id <uuid>]
 */
const reviewPeriodLifecycle = async (periodIds) => {
    if (!periodIds.length || periodIds.some(id => !/^[0-9a-f-]{36}$/i.test(id)))
        throw new Error('Supply explicit reviewed --period-id UUID values. No automatic backfill is permitted.');
    return prisma_1.prisma.$transaction(async (tx) => {
        const periods = await tx.period.findMany({ where: { id: { in: [...new Set(periodIds)] } }, include: { commissariat: { select: { name: true } } } });
        if (periods.length !== new Set(periodIds).size)
            throw new Error('One or more requested period IDs do not exist.');
        const report = [];
        for (const period of periods) {
            const inventory = await (0, period_lifecycle_service_1.periodClosureInventory)(tx, period.id);
            report.push({ id: period.id, label: period.label, commissariat: period.commissariat.name, lifecycleStatus: period.lifecycleStatus, closedAt: period.closedAt, unresolvedCount: inventory.unresolvedCount, inventory: inventory.items, eligibleForReviewedClosure: period.lifecycleStatus === 'OPEN' && inventory.unresolvedCount === 0 });
        }
        return { dryRun: true, automaticAction: 'NONE', periods: report };
    });
};
exports.reviewPeriodLifecycle = reviewPeriodLifecycle;
if (require.main === module) {
    const args = process.argv.slice(2);
    const ids = [];
    for (let index = 0; index < args.length; index += 2) {
        if (args[index] !== '--period-id' || !args[index + 1])
            throw new Error('Only repeated --period-id <UUID> is supported. This command never applies changes.');
        ids.push(args[index + 1]);
    }
    (0, exports.reviewPeriodLifecycle)(ids)
        .then(report => console.log(JSON.stringify(report, null, 2)))
        .catch(error => { console.error(error instanceof Error ? error.message : 'Review failed'); process.exitCode = 1; })
        .finally(() => prisma_1.prisma.$disconnect());
}
