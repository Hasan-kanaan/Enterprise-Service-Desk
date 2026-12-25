import { Prisma, UserRole } from '../../generated/prisma/client';
import { realPersonWhere } from '../privacy/anonymize';
import { recordAudits } from '../audit/audit';

type Db = Prisma.TransactionClient;

export const WATCHER_ROLES: UserRole[] = [
  UserRole.EMPLOYEE,
  UserRole.AGENT,
  UserRole.MANAGER,
];

export const HANDLER_REFUSAL_MESSAGE =
  "You can add the requester's line managers, agents and managers. Only the requester can add other colleagues.";

export function lineManagerOfWhere(requesterId: number): Prisma.UserWhereInput {
  return { lineReports: { some: { userId: requesterId } } };
}

export function mayBeAddedWhere(
  requesterId: number,
  byRequester: boolean,
): Prisma.UserWhereInput {
  return {
    AND: [
      realPersonWhere,
      {
        id: { not: requesterId },
        status: 'ACTIVE',
        activatedAt: { not: null },
        role: { in: WATCHER_ROLES },
      },
      byRequester
        ? {}
        : {
            OR: [
              { role: { in: [UserRole.AGENT, UserRole.MANAGER] } },
              lineManagerOfWhere(requesterId),
            ],
          },
    ],
  };
}

export function watcherAudit(
  action: 'ticket.watcher_added' | 'ticket.watcher_removed',
  ticketId: number,
  member: { id: number; displayName: string },
  reason?: string,
) {
  return {
    action,
    entityType: 'Ticket' as const,
    entityId: ticketId,
    entityLabel: `#${ticketId}`,
    details: {
      member: member.displayName,
      memberId: member.id,
      ...(reason ? { reason } : {}),
    },
  };
}

export async function ticketsLostAsEmployee(db: Db, userId: number) {
  const rows = await db.$queryRaw<{ ticketId: number }[]>`
    SELECT w."ticketId" FROM "TicketWatcher" w
    JOIN "Ticket" t ON t."id" = w."ticketId"
    WHERE w."userId" = ${userId}
      AND w."addedById" IS DISTINCT FROM t."requesterId"
      AND NOT EXISTS (
        SELECT 1 FROM "UserLineManager" l
        WHERE l."userId" = t."requesterId" AND l."managerId" = w."userId"
      )
    ORDER BY w."ticketId"`;
  return rows.map((row) => row.ticketId);
}

export async function stopFollowingAsEmployee(
  db: Db,
  person: { id: number; displayName: string },
) {
  const ticketIds = await ticketsLostAsEmployee(db, person.id);
  if (!ticketIds.length) return 0;
  await db.ticketWatcher.deleteMany({
    where: { userId: person.id, ticketId: { in: ticketIds } },
  });
  await recordAudits(
    db,
    ticketIds.map((ticketId) =>
      watcherAudit(
        'ticket.watcher_removed',
        ticketId,
        person,
        'Role changed to employee',
      ),
    ),
  );
  return ticketIds.length;
}
