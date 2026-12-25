import {
  ADMIN_READ_ONLY_MESSAGE,
  isAdminRole,
  ticketReadWhere,
} from './ticket-access';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor, serializable } from '../prisma/transactions';
import { notifyAllTeams } from '../notifications/notification-events';
import {
  helpingSubtasksSelect,
  helpingWhere,
  managersOfAllTeams,
  ownershipSelect,
  teamManagersSelect,
  type TicketTeams,
} from './ticket-ownership';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { RateTicketDto } from './dto/rate-ticket.dto';

/** Scores at or below this alert the team's managers. */
export const LOW_RATING_MAX = 2;

const ratingTicketSelect = {
  requesterId: true,
  status: true,
  resolvedAt: true,
  assignedAgentId: true,
  assignedTeamId: true,
  assignedTeam: { select: teamManagersSelect },
  mergedInto: { select: ownershipSelect },
  workCycles: {
    orderBy: { sequenceNumber: 'desc' },
    take: 1,
    select: {
      id: true,
      outcome: true,
      endedById: true,
      endingAgentId: true,
      subtasks: helpingSubtasksSelect,
    },
  },
  ratings: {
    where: { clearedAt: null },
    take: 1,
    select: {
      cycleId: true,
      score: true,
      comment: true,
      createdAt: true,
      updatedAt: true,
    },
  },
} satisfies Prisma.TicketSelect;
type RatingTicket = Prisma.TicketGetPayload<{
  select: typeof ratingTicketSelect;
}>;
type Viewer = Pick<TicketAuthorizationUser, 'id' | 'role'>;

/**
 * Who may see a ticket's rating: the requester, the agent and the team's
 * managers. Subtask collaborators don't.
 */
export function canSeeRating(user: Viewer, ticket: RatingTicket) {
  if (ticket.requesterId === user.id) return true;
  if (user.role !== UserRole.AGENT && user.role !== UserRole.MANAGER)
    return false;
  if (ticket.mergedInto && ownsWork(user, ticket.mergedInto)) return true;
  return ownsWork(user, ticket);
}

function ownsWork(
  user: Viewer,
  ticket: TicketTeams & { assignedAgentId: number | null },
) {
  return (
    ticket.assignedAgentId === user.id ||
    (user.role === UserRole.MANAGER &&
      managersOfAllTeams(ticket).includes(user.id))
  );
}

export function ratingVisibleWhere(user: Viewer): Prisma.TicketWhereInput {
  const own = { requesterId: user.id };
  if (user.role === UserRole.AGENT)
    return { OR: [own, { assignedAgentId: user.id }] };
  const managed = { managers: { some: { managerId: user.id } } };
  if (user.role === UserRole.MANAGER)
    return {
      OR: [
        own,
        { assignedAgentId: user.id },
        { assignedTeam: managed },
        {
          workCycles: {
            some: {
              outcome: { in: ['RESOLVED', 'CLOSED'] },
              subtasks: { some: { ...helpingWhere, assignedTeam: managed } },
            },
          },
          status: { in: ['RESOLVED', 'CLOSED'] },
        },
      ],
    };
  return own;
}

function rateableCycle(ticket: RatingTicket) {
  const cycle = ticket.workCycles[0];
  // resolvedAt is null when a ticket closed without being resolved
  // (for example, no reply from the requester).
  return (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') &&
    ticket.resolvedAt &&
    cycle &&
    (cycle.outcome === 'RESOLVED' || cycle.outcome === 'CLOSED')
    ? cycle
    : null;
}

function workedOnIt(user: Viewer, ticket: RatingTicket) {
  const cycle = ticket.workCycles[0];
  return (
    ticket.assignedAgentId === user.id ||
    ticket.mergedInto?.assignedAgentId === user.id ||
    cycle?.endingAgentId === user.id ||
    cycle?.endedById === user.id
  );
}

function view(user: Viewer, ticket: RatingTicket) {
  const cycle = rateableCycle(ticket);
  const rating = ticket.ratings.find((r) => r.cycleId === cycle?.id) ?? null;
  return {
    canRate:
      ticket.requesterId === user.id &&
      cycle !== null &&
      !workedOnIt(user, ticket),
    rating: rating && {
      score: rating.score,
      comment: rating.comment,
      createdAt: rating.createdAt,
      updatedAt: rating.updatedAt,
    },
  };
}

@Injectable()
export class TicketRatingService {
  constructor(private readonly prisma: PrismaService) {}

  async get(ticketId: number, user: Viewer) {
    const ticket = await this.prisma.ticket.findUnique({
      where: { id: ticketId },
      select: ratingTicketSelect,
    });
    if (!ticket) throw new NotFoundException('Ticket rating not found');
    if (canSeeRating(user, ticket))
      return { ...view(user, ticket), visible: true };
    // Staff who only read the ticket: ratings stay with the requester and
    // the people who own the work.
    if (await this.readable(ticketId, user))
      return { canRate: false, rating: null, visible: false };
    throw new NotFoundException('Ticket rating not found');
  }

  private async readable(
    ticketId: number,
    user: Viewer,
    db: Pick<PrismaService, 'ticket'> = this.prisma,
  ) {
    return (
      (await db.ticket.count({
        where: { AND: [{ id: ticketId }, ticketReadWhere(user)] },
      })) > 0
    );
  }

  rate(ticketId: number, user: TicketAuthorizationUser, dto: RateTicketDto) {
    return serializable(this.prisma, async (db) => {
      const rows = await db.$queryRaw<
        { id: number }[]
      >`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
      if (!rows.length) throw new NotFoundException('Ticket not found');
      await requireActiveActor(db, user);
      const ticket = await db.ticket.findUniqueOrThrow({
        where: { id: ticketId },
        select: ratingTicketSelect,
      });
      if (ticket.requesterId !== user.id) {
        if (isAdminRole(user.role))
          throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
        if (
          canSeeRating(user, ticket) ||
          (await this.readable(ticketId, user, db))
        )
          throw new ForbiddenException('Only the requester can rate a ticket');
        throw new NotFoundException('Ticket not found');
      }
      const cycle = rateableCycle(ticket);
      if (!cycle)
        throw new ConflictException('Only resolved tickets can be rated');
      if (workedOnIt(user, ticket))
        throw new ForbiddenException(
          "You worked on this request yourself, so you can't rate it",
        );
      const previous = ticket.ratings.find((r) => r.cycleId === cycle.id);
      const data = { score: dto.score, comment: dto.comment || null };
      await db.ticketRating.upsert({
        where: { cycleId: cycle.id },
        create: { ...data, ticketId, cycleId: cycle.id },
        update: data,
      });
      if (
        dto.score <= LOW_RATING_MAX &&
        (!previous || previous.score > LOW_RATING_MAX)
      )
        await notifyAllTeams(db, {
          type: 'LOW_RATING',
          actorUserId: user.id,
          ticketId,
        });
      return {
        ...view(
          user,
          await db.ticket.findUniqueOrThrow({
            where: { id: ticketId },
            select: ratingTicketSelect,
          }),
        ),
        visible: true,
      };
    });
  }
}
