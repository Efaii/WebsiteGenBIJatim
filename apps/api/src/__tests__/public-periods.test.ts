import assert from 'node:assert/strict';
import { Request, Response } from 'express';
import { periodFromSlug, periodToSlug, orderPeriodLabels, parsePeriodSlug } from '../domain/public-periods';
import { getPublicPeriodSelection, prismaPublicPeriodStore, registeredPeriodLabels } from '../services/public-periods.service';
import { listPublicPeriods } from '../controllers/public-periods.controller';
import { listPublicAwardees } from '../controllers/public-awardee.controller';
import { getAwardees } from '../controllers/awardee.controller';
import { listPublishedMemberships } from '../controllers/membership.controller';
import { getCommissariatStructure } from '../controllers/public-structure.controller';
import { prisma } from '../lib/prisma';

const main = async () => {
  // Parsing does not imply registration. No upper-year allowlist exists.
  assert.equal(parsePeriodSlug('2033-2034'), '2033/2034');
  assert.equal(parsePeriodSlug('2034-2033'), null);
  assert.equal(periodFromSlug('2033-2034', ['2025/2026']), null);
  assert.equal(periodFromSlug('2025-2026', ['2025/2026']), '2025/2026');
  assert.equal(periodToSlug('2025/2026'), '2025-2026');
  assert.deepEqual(orderPeriodLabels(['2027/2028', '2025/2026', '2033/2034', '2027/2028']),
    ['2033/2034', '2027/2028', '2025/2026']);
  assert.deepEqual(registeredPeriodLabels(['2027/2028', '2027/2028'], ['2024-2025', 'invalid']),
    ['2027/2028', '2024/2025']);

  // In-memory persistence seam; actual eligibility is selected by the production store.
  // Nine commissariats share a label; unpublished/inactive/cancelled content is not an option.
  const rows = [
    ...Array.from({ length: 9 }, (_, i) => ({ label: '2027/2028', slug: `kom-${i}`, member: 'PUBLISHED', active: true, program: 'DRAFT', cancelled: false })),
    { label: '2033/2034', slug: 'its', member: 'DRAFT', active: true, program: 'PUBLISHED', cancelled: false },
    { label: '2040/2041', slug: 'its', member: 'PUBLISHED', active: false, program: 'PUBLISHED', cancelled: true },
    { label: '2050/2051', slug: 'its', member: 'DRAFT', active: true, program: 'DRAFT', cancelled: false },
    { label: '2025/2026', slug: 'its', member: 'PUBLISHED', active: true, program: 'PUBLISHED', cancelled: false },
  ];
  const originalPeriod = prisma.period.findMany;
  const originalProfile = prisma.profileContent.findMany;
  const originalMembership = prisma.membership.findMany;
  const originalCommissariat = prisma.commissariat.findUnique;
  const calls: string[] = [];
  try {
    prisma.period.findMany = (async (args: any) => rows.filter((row) => {
      const where = args?.where;
      if (where?.commissariat && row.slug !== where.commissariat.slug) return false;
      if (where?.memberships && !(row.member === 'PUBLISHED' && row.active)) return false;
      if (where?.programs && !(row.program === 'PUBLISHED' && !row.cancelled)) return false;
      return true;
    }).map((row) => ({ label: row.label }))) as typeof prisma.period.findMany;
    prisma.profileContent.findMany = (async () => [{ periodSlug: '2024-2025' }]) as typeof prisma.profileContent.findMany;
    prisma.membership.findMany = (async (args: any) => {
      calls.push(args.where.period.label);
      return [];
    }) as typeof prisma.membership.findMany;
    prisma.commissariat.findUnique = (async () => ({ id: 'kom-id', slug: 'its', name: 'ITS' })) as unknown as typeof prisma.commissariat.findUnique;

    assert.deepEqual(await getPublicPeriodSelection({ content: 'awardee' }), {
      periods: ['2027/2028', '2025/2026'], defaultPeriod: '2027/2028',
    });
    assert.deepEqual(await getPublicPeriodSelection({ content: 'program' }), {
      periods: ['2033/2034', '2025/2026'], defaultPeriod: '2033/2034',
    });
    assert.deepEqual(await getPublicPeriodSelection({ content: 'program', commissariatSlug: 'empty' }), {
      periods: [], defaultPeriod: null,
    });
    assert.ok((await prismaPublicPeriodStore().registeredLabels()).includes('2024/2025'));

    const invoke = async (handler: (req: Request, res: Response) => Promise<unknown>, query: Record<string, string>) => {
      let payload: any;
      let status = 200;
      const response = {
        locals: { requestId: 'period-test' },
        status(value: number) { status = value; return this; },
        json(value: unknown) { payload = value; return this; },
      } as unknown as Response;
      await handler({ query, params: { slug: 'its' } } as unknown as Request, response);
      return { payload, status };
    };
    const registry = await invoke(listPublicPeriods, {});
    assert.equal(registry.status, 200);
    assert.ok(registry.payload.data.periods.includes('2050/2051')); // Registered, not ready.
    assert.ok(registry.payload.data.periods.includes('2024/2025')); // Profil-only history.
    const programs = await invoke(listPublicPeriods, { content: 'program' });
    assert.equal(programs.payload.data.defaultPeriod, '2033/2034');
    await invoke(listPublicAwardees, {});
    assert.equal(calls.at(-1), '2027/2028');
    await invoke(getAwardees, {});
    assert.equal(calls.at(-1), '2027/2028');
    await invoke(listPublishedMemberships, {});
    assert.equal(calls.at(-1), '2027/2028');
    await assert.rejects(() => invoke(getAwardees, { periodLabel: '2098/2099' }), /Periode/);
    assert.equal((await invoke(listPublicAwardees, { period: '2033/2034' })).status, 200);
    assert.equal((await invoke(getCommissariatStructure, { period: '2033/2034' })).status, 200);
    assert.equal((await invoke(getCommissariatStructure, { period: '2024/2025' })).status, 200);
    assert.equal((await invoke(listPublicAwardees, { period: '2098/2099' })).status, 400);
    assert.equal((await invoke(getCommissariatStructure, { period: '2098/2099' })).status, 400);
    await assert.rejects(() => invoke(listPublicPeriods, { content: 'unknown' }), /content/);

    prisma.period.findMany = (async () => []) as typeof prisma.period.findMany;
    prisma.profileContent.findMany = (async () => []) as typeof prisma.profileContent.findMany;
    assert.deepEqual(await getPublicPeriodSelection(), { periods: [], defaultPeriod: null });
    const emptyAwardees = await invoke(listPublicAwardees, {});
    assert.deepEqual(emptyAwardees.payload.data, {
      period: null, awardees: [], summary: { total: 0, byCommissariat: [] },
    });
    const emptyStructure = await invoke(getCommissariatStructure, {});
    assert.deepEqual(emptyStructure.payload.data.bph, []);
    assert.equal(emptyStructure.payload.data.period, null);

    prisma.period.findMany = (async () => { throw new Error('database unavailable'); }) as typeof prisma.period.findMany;
    await assert.rejects(() => getPublicPeriodSelection(), /database unavailable/);
  } finally {
    prisma.period.findMany = originalPeriod;
    prisma.profileContent.findMany = originalProfile;
    prisma.membership.findMany = originalMembership;
    prisma.commissariat.findUnique = originalCommissariat;
  }
  console.log('All public-periods assertions passed successfully!');
};
main().catch((error) => { console.error(error); process.exitCode = 1; });
