import { PrismaService } from '../src/prisma/prisma.service';

/**
 * Removes what a test created around its users: their notifications and
 * tickets, then the given teams, the users, the tickets' categories and the
 * given regions. Suites share one test database, and leftovers (GLOBAL teams
 * especially, which every manager can route to) crowd bounded lists in later
 * runs.
 */
export async function removeFixtures(
  db: PrismaService,
  fixtures: {
    users: number[];
    teams?: number[];
    categories?: number[];
    regions?: number[];
  },
) {
  const users = fixtures.users;
  if (!users.length) return;
  const tickets = await db.ticket.findMany({
    where: { requesterId: { in: users } },
    select: { id: true, categoryId: true },
  });
  const categories = [
    ...new Set([
      ...(fixtures.categories ?? []),
      ...tickets.map((ticket) => ticket.categoryId),
    ]),
  ];
  await db.notification.deleteMany({
    where: {
      OR: [{ recipientUserId: { in: users } }, { actorUserId: { in: users } }],
    },
  });
  // These point at a ticket's work cycle with a restricting key, so they go
  // before the ticket (whose cycles then cascade).
  const owned = { ticketId: { in: tickets.map((ticket) => ticket.id) } };
  await db.attachment.deleteMany({ where: owned });
  await db.ticketMessage.deleteMany({ where: owned });
  await db.ticketInternalNote.deleteMany({ where: owned });
  await db.subtask.deleteMany({ where: owned });
  await db.ticketRating.deleteMany({ where: owned });
  await db.ticket.deleteMany({ where: { requesterId: { in: users } } });
  if (fixtures.teams?.length)
    await db.team.deleteMany({ where: { id: { in: fixtures.teams } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  if (categories.length)
    await db.ticketCategory.deleteMany({ where: { id: { in: categories } } });
  if (fixtures.regions?.length)
    await db.region.deleteMany({ where: { id: { in: fixtures.regions } } });
}
