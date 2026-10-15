"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const strict_1 = __importDefault(require("node:assert/strict"));
const public_periods_1 = require("../domain/public-periods");
const public_periods_service_1 = require("../services/public-periods.service");
const public_periods_controller_1 = require("../controllers/public-periods.controller");
const public_awardee_controller_1 = require("../controllers/public-awardee.controller");
const awardee_controller_1 = require("../controllers/awardee.controller");
const membership_controller_1 = require("../controllers/membership.controller");
const public_structure_controller_1 = require("../controllers/public-structure.controller");
const prisma_1 = require("../lib/prisma");
const main = async () => {
    // Parsing does not imply registration. No upper-year allowlist exists.
    strict_1.default.equal((0, public_periods_1.parsePeriodSlug)('2033-2034'), '2033/2034');
    strict_1.default.equal((0, public_periods_1.parsePeriodSlug)('2034-2033'), null);
    strict_1.default.equal((0, public_periods_1.periodFromSlug)('2033-2034', ['2025/2026']), null);
    strict_1.default.equal((0, public_periods_1.periodFromSlug)('2025-2026', ['2025/2026']), '2025/2026');
    strict_1.default.equal((0, public_periods_1.periodToSlug)('2025/2026'), '2025-2026');
    strict_1.default.deepEqual((0, public_periods_1.orderPeriodLabels)(['2027/2028', '2025/2026', '2033/2034', '2027/2028']), ['2033/2034', '2027/2028', '2025/2026']);
    strict_1.default.deepEqual((0, public_periods_service_1.registeredPeriodLabels)(['2027/2028', '2027/2028'], ['2024-2025', 'invalid']), ['2027/2028', '2024/2025']);
    // In-memory persistence seam; actual eligibility is selected by the production store.
    // Nine commissariats share a label; unpublished/inactive/cancelled content is not an option.
    const rows = [
        ...Array.from({ length: 9 }, (_, i) => ({ label: '2027/2028', slug: `kom-${i}`, member: 'PUBLISHED', active: true, program: 'DRAFT', cancelled: false })),
        { label: '2033/2034', slug: 'its', member: 'DRAFT', active: true, program: 'PUBLISHED', cancelled: false },
        { label: '2040/2041', slug: 'its', member: 'PUBLISHED', active: false, program: 'PUBLISHED', cancelled: true },
        { label: '2050/2051', slug: 'its', member: 'DRAFT', active: true, program: 'DRAFT', cancelled: false },
        { label: '2025/2026', slug: 'its', member: 'PUBLISHED', active: true, program: 'PUBLISHED', cancelled: false },
    ];
    const originalPeriod = prisma_1.prisma.period.findMany;
    const originalProfile = prisma_1.prisma.profileContent.findMany;
    const originalMembership = prisma_1.prisma.membership.findMany;
    const originalCommissariat = prisma_1.prisma.commissariat.findUnique;
    const calls = [];
    try {
        prisma_1.prisma.period.findMany = (async (args) => rows.filter((row) => {
            const where = args?.where;
            if (where?.commissariat && row.slug !== where.commissariat.slug)
                return false;
            if (where?.memberships && !(row.member === 'PUBLISHED' && row.active))
                return false;
            if (where?.programs && !(row.program === 'PUBLISHED' && !row.cancelled))
                return false;
            return true;
        }).map((row) => ({ label: row.label })));
        prisma_1.prisma.profileContent.findMany = (async () => [{ periodSlug: '2024-2025' }]);
        prisma_1.prisma.membership.findMany = (async (args) => {
            calls.push(args.where.period.label);
            return [];
        });
        prisma_1.prisma.commissariat.findUnique = (async () => ({ id: 'kom-id', slug: 'its', name: 'ITS' }));
        strict_1.default.deepEqual(await (0, public_periods_service_1.getPublicPeriodSelection)({ content: 'awardee' }), {
            periods: ['2027/2028', '2025/2026'], defaultPeriod: '2027/2028',
        });
        strict_1.default.deepEqual(await (0, public_periods_service_1.getPublicPeriodSelection)({ content: 'program' }), {
            periods: ['2033/2034', '2025/2026'], defaultPeriod: '2033/2034',
        });
        strict_1.default.deepEqual(await (0, public_periods_service_1.getPublicPeriodSelection)({ content: 'program', commissariatSlug: 'empty' }), {
            periods: [], defaultPeriod: null,
        });
        strict_1.default.ok((await (0, public_periods_service_1.prismaPublicPeriodStore)().registeredLabels()).includes('2024/2025'));
        const invoke = async (handler, query) => {
            let payload;
            let status = 200;
            const response = {
                locals: { requestId: 'period-test' },
                status(value) { status = value; return this; },
                json(value) { payload = value; return this; },
            };
            await handler({ query, params: { slug: 'its' } }, response);
            return { payload, status };
        };
        const registry = await invoke(public_periods_controller_1.listPublicPeriods, {});
        strict_1.default.equal(registry.status, 200);
        strict_1.default.ok(registry.payload.data.periods.includes('2050/2051')); // Registered, not ready.
        strict_1.default.ok(registry.payload.data.periods.includes('2024/2025')); // Profil-only history.
        const programs = await invoke(public_periods_controller_1.listPublicPeriods, { content: 'program' });
        strict_1.default.equal(programs.payload.data.defaultPeriod, '2033/2034');
        await invoke(public_awardee_controller_1.listPublicAwardees, {});
        strict_1.default.equal(calls.at(-1), '2027/2028');
        await invoke(awardee_controller_1.getAwardees, {});
        strict_1.default.equal(calls.at(-1), '2027/2028');
        await invoke(membership_controller_1.listPublishedMemberships, {});
        strict_1.default.equal(calls.at(-1), '2027/2028');
        await strict_1.default.rejects(() => invoke(awardee_controller_1.getAwardees, { periodLabel: '2098/2099' }), /Periode/);
        strict_1.default.equal((await invoke(public_awardee_controller_1.listPublicAwardees, { period: '2033/2034' })).status, 200);
        strict_1.default.equal((await invoke(public_structure_controller_1.getCommissariatStructure, { period: '2033/2034' })).status, 200);
        strict_1.default.equal((await invoke(public_structure_controller_1.getCommissariatStructure, { period: '2024/2025' })).status, 200);
        strict_1.default.equal((await invoke(public_awardee_controller_1.listPublicAwardees, { period: '2098/2099' })).status, 400);
        strict_1.default.equal((await invoke(public_structure_controller_1.getCommissariatStructure, { period: '2098/2099' })).status, 400);
        await strict_1.default.rejects(() => invoke(public_periods_controller_1.listPublicPeriods, { content: 'unknown' }), /content/);
        prisma_1.prisma.period.findMany = (async () => []);
        prisma_1.prisma.profileContent.findMany = (async () => []);
        strict_1.default.deepEqual(await (0, public_periods_service_1.getPublicPeriodSelection)(), { periods: [], defaultPeriod: null });
        const emptyAwardees = await invoke(public_awardee_controller_1.listPublicAwardees, {});
        strict_1.default.deepEqual(emptyAwardees.payload.data, {
            period: null, awardees: [], summary: { total: 0, byCommissariat: [] },
        });
        const emptyStructure = await invoke(public_structure_controller_1.getCommissariatStructure, {});
        strict_1.default.deepEqual(emptyStructure.payload.data.bph, []);
        strict_1.default.equal(emptyStructure.payload.data.period, null);
        prisma_1.prisma.period.findMany = (async () => { throw new Error('database unavailable'); });
        await strict_1.default.rejects(() => (0, public_periods_service_1.getPublicPeriodSelection)(), /database unavailable/);
    }
    finally {
        prisma_1.prisma.period.findMany = originalPeriod;
        prisma_1.prisma.profileContent.findMany = originalProfile;
        prisma_1.prisma.membership.findMany = originalMembership;
        prisma_1.prisma.commissariat.findUnique = originalCommissariat;
    }
    console.log('All public-periods assertions passed successfully!');
};
main().catch((error) => { console.error(error); process.exitCode = 1; });
