import { Prisma, TicketStatus } from '../../../generated/prisma/client';
import {
  notify,
  notifyTeam,
  notifyWatchers,
} from '../../notifications/notification-events';
import { operationalStatuses } from '../../prisma/transactions';
import { resumeAfterWaiting } from '../sla';
import {
  backToNew,
  isInTeam,
  setEventActor,
  setEventReason,
} from '../ticket-ownership';

type Db = Prisma.TransactionClient;

const followerInclude = {
  workCycles: {
    orderBy: { sequenceNumber: 'desc' },
    take: 1,
    select: { id: true },
  },
} satisfies Prisma.TicketInclude;
export type Follower = Prisma.TicketGetPayload<{
  include: typeof followerInclude;
}>;

export const NOT_MERGED = {
  mergedIntoId: null,
  mergedAt: null,
  mergedById: null,
} as const;

export function followsAnother(ticket: {
  mergedIntoId: number | null;
  status: TicketStatus;
}) {
  return (
    ticket.mergedIntoId !== null &&
    (operationalStatuses as readonly TicketStatus[]).includes(ticket.status)
  );
}

export async function openFollowers(db: Db, mainId: number) {
  const where = {
    mergedIntoId: mainId,
    status: { in: [...operationalStatuses] },
  };
  const found = await db.ticket.findMany({
    where,
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  if (!found.length) return [];
  await db.$queryRaw`SELECT id FROM "Ticket" WHERE id IN (${Prisma.join(found.map(({ id }) => id))}) ORDER BY id FOR UPDATE`;
  return db.ticket.findMany({
    where,
    include: followerInclude,
    orderBy: { id: 'asc' },
  });
}

function resumeAfterMerge(ticket: Follower, now: Date) {
  return resumeAfterWaiting({ ...ticket, waitingSince: ticket.mergedAt }, now);
}

export async function resolveFollowers(
  db: Db,
  main: { id: number; cycleId: number },
  actorUserId: number,
  resolutionSummary: string,
  now: Date,
) {
  for (const ticket of await openFollowers(db, main.id)) {
    await db.ticketWorkCycle.update({
      where: { id: ticket.workCycles[0].id },
      data: {
        outcome: 'RESOLVED',
        endedAt: now,
        endedById: actorUserId,
        resolutionSummary,
        resolvedWithCycleId: main.cycleId,
        endingTeamId: ticket.assignedTeamId,
        endingAgentId: ticket.assignedAgentId,
        ownershipSnapshotBasis: 'END_OF_WORK',
        ownershipCapturedAt: now,
      },
    });
    await setEventReason(db, resolutionSummary);
    await db.ticket.update({
      where: { id: ticket.id },
      data: {
        status: 'RESOLVED',
        resolvedAt: now,
        waitingSince: null,
        ...resumeAfterMerge(ticket, now),
        ...(ticket.firstRespondedAt ? {} : { firstRespondedAt: now }),
      },
    });
    const event = {
      type: 'RESOLVED' as const,
      actorUserId,
      ticketId: ticket.id,
    };
    await notify(db, [ticket.requesterId], event);
    await notifyWatchers(db, { ...event, requesterId: ticket.requesterId });
  }
}

export async function releaseFollowers(
  db: Db,
  mainId: number,
  reason: string,
  actorUserId: number | null,
  now: Date,
) {
  const followers = await openFollowers(db, mainId);
  if (!followers.length) return;
  await setEventActor(db, null);
  for (const ticket of followers) {
    await setEventReason(db, reason);
    await unmerge(db, ticket, null, now);
  }
  await setEventActor(db, actorUserId);
}

export async function unmerge(
  db: Db,
  ticket: Follower,
  actorUserId: number | null,
  now: Date,
) {
  const team =
    ticket.assignedTeamId === null
      ? null
      : await db.team.findFirst({
          where: { id: ticket.assignedTeamId, archivedAt: null },
          select: { id: true },
        });
  const agentId =
    team !== null &&
    ticket.assignedAgentId !== null &&
    (await isInTeam(db, team.id, ticket.assignedAgentId))
      ? ticket.assignedAgentId
      : null;
  const result = await db.ticket.update({
    where: { id: ticket.id },
    data: {
      ...(agentId === null ? backToNew(ticket, now) : {}),
      ...NOT_MERGED,
      assignedTeamId: team?.id ?? null,
      ...resumeAfterMerge(ticket, now),
    },
  });
  const event = {
    type: 'TICKET_UNMERGED' as const,
    actorUserId,
    ticketId: ticket.id,
  };
  await notify(db, [ticket.requesterId, agentId], event);
  await notifyWatchers(db, { ...event, requesterId: ticket.requesterId });
  await notifyTeam(
    db,
    team?.id ?? null,
    { ...event, type: 'TICKET_REACHED_TEAM' },
    agentId,
  );
  return result;
}

export async function followerForUpdate(db: Db, ticketId: number) {
  return db.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    include: followerInclude,
  });
}
