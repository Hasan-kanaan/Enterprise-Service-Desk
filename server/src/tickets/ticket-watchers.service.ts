import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { notify } from '../notifications/notification-events';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { TicketVisibilityService } from './ticket-visibility.service';
import { ADMIN_READ_ONLY_MESSAGE, isAdminRole } from './ticket-access';

export const WATCHER_LIMIT = 10;
const CANDIDATE_LIMIT = 5;
/** Administration accounts do not get ticket access, so they cannot follow. */
const WATCHER_ROLES: UserRole[] = [
  UserRole.EMPLOYEE,
  UserRole.AGENT,
  UserRole.MANAGER,
];
const FINISHED = ['CLOSED', 'CANCELLED', 'DECLINED'];
type Db = Prisma.TransactionClient;

const watcherSelect = {
  createdAt: true,
  user: { select: { id: true, displayName: true } },
  addedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.TicketWatcherSelect;

@Injectable()
export class TicketWatchersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
  ) {}

  /** The requester and the people responsible for the ticket manage watchers. */
  private async load(db: Db, ticketId: number, actor: TicketAuthorizationUser) {
    await requireActiveActor(db, actor);
    const ticket = await db.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.readWhere(actor)] },
      select: {
        id: true,
        status: true,
        requesterId: true,
        assignedAgentId: true,
        assignedManagerId: true,
        assignedTeam: { select: { teamLeadId: true } },
      },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    const canManage =
      ticket.requesterId === actor.id ||
      (actor.role === UserRole.MANAGER &&
        ticket.assignedManagerId === actor.id) ||
      (actor.role === UserRole.AGENT &&
        (ticket.assignedAgentId === actor.id ||
          ticket.assignedTeam?.teamLeadId === actor.id));
    return { ticket, canManage };
  }

  private requireManage(canManage: boolean, actor: TicketAuthorizationUser) {
    if (!canManage && isAdminRole(actor.role))
      throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
    if (!canManage)
      throw new ForbiddenException(
        'Only the requester or the people handling this ticket can change who follows it.',
      );
  }

  /** People who could follow: search by name or email, a few at a time. */
  /**
   * People who could follow the ticket, company-wide. Shows as little as
   * possible: name and department, never email. Matches names, or a full
   * email address typed exactly, so addresses cannot be guessed by prefix.
   */
  async candidates(
    ticketId: number,
    actor: TicketAuthorizationUser,
    search: string,
  ) {
    const text = search.trim();
    if (text.length < 2) return [];
    return this.prisma.$transaction(async (db) => {
      const { ticket, canManage } = await this.load(db, ticketId, actor);
      this.requireManage(canManage, actor);
      const people = await db.user.findMany({
        where: {
          status: 'ACTIVE',
          activatedAt: { not: null },
          role: { in: WATCHER_ROLES },
          id: { not: ticket.requesterId },
          watchedTickets: { none: { ticketId } },
          OR: [
            { displayName: { contains: text, mode: 'insensitive' } },
            { email: { equals: text, mode: 'insensitive' } },
          ],
        },
        select: {
          id: true,
          displayName: true,
          department: { select: { name: true } },
        },
        orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
        take: CANDIDATE_LIMIT,
      });
      return people.map((person) => ({
        id: person.id,
        displayName: person.displayName,
        department: person.department?.name ?? null,
      }));
    });
  }

  async add(ticketId: number, userId: number, actor: TicketAuthorizationUser) {
    return this.prisma.$transaction(
      async (db) => {
        const { ticket, canManage } = await this.load(db, ticketId, actor);
        this.requireManage(canManage, actor);
        if (FINISHED.includes(ticket.status))
          throw new ConflictException(
            'Closed, cancelled and declined tickets cannot get new watchers.',
          );
        if (userId === ticket.requesterId)
          throw new BadRequestException(
            'The requester already follows this ticket.',
          );
        await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${ticketId} FOR UPDATE`;
        const person = await db.user.findFirst({
          where: {
            id: userId,
            status: 'ACTIVE',
            activatedAt: { not: null },
            role: { in: WATCHER_ROLES },
          },
          select: { id: true },
        });
        if (!person)
          throw new BadRequestException('This person cannot follow tickets.');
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
            `A ticket can have at most ${WATCHER_LIMIT} watchers.`,
          );
        const row = await db.ticketWatcher.create({
          data: { ticketId, userId, addedById: actor.id },
          select: watcherSelect,
        });
        await notify(db, [userId], {
          type: 'WATCHER_ADDED',
          actorUserId: actor.id,
          ticketId,
          watching: true,
        });
        return row;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }

  /** Managers of the ticket remove anyone; a watcher can always stop following. */
  async remove(
    ticketId: number,
    userId: number,
    actor: TicketAuthorizationUser,
  ) {
    return this.prisma.$transaction(async (db) => {
      const { canManage } = await this.load(db, ticketId, actor);
      if (userId !== actor.id) this.requireManage(canManage, actor);
      await db.ticketWatcher.deleteMany({ where: { ticketId, userId } });
      return { removed: true };
    });
  }
}
