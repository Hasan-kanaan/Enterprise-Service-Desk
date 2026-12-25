import { PrismaService } from '../prisma/prisma.service';
import { CONFLICT_ATTEMPTS } from '../prisma/transactions';
import type { Ticket } from '../../generated/prisma/client';
type CurrentTicket = Pick<
  Ticket,
  | 'id'
  | 'requesterId'
  | 'mergedIntoId'
  | 'assignedTeamId'
  | 'assignedAgentId'
  | 'status'
  | 'resolvedAt'
  | 'closedAt'
> & {
  assignedTeam: { managers: { managerId: number }[] } | null;
  workCycles: { id: number; sequenceNumber: number; outcome: null }[];
};
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Prisma, TicketStatus, UserRole } from '../../generated/prisma/client';
import { TicketAuthorizationService } from './ticket-authorization.service';
import { TicketRoutingService } from './ticket-routing.service';
import { TicketsService } from './tickets.service';

const manager = { id: 31, role: UserRole.MANAGER };
describe('TicketsService', () => {
  const db = {
    $queryRaw: jest.fn(),
    ticket: {
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    ticketCategory: { findUnique: jest.fn() },
    categoryFormVersion: { findFirst: jest.fn().mockResolvedValue(null) },
    ticketTag: { findMany: jest.fn() },
    region: { findMany: jest.fn() },
    department: { findMany: jest.fn() },
    user: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    team: { findUnique: jest.fn(), findFirst: jest.fn() },
    teamManager: { findMany: jest.fn() },
    $executeRaw: jest.fn(),
    subtask: { findUnique: jest.fn(), update: jest.fn() },
  };
  const transaction = jest.fn();
  const routing = { waitForTurn: jest.fn(), assignTeam: jest.fn() };
  const service = new TicketsService(
    { ...db, $transaction: transaction } as unknown as PrismaService,
    new TicketAuthorizationService(),
    routing as unknown as TicketRoutingService,
  );
  let current: CurrentTicket;
  let createdTicket: Record<string, unknown> | null;
  beforeEach(() => {
    jest.resetAllMocks();
    createdTicket = null;
    routing.assignTeam.mockResolvedValue(null);
    db.user.findMany.mockResolvedValue([]);
    current = {
      id: 1,
      workCycles: [{ id: 3, sequenceNumber: 1, outcome: null }],
      requesterId: 10,
      mergedIntoId: null,
      assignedTeamId: 30,
      assignedAgentId: 20,
      assignedTeam: { managers: [{ managerId: 31 }] },
      status: TicketStatus.IN_PROGRESS,
      resolvedAt: null,
      closedAt: null,
    };
    transaction.mockImplementation(
      (callback: (tx: typeof db) => Promise<unknown>) => callback(db),
    );
    db.$queryRaw.mockResolvedValue([{ id: 1 }]);
    db.ticket.findUnique.mockImplementation(() =>
      Promise.resolve(createdTicket),
    );
    db.ticket.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) => {
        createdTicket = data;
        return Promise.resolve(data);
      },
    );
    db.ticketCategory.findUnique.mockResolvedValue({
      id: 1,
      archivedAt: null,
    });
    db.ticketTag.findMany.mockResolvedValue([]);
    db.region.findMany.mockResolvedValue([]);
    db.department.findMany.mockResolvedValue([]);
    db.ticket.findUniqueOrThrow.mockImplementation(() =>
      Promise.resolve(current),
    );
    db.ticket.update.mockImplementation(
      ({ data }: { data: Partial<CurrentTicket> }) =>
        Promise.resolve({
          ...current,
          ...data,
        }),
    );
    db.ticket.updateMany.mockResolvedValue({ count: 1 });
    db.team.findUnique.mockResolvedValue({ id: 30 });
    db.team.findFirst.mockResolvedValue({ id: 30 });
    db.user.findFirst.mockResolvedValue({ id: 20 });
    db.teamManager.findMany.mockResolvedValue([]);
    db.user.findUnique.mockImplementation(
      ({ where }: { where: { id: number } }) =>
        Promise.resolve({
          id: where.id,
          role: where.id === 20 ? UserRole.AGENT : UserRole.MANAGER,
          activatedAt: new Date(),
          status: 'ACTIVE',
          sessionVersion: 0,
        }),
    );
  });

  it('routes new tickets to a team, without an agent, as NEW', async () => {
    routing.assignTeam.mockResolvedValue(45);
    db.user.findUnique.mockResolvedValue({
      id: 10,
      role: UserRole.EMPLOYEE,
      status: 'ACTIVE',
      activatedAt: new Date(),
      sessionVersion: 0,
    });

    const result = await service.create(
      { id: 10, role: UserRole.EMPLOYEE },
      {
        clientRequestId: 'ticket-create-1',
        title: 'Cannot connect',
        description: 'Network issue',
        categoryId: 1,
        allRegions: true,
        allDepartments: true,
        affectedRegionIds: [],
        affectedDepartmentIds: [],
      },
    );

    expect(routing.assignTeam).toHaveBeenCalledWith(db, 1, []);
    expect(result).toMatchObject({
      assignedTeamId: 45,
      assignedAgentId: null,
      status: TicketStatus.NEW,
    });
  });

  it('does not reroute an idempotent replay', async () => {
    routing.assignTeam.mockResolvedValue(45);
    db.user.findUnique.mockResolvedValue({
      id: 10,
      role: UserRole.EMPLOYEE,
      status: 'ACTIVE',
      activatedAt: new Date(),
      sessionVersion: 0,
    });
    const dto = {
      clientRequestId: 'ticket-create-replay',
      title: 'Cannot connect',
      description: 'Network issue',
      categoryId: 1,
      allRegions: true,
      allDepartments: true,
      affectedRegionIds: [],
      affectedDepartmentIds: [],
    };

    await service.create({ id: 10, role: UserRole.EMPLOYEE }, dto);
    const replay = await service.create(
      { id: 10, role: UserRole.EMPLOYEE },
      dto,
    );

    expect(routing.assignTeam).toHaveBeenCalledTimes(1);
    expect(db.ticket.create).toHaveBeenCalledTimes(1);
    expect(replay).toMatchObject({ assignedTeamId: 45 });
  });

  it('clears an omitted agent and returns the ticket to NEW when the team changes', async () => {
    const result = await service.assign(1, manager, {
      teamId: 40,
      reason: 'Network is theirs',
    });
    expect(result.assignedTeamId).toBe(40);
    expect(result.assignedAgentId).toBeNull();
    expect(result.status).toBe(TicketStatus.NEW);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('needs a reason to take a ticket away from its team', async () => {
    for (const teamId of [40, null])
      await expect(
        service.assign(1, manager, { teamId }),
      ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.ticket.update).not.toHaveBeenCalled();
  });

  it('keeps the status when an agent of the new team is given', async () => {
    await expect(
      service.assign(1, manager, {
        teamId: 40,
        agentId: 21,
        reason: 'Network is theirs',
      }),
    ).resolves.toMatchObject({
      assignedTeamId: 40,
      assignedAgentId: 21,
      status: TicketStatus.IN_PROGRESS,
    });
  });

  it("rejects an agent who isn't in the team without writing", async () => {
    db.user.findFirst.mockResolvedValue(null);
    await expect(
      service.assign(1, manager, { teamId: 30, agentId: 21 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.ticket.update).not.toHaveBeenCalled();
    await expect(
      service.assign(1, manager, { teamId: 30, agentId: null }),
    ).resolves.toMatchObject({ assignedAgentId: null, status: 'NEW' });
  });

  it('keeps NEW for a team without an agent and moves to ASSIGNED with one', async () => {
    current = {
      ...current,
      status: TicketStatus.NEW,
      assignedTeamId: null,
      assignedAgentId: null,
      assignedTeam: null,
    };
    await expect(
      service.assign(1, manager, { teamId: 40 }),
    ).resolves.toMatchObject({
      status: TicketStatus.NEW,
      assignedTeamId: 40,
      assignedAgentId: null,
    });
    await expect(
      service.assign(1, manager, { teamId: 40, agentId: 21 }),
    ).resolves.toMatchObject({
      status: TicketStatus.ASSIGNED,
      assignedAgentId: 21,
    });
  });

  it('refuses employees who assign their own request', async () => {
    db.user.findUnique.mockResolvedValue({
      id: 10,
      role: UserRole.EMPLOYEE,
      status: 'ACTIVE',
      activatedAt: new Date(),
      sessionVersion: 0,
    });
    await expect(
      service.assign(1, { id: 10, role: UserRole.EMPLOYEE }, { teamId: 40 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.ticket.update).not.toHaveBeenCalled();
  });

  it('validates and persists the same explicit NULL subtask assignment', async () => {
    db.subtask.findUnique.mockResolvedValue({
      id: 2,
      ticketId: 1,
      createdInCycleId: 3,
      assignedTeamId: 30,
      assignedAgentId: 20,
    });
    await expect(
      service.updateSubtask(2, manager, {
        assignedTeamId: null,
        assignedAgentId: 20,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(db.subtask.update).not.toHaveBeenCalled();
    db.subtask.update.mockResolvedValue({
      assignedTeamId: null,
      assignedAgentId: null,
    });
    await service.updateSubtask(2, manager, {
      assignedTeamId: null,
      assignedAgentId: null,
    });
    expect(db.subtask.update).toHaveBeenCalledWith({
      where: { id: 2 },
      data: expect.objectContaining({
        assignedTeamId: null,
        assignedAgentId: null,
      }) as unknown,
    });
  });

  it.each([
    { code: 'P2034' },
    {
      code: 'P2010',
      meta: { driverAdapterError: { cause: { originalCode: '40001' } } },
    },
    { code: 'P2010', meta: { code: '40P01' } },
  ])(
    'retries serialization conflicts, then answers 409: $code',
    async (error) => {
      transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('concurrent update', {
          ...error,
          clientVersion: 'test',
        }),
      );
      await expect(
        service.assign(1, manager, { teamId: 30, agentId: 21 }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(transaction).toHaveBeenCalledTimes(CONFLICT_ATTEMPTS);
    },
  );
});
