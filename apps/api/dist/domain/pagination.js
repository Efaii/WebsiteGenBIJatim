"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseNewsPagination = exports.parsePositiveSafeInteger = void 0;
const api_error_1 = require("../lib/api-error");
const MAX_SAFE_INTEGER = Number.MAX_SAFE_INTEGER;
const MAX_NEWS_PAGE_SIZE = 100;
const invalidPagination = (field, reason) => {
    throw new api_error_1.ApiError("VALIDATION_ERROR", `Invalid ${field}.`, 400, {
        [field]: [reason],
    });
};
const parsePositiveSafeInteger = (value, field, maximum = MAX_SAFE_INTEGER) => {
    if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value))
        return invalidPagination(field, "MUST_BE_POSITIVE_INTEGER");
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed > maximum)
        return invalidPagination(field, "OUT_OF_RANGE");
    return parsed;
};
exports.parsePositiveSafeInteger = parsePositiveSafeInteger;
const parseNewsPagination = (pageValue, pageSizeValue) => {
    const page = pageValue === undefined ? 1 : (0, exports.parsePositiveSafeInteger)(pageValue, "page");
    const pageSize = pageSizeValue === undefined
        ? 25
        : (0, exports.parsePositiveSafeInteger)(pageSizeValue, "pageSize", MAX_NEWS_PAGE_SIZE);
    const skip = (page - 1) * pageSize;
    if (!Number.isSafeInteger(skip))
        return invalidPagination("page", "OFFSET_OUT_OF_RANGE");
    return { page, pageSize, skip };
};
exports.parseNewsPagination = parseNewsPagination;
