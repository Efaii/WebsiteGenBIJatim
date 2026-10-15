import { prisma } from '../lib/prisma';
import { orderPeriodLabels, parsePeriodSlug } from '../domain/public-periods';
import { publicProgramWhere } from '../domain/public-program';

export type PublicPeriodContent = 'awardee' | 'program';
export type PublicPeriodOptions = { content?: PublicPeriodContent; commissariatSlug?: string };
export type PublicPeriodSelection = { periods: string[]; defaultPeriod: string | null };

/** The union retains Profil-only history without a parallel manually maintained registry. */
export const registeredPeriodLabels = (labels: string[], profileSlugs: string[]) =>
  orderPeriodLabels([...labels, ...profileSlugs.flatMap((slug) => {
    const label = parsePeriodSlug(slug);
    return label ? [label] : [];
  })]);

export type PublicPeriodStore = {
  registeredLabels(): Promise<string[]>;
  eligibleLabels(options: PublicPeriodOptions): Promise<string[]>;
};

export const prismaPublicPeriodStore = (): PublicPeriodStore => ({
  async registeredLabels() {
    const [periods, profiles] = await Promise.all([
      prisma.period.findMany({ select: { label: true }, distinct: ['label'] }),
      prisma.profileContent.findMany({ select: { periodSlug: true } }),
    ]);
    return registeredPeriodLabels(periods.map((row) => row.label), profiles.map((row) => row.periodSlug));
  },
  async eligibleLabels({ content, commissariatSlug }) {
    const rows = await prisma.period.findMany({
      where: {
        ...(commissariatSlug ? { commissariat: { slug: commissariatSlug } } : {}),
        ...(content === 'awardee' ? {
          memberships: { some: { publicationStatus: 'PUBLISHED', membershipStatus: 'ACTIVE' } },
        } : {}),
        ...(content === 'program' ? { programs: { some: publicProgramWhere() } } : {}),
      },
      select: { label: true },
      distinct: ['label'],
    });
    return orderPeriodLabels(rows.map((row) => row.label));
  },
});

export const listRegisteredPeriodLabels = (store = prismaPublicPeriodStore()) => store.registeredLabels();

/** Null is an honest empty default; database failures propagate, never inventing labels. */
export const getPublicPeriodSelection = async (
  options: PublicPeriodOptions = {},
  store = prismaPublicPeriodStore(),
): Promise<PublicPeriodSelection> => {
  const periods = orderPeriodLabels(await (options.content
    ? store.eligibleLabels(options)
    : store.registeredLabels()));
  return { periods, defaultPeriod: periods[0] ?? null };
};
