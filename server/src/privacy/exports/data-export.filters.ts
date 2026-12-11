import type { Prisma } from '../../../generated/prisma/client';

type Reader = Pick<
  Prisma.TransactionClient,
  'team' | 'user' | 'ticketCategory'
>;

const LABELS: Record<string, string> = {
  statuses: 'Statuses',
  active: 'Active only',
  rating: 'Rating',
  priorities: 'Priorities',
  sla: 'Response target',
  stale: 'Stale only',
  search: 'Search',
};

/**
 * The filters of an all-tickets export in words, names looked up, for the
 * super admin's alert and the audit log: ["Team: Network", "Created:
 * 2026-01-01 to 2026-03-31"]. No filters: ["All tickets"].
 */
export async function describeFilters(db: Reader, raw: unknown) {
  const filters = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    string | number | undefined
  >;
  const lines: string[] = [];
  const id = (key: string) =>
    typeof filters[key] === 'number' ? filters[key] : undefined;
  const person = async (label: string, key: string) => {
    const value = id(key);
    if (value === undefined) return;
    const user = await db.user.findUnique({
      where: { id: value },
      select: { displayName: true },
    });
    lines.push(`${label}: ${user?.displayName ?? `#${value}`}`);
  };
  const team = id('teamId');
  if (team !== undefined) {
    const row = await db.team.findUnique({
      where: { id: team },
      select: { name: true },
    });
    lines.push(`Team: ${row?.name ?? `#${team}`}`);
  }
  await person('Agent', 'assignedAgentId');
  await person('Manager', 'assignedManagerId');
  await person('Requester', 'requesterId');
  const category = id('categoryId');
  if (category !== undefined) {
    const row = await db.ticketCategory.findUnique({
      where: { id: category },
      select: { name: true },
    });
    lines.push(`Category: ${row?.name ?? `#${category}`}`);
  }
  if (filters.createdFrom || filters.createdTo)
    lines.push(
      `Created: ${filters.createdFrom ?? 'any time'} to ${filters.createdTo ?? 'today'}`,
    );
  for (const [key, label] of Object.entries(LABELS))
    if (filters[key] !== undefined && filters[key] !== '')
      lines.push(
        key === 'stale' || key === 'active'
          ? `${label}: ${filters[key] === 'true' ? 'yes' : 'no'}`
          : `${label}: ${String(filters[key])}`,
      );
  return lines.length ? lines : ['All tickets'];
}
