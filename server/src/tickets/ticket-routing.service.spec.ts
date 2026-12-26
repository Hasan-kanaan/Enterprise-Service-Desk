import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  TicketRoutingStrategy,
  UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TicketRoutingService } from './ticket-routing.service';

describe('TicketRoutingService', () => {
  const db = {
    $queryRaw: jest.fn(),
    ticketRoutingConfiguration: {
      findUnique: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(),
    },
    ticketRoutingTurn: { findMany: jest.fn(), upsert: jest.fn() },
    ticketCategory: { findMany: jest.fn(), findUnique: jest.fn() },
    specialty: { findMany: jest.fn() },
    ticketCategorySpecialty: {
      findMany: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    user: { findUnique: jest.fn() },
    team: { findMany: jest.fn(), findFirst: jest.fn() },
    ticket: { groupBy: jest.fn() },
    auditEvent: { create: jest.fn() },
  };
  const transaction = jest.fn();
  const service = new TicketRoutingService({
    ...db,
    $transaction: transaction,
  } as unknown as PrismaService);
  const superAdmin = { id: 1, role: UserRole.SUPER_ADMIN };
  let configuration: {
    enabled: boolean;
    strategy: TicketRoutingStrategy;
    lastAssignedTeamId: number | null;
  };

  beforeEach(() => {
    jest.resetAllMocks();
    configuration = {
      enabled: true,
      strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
      lastAssignedTeamId: null,
    };
    transaction.mockImplementation(
      (callback: (tx: typeof db) => Promise<unknown>) => callback(db),
    );
    db.$queryRaw.mockResolvedValue([]);
    const turns = new Map<number, bigint>();
    db.ticketRoutingTurn.findMany.mockImplementation(() =>
      Promise.resolve([...turns].map(([teamId, turn]) => ({ teamId, turn }))),
    );
    db.ticketRoutingTurn.upsert.mockImplementation(
      ({ create }: { create: { teamId: number; turn: bigint } }) => {
        turns.set(create.teamId, create.turn);
        return Promise.resolve(create);
      },
    );
    db.ticketRoutingConfiguration.findUnique.mockImplementation(() =>
      Promise.resolve({ id: 1, ...configuration }),
    );
    db.ticketRoutingConfiguration.update.mockImplementation(
      ({ data }: { data: Partial<typeof configuration> }) => {
        configuration = { ...configuration, ...data };
        return Promise.resolve({
          enabled: configuration.enabled,
          strategy: configuration.strategy,
        });
      },
    );
    db.ticketRoutingConfiguration.upsert.mockImplementation(
      ({ update }: { update: Partial<typeof configuration> }) => {
        configuration = { ...configuration, ...update };
        return Promise.resolve({
          enabled: configuration.enabled,
          strategy: configuration.strategy,
        });
      },
    );
    db.user.findUnique.mockResolvedValue({
      id: superAdmin.id,
      role: UserRole.SUPER_ADMIN,
      status: 'ACTIVE',
      activatedAt: new Date(),
      sessionVersion: 0,
    });
    db.team.findMany.mockResolvedValue([]);
    db.ticket.groupBy.mockResolvedValue([]);
    db.ticketCategory.findMany.mockResolvedValue([]);
    db.specialty.findMany.mockResolvedValue([]);
    db.ticketCategory.findUnique.mockResolvedValue({ id: 7, archivedAt: null });
    db.ticketCategorySpecialty.findMany.mockResolvedValue([]);
    db.ticketCategorySpecialty.deleteMany.mockResolvedValue({ count: 0 });
    db.ticketCategorySpecialty.createMany.mockResolvedValue({ count: 0 });
  });

  it('only lets administrators read or change routing configuration', async () => {
    for (const role of [UserRole.MANAGER, UserRole.AGENT, UserRole.EMPLOYEE]) {
      await expect(
        service.configuration({ id: 2, role }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.updateConfiguration(
          { id: 2, role },
          { enabled: true, strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(transaction).not.toHaveBeenCalled();
    await expect(service.configuration(superAdmin)).resolves.toMatchObject({
      enabled: true,
      strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
    });
    // Routing rules belong with categories and teams, so admins own them too.
    db.user.findUnique.mockResolvedValueOnce({
      id: 3,
      role: UserRole.ADMIN,
      status: 'ACTIVE',
      activatedAt: new Date(),
      sessionVersion: 0,
    });
    await expect(
      service.configuration({ id: 3, role: UserRole.ADMIN }),
    ).resolves.toMatchObject({ enabled: true });
  });

  it('persists routing settings through the database row', async () => {
    await expect(
      service.updateConfiguration(superAdmin, {
        enabled: true,
        strategy: TicketRoutingStrategy.LEAST_ACTIVE_TICKETS,
      }),
    ).resolves.toEqual({
      enabled: true,
      strategy: TicketRoutingStrategy.LEAST_ACTIVE_TICKETS,
    });
    expect(db.$queryRaw).toHaveBeenCalled();
    const data = {
      enabled: true,
      strategy: TicketRoutingStrategy.LEAST_ACTIVE_TICKETS,
    };
    expect(db.ticketRoutingConfiguration.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      create: { id: 1, ...data },
      update: data,
      select: { enabled: true, strategy: true },
    });
    await expect(service.configuration(superAdmin)).resolves.toMatchObject({
      enabled: true,
      strategy: TicketRoutingStrategy.LEAST_ACTIVE_TICKETS,
    });
  });

  it('replaces active mappings and keeps archived mappings retained', async () => {
    db.specialty.findMany.mockResolvedValue([
      { id: 12, archivedAt: null },
      { id: 14, archivedAt: null },
    ]);
    db.ticketCategorySpecialty.findMany.mockResolvedValue([
      { specialtyId: 11 },
      { specialtyId: 13 },
    ]);

    await service.updateCategorySpecialties(superAdmin, 7, [12, 14]);

    expect(db.ticketCategorySpecialty.deleteMany).toHaveBeenCalledWith({
      where: { categoryId: 7, specialtyId: { in: [11, 13] } },
    });
    expect(db.ticketCategorySpecialty.createMany).toHaveBeenCalledWith({
      data: [
        { categoryId: 7, specialtyId: 12 },
        { categoryId: 7, specialtyId: 14 },
      ],
      skipDuplicates: true,
    });
    expect(db.ticketCategorySpecialty.findMany).toHaveBeenCalledWith({
      where: { categoryId: 7, specialty: { archivedAt: null } },
      select: { specialtyId: true },
    });
  });

  it('allows one specialty to map to multiple categories', async () => {
    db.specialty.findMany.mockResolvedValue([{ id: 12, archivedAt: null }]);
    await service.updateCategorySpecialties(superAdmin, 7, [12]);
    await service.updateCategorySpecialties(superAdmin, 8, [12]);
    expect(db.ticketCategorySpecialty.createMany).toHaveBeenNthCalledWith(1, {
      data: [{ categoryId: 7, specialtyId: 12 }],
      skipDuplicates: true,
    });
    expect(db.ticketCategorySpecialty.createMany).toHaveBeenNthCalledWith(2, {
      data: [{ categoryId: 8, specialtyId: 12 }],
      skipDuplicates: true,
    });
  });

  it('rejects duplicate, invalid, and archived mapping references', async () => {
    await expect(
      service.updateCategorySpecialties(superAdmin, 7, [12, 12]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();

    db.specialty.findMany.mockResolvedValue([]);
    await expect(
      service.updateCategorySpecialties(superAdmin, 7, [12]),
    ).rejects.toBeInstanceOf(NotFoundException);

    db.specialty.findMany.mockResolvedValue([
      { id: 12, archivedAt: new Date() },
    ]);
    await expect(
      service.updateCategorySpecialties(superAdmin, 7, [12]),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not edit mappings for archived categories', async () => {
    db.ticketCategory.findUnique.mockResolvedValue({
      id: 7,
      archivedAt: new Date(),
    });
    await expect(
      service.updateCategorySpecialties(superAdmin, 7, []),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(db.ticketCategorySpecialty.deleteMany).not.toHaveBeenCalled();
  });

  it('rotates equally among eligible teams and stores the cursor', async () => {
    db.team.findMany.mockResolvedValue([{ id: 3 }, { id: 5 }, { id: 8 }]);
    configuration.lastAssignedTeamId = 3;

    const assignments: (number | null)[] = [];
    for (let index = 0; index < 6; index++)
      assignments.push(
        await service.assignTeam(db as unknown as Prisma.TransactionClient, 4),
      );
    expect(assignments).toEqual([5, 8, 3, 5, 8, 3]);

    expect(db.team.findMany).toHaveBeenCalledWith({
      where: {
        scope: 'GLOBAL',
        archivedAt: null,
        specialties: {
          some: {
            specialty: {
              archivedAt: null,
              categories: { some: { categoryId: 4 } },
            },
          },
        },
      },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    expect(db.ticketRoutingConfiguration.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { lastAssignedTeamId: 5 },
    });
    expect(db.$queryRaw).toHaveBeenCalled();
  });

  it('keeps the current team when it handles the new category or nobody does', async () => {
    const tx = db as unknown as Prisma.TransactionClient;
    db.team.findFirst.mockResolvedValue({ id: 5 });
    await expect(service.teamAfterCategoryChange(tx, 5, 4, [])).resolves.toBe(
      5,
    );
    expect(db.team.findMany).not.toHaveBeenCalled();
    db.team.findFirst.mockResolvedValue(null);
    await expect(service.teamAfterCategoryChange(tx, 5, 4, [])).resolves.toBe(
      5,
    );
    db.team.findMany.mockResolvedValue([{ id: 8 }]);
    await expect(service.teamAfterCategoryChange(tx, 5, 4, [])).resolves.toBe(
      8,
    );
    configuration.enabled = false;
    await expect(service.teamAfterCategoryChange(tx, 5, 4, [])).resolves.toBe(
      5,
    );
  });

  it('uses the persisted cursor to break least-workload ties fairly', async () => {
    configuration.strategy = TicketRoutingStrategy.LEAST_ACTIVE_TICKETS;
    configuration.lastAssignedTeamId = 5;
    db.team.findMany.mockResolvedValue([{ id: 3 }, { id: 5 }, { id: 8 }]);
    db.ticket.groupBy.mockResolvedValue([
      { assignedTeamId: 3, _count: { _all: 4 } },
      { assignedTeamId: 5, _count: { _all: 1 } },
      { assignedTeamId: 8, _count: { _all: 1 } },
    ]);

    await expect(
      service.assignTeam(db as unknown as Prisma.TransactionClient, 4),
    ).resolves.toBe(8);

    expect(db.ticket.groupBy).toHaveBeenCalledWith({
      by: ['assignedTeamId'],
      where: {
        assignedTeamId: { in: [3, 5, 8] },
        status: {
          in: [
            'NEW',
            'ASSIGNED',
            'IN_PROGRESS',
            'WAITING_FOR_EMPLOYEE',
            'BLOCKED',
          ],
        },
        mergedIntoId: null,
      },
      _count: { _all: true },
    });
  });

  it.each([
    TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
    TicketRoutingStrategy.LEAST_ACTIVE_TICKETS,
  ])(
    'gives an affected region’s own teams the ticket first, then the global teams: %s',
    async (strategy) => {
      configuration.strategy = strategy;
      const regions: Record<number, number[]> = { 1: [3, 8], 2: [5] };
      db.team.findMany.mockImplementation(
        ({
          where,
        }: {
          where: { scope: string; regionId?: { in: number[] } };
        }) => {
          const ids =
            where.scope === 'GLOBAL'
              ? [6, 9]
              : where.regionId!.in.flatMap((region) => regions[region] ?? []);
          return Promise.resolve(ids.map((id) => ({ id })));
        },
      );
      const assigned: (number | null)[] = [];
      for (const region of [1, 2, 1, 2, 1, 2, 7, 7, 7])
        assigned.push(
          await service.assignTeam(
            db as unknown as Prisma.TransactionClient,
            4,
            [region],
          ),
        );
      expect(assigned).toEqual([3, 5, 8, 5, 3, 5, 6, 9, 6]);
    },
  );

  it('leaves tickets unassigned without advancing the cursor if no candidate exists', async () => {
    db.team.findMany.mockResolvedValue([]);
    await expect(
      service.assignTeam(db as unknown as Prisma.TransactionClient, 4),
    ).resolves.toBeNull();
    expect(db.ticketRoutingConfiguration.update).not.toHaveBeenCalled();
  });

  it('does not query candidates or advance the cursor while routing is disabled', async () => {
    configuration.enabled = false;
    await expect(
      service.assignTeam(db as unknown as Prisma.TransactionClient, 4),
    ).resolves.toBeNull();
    expect(db.team.findMany).not.toHaveBeenCalled();
    expect(db.ticketRoutingConfiguration.update).not.toHaveBeenCalled();
  });

  describe('before routing was ever saved (no configuration row)', () => {
    beforeEach(() => {
      db.ticketRoutingConfiguration.findUnique.mockResolvedValue(null);
    });

    it('shows the defaults without writing anything', async () => {
      await expect(service.configuration(superAdmin)).resolves.toMatchObject({
        enabled: false,
        strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
      });
      expect(db.ticketRoutingConfiguration.update).not.toHaveBeenCalled();
      expect(db.ticketRoutingConfiguration.upsert).not.toHaveBeenCalled();
    });

    it('assigns exactly as when routing is disabled', async () => {
      await expect(
        service.assignTeam(db as unknown as Prisma.TransactionClient, 4),
      ).resolves.toBeNull();
      const missing = {
        findUnique: db.ticketRoutingConfiguration.findUnique.mock.calls,
        queryRaw: db.$queryRaw.mock.calls,
      };
      jest.clearAllMocks();
      db.ticketRoutingConfiguration.findUnique.mockResolvedValue({
        id: 1,
        ...configuration,
        enabled: false,
      });
      await expect(
        service.assignTeam(db as unknown as Prisma.TransactionClient, 4),
      ).resolves.toBeNull();
      expect(missing).toEqual({
        findUnique: db.ticketRoutingConfiguration.findUnique.mock.calls,
        queryRaw: db.$queryRaw.mock.calls,
      });
      expect(db.team.findMany).not.toHaveBeenCalled();
      expect(db.ticketRoutingConfiguration.update).not.toHaveBeenCalled();
    });

    it('stores the row on the first save', async () => {
      db.ticketRoutingConfiguration.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.updateConfiguration(superAdmin, {
          enabled: true,
          strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
        }),
      ).resolves.toEqual({
        enabled: true,
        strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
      });
      expect(db.ticketRoutingConfiguration.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: {
            id: 1,
            enabled: true,
            strategy: TicketRoutingStrategy.EQUAL_ROUND_ROBIN,
          },
        }),
      );
    });
  });
});
