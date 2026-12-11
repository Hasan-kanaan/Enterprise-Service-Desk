import { questionSelect } from '../approvals/approval-flow';
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { TicketPriority, TicketStatus } from '../../generated/prisma/client';
import { BadRequestException } from '@nestjs/common';
import { operationalStatuses } from '../prisma/transactions';
import { ListQuery, after, listPage, listWindow } from '../common/list-query';
import { ListSubtasksDto } from './dto/list-tickets.dto';
import { ListTicketsDto } from './dto/list-tickets.dto';
import { cycleInclude, mapCycle, mapTicket } from './ticket-response.mapper';
import { hidePeople } from '../privacy/anonymize';
import { ratingVisibleWhere } from './ticket-rating.service';
import { presentSubmission, submissionInclude } from './category-forms';
import { slaSummary, zonedParts, zonedTime } from './sla';
import { runtimeSettings } from '../settings/runtime-settings';
import {
  OPERATIONAL_QUEUES,
  afterWhere,
  decodeCursor,
  encodeCursor,
  isStale,
  orderFor,
  staleCutoff,
  staleWhere,
  type TicketSort,
} from './ticket-list-order';
import { PrismaService } from '../prisma/prisma.service';
import {
  ADMIN_READ_ONLY_MESSAGE,
  isAdminRole,
  isStaffRole,
  ticketReadWhere,
} from './ticket-access';

export {
  ADMIN_READ_ONLY_MESSAGE,
  isAdminRole,
  isStaffRole,
  ticketReadWhere,
} from './ticket-access';

export type TicketVisibilityUser = {
  id: number;
  role: UserRole;
};

function parseTicketStatusFilters(value: string): TicketStatus[] {
  const statuses = [...new Set(value.split(',').filter(Boolean))];
  if (
    !statuses.length ||
    statuses.some(
      (status) => !Object.values(TicketStatus).includes(status as TicketStatus),
    )
  )
    throw new BadRequestException('Invalid ticket status filter');
  return statuses as TicketStatus[];
}

function parsePriorityFilters(value: string): TicketPriority[] {
  const priorities = [...new Set(value.split(',').filter(Boolean))];
  if (
    !priorities.length ||
    priorities.some(
      (p) => !Object.values(TicketPriority).includes(p as TicketPriority),
    )
  )
    throw new BadRequestException('Invalid priority filter');
  return priorities as TicketPriority[];
}

/** Midnight at the end of today, as the business timezone counts days. */
export function endOfBusinessDay(
  now: Date,
  timezone = runtimeSettings().businessTimezone,
) {
  const today = zonedParts(now, timezone);
  return zonedTime(today.year, today.month, today.day + 1, 0, timezone);
}

/** Midnight starting a YYYY-MM-DD day (plus offset days), business time. */
function businessDay(value: string, offset = 0) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new BadRequestException('Dates must be YYYY-MM-DD');
  const [year, month, day] = match.slice(1).map(Number);
  const date = zonedTime(
    year,
    month,
    day + offset,
    0,
    runtimeSettings().businessTimezone,
  );
  if (isNaN(+date)) throw new BadRequestException('Invalid date filter');
  return date;
}

/**
 * Active tickets whose current clock is overdue, in its last quarter, or
 * (due_today) due before the business day ends.
 */
function slaFilter(sla?: string): Prisma.TicketWhereInput {
  if (!sla) return {};
  const now = new Date();
  const running = operationalStatuses.filter(
    (status) => status !== 'WAITING_FOR_EMPLOYEE',
  );
  if (sla === 'due_today')
    return {
      status: { in: running },
      currentDueAt: { gte: now, lt: endOfBusinessDay(now) },
    };
  if (sla === 'overdue')
    return {
      status: { in: [...operationalStatuses] },
      OR: [
        { firstRespondedAt: null, firstResponseDueAt: { lt: now } },
        { status: { in: running }, resolutionDueAt: { lt: now } },
      ],
    };
  return {
    status: { in: [...operationalStatuses] },
    OR: [
      {
        firstRespondedAt: null,
        firstResponseWarnAt: { lte: now },
        firstResponseDueAt: { gte: now },
      },
      {
        firstRespondedAt: { not: null },
        status: { in: running },
        resolutionWarnAt: { lte: now },
        resolutionDueAt: { gte: now },
      },
    ],
  };
}

const ratingScores: Record<string, number[]> = {
  low: [1, 2],
  neutral: [3],
  high: [4, 5],
};

function ratingFilter(
  user: TicketVisibilityUser,
  rating?: string,
): Prisma.TicketWhereInput {
  if (!rating) return {};
  const visible = ratingVisibleWhere(user);
  if (rating === 'unrated')
    return {
      AND: [
        visible,
        { status: { in: ['RESOLVED', 'CLOSED'] }, resolvedAt: { not: null } },
        { ratings: { none: { clearedAt: null } } },
      ],
    };
  return {
    AND: [
      visible,
      {
        ratings: {
          some: { clearedAt: null, score: { in: ratingScores[rating] } },
        },
      },
    ],
  };
}

@Injectable()
export class TicketVisibilityService {
  constructor(private readonly prisma: PrismaService) {}

  /** Tickets this person follows as a watcher. */
  watcherWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    return { watchers: { some: { userId: user.id } } };
  }

  /**
   * READ access (lists, lookups, links, history, live updates). Never use it
   * to decide a change: writes use actWhere or supportWhere and the policy.
   */
  readWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    return ticketReadWhere(user);
  }

  /** Internal notes: every staff role reads them; employees never do. */
  notesReadWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    if (!isStaffRole(user.role))
      throw new ForbiddenException('Internal notes are for support staff');
    return this.readWhere(user);
  }

  /**
   * Tickets this person may WORK on: the assigned agent, the team lead or a
   * collaborator; the responsible manager or unclaimed intake for managers.
   * Administrators act on no one else's ticket.
   */
  actWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    switch (user.role) {
      case UserRole.EMPLOYEE:
        return { requesterId: user.id };
      case UserRole.AGENT:
        return {
          OR: [
            { assignedAgentId: user.id },
            { assignedTeam: { teamLeadId: user.id } },
            this.collaboratorWhere(user.id),
          ],
        };
      case UserRole.MANAGER:
        return {
          OR: [
            { status: 'NEW', assignedManagerId: null },
            { assignedManagerId: user.id },
          ],
        };
      case UserRole.SUPER_ADMIN:
      case UserRole.ADMIN:
        throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
      default:
        throw new ForbiddenException('Unknown service-desk role');
    }
  }

  collaboratorWhere(userId: number): Prisma.TicketWhereInput {
    return {
      status: { in: [...operationalStatuses] },
      subtasks: {
        some: { assignedAgentId: userId, createdInCycle: { outcome: null } },
      },
    };
  }

  /**
   * Writing messages and notes: like actWhere, but a manager must be the
   * responsible one (unclaimed intake is taken first).
   */
  supportWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    if (user.role === UserRole.AGENT) return this.actWhere(user);
    if (user.role === UserRole.MANAGER) return { assignedManagerId: user.id };
    if (isAdminRole(user.role))
      throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
    throw new ForbiddenException(
      'Support communication requires current support responsibility',
    );
  }

  private queueWhere(
    user: TicketVisibilityUser,
    queue?: string,
  ): Prisma.TicketWhereInput {
    if (queue === 'requests') return { requesterId: user.id };
    if (queue === 'watching') return this.watcherWhere(user);
    if (queue === 'all') {
      if (!isStaffRole(user.role))
        throw new ForbiddenException('All tickets is for support staff');
      return {};
    }
    if (isAdminRole(user.role) && queue)
      throw new ForbiddenException(
        'Administrators have the requests, watching and all-tickets lists',
      );
    switch (queue) {
      case 'intake':
        return user.role === UserRole.MANAGER
          ? { status: 'NEW', assignedManagerId: null }
          : { id: -1 };
      case 'mine':
        return user.role === UserRole.MANAGER
          ? { assignedManagerId: user.id }
          : user.role === UserRole.AGENT
            ? {
                OR: [
                  { assignedAgentId: user.id },
                  this.collaboratorWhere(user.id),
                ],
              }
            : { requesterId: user.id };
      case 'primary':
        return user.role === UserRole.AGENT
          ? { assignedAgentId: user.id }
          : { id: -1 };
      case 'collaboration':
        return user.role === UserRole.AGENT
          ? this.collaboratorWhere(user.id)
          : { id: -1 };
      case 'team':
        return user.role === UserRole.AGENT
          ? { assignedTeam: { teamLeadId: user.id } }
          : { id: -1 };
      default:
        return {};
    }
  }

  private listWhere(
    user: TicketVisibilityUser,
    query: ListTicketsDto,
  ): Prisma.TicketWhereInput {
    const { search } = listWindow({ ...query, cursor: undefined });
    const reference = Number(query.search?.trim().replace(/^#/, ''));
    const from = query.createdFrom ? businessDay(query.createdFrom) : undefined;
    // Inclusive: up to the end of that day.
    const to = query.createdTo ? businessDay(query.createdTo, 1) : undefined;
    if (from && to && from >= to)
      throw new BadRequestException(
        'The start date must be on or before the end date',
      );
    return {
      AND: [
        query.queue === 'watching'
          ? this.watcherWhere(user)
          : query.queue === 'all'
            ? this.readWhere(user)
            : query.queue === 'requests' ||
                (user.role !== UserRole.AGENT && user.role !== UserRole.MANAGER)
              ? { requesterId: user.id }
              : this.actWhere(user),
        this.queueWhere(user, query.queue),
        query.teamId ? { assignedTeamId: query.teamId } : {},
        query.assignedAgentId ? { assignedAgentId: query.assignedAgentId } : {},
        query.assignedManagerId
          ? { assignedManagerId: query.assignedManagerId }
          : {},
        query.requesterId ? { requesterId: query.requesterId } : {},
        from || to
          ? {
              createdAt: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lt: to } : {}),
              },
            }
          : {},
        query.statuses
          ? { status: { in: parseTicketStatusFilters(query.statuses) } }
          : {},
        // A request waiting for approval is still active for its requester
        // (support never sees it, so this changes nothing for them).
        query.active === 'true'
          ? { status: { in: [...operationalStatuses, 'PENDING_APPROVAL'] } }
          : query.active === 'false'
            ? {
                status: {
                  notIn: [...operationalStatuses, 'PENDING_APPROVAL'],
                },
              }
            : {},
        query.categoryId ? { categoryId: query.categoryId } : {},
        query.priorities
          ? { priority: { in: parsePriorityFilters(query.priorities) } }
          : {},
        slaFilter(query.sla),
        query.stale === 'true' ? staleWhere() : {},
        ratingFilter(user, query.rating),
        search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                ...(Number.isSafeInteger(reference) &&
                reference > 0 &&
                reference <= 2147483647
                  ? [{ id: reference }]
                  : []),
              ],
            }
          : {},
      ],
    };
  }

  /**
   * An all-tickets export: the list's filters and read rule, without
   * requests still waiting for approval (those are not support's yet).
   */
  exportWhere(
    user: TicketVisibilityUser,
    query: ListTicketsDto,
  ): Prisma.TicketWhereInput {
    return {
      AND: [
        this.listWhere(user, {
          ...query,
          queue: 'all',
          cursor: undefined,
          limit: undefined,
          sort: undefined,
        }),
        { status: { not: 'PENDING_APPROVAL' } },
      ],
    };
  }

  /** Support work queues open most urgent first; other lists newest first. */
  private sortFor(
    user: TicketVisibilityUser,
    query: ListTicketsDto,
  ): TicketSort {
    if (query.sort) return query.sort;
    return (user.role === UserRole.AGENT || user.role === UserRole.MANAGER) &&
      OPERATIONAL_QUEUES.includes(query.queue ?? '')
      ? 'urgent'
      : 'newest';
  }

  async listVisible(user: TicketVisibilityUser, query: ListTicketsDto = {}) {
    const sort = this.sortFor(user, query);
    // Newest first keeps the original cursor format; other sorts carry their keys.
    const { limit, position } = listWindow(
      sort === 'newest' ? query : { ...query, cursor: undefined },
    );
    const where = {
      AND: [
        this.listWhere(user, query),
        sort === 'newest'
          ? after(position)
          : afterWhere(sort, decodeCursor(sort, query.cursor)),
      ],
    };
    const support =
      isStaffRole(user.role) &&
      query.queue !== 'requests' &&
      query.queue !== 'watching' &&
      (query.queue === 'all' || !isAdminRole(user.role));
    const cutoff = support ? staleCutoff() : null;
    return this.prisma.$transaction(
      async (db) => {
        const rows = await db.ticket.findMany({
          where,
          take: limit + 1,
          orderBy:
            sort === 'newest'
              ? [{ createdAt: 'desc' }, { id: 'desc' }]
              : orderFor(sort),
          include: {
            assignedTeam: { select: { teamLeadId: true } },
            ratings: {
              where: { clearedAt: null },
              take: 1,
              select: { score: true },
            },
          },
        });
        const collaborations =
          user.role === UserRole.AGENT && rows.length
            ? await db.subtask.groupBy({
                by: ['ticketId'],
                where: {
                  ticketId: { in: rows.map((row) => row.id) },
                  assignedAgentId: user.id,
                  createdInCycle: { outcome: null },
                },
              })
            : [];
        const ids = new Set(collaborations.map((row) => row.ticketId));
        const page = listPage(
          rows.map((ticket) => {
            return {
              id: ticket.id,
              title: ticket.title,
              description: ticket.description,
              requesterId: ticket.requesterId,
              categoryId: ticket.categoryId,
              priority: ticket.priority,
              status: ticket.status,
              allRegions: ticket.allRegions,
              allDepartments: ticket.allDepartments,
              assignedTeamId: ticket.assignedTeamId,
              // Anonymized tickets show the team, never the people.
              assignedManagerId: ticket.anonymizedAt
                ? null
                : ticket.assignedManagerId,
              assignedAgentId: ticket.anonymizedAt
                ? null
                : ticket.assignedAgentId,
              anonymized: Boolean(ticket.anonymizedAt),
              resolvedAt: ticket.resolvedAt,
              closedAt: ticket.closedAt,
              createdAt: ticket.createdAt,
              updatedAt: ticket.updatedAt,
              rating: this.ratingFor(user, ticket),
              sla: slaSummary(ticket).current,
              lastActivityAt: ticket.lastActivityAt,
              ...(support ? { stale: isStale(ticket, cutoff) } : {}),
              ...(user.role === UserRole.AGENT
                ? {
                    isCurrentCollaborator:
                      ids.has(ticket.id) &&
                      operationalStatuses.includes(
                        ticket.status as (typeof operationalStatuses)[number],
                      ),
                  }
                : {}),
            };
          }),
          limit,
        );
        if (sort === 'newest' || !page.hasMore) return page;
        const last = rows[limit - 1];
        return { ...page, nextCursor: encodeCursor(sort, last) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private ratingFor(
    user: TicketVisibilityUser,
    ticket: {
      requesterId: number;
      assignedAgentId: number | null;
      assignedManagerId: number | null;
      assignedTeam: { teamLeadId: number | null } | null;
      ratings: { score: number }[];
    },
  ) {
    const visible =
      ticket.requesterId === user.id ||
      (user.role === UserRole.AGENT &&
        (ticket.assignedAgentId === user.id ||
          ticket.assignedTeam?.teamLeadId === user.id)) ||
      (user.role === UserRole.MANAGER && ticket.assignedManagerId === user.id);
    return visible ? (ticket.ratings[0]?.score ?? null) : null;
  }

  /**
   * The support home page: the person's own active work in a few short
   * lists with their counts, and their requester rating over 30 days
   * (tickets they finished as agent, or as responsible manager).
   */
  async home(user: TicketVisibilityUser) {
    if (user.role !== UserRole.AGENT && user.role !== UserRole.MANAGER)
      throw new ForbiddenException('The work home page is for support staff');
    const mine = { queue: 'mine', active: 'true' } as const;
    const section = async (query: ListTicketsDto) => {
      const [page, count] = await Promise.all([
        this.listVisible(user, { ...mine, ...query, limit: 5 }),
        this.prisma.ticket.count({
          where: this.listWhere(user, { ...mine, ...query }),
        }),
      ]);
      return { count, items: page.items };
    };
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [open, overdue, dueToday, waiting, recent, intake, rating] =
      await Promise.all([
        this.prisma.ticket.count({ where: this.listWhere(user, mine) }),
        section({ sla: 'overdue' }),
        section({ sla: 'due_today' }),
        section({ statuses: 'WAITING_FOR_EMPLOYEE', active: undefined }),
        section({ sort: 'activity' }),
        user.role === UserRole.MANAGER
          ? this.prisma.ticket.count({
              where: this.listWhere(user, { queue: 'intake', active: 'true' }),
            })
          : Promise.resolve(null),
        this.prisma.ticketRating.aggregate({
          where: {
            clearedAt: null,
            createdAt: { gte: since },
            cycle:
              user.role === UserRole.AGENT
                ? { endingAgentId: user.id }
                : { endingManagerId: user.id },
          },
          _avg: { score: true },
          _count: { _all: true },
        }),
      ]);
    return {
      open,
      intake,
      overdue,
      dueToday,
      waiting,
      recent,
      rating: {
        days: 30,
        count: rating._count._all,
        average:
          rating._avg.score === null
            ? null
            : Math.round(rating._avg.score * 100) / 100,
      },
    };
  }

  async summary(user: TicketVisibilityUser, queue?: string) {
    this.queueWhere(user, queue);
    const count = (query: ListTicketsDto) =>
      this.prisma.ticket.count({ where: this.listWhere(user, query) });
    if (
      queue === 'requests' ||
      (user.role !== UserRole.AGENT && user.role !== UserRole.MANAGER)
    ) {
      const [active, waiting, resolved] = await Promise.all([
        count({ queue: 'requests', active: 'true' }),
        count({ queue: 'requests', statuses: 'WAITING_FOR_EMPLOYEE' }),
        count({ queue: 'requests', statuses: 'RESOLVED' }),
      ]);
      return { counts: [active, waiting, resolved] };
    }
    const [first, second, tasks] = await Promise.all([
      count({
        queue: user.role === UserRole.MANAGER ? 'intake' : 'mine',
        active: 'true',
      }),
      count({
        queue: user.role === UserRole.MANAGER ? 'mine' : 'team',
        active: 'true',
      }),
      this.prisma.subtask.count({
        where: {
          AND: [
            this.buildSubtaskWhere(user),
            {
              status: { in: ['TODO', 'IN_PROGRESS'] },
              createdInCycle: { outcome: null },
              ticket: { status: { in: [...operationalStatuses] } },
            },
          ],
        },
      }),
    ]);
    return { counts: [first, second, tasks] };
  }

  async findVisibleById(ticketId: number, user: TicketVisibilityUser) {
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id: ticketId }, this.readWhere(user)] },
          include: {
            workCycles: {
              orderBy: { sequenceNumber: 'desc' },
              take: 1,
              include: cycleInclude,
            },
            assignedManager: {
              select: {
                id: true,
                displayName: true,
                status: true,
              },
            },
            assignedAgent: {
              select: {
                id: true,
                displayName: true,
                status: true,
              },
            },
            assignedTeam: { select: { id: true, name: true } },
            category: { select: { id: true, name: true } },
            tags: { include: { tag: { select: { id: true, name: true } } } },
            affectedRegions: {
              include: {
                region: { select: { id: true, name: true } },
              },
            },
            affectedDepartments: {
              include: {
                department: { select: { id: true, name: true } },
              },
            },
          },
        });

        if (!ticket) {
          throw new NotFoundException('Ticket not found');
        }
        const watchers = await db.ticketWatcher.findMany({
          where: { ticketId },
          orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
          select: {
            createdAt: true,
            user: { select: { id: true, displayName: true } },
            addedBy: { select: { id: true, displayName: true } },
          },
        });

        const staff = isStaffRole(user.role);
        const support =
          user.role === UserRole.AGENT || user.role === UserRole.MANAGER
            ? await db.ticket.findFirst({
                where: { AND: [{ id: ticketId }, this.actWhere(user)] },
                select: { id: true },
              })
            : null;
        const requester = staff
          ? await db.user.findUnique({
              where: { id: ticket.requesterId },
              select: { status: true },
            })
          : null;
        const submissions = await db.ticketFormSubmission.findMany({
          where: { ticketId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 21,
          include: submissionInclude,
        });
        const current = submissions.find((item) => !item.supersededAt);
        // Approval rounds and skips, for the requester and support alike.
        // Approvers' comments stay among the approvers.
        const approvals = await db.ticketApproval.findMany({
          where: { ticketId },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            rule: true,
            state: true,
            source: true,
            skipReason: true,
            skipNote: true,
            requestedAt: true,
            decidedAt: true,
            recordedBy: { select: { id: true, displayName: true } },
            // Questions to the requester and their answers.
            questions: questionSelect,
            approvers: {
              orderBy: { id: 'asc' },
              select: {
                slot: true,
                askedAt: true,
                decision: true,
                decidedAt: true,
                user: { select: { id: true, displayName: true } },
                // Who approved on their behalf; the reason stays with approvers.
                actedBy: { select: { id: true, displayName: true } },
                escalatedFrom: {
                  select: {
                    user: { select: { id: true, displayName: true } },
                  },
                },
              },
            },
          },
        });
        const priorityChanges = staff
          ? await db.ticketPriorityChange.findMany({
              where: { ticketId },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 20,
              select: {
                id: true,
                fromPriority: true,
                toPriority: true,
                createdAt: true,
                changedBy: { select: { id: true, displayName: true } },
              },
            })
          : undefined;
        const detail = {
          ...(priorityChanges ? { priorityChanges } : {}),
          ...mapTicket(ticket),
          form: current ? presentSubmission(current) : null,
          formHistory: submissions
            .filter((item) => item.supersededAt)
            .slice(0, 20)
            .map(presentSubmission),
          ...(requester ? { requesterStatus: requester.status } : {}),
          /** Staff only: working on it, or reading it. */
          ...(staff ? { staffAccess: support ? 'WORKING' : 'VIEWING' } : {}),
          approvals: approvals.map(({ approvers, ...approval }) => ({
            ...approval,
            approvers: approvers.map(({ escalatedFrom, ...approver }) => ({
              ...approver,
              escalatedFrom: escalatedFrom?.user ?? null,
            })),
          })),
          watchers,
          /** Following only: read the ticket, never change it. */
          watching:
            ticket.requesterId !== user.id &&
            !support &&
            watchers.some((w) => w.user.id === user.id),
        };
        // Anonymized under the retention policy: the team stays, names go.
        return ticket.anonymizedAt ? hidePeople(detail) : detail;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async history(
    ticketId: number,
    user: TicketVisibilityUser,
    query: ListQuery = {},
  ) {
    const { limit, position } = listWindow(query, false);
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id: ticketId }, this.readWhere(user)] },
          include: {
            assignedManager: {
              select: {
                id: true,
                displayName: true,
                status: true,
              },
            },
            assignedAgent: {
              select: {
                id: true,
                displayName: true,
                status: true,
              },
            },
            assignedTeam: { select: { id: true, name: true } },
          },
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const latest = await db.ticketWorkCycle.findFirst({
          where: { ticketId },
          orderBy: { sequenceNumber: 'desc' },
          select: { id: true },
        });
        const cycles = await db.ticketWorkCycle.findMany({
          where: {
            ticketId,
            ...(position ? { sequenceNumber: { lt: position.id } } : {}),
          },
          take: limit + 1,
          orderBy: { sequenceNumber: 'desc' },
          include: cycleInclude,
        });
        const page = listPage(
          cycles.map((cycle) => ({ ...cycle, id: cycle.sequenceNumber })),
          limit,
          false,
        );
        const loadedCycles = cycles.slice(0, limit);
        // Staff read every subtask; employees see none.
        const staff = isStaffRole(user.role);
        const subtasks = !staff
          ? []
          : await db.subtask.findMany({
              where: {
                ticketId,
                createdInCycleId: {
                  in: loadedCycles.map((cycle) => cycle.id),
                },
              },
              take: 26,
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              include: {
                assignedAgent: {
                  select: { id: true, displayName: true },
                },
                completedBy: {
                  select: { id: true, displayName: true },
                },
              },
            });
        const tasksPage = listPage(subtasks, 25);
        const access = staff ? 'ALL' : 'NONE';
        const result = {
          ticketId,
          currentCycleId: latest?.id ?? null,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          subtasksAccess: access,
          cycles: loadedCycles.map((cycle) => ({
            ...mapCycle(cycle, cycle.id === latest?.id, ticket),
            ...(access === 'NONE'
              ? {}
              : {
                  subtasksHasMore: tasksPage.hasMore,
                  subtasksNextCursor: tasksPage.nextCursor,
                  subtasks: tasksPage.items.filter(
                    (subtask) => subtask.createdInCycleId === cycle.id,
                  ),
                }),
          })),
        };
        return ticket.anonymizedAt ? hidePeople(result) : result;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async cycleSubtasks(
    ticketId: number,
    cycleId: number,
    user: TicketVisibilityUser,
    query: ListQuery = {},
  ) {
    const { limit, position } = listWindow(query);
    return this.prisma.$transaction(
      async (db) => {
        if (!isStaffRole(user.role))
          throw new ForbiddenException(
            'This role has no support-subtask access',
          );
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id: ticketId }, this.readWhere(user)] },
          select: { id: true, anonymizedAt: true },
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const rows = await db.subtask.findMany({
          where: {
            AND: [{ ticketId, createdInCycleId: cycleId }, after(position)],
          },
          take: limit + 1,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: {
            assignedAgent: {
              select: { id: true, displayName: true },
            },
            completedBy: {
              select: { id: true, displayName: true },
            },
          },
        });
        const page = listPage(rows, limit);
        return ticket.anonymizedAt ? hidePeople(page) : page;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  buildSubtaskWhere(user: TicketVisibilityUser): Prisma.SubtaskWhereInput {
    if (user.role === UserRole.MANAGER)
      return { ticket: { assignedManagerId: user.id } };
    if (user.role === UserRole.AGENT)
      return {
        OR: [
          { assignedAgentId: user.id },
          { assignedTeam: { teamLeadId: user.id } },
        ],
      };
    throw new ForbiddenException('This role has no support-subtask access');
  }

  async listVisibleSubtasks(
    user: TicketVisibilityUser,
    ticketId?: number,
    currentWork = false,
    query: ListSubtasksDto = {},
  ) {
    const { limit, position, search } = listWindow(query);
    const rows = await this.prisma.subtask.findMany({
      where: {
        AND: [
          this.buildSubtaskWhere(user),
          after(position),
          search ? { title: { contains: search, mode: 'insensitive' } } : {},
          ticketId === undefined ? {} : { ticketId },
          ...(currentWork
            ? [
                {
                  status: {
                    in: ['TODO', 'IN_PROGRESS'] as ('TODO' | 'IN_PROGRESS')[],
                  },
                  createdInCycle: { outcome: null },
                  ticket: { status: { in: [...operationalStatuses] } },
                },
              ]
            : []),
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: {
        assignedTeam: { select: { id: true, name: true } },
        assignedAgent: { select: { id: true, displayName: true } },
        ticket: { select: { status: true } },
      },
    });
    const page = listPage(rows, limit);
    return {
      ...page,
      items: page.items.map(({ ticket, ...subtask }) => ({
        ...subtask,
        /** The parent ticket was resolved, closed, cancelled or declined. */
        ticketEnded: !(operationalStatuses as readonly TicketStatus[]).includes(
          ticket.status,
        ),
      })),
    };
  }

  async findVisibleSubtaskById(id: number, user: TicketVisibilityUser) {
    const subtask = await this.prisma.subtask.findFirst({
      where: { AND: [{ id }, this.buildSubtaskWhere(user)] },
    });
    if (!subtask) throw new NotFoundException('Subtask not found');
    return subtask;
  }
}
