"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCommissariatStructure = void 0;
const prisma_1 = require("../lib/prisma");
const public_periods_service_1 = require("../services/public-periods.service");
const public_structure_1 = require("../domain/public-structure");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const sendError = (res, status, code, message) => res.status(status).json({ error: { code, message }, meta: { requestId: res.locals.requestId } });
/**
 * GET /api/v1/commissariats/:slug/structure?period=2025/2026
 *
 * Returns the public structure for one commissariat and period, derived from
 * ACTIVE + PUBLISHED Membership rows.
 */
const getCommissariatStructure = async (req, res) => {
    const { slug } = req.params;
    const requested = typeof req.query.period === 'string' ? req.query.period.trim() : '';
    const registered = await (0, public_periods_service_1.listRegisteredPeriodLabels)();
    const period = requested || (await (0, public_periods_service_1.getPublicPeriodSelection)({
        content: 'awardee', commissariatSlug: slug,
    })).defaultPeriod;
    if (requested && !registered.includes(requested)) {
        return sendError(res, 400, 'VALIDATION_ERROR', `Unknown period "${requested}".`);
    }
    const commissariat = await prisma_1.prisma.commissariat.findUnique({
        where: { slug },
        select: { id: true, slug: true, name: true },
    });
    if (!commissariat)
        return sendError(res, 404, 'NOT_FOUND', 'Komisariat tidak ditemukan');
    if (!period)
        return (0, request_context_middleware_1.sendSuccess)(res, {
            commissariat: { slug: commissariat.slug, name: commissariat.name },
            period: null, ...(0, public_structure_1.buildPublicStructure)([]),
        });
    const memberships = await prisma_1.prisma.membership.findMany({
        where: {
            commissariatId: commissariat.id,
            period: { label: period },
            publicationStatus: 'PUBLISHED',
            membershipStatus: 'ACTIVE',
        },
        select: { name: true, position: true, division: { select: { name: true } } },
    });
    const structure = (0, public_structure_1.buildPublicStructure)(memberships);
    return (0, request_context_middleware_1.sendSuccess)(res, {
        commissariat: { slug: commissariat.slug, name: commissariat.name },
        period,
        ...structure,
    });
};
exports.getCommissariatStructure = getCommissariatStructure;
