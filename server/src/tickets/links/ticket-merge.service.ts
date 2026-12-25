import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TicketStatus } from '../../../generated/prisma/client';
import {
  notify,
  notifyWatchers,
} from '../../notifications/notification-events';
import { PrismaService } from '../../prisma/prisma.service';
import {
  operationalStatuses,
  requireActiveActor,
  serializable,
} from '../../prisma/transactions';
import { openSubtasks, refuseOpenSubtasks } from '../open-subtasks';
import { resumeAfterWaiting } from '../sla';
import { ADMIN_READ_ONLY_MESSAGE, isAdminRole } from '../ticket-access';
import { TicketAuthorizationService } from '../ticket-authorization.service';
import type { TicketAuthorizationUser } from '../ticket-authorization.types';
import { setEventReason } from '../ticket-ownership';
import { TicketVisibilityService } from '../ticket-visibility.service';
import {
  followerForUpdate,
  followsAnother,
  openFollowers,
  unmerge,
} from './merged-tickets';
import type { MergeTicketDto } from './ticket-merge.dto';

type Db = Prisma.TransactionClient;

const isOpen = (status: TicketStatus) =>
  (operationalStatuses as readonly TicketStatus[]).includes(status);

@Injectable()
export class TicketMergeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly authorization: TicketAuthorizationService,
  ) {}

  merge(user: TicketAuthorizationUser, ticketId: number, dto: MergeTicketDto) {
    const mainId = dto.intoTicketId;
    if (ticketId === mainId)
      throw new BadRequestException("A ticket can't be merged into itself.");
    return serializable(
      this.prisma,
      async (db) => {
        const following = await db.ticket.findMany({
          where: { mergedIntoId: ticketId },
          select: { id: true },
        });
        await this.lock(db, [
          ticketId,
          mainId,
          ...following.map(({ id }) => id),
        ]);
        await requireActiveActor(db, user);
        await this.assertCanMerge(db, user, ticketId);
        const main = await db.ticket.findFirst({
          where: { AND: [{ id: mainId }, this.visibility.readWhere(user)] },
          select: { status: true, mergedIntoId: true },
        });
        if (!main)
          throw new NotFoundException(
            `Ticket #${mainId} doesn't exist or you can't see it.`,
          );
        const ticket = await followerForUpdate(db, ticketId);
        if (ticket.status === 'PENDING_APPROVAL')
          throw new ConflictException(
            "This request is waiting for approval, so it can't be merged yet.",
          );
        if (!isOpen(ticket.status))
          throw new ConflictException(
            'Only a ticket that is still open can be merged.',
          );
        if (ticket.mergedIntoId !== null)
          throw new ConflictException(
            `This ticket is already merged into #${ticket.mergedIntoId}.`,
          );
        if (!isOpen(main.status))
          throw new ConflictException(
            `Ticket #${mainId} isn't open. Choose the ticket being worked on.`,
          );
        if (main.mergedIntoId !== null)
          throw new ConflictException(
            `Ticket #${mainId} is itself merged into #${main.mergedIntoId}. Choose #${main.mergedIntoId} instead.`,
          );
        const open = await openSubtasks(db, ticket.workCycles[0].id);
        if (open.length && !dto.openSubtasksConfirmed) refuseOpenSubtasks(open);
        for (const { id } of open) {
          await setEventReason(
            db,
            `The ticket was merged into ticket #${mainId}.`,
          );
          await db.subtask.update({
            where: { id },
            data: { status: 'CANCELLED' },
          });
        }
        const now = new Date();
        const paused = ticket.status === 'WAITING_FOR_EMPLOYEE';
        const result = await db.ticket.update({
          where: { id: ticketId },
          data: {
            mergedIntoId: mainId,
            mergedAt: now,
            mergedById: user.id,
            ...(paused || ticket.status === 'BLOCKED'
              ? { status: 'IN_PROGRESS', waitingSince: null }
              : {}),
            ...(paused ? resumeAfterWaiting(ticket, now) : {}),
          },
        });
        for (const { id } of await openFollowers(db, ticketId))
          await db.ticket.update({
            where: { id },
            data: { mergedIntoId: mainId, mergedById: user.id },
          });
        const event = {
          type: 'TICKET_MERGED' as const,
          actorUserId: user.id,
          ticketId,
        };
        await notify(db, [ticket.requesterId, ticket.assignedAgentId], event);
        await notifyWatchers(db, { ...event, requesterId: ticket.requesterId });
        return result;
      },
      { retry: true },
    );
  }

  undo(user: TicketAuthorizationUser, ticketId: number) {
    return serializable(
      this.prisma,
      async (db) => {
        await this.lock(db, [ticketId]);
        await requireActiveActor(db, user);
        await this.assertCanMerge(db, user, ticketId);
        const ticket = await followerForUpdate(db, ticketId);
        if (!followsAnother(ticket))
          throw new ConflictException(
            "This ticket doesn't follow another one, so there is nothing to undo.",
          );
        return unmerge(db, ticket, user.id, new Date());
      },
      { retry: true },
    );
  }

  private async lock(db: Db, ids: number[]) {
    await db.$queryRaw`SELECT id FROM "Ticket" WHERE id IN (${Prisma.join([...new Set(ids)])}) ORDER BY id FOR UPDATE`;
  }

  private async assertCanMerge(
    db: Db,
    user: TicketAuthorizationUser,
    ticketId: number,
  ) {
    const readable = await db.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.readWhere(user)] },
      select: { id: true },
    });
    if (!readable) throw new NotFoundException('Ticket not found');
    if (isAdminRole(user.role))
      throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
    if (!this.authorization.isSupport(user))
      throw new ForbiddenException(
        'Only agents and managers can merge tickets.',
      );
  }
}
