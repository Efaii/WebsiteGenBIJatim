"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAwardees = void 0;
const prisma_1 = require("../lib/prisma");
const public_membership_1 = require("../domain/public-membership");
const api_error_1 = require("../lib/api-error");
const public_periods_service_1 = require("../services/public-periods.service");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const getAwardees = async (req, res) => {
    const periodId = typeof req.query.periodId === 'string' ? req.query.periodId : undefined;
    const requested = typeof req.query.periodLabel === 'string' ? req.query.periodLabel.trim() : '';
    if (!periodId && requested && !(await (0, public_periods_service_1.listRegisteredPeriodLabels)()).includes(requested)) {
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'Periode tidak dikenal.', 400);
    }
    const periodLabel = requested || (periodId ? null : (await (0, public_periods_service_1.getPublicPeriodSelection)({
        content: 'awardee',
        commissariatSlug: typeof req.query.commissariatSlug === 'string' ? req.query.commissariatSlug : undefined,
    })).defaultPeriod);
    const periodFilter = periodId ? { periodId } : periodLabel ? { period: { label: periodLabel } } : { id: { in: [] } };
    const items = await prisma_1.prisma.membership.findMany({
        where: {
            publicationStatus: 'PUBLISHED',
            membershipStatus: 'ACTIVE',
            ...(typeof req.query.commissariatId === 'string' ? { commissariatId: req.query.commissariatId } : {}),
            ...periodFilter,
            ...(typeof req.query.commissariatSlug === 'string' ? { commissariat: { slug: req.query.commissariatSlug } } : {}),
        },
        select: {
            id: true,
            name: true,
            position: true,
            studyProgram: true,
            division: { select: { name: true } },
            commissariat: { select: { slug: true, name: true } },
            period: { select: { label: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return (0, request_context_middleware_1.sendSuccess)(res, items.map(public_membership_1.projectPublicAwardee));
};
exports.getAwardees = getAwardees;
