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
import { notify } from '../notifications/notification-events';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { RateTicketDto } from './dto/rate-ticket.dto';

/** Scores at or below this alert the responsible manager. */
export const LOW_RATING_MAX = 2;

const ratingTicketSelect = {
  requesterId: true,
  status: true,
  resolvedAt: true,
  assignedAgentId: true,
  assignedManagerId: true,
  assignedTeam: { select: { teamLeadId: true } },
  workCycles: {
    orderBy: { sequenceNumber: 'desc' },
    take: 1,
    select: { id: true, outcome: true },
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
 * Who may see a ticket's rating: the requester, the primary agent, the
 * assigned team's lead, and the responsible manager. Subtask collaborators
 * don't.
 */
export function canSeeRating(user: Viewer, ticket: RatingTicket) {
  if (ticket.requesterId === user.id) return true;
  if (user.role === UserRole.AGENT)
    return (
      ticket.assignedAgentId === user.id ||
      ticket.assignedTeam?.teamLeadId === user.id
    );
  if (user.role === UserRole.MANAGER)
    return ticket.assignedManagerId === user.id;
  return false;
}

/** Prisma filter matching tickets whose rating this user may see. */
export function ratingVisibleWhere(user: Viewer): Prisma.TicketWhereInput {
  const own = { requesterId: user.id };
  if (user.role === UserRole.AGENT)
    return {
      OR: [
        own,
        { assignedAgentId: user.id },
        { assignedTeam: { teamLeadId: user.id } },
      ],
    };
  if (user.role === UserRole.MANAGER)
    return { OR: [own, { assignedManagerId: user.id }] };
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

function view(user: Viewer, ticket: RatingTicket) {
  const cycle = rateableCycle(ticket);
  const rating = ticket.ratings.find((r) => r.cycleId === cycle?.id) ?? null;
  return {
    canRate: ticket.requesterId === user.id && cycle !== null,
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
        await notify(db, [ticket.assignedManagerId], {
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
