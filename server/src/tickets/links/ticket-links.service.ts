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
  UserRole,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { requireActiveActor, serializable } from '../../prisma/transactions';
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
import { WATCHER_LIMIT } from '../ticket-watchers.service';
import { resumeAfterWaiting } from '../sla';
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
  assignedManagerId: true,
  assignedAgentId: true,
  assignedTeamId: true,
  assignedTeam: { select: { teamLeadId: true } },
} satisfies Prisma.TicketSelect;
type Subject = Prisma.TicketGetPayload<{ select: typeof subject }>;

export type LinkView = {
  id: number;
  /** How this ticket relates to the other one, from this ticket's side. */
  kind: 'RELATED' | 'DUPLICATE_OF' | 'DUPLICATED_BY' | 'CAUSED_BY' | 'CAUSES';
  ticket: { id: number; title: string; status: TicketStatus } | { id: number };
  canRemove: boolean;
  createdAt: Date;
};

/**
 * Links between tickets. Only the people working a ticket (its assigned
 * agent, team lead or responsible manager) link it, and only to tickets they
 * can see in their support work. Marking a duplicate closes it and makes its
 * requester a follower of the main ticket; affected tickets of an incident can
 * be resolved together with it.
 */
@Injectable()
export class TicketLinksService {
  private readonly logger = new Logger(TicketLinksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly authorization: TicketAuthorizationService,
  ) {}

  /** Assigned agent, team lead or responsible manager: may link the ticket. */
  works(user: TicketAuthorizationUser, ticket: Subject) {
    return (
      this.authorization.isResponsibleManager(user, ticket) ||
      this.authorization.isTeamLead(user, ticket.assignedTeam) ||
      (user.role === UserRole.AGENT && ticket.assignedAgentId === user.id)
    );
  }

  async list(user: TicketAuthorizationUser, ticketId: number) {
    const ticket = await this.prisma.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.readWhere(user)] },
      select: subject,
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    // Every staff role sees all links; requesters and followers only learn
    // where a duplicate went.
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
    // Requesters and followers only learn where a duplicate went.
    const shown = staff
      ? links
      : links.filter(
          (link) =>
            link.type === 'DUPLICATE_OF' && link.fromTicketId === ticketId,
        );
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
    const mine = this.works(user, ticket);
    const views: LinkView[] = shown.map((link) => {
      const outgoing = link.fromTicketId === ticketId;
      const other = outgoing ? link.toTicket : link.fromTicket;
      const kind: LinkView['kind'] =
        link.type === 'RELATED'
          ? 'RELATED'
          : link.type === 'DUPLICATE_OF'
            ? outgoing
              ? 'DUPLICATE_OF'
              : 'DUPLICATED_BY'
            : outgoing
              ? 'CAUSED_BY'
              : 'CAUSES';
      return {
        id: link.id,
        kind,
        ticket: readable.has(other.id)
          ? { id: other.id, title: other.title, status: other.status }
          : { id: other.id },
        canRemove: staff && (mine || this.works(user, other)),
        createdAt: link.createdAt,
      };
    });
    const affected = views.filter((view) => view.kind === 'CAUSES');
    return {
      links: views,
      canLink: staff && mine,
      /** Affected tickets that resolving this one would resolve too. */
      incident: staff
        ? {
            affected: affected.length,
            resolvable: links.filter(
              (link) =>
                link.type === 'CAUSED_BY' &&
                link.toTicketId === ticketId &&
                CASCADABLE.includes(link.fromTicket.status),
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
      await requireActiveActor(db, user);
      // Lock both in id order so concurrent links cannot deadlock.
      for (const id of [ticketId, otherTicketId].sort((a, b) => a - b))
        await db.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
      // Linking changes this ticket, so it needs work access; the other
      // ticket only has to be readable.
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
      if (!this.works(user, ticket))
        throw new ForbiddenException(
          "Only the ticket's assigned agent, team lead or responsible manager can link it.",
        );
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
      if (type === 'DUPLICATE_OF') await this.checkDuplicate(db, from, to);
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
      if (type === 'DUPLICATE_OF')
        await this.closeDuplicate(db, user, from, to);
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
        select: {
          id: true,
          fromTicket: { select: subject },
          toTicket: { select: subject },
        },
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
      if (
        !this.works(user, link.fromTicket) &&
        !this.works(user, link.toTicket)
      )
        throw new ForbiddenException(
          'Only the assigned agent, team lead or responsible manager of one of the tickets can remove the link.',
        );
      // A closed duplicate stays closed; removing the link only unlinks it.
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
          if (ticket.status === 'NEW')
            return 'Not assigned to a team yet, so it was left open.';
          if (!CASCADABLE.includes(ticket.status)) return null;
          const cycle = ticket.workCycles[0];
          if (!cycle || cycle.outcome !== null)
            return 'Its work cycle is already finished.';
          const now = new Date();
          await db.ticketWorkCycle.update({
            where: { id: cycle.id },
            data: {
              outcome: 'RESOLVED',
              endedAt: now,
              endedById: user.id,
              resolutionSummary,
              endingManagerId: ticket.assignedManagerId,
              endingTeamId: ticket.assignedTeamId,
              endingAgentId: ticket.assignedAgentId,
              ownershipSnapshotBasis: 'END_OF_WORK',
              ownershipCapturedAt: now,
            },
          });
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

  private async checkDuplicate(db: Db, duplicate: Subject, main: Subject) {
    if (!OPEN.includes(duplicate.status))
      throw new ConflictException(
        'Only a ticket that is still open can be marked as a duplicate.',
      );
    if (main.status === 'CANCELLED' || main.status === 'DECLINED')
      throw new ConflictException(
        `Ticket #${main.id} was ${main.status === 'CANCELLED' ? 'cancelled' : 'declined'}; choose the ticket being worked.`,
      );
    const mainsMain = await db.ticketLink.findFirst({
      where: { fromTicketId: main.id, type: 'DUPLICATE_OF' },
      select: { toTicketId: true },
    });
    if (mainsMain)
      throw new ConflictException(
        `Ticket #${main.id} is itself a duplicate of #${mainsMain.toTicketId}. Link to #${mainsMain.toTicketId} instead.`,
      );
    if (
      await db.ticketLink.findFirst({
        where: { toTicketId: duplicate.id, type: 'DUPLICATE_OF' },
        select: { id: true },
      })
    )
      throw new ConflictException(
        'Other tickets are marked as duplicates of this one, so it cannot become a duplicate itself.',
      );
  }

  private async checkIncident(db: Db, affected: Subject, incident: Subject) {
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

  /**
   * Closes the duplicate without resolving it (not rated or counted as
   * resolved) and lets its requester follow the main ticket instead.
   */
  private async closeDuplicate(
    db: Db,
    user: TicketAuthorizationUser,
    duplicate: Subject,
    main: Subject,
  ) {
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: duplicate.id },
      select: {
        workCycles: {
          orderBy: { sequenceNumber: 'desc' },
          take: 1,
          select: { id: true, outcome: true },
        },
      },
    });
    const cycle = ticket.workCycles[0];
    if (!cycle || cycle.outcome !== null)
      throw new ConflictException('This ticket has no open work cycle.');
    const now = new Date();
    await db.ticketWorkCycle.update({
      where: { id: cycle.id },
      data: {
        outcome: 'CLOSED',
        endedAt: now,
        endedById: user.id,
        closedAt: now,
        closedById: user.id,
        closeSource: 'DUPLICATE',
        endingManagerId: duplicate.assignedManagerId,
        endingTeamId: duplicate.assignedTeamId,
        endingAgentId: duplicate.assignedAgentId,
        ownershipSnapshotBasis: 'END_OF_WORK',
        ownershipCapturedAt: now,
      },
    });
    await db.ticket.update({
      where: { id: duplicate.id },
      data: {
        status: 'CLOSED',
        closedAt: now,
        resolvedAt: null,
        waitingSince: null,
      },
    });
    if (main.requesterId !== duplicate.requesterId) {
      const watchers = await db.ticketWatcher.count({
        where: { ticketId: main.id },
      });
      if (watchers < WATCHER_LIMIT)
        await db.ticketWatcher.createMany({
          data: [
            {
              ticketId: main.id,
              userId: duplicate.requesterId,
              addedById: user.id,
            },
          ],
          skipDuplicates: true,
        });
    }
    await notify(db, [duplicate.requesterId], {
      type: 'CLOSED_DUPLICATE',
      actorUserId: user.id,
      ticketId: duplicate.id,
    });
    await notifyWatchers(db, {
      type: 'CLOSED_DUPLICATE',
      actorUserId: user.id,
      ticketId: duplicate.id,
      requesterId: duplicate.requesterId,
    });
  }
}
