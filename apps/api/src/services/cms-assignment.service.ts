import { prisma } from '../lib/prisma';
import { ApiError } from '../lib/api-error';

export const assertNoActiveAssignment = (existing: unknown) => {
  if (existing) throw new ApiError('CONFLICT', 'A CMS account may have only one active assignment.', 409);
};

export const onlyActiveAssignment = <T>(assignments: T[]): T | null => {
  if (assignments.length > 1) throw new ApiError('CONFLICT', 'CMS account has multiple active assignments.', 409);
  return assignments[0] ?? null;
};

export const assertOneActiveAssignment = async (cmsAccountId: string, excludeId?: string) => {
  const existing = await prisma.cmsAssignment.findFirst({ where: { cmsAccountId, active: true, ...(excludeId ? { id: { not: excludeId } } : {}) } });
  assertNoActiveAssignment(existing);
};

export const getActiveAssignment = async (cmsAccountId: string) => {
  const assignments = await prisma.cmsAssignment.findMany({ where: { cmsAccountId, active: true }, take: 2 });
  return onlyActiveAssignment(assignments);
};
