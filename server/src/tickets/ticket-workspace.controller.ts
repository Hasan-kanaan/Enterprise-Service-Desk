import {
  Controller,
  Get,
  Req,
  Param,
  UseGuards,
  NotFoundException,
  HttpException,
  Query,
  ForbiddenException,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { realPersonWhere } from '../privacy/anonymize';
import { Prisma, TicketStatus, UserRole } from '../../generated/prisma/client';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { UserRole as Role } from '../users/user-role.enum';
import { foundPerson, foundPersonSelect } from '../common/people-lookup';
import { PrismaService } from '../prisma/prisma.service';
import { TicketVisibilityService } from './ticket-visibility.service';
import { TicketAuthorizationService } from './ticket-authorization.service';
import { ListQuery, listWindow } from '../common/list-query';
import { IsIn, IsOptional } from 'class-validator';
import { IsId } from '../common/input/ids';
import { Type } from 'class-transformer';
import { TicketAuthorizationUser } from './ticket-authorization.types';
import { followsAnother } from './links/merged-tickets';
import { TicketAssignmentBoardService } from './ticket-assignment-board.service';
import {
  isInTeam,
  ownTeams,
  ownershipSelect,
  teamPeopleWhere,
} from './ticket-ownership';

class AssignmentLookupQuery extends ListQuery {
  @IsIn(['primary', 'subtask'])
  purpose!: 'primary' | 'subtask';

  @IsOptional()
  @Type(() => Number)
  @IsId()
  teamId?: number;
}

type Request = { user: { sub: number; role: UserRole } };
const person = {
  select: { id: true, displayName: true },
} as const;

function allowed(check: () => void) {
  try {
    check();
    return true;
  } catch (error) {
    if (
      error instanceof HttpException &&
      [403, 409].includes(error.getStatus())
    )
      return false;
    throw error;
  }
}

@Controller('ticket-workspace')
@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.MANAGER, Role.AGENT)
export class TicketWorkspaceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly policy: TicketAuthorizationService,
    private readonly assignmentBoard: TicketAssignmentBoardService,
  ) {}

  private actor(request: Request): TicketAuthorizationUser {
    return { id: request.user.sub, role: request.user.role };
  }

  @Get()
  async context(@Req() request: Request) {
    return { teams: await ownTeams(this.prisma, this.actor(request)) };
  }

  /** The support home page: own work at a glance and own 30-day rating. */
  @Get('home')
  home(@Req() request: Request) {
    return this.visibility.home(this.actor(request));
  }

  private teams(db: Prisma.TransactionClient) {
    return db.team.findMany({
      where: { archivedAt: null },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
  }

  @Get('tickets/:ticketId/assignment-board')
  ticketAssignmentBoard(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: Request,
    @Query('team') team?: string,
  ) {
    return this.assignmentBoard.board(
      id,
      this.actor(request),
      typeof team === 'string' ? team : undefined,
    );
  }

  @Get('tickets/:ticketId/people')
  async ticketPeople(
    @Param('ticketId', ParseIdPipe) id: number,
    @Req() request: Request,
    @Query() query: AssignmentLookupQuery,
  ) {
    const user = this.actor(request);
    const { search } = listWindow(query, false);
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id }, this.visibility.actWhere(user)] },
          select: ownershipSelect,
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        this.policy.assertCanWork(user, ticket);
        return this.people(db, query.teamId, search);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  @Get('subtasks/:subtaskId/people')
  async subtaskPeople(
    @Param('subtaskId', ParseIdPipe) id: number,
    @Req() request: Request,
    @Query() query: AssignmentLookupQuery,
  ) {
    const user = this.actor(request);
    const { search } = listWindow(query, false);
    return this.prisma.$transaction(
      async (db) => {
        const subtask = await db.subtask.findFirst({
          where: { AND: [{ id }, this.visibility.readableSubtaskWhere(user)] },
          include: { ticket: { select: ownershipSelect } },
        });
        if (!subtask) throw new NotFoundException('Subtask not found');
        if (
          query.purpose !== 'subtask' ||
          subtask.createdInCycleId !== subtask.ticket.workCycles[0]?.id
        )
          throw new ForbiddenException();
        this.policy.assertCanWork(user, subtask.ticket);
        return this.people(db, query.teamId, search);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async people(
    db: Prisma.TransactionClient,
    teamId: number | undefined,
    search?: string,
  ) {
    if (
      teamId === undefined ||
      !(await db.team.findFirst({
        where: { id: teamId, archivedAt: null },
        select: { id: true },
      }))
    )
      throw new ForbiddenException('Choose a team first');
    if (!search) return [];
    const found = await db.user.findMany({
      where: {
        AND: [
          teamPeopleWhere(teamId),
          {
            ...realPersonWhere,
            status: 'ACTIVE',
            activatedAt: { not: null },
            displayName: { contains: search, mode: 'insensitive' },
          },
        ],
      },
      select: foundPersonSelect,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: 20,
    });
    return found.map(foundPerson);
  }

  /**
   * What the caller may do on a ticket. Every staff role may ask: someone who
   * only reads it (administrators always) gets no permissions.
   */
  @Get('tickets/:ticketId')
  @Roles(Role.MANAGER, Role.AGENT, Role.ADMIN, Role.SUPER_ADMIN)
  ticket(@Param('ticketId', ParseIdPipe) id: number, @Req() request: Request) {
    const user = this.actor(request);
    return this.prisma.$transaction(
      async (db) => {
        const ticket = await db.ticket.findFirst({
          where: { AND: [{ id }, this.visibility.readWhere(user)] },
          select: ownershipSelect,
        });
        if (!ticket) throw new NotFoundException('Ticket not found');
        const assign = allowed(() => this.policy.assertCanWork(user, ticket));
        const myTeams = assign ? await ownTeams(db, user) : [];
        const statuses = Object.values(TicketStatus).filter((status) =>
          allowed(() =>
            this.policy.assertCanTransitionStatus(user, ticket, status),
          ),
        );
        const teams = assign ? await this.teams(db) : [];
        return {
          permissions: {
            edit: allowed(() =>
              this.policy.assertCanMutateTicket(user, ticket),
            ),
            take:
              assign && ticket.assignedAgentId === null && myTeams.length > 0,
            assign,
            createSubtask: assign,
            unmerge: this.policy.isSupport(user) && followsAnother(ticket),
            close: statuses.includes(TicketStatus.CLOSED),
            reopen: allowed(() => this.policy.assertCanReopen(user, ticket)),
            decline: allowed(() => this.policy.assertCanDecline(user, ticket)),
            setPriority: allowed(() =>
              this.policy.assertCanSetPriority(user, ticket),
            ),
            statuses,
          },
          myTeams,
          teams,
          subtaskTeams: teams,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  @Get('subtasks/:subtaskId')
  subtask(
    @Param('subtaskId', ParseIdPipe) id: number,
    @Req() request: Request,
  ) {
    const user = this.actor(request);
    return this.prisma.$transaction(
      async (db) => {
        // Readable with its ticket; changes still need the policy.
        const record = await db.subtask.findFirst({
          where: { id, ticket: this.visibility.readWhere(user) },
          include: {
            ticket: { select: ownershipSelect },
            assignedTeam: { select: { id: true, name: true } },
            assignedAgent: person,
            completedBy: person,
            reopenings: {
              orderBy: { id: 'desc' },
              take: 20,
              select: {
                id: true,
                reason: true,
                previousStatus: true,
                completedAt: true,
                createdAt: true,
                completedBy: person,
                reopenedBy: person,
              },
            },
          },
        });
        if (!record) throw new NotFoundException('Subtask not found');
        const historical =
          record.createdInCycleId !== record.ticket.workCycles[0]?.id;
        const frozen =
          historical || !allowed(() => this.policy.assertActive(record.ticket));
        const edit =
          !frozen &&
          allowed(() => this.policy.assertCanWork(user, record.ticket));
        const unfinished =
          record.status === 'TODO' || record.status === 'IN_PROGRESS';
        const take =
          edit &&
          unfinished &&
          record.assignedAgentId === null &&
          record.assignedTeamId !== null &&
          (await isInTeam(db, record.assignedTeamId, user.id));
        const { ticket, ...subtask } = record;
        void ticket; // The parent is used for authorization but excluded from this response.
        const parentVisible = !!(await db.ticket.findFirst({
          where: {
            AND: [{ id: record.ticketId }, this.visibility.readWhere(user)],
          },
          select: { id: true },
        }));
        return {
          parentVisible,
          subtask,
          historical,
          frozen,
          permissions: { edit, assign: edit, take },
          teams: edit ? await this.teams(db) : [],
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
