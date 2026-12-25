import { Prisma } from '../../generated/prisma/client';

export const foundPersonSelect = {
  id: true,
  displayName: true,
  department: { select: { name: true } },
  region: { select: { name: true } },
} satisfies Prisma.UserSelect;

export function foundPerson({
  id,
  displayName,
  department,
  region,
}: Prisma.UserGetPayload<{ select: typeof foundPersonSelect }>) {
  return {
    id,
    displayName,
    department: department?.name ?? null,
    region: region?.name ?? null,
  };
}
