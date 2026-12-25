import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  lockUser,
  requireActiveActor,
  serializable,
} from '../prisma/transactions';
import { recordAudit } from '../audit/audit';
import { notify } from '../notifications/notification-events';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { TicketVisibilityService } from './ticket-visibility.service';
import { ADMIN_READ_ONLY_MESSAGE, isAdminRole } from './ticket-access';
import {
  HANDLER_REFUSAL_MESSAGE,
  lineManagerOfWhere,
  mayBeAddedWhere,
  watcherAudit,
} from './watcher-rules';

export const WATCHER_LIMIT = 10;
const CANDIDATE_LIMIT = 5;
const FINISHED = ['CLOSED', 'CANCELLED', 'DECLINED'];
type Db = Prisma.TransactionClient;

const watcherSelect = {
  createdAt: true,
  user: { select: { id: true, displayName: true } },
  addedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.TicketWatcherSelect;

const personSelect = {
  id: true,
  displayName: true,
  jobTitle: true,
  department: { select: { name: true } },
} satisfies Prisma.UserSelect;

function presentPerson(
  person: Prisma.UserGetPayload<{ select: typeof personSelect }>,
) {
  return {
    id: person.id,
    displayName: person.displayName,
    jobTitle: person.jobTitle,
    department: person.department?.name ?? null,
  };
}

@Injectable()
export class TicketWatchersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
  ) {}

  /** The requester, agents and managers change who follows a ticket. */
  private async load(db: Db, ticketId: number, actor: TicketAuthorizationUser) {
    await requireActiveActor(db, actor);
    const ticket = await db.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.readWhere(actor)] },
      select: {
        id: true,
        status: true,
        requesterId: true,
      },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    const canManage =
      ticket.requesterId === actor.id ||
      (ticket.status !== 'PENDING_APPROVAL' &&
        (actor.role === UserRole.AGENT || actor.role === UserRole.MANAGER));
    return { ticket, canManage, byRequester: ticket.requesterId === actor.id };
  }

  private requireManage(canManage: boolean, actor: TicketAuthorizationUser) {
    if (!canManage && isAdminRole(actor.role))
      throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
    if (!canManage)
      throw new ForbiddenException(
        'Only the requester, agents and managers can change who follows this ticket.',
      );
  }

  async candidates(
    ticketId: number,
    actor: TicketAuthorizationUser,
    search: string,
  ) {
    const text = search.trim();
    return this.prisma.$transaction(async (db) => {
      const { ticket, canManage, byRequester } = await this.load(
        db,
        ticketId,
        actor,
      );
      this.requireManage(canManage, actor);
      if (text.length < 2) return [];
      const people = await db.user.findMany({
        where: {
          AND: [
            mayBeAddedWhere(ticket.requesterId, byRequester),
            { watchedTickets: { none: { ticketId } } },
            {
              OR: [
                { displayName: { contains: text, mode: 'insensitive' } },
                { email: { equals: text, mode: 'insensitive' } },
              ],
            },
          ],
        },
        select: {
          ...personSelect,
          lineReports: {
            where: { userId: ticket.requesterId },
            select: { id: true },
          },
        },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        take: CANDIDATE_LIMIT,
      });
      return people.map((person) => ({
        ...presentPerson(person),
        lineManager: person.lineReports.length > 0,
      }));
    });
  }

  async requesterLineManagers(
    ticketId: number,
    actor: TicketAuthorizationUser,
  ) {
    return this.prisma.$transaction(async (db) => {
      const { ticket, canManage, byRequester } = await this.load(
        db,
        ticketId,
        actor,
      );
      this.requireManage(canManage, actor);
      const people = await db.user.findMany({
        where: {
          AND: [
            mayBeAddedWhere(ticket.requesterId, byRequester),
            lineManagerOfWhere(ticket.requesterId),
            { watchedTickets: { none: { ticketId } } },
          ],
        },
        select: personSelect,
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      });
      return people.map(presentPerson);
    });
  }

  async add(ticketId: number, userId: number, actor: TicketAuthorizationUser) {
    return serializable(
      this.prisma,
      async (db) => {
        await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
        const { ticket, canManage, byRequester } = await this.load(
          db,
          ticketId,
          actor,
        );
        this.requireManage(canManage, actor);
        if (FINISHED.includes(ticket.status))
          throw new ConflictException(
            'Closed, cancelled and declined tickets cannot get new followers.',
          );
        if (userId === ticket.requesterId)
          throw new BadRequestException(
            'The requester already follows this ticket.',
          );
        await lockUser(db, userId, 'share');
        await db.$queryRaw`SELECT id FROM "UserLineManager" WHERE "userId" = ${ticket.requesterId} AND "managerId" = ${userId} FOR SHARE`;
        const person = await db.user.findFirst({
          where: {
            AND: [
              { id: userId },
              mayBeAddedWhere(ticket.requesterId, byRequester),
            ],
          },
          select: { id: true, displayName: true },
        });
        if (!person)
          throw byRequester
            ? new BadRequestException('This person cannot follow tickets.')
            : new ForbiddenException(HANDLER_REFUSAL_MESSAGE);
        const existing = await db.ticketWatcher.findUnique({
          where: { ticketId_userId: { ticketId, userId } },
          select: watcherSelect,
        });
        if (existing) return existing;
        if (
          (await db.ticketWatcher.count({ where: { ticketId } })) >=
          WATCHER_LIMIT
        )
          throw new ConflictException(
            `A ticket can have at most ${WATCHER_LIMIT} followers.`,
          );
        const row = await db.ticketWatcher.create({
          data: { ticketId, userId, addedById: actor.id },
          select: watcherSelect,
        });
        await recordAudit(
          db,
          watcherAudit('ticket.watcher_added', ticketId, person),
        );
        await notify(db, [userId], {
          type: 'WATCHER_ADDED',
          actorUserId: actor.id,
          ticketId,
          watching: true,
        });
        if (!byRequester)
          await notify(db, [ticket.requesterId], {
            type: 'REQUEST_WATCHER_ADDED',
            actorUserId: actor.id,
            ticketId,
            subjectUserId: userId,
          });
        return row;
      },
      { retry: true },
    );
  }

  /** A watcher can always stop following. */
  async remove(
    ticketId: number,
    userId: number,
    actor: TicketAuthorizationUser,
  ) {
    return this.prisma.$transaction(async (db) => {
      const { canManage } = await this.load(db, ticketId, actor);
      if (userId !== actor.id) this.requireManage(canManage, actor);
      const person = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, displayName: true },
      });
      const { count } = await db.ticketWatcher.deleteMany({
        where: { ticketId, userId },
      });
      if (count && person)
        await recordAudit(
          db,
          watcherAudit('ticket.watcher_removed', ticketId, person),
        );
      return { removed: true };
    });
  }
}
