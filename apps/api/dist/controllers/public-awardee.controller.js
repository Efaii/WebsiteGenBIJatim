"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listPublicAwardees = void 0;
const prisma_1 = require("../lib/prisma");
const public_periods_service_1 = require("../services/public-periods.service");
const public_membership_1 = require("../domain/public-membership");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const sendError = (res, status, code, message) => res.status(status).json({ error: { code, message }, meta: { requestId: res.locals.requestId } });
/**
 * GET /api/v1/awardees?period=2025/2026&commissariatSlug=its
 *
 * Lists every awardee (Membership ACTIVE + PUBLISHED) for a period, with an
 * optional commissariat filter and a per-commissariat count summary.
 */
const listPublicAwardees = async (req, res) => {
    const requested = typeof req.query.period === 'string' ? req.query.period.trim() : '';
    const registered = await (0, public_periods_service_1.listRegisteredPeriodLabels)();
    const period = requested || (await (0, public_periods_service_1.getPublicPeriodSelection)({
        content: 'awardee',
        commissariatSlug: typeof req.query.commissariatSlug === 'string' ? req.query.commissariatSlug.trim() || undefined : undefined,
    })).defaultPeriod;
    if (requested && !registered.includes(requested)) {
        return sendError(res, 400, 'VALIDATION_ERROR', `Unknown period "${requested}".`);
    }
    if (!period)
        return (0, request_context_middleware_1.sendSuccess)(res, {
            period: null, awardees: [], summary: { total: 0, byCommissariat: [] },
        });
    const commissariatSlug = typeof req.query.commissariatSlug === 'string' && req.query.commissariatSlug.trim()
        ? req.query.commissariatSlug.trim()
        : undefined;
    const memberships = await prisma_1.prisma.membership.findMany({
        where: {
            publicationStatus: 'PUBLISHED',
            membershipStatus: 'ACTIVE',
            period: { label: period },
            ...(commissariatSlug ? { commissariat: { slug: commissariatSlug } } : {}),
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
    const awardees = memberships.map(public_membership_1.projectPublicAwardee);
    return (0, request_context_middleware_1.sendSuccess)(res, {
        period,
        awardees,
        summary: {
            total: awardees.length,
            byCommissariat: (0, public_membership_1.summarizeAwardeesByCommissariat)(awardees),
        },
    });
};
exports.listPublicAwardees = listPublicAwardees;
