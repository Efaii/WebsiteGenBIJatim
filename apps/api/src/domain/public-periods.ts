/** Period syntax/ordering only. Registration is resolved by public-periods.service. */
export type PublicPeriod = string;

export const periodToSlug = (period: string) => period.replace('/', '-');

/** Parse syntax without claiming that a label is registered in the database. */
export const parsePeriodLabel = (value: string): string | null => {
  const match = /^(\d{4})\/(\d{4})$/.exec(value);
  return match && Number(match[2]) > Number(match[1]) ? value : null;
};

export const parsePeriodSlug = (slug: string): string | null =>
  /^\d{4}-\d{4}$/.test(slug) ? parsePeriodLabel(slug.replace('-', '/')) : null;

/** Resolve an existing URL against a caller-provided database registry. */
export const periodFromSlug = (slug: string, periods: readonly string[]): string | null =>
  periods.find((period) => periodToSlug(period) === slug) ?? null;

export const comparePeriodsNewestFirst = (a: string, b: string) => {
  const [aStart, aEnd] = a.split('/').map(Number);
  const [bStart, bEnd] = b.split('/').map(Number);
  return bStart - aStart || bEnd - aEnd;
};

export const orderPeriodLabels = (labels: readonly string[]): string[] =>
  [...new Set(labels.filter((label) => parsePeriodLabel(label) !== null))]
    .sort(comparePeriodsNewestFirst);
