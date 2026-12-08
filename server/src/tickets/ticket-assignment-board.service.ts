import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TicketStatus } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TicketAuthorizationService } from './ticket-authorization.service';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { TicketVisibilityService } from './ticket-visibility.service';

const MAX_TEAMS = 30;
const MAX_AGENTS_PER_TEAM = 100;
export const OPEN_TICKET_STATUSES: TicketStatus[] = [
  TicketStatus.NEW,
  TicketStatus.ASSIGNED,
  TicketStatus.IN_PROGRESS,
  TicketStatus.WAITING_FOR_EMPLOYEE,
  TicketStatus.BLOCKED,
];

export type BoardSpecialty = { name: string; matches: boolean };

export type BoardAgent = {
  id: number;
  displayName: string;
  specialties: BoardSpecialty[];
  matchCount: number;
  openTickets: number;
  inProgressTickets: number;
};

export type BoardTeam = {
  id: number;
  name: string;
  scope: 'REGION' | 'GLOBAL';
  region: string | null;
  specialties: BoardSpecialty[];
  matchCount: number;
  openTickets: number;
  agents: BoardAgent[];
  agentsTruncated: boolean;
};

export type AssignmentBoard = {
  ticket: {
    id: number;
    category: string;
    categorySpecialties: string[];
    assignedTeamId: number | null;
    assignedAgentId: number | null;
  };
  canChangeTeam: boolean;
  teams: BoardTeam[];
  /** More teams matched than the board shows; search by name to reach them. */
  teamsTruncated: boolean;
};

const specialtyNames = {
  where: { specialty: { archivedAt: null } },
  orderBy: { specialtyId: 'asc' },
  take: 20,
  select: { specialty: { select: { name: true } } },
} as const;

function marked(
  specialties: readonly { specialty: { name: string } }[],
  wanted: ReadonlySet<string>,
): { specialties: BoardSpecialty[]; matchCount: number } {
  const list = specialties.map(({ specialty }) => ({
    name: specialty.name,
    matches: wanted.has(specialty.name),
  }));
  return {
    specialties: [...list].sort(
      (a, b) => Number(b.matches) - Number(a.matches),
    ),
    matchCount: list.filter((item) => item.matches).length,
  };
}

export function compareBoardAgents(a: BoardAgent, b: BoardAgent) {
  return (
    b.matchCount - a.matchCount ||
    a.openTickets - b.openTickets ||
    a.displayName.localeCompare(b.displayName) ||
    a.id - b.id
  );
}

@Injectable()
export class TicketAssignmentBoardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly policy: TicketAuthorizationService,
  ) {}

  board(
    ticketId: number,
    user: TicketAuthorizationUser,
    teamSearch?: string,
  ): Promise<AssignmentBoard> {
    const search = teamSearch?.trim().slice(0, 120);
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: {
            AND: [{ id: ticketId }, this.visibility.operationalWhere(user)],
          },
          select: {
            id: true,
            requesterId: true,
            assignedManagerId: true,
            assignedAgentId: true,
            assignedTeamId: true,
            status: true,
            assignedTeam: { select: { teamLeadId: true } },
            category: {
              select: {
                name: true,
                specialties: {
                  where: { specialty: { archivedAt: null } },
                  select: { specialty: { select: { name: true } } },
                },
              },
            },
          },
        });
        if (!ticket) throw new NotFoundException('Ticket not found');

        const canChangeTeam = this.policy.isResponsibleManager(user, ticket);
        this.policy.assertCanAssignTicket(
          user,
          ticket,
          canChangeTeam ? (ticket.assignedTeamId ?? 0) : ticket.assignedTeamId!,
        );

        const wanted = new Set(
          ticket.category.specialties.map(({ specialty }) => specialty.name),
        );
        const teamWhere: Prisma.TeamWhereInput = canChangeTeam
          ? {
              AND: [
                this.policy.responsibleManagerTeamWhere(user.id),
                search
                  ? { name: { contains: search, mode: 'insensitive' } }
                  : {},
              ],
            }
          : { id: ticket.assignedTeamId!, archivedAt: null };
        // Every GLOBAL team is a candidate, so rank before cutting the list:
        // the current team, then teams this manager manages, then teams with
        // the most matching specialties, then by name.
        const candidates = await db.team.findMany({
          where: teamWhere,
          select: {
            id: true,
            name: true,
            managers: {
              where: { managerId: user.id },
              select: { managerId: true },
            },
            specialties: {
              where: {
                specialty: { archivedAt: null, name: { in: [...wanted] } },
              },
              select: { specialtyId: true },
            },
          },
        });
        const rank = (team: (typeof candidates)[number]) => [
          team.id === ticket.assignedTeamId ? 0 : 1,
          team.managers.length ? 0 : 1,
          -team.specialties.length,
        ];
        const shown = candidates
          .sort((a, b) => {
            const [x, y] = [rank(a), rank(b)];
            return (
              x[0] - y[0] ||
              x[1] - y[1] ||
              x[2] - y[2] ||
              a.name.localeCompare(b.name) ||
              a.id - b.id
            );
          })
          .slice(0, MAX_TEAMS)
          .map((team) => team.id);
        const order = new Map(shown.map((id, index) => [id, index]));
        const teams = await db.team.findMany({
          where: { id: { in: shown } },
          select: {
            id: true,
            name: true,
            scope: true,
            region: { select: { name: true } },
            specialties: specialtyNames,
            members: {
              where: {
                user: {
                  role: 'AGENT',
                  status: 'ACTIVE',
                  activatedAt: { not: null },
                },
              },
              orderBy: { userId: 'asc' },
              take: MAX_AGENTS_PER_TEAM + 1,
              select: {
                user: {
                  select: {
                    id: true,
                    displayName: true,
                    specialties: specialtyNames,
                  },
                },
              },
            },
          },
        });
        teams.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

        const agentIds = [
          ...new Set(
            teams.flatMap((team) =>
              team.members.slice(0, MAX_AGENTS_PER_TEAM).map((m) => m.user.id),
            ),
          ),
        ];
        const agentLoad = await db.ticket.groupBy({
          by: ['assignedAgentId', 'status'],
          where: {
            assignedAgentId: { in: agentIds },
            status: { in: OPEN_TICKET_STATUSES },
          },
          _count: { _all: true },
        });
        const teamLoad = await db.ticket.groupBy({
          by: ['assignedTeamId'],
          where: {
            assignedTeamId: { in: teams.map((team) => team.id) },
            status: { in: OPEN_TICKET_STATUSES },
          },
          _count: { _all: true },
        });
        const open = new Map<number, number>();
        const inProgress = new Map<number, number>();
        for (const row of agentLoad) {
          const id = row.assignedAgentId!;
          open.set(id, (open.get(id) ?? 0) + row._count._all);
          if (row.status === TicketStatus.IN_PROGRESS)
            inProgress.set(id, row._count._all);
        }
        const teamOpen = new Map(
          teamLoad.map((row) => [row.assignedTeamId!, row._count._all]),
        );

        return {
          ticket: {
            id: ticket.id,
            category: ticket.category.name,
            categorySpecialties: [...wanted],
            assignedTeamId: ticket.assignedTeamId,
            assignedAgentId: ticket.assignedAgentId,
          },
          canChangeTeam,
          teamsTruncated: candidates.length > shown.length,
          teams: teams.map((team) => ({
            id: team.id,
            name: team.name,
            scope: team.scope,
            region: team.region?.name ?? null,
            ...marked(team.specialties, wanted),
            openTickets: teamOpen.get(team.id) ?? 0,
            agentsTruncated: team.members.length > MAX_AGENTS_PER_TEAM,
            agents: team.members
              .slice(0, MAX_AGENTS_PER_TEAM)
              .map(({ user: agent }) => ({
                id: agent.id,
                displayName: agent.displayName,
                ...marked(agent.specialties, wanted),
                openTickets: open.get(agent.id) ?? 0,
                inProgressTickets: inProgress.get(agent.id) ?? 0,
              }))
              .sort(compareBoardAgents),
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
