import { PrismaService } from '../prisma/prisma.service';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client';
import {
  TicketVisibilityService,
  TicketVisibilityUser,
  endOfBusinessDay,
} from './ticket-visibility.service';

const employee = (id: number): TicketVisibilityUser => ({
  id,
  role: UserRole.EMPLOYEE,
});
const agent = (id: number): TicketVisibilityUser => ({
  id,
  role: UserRole.AGENT,
});
const manager = (id: number): TicketVisibilityUser => ({
  id,
  role: UserRole.MANAGER,
});

describe('TicketVisibilityService', () => {
  const findMany = jest.fn();
  const findFirst = jest.fn();
  const count = jest.fn();
  const service = new TicketVisibilityService({
    $transaction: (action: (db: any) => unknown) =>
      action({
        $queryRaw: jest.fn().mockResolvedValue([{ id: 77, waiting: true }]),
        ticket: { findMany, findFirst, count },
        ticketFormSubmission: { findMany: jest.fn().mockResolvedValue([]) },
        ticketApproval: { findMany: jest.fn().mockResolvedValue([]) },
        ticketWatcher: { findMany: jest.fn().mockResolvedValue([]) },
        team: { findMany: jest.fn().mockResolvedValue([]) },
        subtask: { groupBy: jest.fn().mockResolvedValue([]) },
      }),
    ticket: { findMany, findFirst, count },
  } as unknown as PrismaService);

  beforeEach(() => jest.clearAllMocks());

  it('lets employees read only their own requests and followed tickets', () => {
    expect(service.readWhere(employee(10))).toEqual({
      OR: [{ requesterId: 10 }, { watchers: { some: { userId: 10 } } }],
    });
  });

  it.each([
    UserRole.AGENT,
    UserRole.MANAGER,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
  ])('lets %s read every ticket except others waiting for approval', (role) => {
    expect(service.readWhere({ id: 5, role })).toEqual({
      OR: [
        { requesterId: 5 },
        { watchers: { some: { userId: 5 } } },
        { status: { not: 'PENDING_APPROVAL' } },
      ],
    });
  });

  it.each([
    ['agents', agent(20)],
    ['managers', manager(30)],
  ])('lets %s work on every ticket that is past approval', (_name, user) => {
    expect(service.actWhere(user)).toEqual({
      status: { not: 'PENDING_APPROVAL' },
    });
  });

  it('keeps employees to their own requests when they change something', () => {
    expect(service.actWhere(employee(10))).toEqual({ requesterId: 10 });
  });

  it('preserves NULL assignment semantics by using no fallback relation', () => {
    const where = JSON.stringify(service.readWhere(employee(10)));
    expect(where).not.toContain('assignedTeamId');
    expect(where).not.toContain('assignedAgentId');
  });

  it.each(Object.values(UserRole))(
    'gives %s own-request read access and admins no work access',
    (role) => {
      const actor = { id: 1, role };
      expect(JSON.stringify(service.readWhere(actor))).toContain('requesterId');
      if (role === UserRole.ADMIN || role === UserRole.SUPER_ADMIN)
        expect(() => service.actWhere(actor)).toThrow(
          'Administrators can read tickets but not change them.',
        );
    },
  );

  it.each(Object.values(UserRole))(
    'scopes %s requests queue independently of support',
    async (role) => {
      findMany.mockResolvedValue([]);
      await service.listVisible({ id: 1, role }, { queue: 'requests' });
      const filter = JSON.stringify(findMany.mock.calls[0]);
      expect(filter).toContain('requesterId');
      expect(filter).not.toContain('assignedTeamId');
      expect(filter).not.toContain('assignedAgentId');
    },
  );

  it.each([UserRole.EMPLOYEE, UserRole.ADMIN, UserRole.SUPER_ADMIN])(
    'denies %s subtask reads',
    (role) => {
      expect(() => service.buildSubtaskWhere({ id: 10, role })).toThrow(
        ForbiddenException,
      );
    },
  );

  it("lists a manager's own subtasks and those of their teams", () => {
    const teams = { managers: { some: { managerId: 30 } } };
    expect(service.buildSubtaskWhere(manager(30))).toEqual({
      OR: [
        { assignedAgentId: 30 },
        { assignedTeam: teams },
        { ticket: { assignedTeam: teams } },
      ],
    });
  });

  it("lists an agent's own subtasks and the ones their teams can still take", () => {
    expect(service.buildSubtaskWhere(agent(20))).toEqual({
      OR: [
        { assignedAgentId: 20 },
        {
          assignedAgentId: null,
          assignedTeam: { members: { some: { userId: 20 } } },
        },
      ],
    });
  });

  it('lets support open every readable subtask', () => {
    for (const user of [agent(20), manager(30)])
      expect(service.readableSubtaskWhere(user)).toEqual({
        ticket: service.readWhere(user),
      });
    expect(() => service.readableSubtaskWhere(employee(1))).toThrow(
      ForbiddenException,
    );
  });

  it('lets every staff role read notes and never employees', () => {
    for (const role of [
      UserRole.AGENT,
      UserRole.MANAGER,
      UserRole.ADMIN,
      UserRole.SUPER_ADMIN,
    ])
      expect(service.notesReadWhere({ id: 1, role })).toEqual(
        service.readWhere({ id: 1, role }),
      );
    expect(() => service.notesReadWhere(employee(1))).toThrow(
      ForbiddenException,
    );
  });

  it('passes the restricted filter to the page and to its total', async () => {
    findMany.mockResolvedValue([]);
    count.mockResolvedValue(57);

    const result = await service.listVisible(employee(30), {
      page: 3,
      pageSize: 10,
    });

    const where = {
      AND: [
        service.actWhere(employee(30)),
        ...(Array(15).fill({}) as object[]),
      ],
    };
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where,
        skip: 20,
        take: 10,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
    // The total counts exactly what the page is cut from.
    expect(count).toHaveBeenCalledWith({ where });
    expect(result).toEqual({ items: [], total: 57, page: 3, pageSize: 10 });
  });

  it('returns only approved ticket list fields and omits internal AI/idempotency data', async () => {
    findMany.mockResolvedValue([
      {
        id: 99,
        title: 'VPN issue',
        description: 'Synthetic description',
        requesterId: 10,
        categoryId: 2,
        priority: 'MEDIUM',
        status: 'NEW',
        allRegions: false,
        allDepartments: false,
        assignedTeamId: null,
        assignedAgentId: null,
        resolvedAt: null,
        closedAt: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        lastActivityAt: new Date('2026-01-03T00:00:00.000Z'),
        requesterActivityAt: new Date('2026-01-02T00:00:00.000Z'),
        creationHash: 'private-hash',
        clientRequestId: 'private-request-key',
        aiReason: 'internal recommendation',
        aiSuggestedAgentId: 42,
        assignedTeam: null,
        mergedIntoId: null,
        mergedInto: null,
        ratings: [{ score: 4 }],
        workCycles: [{ closeSource: null }],
      },
    ]);

    const page = await service.listVisible(employee(10));

    expect(page.items[0]).toEqual({
      id: 99,
      title: 'VPN issue',
      description: 'Synthetic description',
      requesterId: 10,
      categoryId: 2,
      priority: 'MEDIUM',
      status: 'NEW',
      allRegions: false,
      allDepartments: false,
      assignedTeamId: null,
      assignedAgentId: null,
      anonymized: false,
      resolvedAt: null,
      closedAt: null,
      closeSource: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      lastActivityAt: new Date('2026-01-02T00:00:00.000Z'),
      rating: 4,
      sla: {
        target: 'RESOLUTION',
        dueAt: undefined,
        state: null,
        outsideHours: false,
      },
      handledTogether: null,
    });
  });

  it.each([
    { sort: 'activity' },
    { sort: 'quiet' },
    { stale: 'true' },
  ] as const)(
    'refuses %j to employees and allows it to staff',
    async (query) => {
      findMany.mockResolvedValue([]);
      await expect(
        service.listVisible(employee(10), query),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.listVisible(manager(30), query),
      ).resolves.toBeDefined();
    },
  );

  it('combines the ticket id with the visibility filter for detail queries', async () => {
    findFirst.mockResolvedValue({
      id: 99,
      status: 'NEW',
      resolvedAt: null,
      creationHash: 'private-hash',
      clientRequestId: 'private-request-key',
      aiReason: 'internal recommendation',
      aiSuggestedAgentId: 42,
      workCycles: [],
      tags: [],
      affectedRegions: [],
      affectedDepartments: [],
    });

    const detail = await service.findVisibleById(99, employee(10));

    expect(detail).not.toHaveProperty('creationHash');
    expect(detail).not.toHaveProperty('clientRequestId');
    expect(detail).not.toHaveProperty('aiReason');
    expect(detail).not.toHaveProperty('aiSuggestedAgentId');

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        AND: [
          { id: 99 },
          {
            OR: [{ requesterId: 10 }, { watchers: { some: { userId: 10 } } }],
          },
        ],
      },
      include: expect.objectContaining({
        workCycles: expect.any(Object) as unknown,
      }) as unknown,
    });
  });

  it('returns a generic not-found error for an inaccessible ticket', async () => {
    findFirst.mockResolvedValue(null);

    await expect(service.findVisibleById(99, agent(20))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('reads every staff ticket on the all-tickets list, with its filters', async () => {
    findMany.mockResolvedValue([]);
    await service.listVisible(agent(20), {
      queue: 'all',
      teamId: 3,
      assignedAgentId: 4,
      noAgent: 'true',
      requesterId: 6,
    });
    const where = JSON.stringify(
      (findMany.mock.lastCall as [{ where: unknown }])[0].where,
    );
    expect(where).toContain('PENDING_APPROVAL');
    expect(where).toContain('"assignedTeamId":3');
    expect(where).toContain('"assignedAgentId":4');
    expect(where).toContain('"in":[77]');
    expect(where).toContain('"assignedAgentId":null');
    expect(where).toContain('"requesterId":6');
  });

  it('keeps the all-tickets list from employees', async () => {
    await expect(
      service.listVisible(employee(1), { queue: 'all' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([UserRole.ADMIN, UserRole.SUPER_ADMIN])(
    'gives %s the all-tickets list but no work queues',
    async (role) => {
      findMany.mockResolvedValue([]);
      await expect(
        service.listVisible({ id: 1, role }, { queue: 'all' }),
      ).resolves.toBeDefined();
      await expect(
        service.listVisible({ id: 1, role }, { queue: 'assigned' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('rejects inverted or malformed date ranges', async () => {
    await expect(
      service.listVisible(agent(20), {
        queue: 'all',
        createdFrom: '2026-05-02',
        createdTo: '2026-05-01',
      }),
    ).rejects.toThrow('The start date must be on or before the end date');
  });
});

describe('endOfBusinessDay', () => {
  it('ends the day at midnight in the business timezone', () => {
    // 22:30 UTC on 31 Dec is already 1 Jan in Amman (UTC+3).
    expect(
      endOfBusinessDay(new Date('2026-12-31T22:30:00Z'), 'Asia/Amman'),
    ).toEqual(new Date('2027-01-01T21:00:00Z'));
    expect(
      endOfBusinessDay(new Date('2026-12-31T20:30:00Z'), 'Asia/Amman'),
    ).toEqual(new Date('2026-12-31T21:00:00Z'));
  });

  it('follows daylight saving changes', () => {
    // New York moves to UTC-4 on 8 March 2026, so that day ends at 04:00 UTC.
    expect(
      endOfBusinessDay(new Date('2026-03-08T12:00:00Z'), 'America/New_York'),
    ).toEqual(new Date('2026-03-09T04:00:00Z'));
  });
});

describe('TicketVisibilityService.home', () => {
  it('is only for agents and managers', async () => {
    const service = new TicketVisibilityService({} as PrismaService);
    for (const role of [
      UserRole.EMPLOYEE,
      UserRole.ADMIN,
      UserRole.SUPER_ADMIN,
    ])
      await expect(service.home({ id: 1, role })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
  });
});
