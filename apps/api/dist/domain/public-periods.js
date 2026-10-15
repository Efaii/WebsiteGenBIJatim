"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.orderPeriodLabels = exports.comparePeriodsNewestFirst = exports.periodFromSlug = exports.parsePeriodSlug = exports.parsePeriodLabel = exports.periodToSlug = void 0;
const periodToSlug = (period) => period.replace('/', '-');
exports.periodToSlug = periodToSlug;
/** Parse syntax without claiming that a label is registered in the database. */
const parsePeriodLabel = (value) => {
    const match = /^(\d{4})\/(\d{4})$/.exec(value);
    return match && Number(match[2]) > Number(match[1]) ? value : null;
};
exports.parsePeriodLabel = parsePeriodLabel;
const parsePeriodSlug = (slug) => /^\d{4}-\d{4}$/.test(slug) ? (0, exports.parsePeriodLabel)(slug.replace('-', '/')) : null;
exports.parsePeriodSlug = parsePeriodSlug;
/** Resolve an existing URL against a caller-provided database registry. */
const periodFromSlug = (slug, periods) => periods.find((period) => (0, exports.periodToSlug)(period) === slug) ?? null;
exports.periodFromSlug = periodFromSlug;
const comparePeriodsNewestFirst = (a, b) => {
    const [aStart, aEnd] = a.split('/').map(Number);
    const [bStart, bEnd] = b.split('/').map(Number);
    return bStart - aStart || bEnd - aEnd;
};
exports.comparePeriodsNewestFirst = comparePeriodsNewestFirst;
const orderPeriodLabels = (labels) => [...new Set(labels.filter((label) => (0, exports.parsePeriodLabel)(label) !== null))]
    .sort(exports.comparePeriodsNewestFirst);
exports.orderPeriodLabels = orderPeriodLabels;
