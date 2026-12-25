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
import { paged, pageWindow } from '../common/pagination';
import { ListSubtasksDto } from './dto/list-tickets.dto';
import { ListTicketsDto } from './dto/list-tickets.dto';
import {
  cycleInclude,
  ownerTeamSelect,
  mapCycle,
  handledTogether,
  otherTeams,
  mapTicket,
  presentTicketDetail,
  presentTicketListItem,
} from './ticket-response.mapper';
import { hidePeople } from '../privacy/anonymize';
import {
  belongsToTeamWhere,
  helpingWhere,
  managersOfAllTeams,
  teamManagersSelect,
  type TicketTeams,
} from './ticket-ownership';
import { ratingVisibleWhere } from './ticket-rating.service';
import { presentSubmission, submissionInclude } from './category-forms';
import { slaSummary, zonedParts, zonedTime } from './sla';
import { runtimeSettings } from '../settings/runtime-settings';
import {
  OPERATIONAL_QUEUES,
  isStale,
  orderFor,
  staleCutoff,
  staleWhere,
  type TicketSort,
} from './ticket-list-order';
import { PrismaService } from '../prisma/prisma.service';
import { rankByKeywords } from '../common/search/keyword-ranking';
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

type WorkLinks = {
  team: Prisma.TicketWhereInput;
  assigned: Prisma.TicketWhereInput;
};

type ListLookups = {
  links?: WorkLinks;
  readable?: Prisma.TicketWhereInput;
  helped?: Prisma.TicketWhereInput;
  helpWaiting?: Prisma.TicketWhereInput;
};

const UNASSIGNED = {
  status: 'NEW',
  assignedTeamId: null,
  mergedIntoId: null,
} satisfies Prisma.TicketWhereInput;

const mainSelect = {
  select: { id: true, title: true, status: true },
} as const;

const listedSubtaskInclude = {
  assignedTeam: { select: { id: true, name: true } },
  assignedAgent: { select: { id: true, displayName: true } },
  ticket: { select: { status: true } },
} satisfies Prisma.SubtaskInclude;

const listedSubtask = ({
  ticket,
  ...subtask
}: Prisma.SubtaskGetPayload<{ include: typeof listedSubtaskInclude }>) => ({
  ...subtask,
  ticketEnded: !(operationalStatuses as readonly TicketStatus[]).includes(
    ticket.status,
  ),
});

const needsReplyWhere: Prisma.TicketWhereInput = {
  OR: [
    { status: 'WAITING_FOR_EMPLOYEE' },
    {
      status: 'PENDING_APPROVAL',
      approvals: {
        some: {
          state: 'PENDING',
          questions: { some: { answeredAt: null, closedAt: null } },
        },
      },
    },
  ],
};

function isSupport(user: TicketVisibilityUser) {
  return user.role === UserRole.AGENT || user.role === UserRole.MANAGER;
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
      mergedIntoId: null,
      status: { in: running },
      currentDueAt: { gte: now, lt: endOfBusinessDay(now) },
    };
  if (sla === 'overdue')
    return {
      mergedIntoId: null,
      status: { in: [...operationalStatuses] },
      OR: [
        { firstRespondedAt: null, firstResponseDueAt: { lt: now } },
        { status: { in: running }, resolutionDueAt: { lt: now } },
      ],
    };
  return {
    mergedIntoId: null,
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

const OWN_SEARCH_COVERAGE = 0.25;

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

  watcherWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    return { watchers: { some: { userId: user.id } } };
  }

  ownOrFollowedWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    return { OR: [{ requesterId: user.id }, this.watcherWhere(user)] };
  }

  /**
   * READ access (lists, lookups, links, history, live updates). Never use it
   * to decide a change: writes use actWhere and the policy.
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

  actWhere(user: TicketVisibilityUser): Prisma.TicketWhereInput {
    switch (user.role) {
      case UserRole.EMPLOYEE:
        return { requesterId: user.id };
      case UserRole.AGENT:
      case UserRole.MANAGER:
        return { status: { not: 'PENDING_APPROVAL' } };
      case UserRole.SUPER_ADMIN:
      case UserRole.ADMIN:
        throw new ForbiddenException(ADMIN_READ_ONLY_MESSAGE);
      default:
        throw new ForbiddenException('Unknown service-desk role');
    }
  }

  private workLinks(user: TicketVisibilityUser): WorkLinks {
    const current = {
      createdInCycle: { outcome: null },
      status: { not: 'CANCELLED' as const },
    };
    const teams = belongsToTeamWhere(user);
    return {
      team: {
        OR: [
          { assignedTeam: teams },
          {
            status: { in: [...operationalStatuses] },
            subtasks: { some: { ...current, assignedTeam: teams } },
          },
        ],
      },
      assigned: {
        OR: [
          { assignedAgentId: user.id },
          {
            status: { in: [...operationalStatuses] },
            subtasks: { some: { ...current, assignedAgentId: user.id } },
          },
        ],
      },
    };
  }

  private async listLookups(
    db: Prisma.TransactionClient,
    user: TicketVisibilityUser,
    { queue, teamId }: Pick<ListTicketsDto, 'queue' | 'teamId'> = {},
  ): Promise<ListLookups> {
    if (queue === 'all' && isStaffRole(user.role)) {
      const [help] = teamId ? [await this.helpFor(db, [teamId])] : [];
      const pending = await db.ticket.findMany({
        where: { AND: [{ status: 'PENDING_APPROVAL' }, this.readWhere(user)] },
        select: { id: true },
      });
      const shared = { status: { not: 'PENDING_APPROVAL' as const } };
      return {
        ...help,
        readable: pending.length
          ? { OR: [shared, { id: { in: pending.map(({ id }) => id) } }] }
          : shared,
      };
    }
    if (!isSupport(user) || (queue && !['team', 'assigned'].includes(queue)))
      return {};
    const teams = await db.team.findMany({
      where: belongsToTeamWhere(user),
      select: { id: true },
    });
    const teamIds = teams.map(({ id }) => id);
    const help = await this.helpFor(db, teamId ? [teamId] : teamIds);
    const mine = teamId ? await this.helpFor(db, teamIds) : help;
    const current = {
      createdInCycle: { outcome: null },
      status: { not: 'CANCELLED' as const },
    };
    const ticketsWith = async (where: Prisma.SubtaskWhereInput) => ({
      status: { in: [...operationalStatuses] },
      id: {
        in: (
          await db.subtask.groupBy({
            by: ['ticketId'],
            where: { ...where, ...current },
          })
        ).map(({ ticketId }) => ticketId),
      },
    });
    return {
      ...help,
      links: {
        team: {
          OR: [{ assignedTeamId: { in: teamIds } }, mine.helped],
        },
        assigned: {
          OR: [
            { assignedAgentId: user.id },
            await ticketsWith({ assignedAgentId: user.id }),
          ],
        },
      },
    };
  }

  private async helpFor(db: Prisma.TransactionClient, teamIds: number[]) {
    const rows = teamIds.length
      ? await db.$queryRaw<{ id: number; waiting: boolean }[]>`
          SELECT s."ticketId" AS id,
            bool_or(s."assignedAgentId" IS NULL
              AND s.status IN ('TODO', 'IN_PROGRESS')
              AND t.status <> 'RESOLVED') AS waiting
          FROM "Subtask" s
          JOIN "Ticket" t ON t.id = s."ticketId"
          JOIN "TicketWorkCycle" c ON c.id = s."createdInCycleId"
          WHERE s."assignedTeamId" IN (${Prisma.join(teamIds)})
            AND s.status <> 'CANCELLED'
            AND t."mergedIntoId" IS NULL
            AND t.status IN ('NEW', 'ASSIGNED', 'IN_PROGRESS',
              'WAITING_FOR_EMPLOYEE', 'BLOCKED', 'RESOLVED')
            AND (t.status = 'RESOLVED' OR c.outcome IS NULL)
            AND NOT EXISTS (
              SELECT 1 FROM "TicketWorkCycle" later
              WHERE later."ticketId" = s."ticketId"
                AND later.id > s."createdInCycleId")
          GROUP BY s."ticketId"`
      : [];
    return {
      helped: { id: { in: rows.map(({ id }) => id) } },
      helpWaiting: {
        id: { in: rows.filter((row) => row.waiting).map(({ id }) => id) },
      },
    } satisfies ListLookups;
  }

  private helpWhere(teamId: number, waiting = false): Prisma.TicketWhereInput {
    return {
      status: { in: [...operationalStatuses] },
      subtasks: {
        some: {
          assignedTeamId: teamId,
          createdInCycle: { outcome: null },
          ...(waiting
            ? {
                assignedAgentId: null,
                status: { in: ['TODO', 'IN_PROGRESS'] },
              }
            : { status: { not: 'CANCELLED' } }),
        },
      },
    };
  }

  private queueWhere(
    user: TicketVisibilityUser,
    queue?: string,
    links = this.workLinks(user),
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
      case 'unassigned':
        return isSupport(user) ? UNASSIGNED : { id: -1 };
      case 'assigned':
        return isSupport(user) ? links.assigned : { id: -1 };
      case 'team':
        return isSupport(user) ? links.team : { id: -1 };
      default:
        return isSupport(user)
          ? { OR: [links.team, links.assigned, UNASSIGNED] }
          : {};
    }
  }

  private listWhere(
    user: TicketVisibilityUser,
    query: ListTicketsDto,
    { links, readable, helped, helpWaiting }: ListLookups = {},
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
            ? (readable ?? this.readWhere(user))
            : query.queue === 'requests' || !isSupport(user)
              ? { requesterId: user.id }
              : { status: { not: 'PENDING_APPROVAL' }, mergedIntoId: null },
        this.queueWhere(user, query.queue, links),
        query.teamId
          ? {
              OR: [
                { assignedTeamId: query.teamId },
                helped ?? this.helpWhere(query.teamId),
              ],
            }
          : {},
        query.assignedAgentId ? { assignedAgentId: query.assignedAgentId } : {},
        query.noAgent === 'true'
          ? {
              OR: [
                { assignedAgentId: null },
                helpWaiting ??
                  (query.teamId
                    ? this.helpWhere(query.teamId, true)
                    : { id: -1 }),
              ],
            }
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
        query.needsReply === 'true' ? needsReplyWhere : {},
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
          page: undefined,
          pageSize: undefined,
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
    return isSupport(user) && OPERATIONAL_QUEUES.includes(query.queue ?? '')
      ? 'urgent'
      : 'newest';
  }

  async listVisible(user: TicketVisibilityUser, query: ListTicketsDto = {}) {
    if (
      !isStaffRole(user.role) &&
      (query.stale || query.sort === 'activity' || query.sort === 'quiet')
    )
      throw new BadRequestException(
        'Sorting or filtering by support activity is for support staff',
      );
    const sort = this.sortFor(user, query);
    const window = pageWindow(query);
    const support =
      isStaffRole(user.role) &&
      query.queue !== 'requests' &&
      query.queue !== 'watching' &&
      (query.queue === 'all' || !isAdminRole(user.role));
    const cutoff = support ? staleCutoff() : null;
    return this.prisma.$transaction(
      async (db) => {
        // One where for the page and its total: visibility rules included.
        const where = this.listWhere(
          user,
          query,
          await this.listLookups(db, user, query),
        );
        const total = await db.ticket.count({ where });
        const rows = await db.ticket.findMany({
          where,
          skip: window.skip,
          take: window.take,
          // Every order ends with id, so pages never overlap or skip rows.
          orderBy:
            sort === 'newest'
              ? [{ createdAt: 'desc' }, { id: 'desc' }]
              : orderFor(sort),
          include: {
            assignedTeam: {
              select: { id: true, name: true, ...teamManagersSelect },
            },
            assignedAgent: { select: { id: true, displayName: true } },
            ratings: {
              where: { clearedAt: null },
              take: 1,
              select: { score: true },
            },
            workCycles: {
              orderBy: { sequenceNumber: 'desc' },
              take: 1,
              select: { id: true, closeSource: true },
            },
            mergedInto: mainSelect,
          },
        });
        const collaborations =
          isSupport(user) && rows.length
            ? await db.subtask.groupBy({
                by: ['ticketId'],
                where: {
                  ticketId: { in: rows.map((row) => row.id) },
                  assignedAgentId: user.id,
                  createdInCycle: { outcome: null },
                },
              })
            : [];
        const helping =
          isStaffRole(user.role) && rows.length
            ? await db.subtask.findMany({
                where: {
                  createdInCycleId: {
                    in: rows.flatMap((row) => row.workCycles.map((c) => c.id)),
                  },
                  ...helpingWhere,
                },
                orderBy: { id: 'asc' },
                select: {
                  ticketId: true,
                  assignedTeam: {
                    select: { id: true, name: true, ...teamManagersSelect },
                  },
                },
              })
            : [];
        const helpOn = new Map<number, typeof helping>();
        for (const row of helping)
          helpOn.set(row.ticketId, [...(helpOn.get(row.ticketId) ?? []), row]);
        const ids = new Set(collaborations.map((row) => row.ticketId));
        return paged(
          rows.map((ticket) => {
            const subtasks = helpOn.get(ticket.id) ?? [];
            return presentTicketListItem(user.role, {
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
              assignedAgentId: ticket.anonymizedAt
                ? null
                : ticket.assignedAgentId,
              assignedTeam: ticket.assignedTeam && {
                id: ticket.assignedTeam.id,
                name: ticket.assignedTeam.name,
              },
              helpingTeams: otherTeams(
                ticket.assignedTeamId,
                subtasks.map((subtask) => subtask.assignedTeam),
              ).map(({ id, name }) => ({ id, name })),
              assignedAgent: ticket.anonymizedAt ? null : ticket.assignedAgent,
              anonymized: Boolean(ticket.anonymizedAt),
              resolvedAt: ticket.resolvedAt,
              closedAt: ticket.closedAt,
              closeSource:
                ticket.status === 'CLOSED'
                  ? (ticket.workCycles[0]?.closeSource ?? null)
                  : null,
              createdAt: ticket.createdAt,
              updatedAt: ticket.updatedAt,
              rating: this.ratingFor(user, {
                ...ticket,
                workCycles: [{ subtasks }],
              }),
              sla: slaSummary(ticket).current,
              lastActivityAt: isStaffRole(user.role)
                ? ticket.lastActivityAt
                : ticket.requesterActivityAt,
              handledTogether: handledTogether(ticket),
              mergedInto: ticket.mergedInto,
              ...(support ? { stale: isStale(ticket, cutoff) } : {}),
              ...(isSupport(user)
                ? {
                    isCurrentCollaborator:
                      ids.has(ticket.id) &&
                      operationalStatuses.includes(
                        ticket.status as (typeof operationalStatuses)[number],
                      ),
                  }
                : {}),
            });
          }),
          total,
          window,
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async searchOwnAndFollowed(
    user: TicketVisibilityUser,
    text: string,
    limit: number,
  ) {
    const readable = Prisma.sql`
      FROM "Ticket" ticket
      WHERE ticket."requesterId" = ${user.id}
         OR ticket."id" IN (
           SELECT "ticketId" FROM "TicketWatcher" WHERE "userId" = ${user.id}
         )`;
    const ranked = await this.prisma.$queryRaw<{ id: number }[]>(
      rankByKeywords({
        text,
        entries: Prisma.sql`
          SELECT ticket."id" AS id,
                 to_tsvector('english', ticket."title") AS title,
                 ''::tsvector AS heading,
                 to_tsvector('english', ticket."description") AS body
          ${readable}`,
        vocabulary: Prisma.sql`(
          SELECT DISTINCT part.lexeme AS word
          FROM (SELECT ticket."title", ticket."description" ${readable}) known
          CROSS JOIN LATERAL unnest(
            to_tsvector('simple', known."title" || ' ' || known."description")
          ) part
        )`,
        minCoverage: OWN_SEARCH_COVERAGE,
        limit,
      }),
    );
    const found = await this.prisma.ticket.findMany({
      where: {
        AND: [
          { id: { in: ranked.map(({ id }) => id) } },
          this.readWhere(user),
          this.ownOrFollowedWhere(user),
        ],
      },
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
        requesterId: true,
        createdAt: true,
        category: { select: { name: true } },
        mergedIntoId: true,
        mergedAt: true,
        mergedInto: { select: { status: true } },
      },
    });
    const byId = new Map(
      found.map(({ mergedIntoId, mergedAt, mergedInto, ...ticket }) => [
        ticket.id,
        {
          ...ticket,
          handledTogether: handledTogether({
            status: ticket.status,
            mergedIntoId,
            mergedAt,
            mergedInto,
          }),
        },
      ]),
    );
    return ranked.flatMap(({ id }) => byId.get(id) ?? []);
  }

  async assignedWork(user: TicketVisibilityUser, limit: number) {
    this.assertSupportSubtasks(user);
    const tickets = await this.listVisible(user, {
      queue: 'assigned',
      assignedAgentId: user.id,
      active: 'true',
      sort: 'urgent',
      pageSize: limit,
    });
    const where: Prisma.SubtaskWhereInput = {
      AND: [
        this.readableSubtaskWhere(user),
        {
          assignedAgentId: user.id,
          status: { in: ['TODO', 'IN_PROGRESS'] },
          createdInCycle: { outcome: null },
          ticket: { status: { in: [...operationalStatuses] } },
        },
      ],
    };
    const [followers, merged, subtaskTotal, subtasks] =
      await this.prisma.$transaction([
        this.prisma.ticket.findMany({
          where: {
            AND: [
              this.readWhere(user),
              {
                assignedAgentId: user.id,
                mergedIntoId: { not: null },
                status: { in: [...operationalStatuses] },
              },
            ],
          },
          orderBy: { id: 'desc' },
          take: limit,
          select: {
            id: true,
            title: true,
            status: true,
            mergedIntoId: true,
          },
        }),
        this.prisma.ticket.findMany({
          where: {
            mergedIntoId: { in: tickets.items.map(({ id }) => id) },
          },
          orderBy: { id: 'asc' },
          select: { id: true, mergedIntoId: true },
        }),
        this.prisma.subtask.count({ where }),
        this.prisma.subtask.findMany({
          where,
          orderBy: [
            { ticket: { currentDueAt: { sort: 'asc', nulls: 'last' } } },
            { id: 'desc' },
          ],
          take: limit,
          select: {
            id: true,
            title: true,
            status: true,
            ticket: {
              select: {
                id: true,
                title: true,
                status: true,
                currentDueAt: true,
              },
            },
          },
        }),
      ]);
    return {
      tickets: tickets.items,
      ticketTotal: tickets.total,
      followers,
      merged,
      subtasks,
      subtaskTotal,
    };
  }

  private ratingFor(
    user: TicketVisibilityUser,
    ticket: TicketTeams & {
      requesterId: number;
      assignedAgentId: number | null;
      ratings: { score: number }[];
    },
  ) {
    const visible =
      ticket.requesterId === user.id ||
      (isSupport(user) && ticket.assignedAgentId === user.id) ||
      (user.role === UserRole.MANAGER &&
        managersOfAllTeams(ticket).includes(user.id));
    return visible ? (ticket.ratings[0]?.score ?? null) : null;
  }

  /**
   * The support home page: the person's own active work in a few short
   * lists with their counts, and their requester rating over 30 days
   * (tickets they finished as agent, or of the teams they manage).
   */
  async home(user: TicketVisibilityUser) {
    if (!isSupport(user))
      throw new ForbiddenException('The work home page is for support staff');
    const mine = {
      queue: user.role === UserRole.MANAGER ? 'team' : 'assigned',
      active: 'true',
    } as const;
    const section = async (query: ListTicketsDto) => {
      const { total, items } = await this.listVisible(user, {
        ...mine,
        ...query,
        pageSize: 5,
      });
      return { count: total, items };
    };
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const finishedBy =
      user.role === UserRole.AGENT
        ? { endingAgentId: user.id }
        : { endingTeam: { managers: { some: { managerId: user.id } } } };
    const [overdue, dueToday, waiting, recent, unassigned, rating] =
      await Promise.all([
        section({ sla: 'overdue' }),
        section({ sla: 'due_today' }),
        section({ statuses: 'WAITING_FOR_EMPLOYEE', active: undefined }),
        section({ sort: 'activity' }),
        this.prisma.ticket.count({ where: UNASSIGNED }),
        this.prisma.ticketRating.aggregate({
          where: {
            clearedAt: null,
            createdAt: { gte: since },
            cycle: {
              OR: [
                { resolvedWithCycleId: null, ...finishedBy },
                { resolvedWith: finishedBy },
              ],
            },
          },
          _avg: { score: true },
          _count: { _all: true },
        }),
      ]);
    return {
      open: recent.count,
      unassigned,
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
    const count = (query: ListTicketsDto, lookups?: ListLookups) =>
      this.prisma.ticket.count({ where: this.listWhere(user, query, lookups) });
    if (queue === 'requests' || !isSupport(user)) {
      const [active, waiting, resolved] = await Promise.all([
        count({ queue: 'requests', active: 'true' }),
        count({ queue: 'requests', needsReply: 'true' }),
        count({ queue: 'requests', statuses: 'RESOLVED' }),
      ]);
      return { counts: [active, waiting, resolved] };
    }
    const lookups = await this.listLookups(this.prisma, user);
    const [first, second, tasks] = await Promise.all([
      count(
        {
          queue: user.role === UserRole.MANAGER ? 'unassigned' : 'assigned',
          active: 'true',
        },
        lookups,
      ),
      count({ queue: 'team', active: 'true' }, lookups),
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
              include: {
                ...cycleInclude,
                subtasks: {
                  where: helpingWhere,
                  orderBy: { id: 'asc' },
                  select: { assignedTeam: { select: ownerTeamSelect } },
                },
              },
            },
            assignedAgent: {
              select: {
                id: true,
                displayName: true,
                status: true,
              },
            },
            assignedTeam: { select: ownerTeamSelect },
            mergedInto: mainSelect,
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
        const support = isSupport(user) && ticket.status !== 'PENDING_APPROVAL';
        const requester = staff
          ? await db.user.findUnique({
              where: { id: ticket.requesterId },
              select: { id: true, displayName: true, status: true },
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
        const mergedTickets = staff
          ? await db.ticket.findMany({
              where: { mergedIntoId: ticketId },
              orderBy: { id: 'asc' },
              select: {
                id: true,
                title: true,
                status: true,
                requester: { select: { id: true, displayName: true } },
              },
            })
          : [];
        const detail = presentTicketDetail(user.role, {
          currentNotice: await this.currentNotice(db, ticket),
          ...(priorityChanges ? { priorityChanges } : {}),
          ...mapTicket(ticket, user.role),
          handledTogether: handledTogether(ticket),
          mergedInto: ticket.mergedInto && {
            ...ticket.mergedInto,
            since: ticket.mergedAt,
          },
          mergedTickets,
          lastActivityAt: staff
            ? ticket.lastActivityAt
            : ticket.requesterActivityAt,
          form: current ? presentSubmission(current) : null,
          formHistory: submissions
            .filter((item) => item.supersededAt)
            .slice(0, 20)
            .map(presentSubmission),
          ...(requester
            ? {
                requesterStatus: requester.status,
                requester: {
                  id: requester.id,
                  displayName: requester.displayName,
                },
              }
            : {}),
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
        });
        // Anonymized under the retention policy: the team stays, names go.
        return ticket.anonymizedAt ? hidePeople(detail) : detail;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async currentNotice(
    db: Prisma.TransactionClient,
    ticket: { id: number; status: TicketStatus },
  ) {
    const { status } = ticket;
    if (status !== 'BLOCKED' && status !== 'WAITING_FOR_EMPLOYEE') return null;
    const event = await db.ticketEvent.findFirst({
      where: { ticketId: ticket.id, subtaskId: null, toStatus: status },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        reason: true,
        createdAt: true,
        changedBy: { select: { id: true, displayName: true } },
        message: { select: { content: true, deletedAt: true } },
      },
    });
    if (!event) return null;
    const { message } = event;
    return {
      kind: status === 'BLOCKED' ? ('BLOCKED' as const) : ('WAITING' as const),
      text: message?.deletedAt ? null : (message?.content ?? event.reason),
      by: event.changedBy,
      since: event.createdAt,
    };
  }

  async events(
    ticketId: number,
    user: TicketVisibilityUser,
    query: ListQuery = {},
  ) {
    if (!isStaffRole(user.role))
      throw new ForbiddenException('Only support staff can read the history');
    const { limit, position } = listWindow(query);
    const person = { select: { id: true, displayName: true } };
    const team = { select: { id: true, name: true } };
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id: ticketId }, this.readWhere(user)] },
          select: { anonymizedAt: true },
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const rows = await db.ticketEvent.findMany({
          where: { AND: [{ ticketId }, after(position)] },
          take: limit + 1,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            createdAt: true,
            reason: true,
            message: { select: { deletedAt: true } },
            changedBy: person,
            subtask: { select: { id: true, title: true } },
            fromStatus: true,
            toStatus: true,
            fromSubtaskStatus: true,
            toSubtaskStatus: true,
            fromPriority: true,
            toPriority: true,
            fromTeam: team,
            toTeam: team,
            fromAgent: person,
            toAgent: person,
            fromMergedInto: { select: { id: true, title: true } },
            toMergedInto: { select: { id: true, title: true } },
          },
        });
        const change = <T>(from: T | null, to: T | null) =>
          from || to ? { from, to } : null;
        const page = listPage(
          rows.map((row) => {
            const status =
              change(row.fromStatus, row.toStatus) ??
              change(row.fromSubtaskStatus, row.toSubtaskStatus);
            const created = status !== null && status.from === null;
            return {
              id: row.id,
              createdAt: row.createdAt,
              kind: !created
                ? ('CHANGED' as const)
                : row.subtask
                  ? ('SUBTASK_CREATED' as const)
                  : ('TICKET_CREATED' as const),
              reason: row.message?.deletedAt ? null : row.reason,
              changedBy: row.changedBy,
              subtask: row.subtask,
              status,
              priority: change(row.fromPriority, row.toPriority),
              team: change(row.fromTeam, row.toTeam),
              agent: change(row.fromAgent, row.toAgent),
              mergedInto: change(row.fromMergedInto, row.toMergedInto),
            };
          }),
          limit,
        );
        return ticket.anonymizedAt ? hidePeople(page) : page;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async changes(
    ticketId: number,
    user: TicketVisibilityUser,
    query: ListQuery = {},
  ) {
    const { limit, position } = listWindow(query);
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id: ticketId }, this.readWhere(user)] },
          select: { id: true },
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const rows = await db.ticketChange.findMany({
          where: {
            AND: [
              { ticketId },
              isStaffRole(user.role) ? {} : { field: { not: 'TAGS' } },
              after(position),
            ],
          },
          take: limit + 1,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            field: true,
            question: true,
            before: true,
            after: true,
            createdAt: true,
            changedBy: { select: { id: true, displayName: true } },
          },
        });
        return listPage(rows, limit);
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
                assignedTeam: { select: { id: true, name: true } },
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
            ...mapCycle(cycle, cycle.id === latest?.id, ticket, user.role),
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
            assignedTeam: { select: { id: true, name: true } },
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
    this.assertSupportSubtasks(user);
    const teams = belongsToTeamWhere(user);
    return {
      OR:
        user.role === UserRole.MANAGER
          ? [
              { assignedAgentId: user.id },
              { assignedTeam: teams },
              { ticket: { assignedTeam: teams } },
            ]
          : [
              { assignedAgentId: user.id },
              { assignedAgentId: null, assignedTeam: teams },
            ],
    };
  }

  readableSubtaskWhere(user: TicketVisibilityUser): Prisma.SubtaskWhereInput {
    this.assertSupportSubtasks(user);
    return { ticket: this.readWhere(user) };
  }

  private assertSupportSubtasks(user: TicketVisibilityUser) {
    if (!isSupport(user))
      throw new ForbiddenException('This role has no support-subtask access');
  }

  async listVisibleSubtasks(
    user: TicketVisibilityUser,
    ticketId?: number,
    currentWork = false,
    query: ListSubtasksDto = {},
  ) {
    const { limit, position, search } = listWindow(query);
    const where: Prisma.SubtaskWhereInput = {
      AND: [
        ticketId === undefined
          ? this.buildSubtaskWhere(user)
          : this.readableSubtaskWhere(user),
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
    };
    const orderBy: Prisma.SubtaskOrderByWithRelationInput[] = [
      { createdAt: 'desc' },
      { id: 'desc' },
    ];
    if (query.page !== undefined) {
      const { page, pageSize, skip, take } = pageWindow(query);
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.subtask.count({ where }),
        this.prisma.subtask.findMany({
          where,
          orderBy,
          skip,
          take,
          include: listedSubtaskInclude,
        }),
      ]);
      return paged(rows.map(listedSubtask), total, { page, pageSize });
    }
    const rows = await this.prisma.subtask.findMany({
      where: { AND: [where, after(position)] },
      orderBy,
      take: limit + 1,
      include: listedSubtaskInclude,
    });
    const page = listPage(rows, limit);
    return {
      ...page,
      items: page.items.map(listedSubtask),
    };
  }

  async findVisibleSubtaskById(id: number, user: TicketVisibilityUser) {
    const subtask = await this.prisma.subtask.findFirst({
      where: { AND: [{ id }, this.readableSubtaskWhere(user)] },
    });
    if (!subtask) throw new NotFoundException('Subtask not found');
    return subtask;
  }
}
