import { Prisma, TicketStatus, UserRole } from '../../generated/prisma/client';
import { resumeAfterWaiting } from './sla';

type Db = Prisma.TransactionClient;
type Person = { id: number; role: UserRole };

export const activeManagerWhere = {
  manager: {
    role: UserRole.MANAGER,
    status: 'ACTIVE',
    activatedAt: { not: null },
  },
} satisfies Prisma.TeamManagerWhereInput;

export const teamManagersSelect = {
  managers: { where: activeManagerWhere, select: { managerId: true } },
} satisfies Prisma.TeamSelect;

export const helpingWhere = {
  assignedTeamId: { not: null },
  status: { not: 'CANCELLED' },
} satisfies Prisma.SubtaskWhereInput;

export const helpingSubtasksSelect = {
  where: helpingWhere,
  orderBy: { id: 'asc' },
  select: {
    assignedTeamId: true,
    assignedTeam: { select: teamManagersSelect },
  },
} satisfies Prisma.TicketWorkCycle$subtasksArgs;

export const ownershipSelect = {
  requesterId: true,
  mergedIntoId: true,
  assignedAgentId: true,
  assignedTeamId: true,
  status: true,
  assignedTeam: { select: teamManagersSelect },
  workCycles: {
    orderBy: { sequenceNumber: 'desc' },
    take: 1,
    select: { id: true, subtasks: helpingSubtasksSelect },
  },
} satisfies Prisma.TicketSelect;

type Managed = { managers: { managerId: number }[] } | null;
export type TicketTeams = {
  assignedTeam: Managed;
  workCycles: { subtasks: { assignedTeam: Managed }[] }[];
};

export function managersOfAllTeams(ticket: TicketTeams) {
  return [
    ticket.assignedTeam,
    ...(ticket.workCycles[0]?.subtasks ?? []).map((s) => s.assignedTeam),
  ].flatMap((team) => team?.managers.map(({ managerId }) => managerId) ?? []);
}

export function allTeamIds(ticket: {
  assignedTeamId: number | null;
  workCycles: { subtasks: { assignedTeamId: number | null }[] }[];
}) {
  return [
    ...new Set(
      [
        ticket.assignedTeamId,
        ...(ticket.workCycles[0]?.subtasks ?? []).map((s) => s.assignedTeamId),
      ].filter((id): id is number => id !== null),
    ),
  ].sort((a, b) => a - b);
}

export async function teamIdsOf(db: Db, ticketId: number) {
  return allTeamIds(
    await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      select: ownershipSelect,
    }),
  );
}

export async function holdTeamManagers(db: Db, teamIds: number[]) {
  if (!teamIds.length) return;
  await db.$queryRaw`SELECT id FROM "Team" WHERE id IN (${Prisma.join(teamIds)}) ORDER BY id FOR SHARE`;
  await db.$queryRaw`SELECT "managerId" FROM "TeamManager" WHERE "teamId" IN (${Prisma.join(teamIds)}) ORDER BY "teamId", "managerId" FOR SHARE`;
}

export const NOT_IN_TEAM_MESSAGE =
  "This person isn't in the chosen team. Choose someone else, or nobody.";

export function belongsToTeamWhere(user: Person): Prisma.TeamWhereInput {
  if (user.role === UserRole.AGENT)
    return { members: { some: { userId: user.id } } };
  if (user.role === UserRole.MANAGER)
    return { managers: { some: { managerId: user.id } } };
  return { id: -1 };
}

export function teamPeopleWhere(teamId: number): Prisma.UserWhereInput {
  return {
    OR: [
      { role: UserRole.AGENT, teamMemberships: { some: { teamId } } },
      { role: UserRole.MANAGER, managedTeams: { some: { teamId } } },
    ],
  };
}

export async function isInTeam(db: Db, teamId: number, userId: number) {
  return Boolean(
    await db.user.findFirst({
      where: {
        AND: [
          { id: userId, status: 'ACTIVE', activatedAt: { not: null } },
          teamPeopleWhere(teamId),
        ],
      },
      select: { id: true },
    }),
  );
}

export function ownTeams(db: Pick<Db, 'team'>, user: Person) {
  return db.team.findMany({
    where: { AND: [{ archivedAt: null }, belongsToTeamWhere(user)] },
    select: { id: true, name: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}

export async function activeManagersOf(db: Db, teamIds: (number | null)[]) {
  const ids = teamIds.filter((id): id is number => id !== null);
  if (!ids.length) return [];
  const rows = await db.teamManager.findMany({
    where: { teamId: { in: ids }, ...activeManagerWhere },
    select: { managerId: true },
    orderBy: { managerId: 'asc' },
  });
  return [...new Set(rows.map(({ managerId }) => managerId))];
}

export function backToNew(
  ticket: Parameters<typeof resumeAfterWaiting>[0] & { status: TicketStatus },
  now: Date,
) {
  return {
    assignedAgentId: null,
    status: TicketStatus.NEW,
    waitingSince: null,
    ...(ticket.status === TicketStatus.WAITING_FOR_EMPLOYEE
      ? resumeAfterWaiting(ticket, now)
      : {}),
  };
}

export async function setEventReason(
  db: Db,
  reason: string | undefined,
  messageId?: number,
) {
  if (!reason) return;
  await db.$executeRaw`SELECT set_config('esd.event_reason', ${reason}, true), set_config('esd.event_message_id', ${messageId ? String(messageId) : ''}, true)`;
}

export async function setEventActor(db: Db, userId: number | null) {
  await db.$executeRaw`SELECT set_config('esd.actor_id', ${userId === null ? '' : String(userId)}, true)`;
}
