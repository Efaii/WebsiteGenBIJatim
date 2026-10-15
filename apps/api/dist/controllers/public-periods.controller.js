"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.listPublicPeriods = void 0;
const api_error_1 = require("../lib/api-error");
const request_context_middleware_1 = require("../middlewares/request-context.middleware");
const public_periods_service_1 = require("../services/public-periods.service");
const listPublicPeriods = async (req, res) => {
    const content = req.query.content;
    if (content !== undefined && content !== 'awardee' && content !== 'program') {
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'content harus awardee atau program.', 400);
    }
    const slug = req.query.commissariatSlug;
    if (slug !== undefined && (typeof slug !== 'string' || !slug.trim())) {
        throw new api_error_1.ApiError('VALIDATION_ERROR', 'commissariatSlug harus berupa teks.', 400);
    }
    return (0, request_context_middleware_1.sendSuccess)(res, await (0, public_periods_service_1.getPublicPeriodSelection)({
        content,
        commissariatSlug: typeof slug === 'string' ? slug.trim() : undefined,
    }));
};
exports.listPublicPeriods = listPublicPeriods;
