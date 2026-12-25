import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TicketLinkType,
  TicketStatus,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { requireActiveActor, serializable } from '../../prisma/transactions';
import { openSubtasks, openSubtasksMessage } from '../open-subtasks';
import { setEventReason } from '../ticket-ownership';
import {
  notify,
  notifyWatchers,
} from '../../notifications/notification-events';
import { TicketAuthorizationService } from '../ticket-authorization.service';
import type { TicketAuthorizationUser } from '../ticket-authorization.types';
import { TicketVisibilityService } from '../ticket-visibility.service';
import {
  ADMIN_READ_ONLY_MESSAGE,
  isAdminRole,
  isStaffRole,
} from '../ticket-access';
import { resumeAfterWaiting } from '../sla';
import { followsAnother, resolveFollowers } from './merged-tickets';
import type { LinkKind } from './ticket-links.dto';

type Db = Prisma.TransactionClient;

/** Statuses in which a ticket is still being worked. */
const OPEN: TicketStatus[] = [
  'NEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'WAITING_FOR_EMPLOYEE',
  'BLOCKED',
];
/** Affected tickets an incident's resolution can resolve with it. */
const CASCADABLE: TicketStatus[] = [
  'ASSIGNED',
  'IN_PROGRESS',
  'WAITING_FOR_EMPLOYEE',
  'BLOCKED',
];

const subject = {
  id: true,
  title: true,
  status: true,
  requesterId: true,
  assignedAgentId: true,
  assignedTeamId: true,
  mergedIntoId: true,
} satisfies Prisma.TicketSelect;
type Subject = Prisma.TicketGetPayload<{ select: typeof subject }>;

export type LinkView = {
  id: number;
  /** How this ticket relates to the other one, from this ticket's side. */
  kind: 'RELATED' | 'CAUSED_BY' | 'CAUSES';
  ticket: { id: number; title: string; status: TicketStatus } | { id: number };
  canRemove: boolean;
  createdAt: Date;
};

/**
 * Links between tickets. Agents and managers link them. Affected tickets of an incident can be resolved together with it.
 */
@Injectable()
export class TicketLinksService {
  private readonly logger = new Logger(TicketLinksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly authorization: TicketAuthorizationService,
  ) {}

  async list(user: TicketAuthorizationUser, ticketId: number) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.readWhere(user)] },
      select: subject,
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    const staff = isStaffRole(user.role);
    const links = await this.prisma.ticketLink.findMany({
      where: { OR: [{ fromTicketId: ticketId }, { toTicketId: ticketId }] },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        type: true,
        fromTicketId: true,
        toTicketId: true,
        createdAt: true,
        fromTicket: { select: subject },
        toTicket: { select: subject },
      },
    });
    const shown = staff ? links : [];
    const others = shown.map((link) =>
      link.fromTicketId === ticketId ? link.toTicketId : link.fromTicketId,
    );
    const readable = new Set(
      (
        await this.prisma.ticket.findMany({
          where: {
            AND: [{ id: { in: others } }, this.visibility.readWhere(user)],
          },
          select: { id: true },
        })
      ).map((row) => row.id),
    );
    const works = this.authorization.isSupport(user);
    const views: LinkView[] = shown.map((link) => {
      const outgoing = link.fromTicketId === ticketId;
      const other = outgoing ? link.toTicket : link.fromTicket;
      const kind: LinkView['kind'] =
        link.type === 'RELATED' ? 'RELATED' : outgoing ? 'CAUSED_BY' : 'CAUSES';
      return {
        id: link.id,
        kind,
        ticket: readable.has(other.id)
          ? { id: other.id, title: other.title, status: other.status }
          : { id: other.id },
        canRemove: works,
        createdAt: link.createdAt,
      };
    });
    const affected = views.filter((view) => view.kind === 'CAUSES');
    return {
      links: views,
      canLink:
        works &&
        ticket.status !== 'DECLINED' &&
        ticket.status !== 'PENDING_APPROVAL',
      /** Affected tickets that resolving this one would resolve too. */
      incident: staff
        ? {
            affected: affected.length,
            resolvable: links.filter(
              (link) =>
                link.type === 'CAUSED_BY' &&
                link.toTicketId === ticketId &&
                CASCADABLE.includes(link.fromTicket.status) &&
                !followsAnother(link.fromTicket),
            ).length,
          }
        : null,
    };
  }

  async create(
    user: TicketAuthorizationUser,
    ticketId: number,
    kind: LinkKind,
    otherTicketId: number,
  ) {
    if (ticketId === otherTicketId)
      throw new BadRequestException('A ticket cannot be linked to itself.');
    return serializable(this.prisma, async (db) => {
      // Lock both in id order so concurrent links cannot deadlock.
      for (const id of [ticketId, otherTicketId].sort((a, b) => a - b))
        await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
      await requireActiveActor(db, user);
      const [ticket, other] = await Promise.all(
        [ticketId, otherTicketId].map((id) =>
          db.ticket.findFirst({
            where: { AND: [{ id }, this.visibility.readWhere(user)] },
            select: subject,
          }),
        ),
      );
      if (!ticket) throw new NotFoundException('Ticket not found');
      if (isAdminRole(user.role))
        throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
      if (!this.authorization.isSupport(user))
        throw new ForbiddenException(
          'Only agents and managers can link tickets.',
        );
      if (ticket.status === 'PENDING_APPROVAL')
        throw new ConflictException(
          'This request is waiting for approval, so it cannot be linked yet.',
        );
      if (ticket.status === 'DECLINED')
        throw new ConflictException('A declined ticket can no longer change.');
      if (!other)
        throw new NotFoundException(
          `Ticket #${otherTicketId} doesn't exist or you can't see it.`,
        );
      const existing = await db.ticketLink.findFirst({
        where: {
          OR: [
            { fromTicketId: ticketId, toTicketId: otherTicketId },
            { fromTicketId: otherTicketId, toTicketId: ticketId },
          ],
        },
        select: { id: true },
      });
      if (existing)
        throw new ConflictException('These tickets are already linked.');
      const [from, to, type] =
        kind === 'CAUSES'
          ? [other, ticket, TicketLinkType.CAUSED_BY]
          : [ticket, other, kind];
      if (type === 'CAUSED_BY') await this.checkIncident(db, from, to);
      const link = await db.ticketLink.create({
        data: {
          fromTicketId: from.id,
          toTicketId: to.id,
          type,
          createdById: user.id,
        },
        select: { id: true },
      });
      return link;
    });
  }

  async remove(
    user: TicketAuthorizationUser,
    ticketId: number,
    linkId: number,
  ) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, user);
      const link = await db.ticketLink.findFirst({
        where: {
          id: linkId,
          OR: [{ fromTicketId: ticketId }, { toTicketId: ticketId }],
        },
        select: { id: true },
      });
      const visible =
        link &&
        (await db.ticket.findFirst({
          where: {
            AND: [{ id: ticketId }, this.visibility.readWhere(user)],
          },
          select: { id: true },
        }));
      if (!link || !visible) throw new NotFoundException('Link not found');
      if (isAdminRole(user.role))
        throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
      if (!this.authorization.isSupport(user))
        throw new ForbiddenException(
          'Only agents and managers can remove a link.',
        );
      await db.ticketLink.delete({ where: { id: link.id } });
      return { id: link.id };
    });
  }

  /**
   * After an incident is resolved: resolves its affected tickets that are
   * still being worked, each in its own transaction, with the incident's
   * resolution summary, and tells each requester and follower.
   */
  async resolveAffected(
    user: TicketAuthorizationUser,
    incidentId: number,
    resolutionSummary: string,
  ) {
    const links = await this.prisma.ticketLink.findMany({
      where: { toTicketId: incidentId, type: 'CAUSED_BY' },
      select: { fromTicketId: true },
      orderBy: { fromTicketId: 'asc' },
    });
    const resolved: number[] = [];
    const skipped: { id: number; message: string }[] = [];
    for (const { fromTicketId: id } of links) {
      try {
        const done = await serializable(this.prisma, async (db) => {
          await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
          await requireActiveActor(db, user);
          const incident = await db.ticket.findUnique({
            where: { id: incidentId },
            select: { status: true },
          });
          if (incident?.status !== 'RESOLVED')
            return 'The incident is no longer resolved.';
          const stillLinked = await db.ticketLink.findFirst({
            where: {
              fromTicketId: id,
              toTicketId: incidentId,
              type: 'CAUSED_BY',
            },
            select: { id: true },
          });
          if (!stillLinked) return 'No longer linked to the incident.';
          const ticket = await db.ticket.findUniqueOrThrow({
            where: { id },
            include: {
              workCycles: {
                orderBy: { sequenceNumber: 'desc' },
                take: 1,
                select: { id: true, outcome: true },
              },
            },
          });
          if (followsAnother(ticket))
            return 'It was merged into another ticket, so it was left open.';
          if (ticket.status === 'NEW')
            return 'Nobody has it yet, so it was left open.';
          if (!CASCADABLE.includes(ticket.status)) return null;

          const cycle = ticket.workCycles[0];
          if (!cycle || cycle.outcome !== null)
            return 'Its work cycle is already finished.';
          const open = await openSubtasks(db, cycle.id);
          if (open.length) return openSubtasksMessage(open);
          const now = new Date();
          await db.ticketWorkCycle.update({
            where: { id: cycle.id },
            data: {
              outcome: 'RESOLVED',
              endedAt: now,
              endedById: user.id,
              resolutionSummary,
              endingTeamId: ticket.assignedTeamId,
              endingAgentId: ticket.assignedAgentId,
              ownershipSnapshotBasis: 'END_OF_WORK',
              ownershipCapturedAt: now,
            },
          });
          await setEventReason(db, resolutionSummary);
          await db.ticket.update({
            where: { id },
            data: {
              status: 'RESOLVED',
              resolvedAt: now,
              waitingSince: null,
              ...(ticket.status === 'WAITING_FOR_EMPLOYEE'
                ? resumeAfterWaiting(ticket, now)
                : {}),
              ...(!ticket.firstRespondedAt ? { firstRespondedAt: now } : {}),
            },
          });
          await resolveFollowers(
            db,
            { id, cycleId: cycle.id },
            user.id,
            resolutionSummary,
            now,
          );
          await notify(db, [ticket.requesterId], {
            type: 'RESOLVED',
            actorUserId: user.id,
            ticketId: id,
          });
          await notifyWatchers(db, {
            type: 'RESOLVED',
            actorUserId: user.id,
            ticketId: id,
            requesterId: ticket.requesterId,
          });
          return true;
        });
        if (done === true) resolved.push(id);
        else if (typeof done === 'string') skipped.push({ id, message: done });
      } catch (error) {
        this.logger.error(
          `Resolving ticket ${id} with incident ${incidentId} failed`,
          error instanceof Error ? error.stack : String(error),
        );
        skipped.push({
          id,
          message: 'Something went wrong; resolve it on its own.',
        });
      }
    }
    return { resolved, skipped };
  }

  private async checkIncident(db: Db, affected: Subject, incident: Subject) {
    if (followsAnother(affected) || followsAnother(incident))
      throw new ConflictException(
        "A merged ticket can't be linked to an incident. Link the ticket it was merged into.",
      );
    if (!OPEN.includes(affected.status) || !OPEN.includes(incident.status))
      throw new ConflictException(
        'Both tickets must still be open to link them to an incident.',
      );
    const cause = await db.ticketLink.findFirst({
      where: { fromTicketId: affected.id, type: 'CAUSED_BY' },
      select: { toTicketId: true },
    });
    if (cause)
      throw new ConflictException(
        `Ticket #${affected.id} is already linked to incident #${cause.toTicketId}.`,
      );
    const incidentsCause = await db.ticketLink.findFirst({
      where: { fromTicketId: incident.id, type: 'CAUSED_BY' },
      select: { toTicketId: true },
    });
    if (incidentsCause)
      throw new ConflictException(
        `Ticket #${incident.id} is itself affected by incident #${incidentsCause.toTicketId}. Link to #${incidentsCause.toTicketId} instead.`,
      );
    if (
      await db.ticketLink.findFirst({
        where: { toTicketId: affected.id, type: 'CAUSED_BY' },
        select: { id: true },
      })
    )
      throw new ConflictException(
        `Ticket #${affected.id} is an incident with its own affected tickets.`,
      );
  }
}
