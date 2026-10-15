"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getPublicPeriodSelection = exports.listRegisteredPeriodLabels = exports.prismaPublicPeriodStore = exports.registeredPeriodLabels = void 0;
const prisma_1 = require("../lib/prisma");
const public_periods_1 = require("../domain/public-periods");
const public_program_1 = require("../domain/public-program");
/** The union retains Profil-only history without a parallel manually maintained registry. */
const registeredPeriodLabels = (labels, profileSlugs) => (0, public_periods_1.orderPeriodLabels)([...labels, ...profileSlugs.flatMap((slug) => {
        const label = (0, public_periods_1.parsePeriodSlug)(slug);
        return label ? [label] : [];
    })]);
exports.registeredPeriodLabels = registeredPeriodLabels;
const prismaPublicPeriodStore = () => ({
    async registeredLabels() {
        const [periods, profiles] = await Promise.all([
            prisma_1.prisma.period.findMany({ select: { label: true }, distinct: ['label'] }),
            prisma_1.prisma.profileContent.findMany({ select: { periodSlug: true } }),
        ]);
        return (0, exports.registeredPeriodLabels)(periods.map((row) => row.label), profiles.map((row) => row.periodSlug));
    },
    async eligibleLabels({ content, commissariatSlug }) {
        const rows = await prisma_1.prisma.period.findMany({
            where: {
                ...(commissariatSlug ? { commissariat: { slug: commissariatSlug } } : {}),
                ...(content === 'awardee' ? {
                    memberships: { some: { publicationStatus: 'PUBLISHED', membershipStatus: 'ACTIVE' } },
                } : {}),
                ...(content === 'program' ? { programs: { some: (0, public_program_1.publicProgramWhere)() } } : {}),
            },
            select: { label: true },
            distinct: ['label'],
        });
        return (0, public_periods_1.orderPeriodLabels)(rows.map((row) => row.label));
    },
});
exports.prismaPublicPeriodStore = prismaPublicPeriodStore;
const listRegisteredPeriodLabels = (store = (0, exports.prismaPublicPeriodStore)()) => store.registeredLabels();
exports.listRegisteredPeriodLabels = listRegisteredPeriodLabels;
/** Null is an honest empty default; database failures propagate, never inventing labels. */
const getPublicPeriodSelection = async (options = {}, store = (0, exports.prismaPublicPeriodStore)()) => {
    const periods = (0, public_periods_1.orderPeriodLabels)(await (options.content
        ? store.eligibleLabels(options)
        : store.registeredLabels()));
    return { periods, defaultPeriod: periods[0] ?? null };
};
exports.getPublicPeriodSelection = getPublicPeriodSelection;
