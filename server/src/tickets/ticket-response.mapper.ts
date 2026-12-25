import {
  Prisma,
  TicketStatus,
  UserRole,
  UserStatus,
} from '../../generated/prisma/client';
import type { Ticket } from '../../generated/prisma/client';
import { autoCloseAt, waitingAutoCloseAt } from './auto-close.config';
import { slaSummary } from './sla';
import { followsAnother } from './links/merged-tickets';
import { isStaffRole } from './ticket-access';
import { activeManagerWhere } from './ticket-ownership';

const requesterWriteFields = [
  'id',
  'title',
  'description',
  'requesterId',
  'categoryId',
  'priority',
  'status',
  'allRegions',
  'allDepartments',
  'assignedTeamId',
  'assignedAgentId',
  'resolvedAt',
  'closedAt',
  'createdAt',
  'updatedAt',
] as const satisfies readonly (keyof Ticket)[];

const staffWriteFields = [
  ...requesterWriteFields,
  'approvedAt',
  'waitingSince',
  'firstResponseDueAt',
  'firstResponseWarnAt',
  'firstRespondedAt',
  'resolutionDueAt',
  'resolutionWarnAt',
  'resolutionClockStartedAt',
  'slaPausedMinutes',
  'currentDueAt',
  'lastActivityAt',
  'anonymizedAt',
] as const satisfies readonly (keyof Ticket)[];

const requesterDetailFields = [
  ...requesterWriteFields,
  'lastActivityAt',
  'autoCloseAt',
  'waitingCloseAt',
  'sla',
  'category',
  'affectedRegionIds',
  'affectedDepartmentIds',
  'affectedRegions',
  'affectedDepartments',
  'ownership',
  'currentNotice',
  'handledTogether',
  'currentCycle',
  'form',
  'formHistory',
  'approvals',
  'watchers',
  'watching',
] as const;

const requesterListFields = [
  'id',
  'title',
  'description',
  'requesterId',
  'categoryId',
  'priority',
  'status',
  'allRegions',
  'allDepartments',
  'assignedTeamId',
  'assignedAgentId',
  'anonymized',
  'resolvedAt',
  'closedAt',
  'closeSource',
  'createdAt',
  'lastActivityAt',
  'rating',
  'sla',
  'handledTogether',
] as const;

export const ticketFields = {
  write: { requester: requesterWriteFields, staff: staffWriteFields },
  detail: {
    requester: requesterDetailFields,
    staff: [
      ...requesterDetailFields,
      'approvedAt',
      'waitingSince',
      'firstResponseDueAt',
      'firstResponseWarnAt',
      'firstRespondedAt',
      'resolutionDueAt',
      'resolutionWarnAt',
      'resolutionClockStartedAt',
      'slaPausedMinutes',
      'currentDueAt',
      'anonymizedAt',
      'tagIds',
      'tags',
      'priorityChanges',
      'requester',
      'requesterStatus',
      'staffAccess',
      'mergedInto',
      'mergedTickets',
    ],
  },
  list: {
    requester: requesterListFields,
    staff: [
      ...requesterListFields,
      'updatedAt',
      'assignedTeam',
      'helpingTeams',
      'assignedAgent',
      'stale',
      'mergedInto',
      'isCurrentCollaborator',
    ],
  },
} as const;

function visibleFields<
  T extends object,
  Requester extends PropertyKey,
  Staff extends PropertyKey,
>(
  role: UserRole,
  source: T,
  fields: { requester: readonly Requester[]; staff: readonly Staff[] },
) {
  const allowed: readonly PropertyKey[] = isStaffRole(role)
    ? fields.staff
    : fields.requester;
  return Object.fromEntries(
    allowed
      .filter((field) => Object.hasOwn(source, field))
      .map((field) => [field, source[field as keyof T]]),
  ) as Pick<T, Extract<keyof T, Requester>> &
    Partial<Pick<T, Extract<keyof T, Staff>>>;
}

export function mapTicketMutation(role: UserRole, ticket: Ticket) {
  return visibleFields(role, ticket, ticketFields.write);
}

export function presentTicketDetail<T extends object>(
  role: UserRole,
  ticket: T,
) {
  return visibleFields(role, ticket, ticketFields.detail);
}

export function presentTicketListItem<T extends object>(
  role: UserRole,
  ticket: T,
) {
  return visibleFields(role, ticket, ticketFields.list);
}

const person = {
  select: { id: true, displayName: true },
} as const;
export const cycleInclude = {
  startedBy: person,
  endedBy: person,
  closedBy: person,
  endingAgent: person,
  endingTeam: { select: { id: true, name: true } },
} satisfies Prisma.TicketWorkCycleInclude;

export const ownerTeamSelect = {
  id: true,
  name: true,
  managers: {
    where: activeManagerWhere,
    orderBy: { assignedAt: 'asc' },
    select: { manager: person },
  },
} satisfies Prisma.TeamSelect;

type Merged = {
  status: TicketStatus;
  mergedIntoId: number | null;
  mergedAt: Date | null;
  mergedInto: { status: TicketStatus } | null;
};

export function handledTogether(ticket: Merged) {
  return ticket.mergedInto && followsAnother(ticket)
    ? { status: ticket.mergedInto.status, since: ticket.mergedAt }
    : null;
}

export function otherTeams<T extends { id: number }>(
  ownTeamId: number | null,
  teams: (T | null)[],
): T[] {
  const found = new Map<number, T>();
  for (const team of teams)
    if (team && team.id !== ownTeamId) found.set(team.id, team);
  return [...found.values()];
}

function teamName(team: { id: number; name: string } | null) {
  return team && { id: team.id, name: team.name };
}

type Cycle = Prisma.TicketWorkCycleGetPayload<{ include: typeof cycleInclude }>;
type Owner = { id: number; displayName: string; status?: UserStatus };
type Owners = {
  assignedAgent: Owner | null;
  assignedTeam: { id: number; name: string } | null;
};

function mapOwner(role: UserRole, owner: Owner | null): Owner | null {
  if (!owner) return null;
  const { id, displayName, status } = owner;
  return isStaffRole(role) && status !== undefined
    ? { id, displayName, status }
    : { id, displayName };
}

export function mapCycle(
  cycle: Cycle,
  isCurrent: boolean,
  ticket: Owners,
  role: UserRole,
) {
  const ended = cycle.outcome !== null;
  return {
    id: cycle.id,
    sequenceNumber: cycle.sequenceNumber,
    type: cycle.type,
    isCurrent,
    isEnded: ended,
    startedAt: cycle.startedAt,
    startedBy: cycle.startedBy,
    startReason: cycle.startReason,
    startDisposition: cycle.startDisposition,
    outcome: cycle.outcome,
    endedAt: cycle.endedAt,
    endedBy: cycle.endedBy,
    closedAt: cycle.closedAt,
    closedBy: cycle.closedBy,
    closeSource: cycle.closeSource,
    resolutionSummary: cycle.resolutionSummary,
    declineSource: cycle.declineSource,
    declineCategory: cycle.declineCategory,
    declineReason: cycle.declineReason,
    ownership: {
      basis: ended ? cycle.ownershipSnapshotBasis : 'CURRENT',
      capturedAt: ended ? cycle.ownershipCapturedAt : null,
      team: ended ? cycle.endingTeam : teamName(ticket.assignedTeam),
      agent: ended ? cycle.endingAgent : mapOwner(role, ticket.assignedAgent),
    },
  };
}

export function mapTicket(
  ticket: Prisma.TicketGetPayload<{
    include: {
      workCycles: {
        include: typeof cycleInclude & {
          subtasks: {
            select: { assignedTeam: { select: typeof ownerTeamSelect } };
          };
        };
      };
      assignedAgent: {
        select: { id: true; displayName: true; status: true };
      };
      assignedTeam: { select: typeof ownerTeamSelect };
      category: { select: { id: true; name: true } };
      tags: { include: { tag: { select: { id: true; name: true } } } };
      affectedRegions: {
        include: { region: { select: { id: true; name: true } } };
      };
      affectedDepartments: {
        include: { department: { select: { id: true; name: true } } };
      };
    };
  }>,
  role: UserRole,
) {
  const {
    workCycles,
    assignedTeam,
    assignedAgent,
    tags,
    affectedRegions,
    affectedDepartments,
    ...rest
  } = ticket;
  const sla = slaSummary(ticket);
  return {
    ...rest,
    autoCloseAt: autoCloseAt(ticket),
    sla: isStaffRole(role) ? sla : { current: sla.current },
    waitingCloseAt: waitingAutoCloseAt(ticket),
    tagIds: tags.map((tag) => tag.tagId),
    tags: tags.map((link) => link.tag),
    affectedRegionIds: affectedRegions.map((item) => item.regionId),
    affectedDepartmentIds: affectedDepartments.map((item) => item.departmentId),
    affectedRegions: affectedRegions.map((item) => item.region),
    affectedDepartments: affectedDepartments.map((item) => item.department),
    ownership: {
      team: teamName(assignedTeam),
      managers: assignedTeam?.managers.map(({ manager }) => manager) ?? [],
      agent: mapOwner(role, assignedAgent),
      helpingTeams: otherTeams(
        ticket.assignedTeamId,
        (workCycles[0]?.subtasks ?? []).map((subtask) => subtask.assignedTeam),
      ).map(({ id, name, managers }) => ({
        id,
        name,
        managers: managers.map(({ manager }) => manager),
      })),
    },
    currentCycle: workCycles[0]
      ? mapCycle(workCycles[0], true, ticket, role)
      : null,
  };
}
