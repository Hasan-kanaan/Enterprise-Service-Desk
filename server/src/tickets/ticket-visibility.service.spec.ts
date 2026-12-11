import { PrismaService } from '../prisma/prisma.service';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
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
        ticket: { findMany, findFirst, count },
        ticketFormSubmission: { findMany: jest.fn().mockResolvedValue([]) },
        ticketApproval: { findMany: jest.fn().mockResolvedValue([]) },
        ticketWatcher: { findMany: jest.fn().mockResolvedValue([]) },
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

  it('filters agents to direct assignment or their current Team Lead team', () => {
    expect(service.actWhere(agent(20))).toEqual({
      OR: [
        { assignedAgentId: 20 },
        { assignedTeam: { teamLeadId: 20 } },
        service.collaboratorWhere(20),
      ],
    });
  });

  it('does not use team membership as agent visibility', () => {
    const where = service.actWhere(agent(20));
    expect(where).not.toHaveProperty('assignedTeam.members');
  });

  it('does not use region, department, or specialty as agent visibility', () => {
    const where = JSON.stringify(service.actWhere(agent(20)));
    expect(where).not.toContain('regionId');
    expect(where).not.toContain('departmentId');
    expect(where).not.toContain('specialties');
  });

  it('filters managers to unowned NEW intake and explicitly owned tickets', () => {
    expect(service.actWhere(manager(30))).toEqual({
      OR: [
        { status: 'NEW', assignedManagerId: null },
        { assignedManagerId: 30 },
      ],
    });
  });

  it('does not use manager home region or department', () => {
    const where = JSON.stringify(service.actWhere(manager(30)));
    expect(where).not.toContain('regionId');
    expect(where).not.toContain('departmentId');
  });

  it('does not derive manager visibility from TeamManager', () => {
    expect(service.actWhere(manager(30))).toEqual({
      OR: [
        { status: 'NEW', assignedManagerId: null },
        { assignedManagerId: 30 },
      ],
    });
  });

  it('uses the same team-lead relationship for global team leads', () => {
    expect(service.actWhere(agent(20))).toEqual({
      OR: [
        { assignedAgentId: 20 },
        { assignedTeam: { teamLeadId: 20 } },
        service.collaboratorWhere(20),
      ],
    });
  });

  it('does not grant ordinary team members team visibility', () => {
    expect(service.actWhere(agent(21))).not.toEqual({
      assignedTeam: { members: { some: { userId: 21 } } },
    });
  });

  it('uses responsible-manager ownership instead of affected-region relationships', () => {
    const where = JSON.stringify(service.actWhere(manager(30)));
    expect(where).toContain('assignedManagerId');
    expect(where).not.toContain('assignedTeam');
    expect(where).not.toContain('affectedRegions');
  });

  it('does not grant operational visibility to unassigned agents', () => {
    expect(service.actWhere(agent(20))).toEqual({
      OR: [
        { assignedAgentId: 20 },
        { assignedTeam: { teamLeadId: 20 } },
        service.collaboratorWhere(20),
      ],
    });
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
      expect(filter).not.toContain('assignedManagerId');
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

  it('does not grant intake managers subtask visibility', () => {
    expect(service.buildSubtaskWhere(manager(30))).toEqual({
      ticket: { assignedManagerId: 30 },
    });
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

  it('limits writing notes to current support relationships, never requester or administration', () => {
    expect(service.supportWhere(manager(30))).toEqual({
      assignedManagerId: 30,
    });
    expect(service.supportWhere(agent(20))).toEqual(
      service.actWhere(agent(20)),
    );
    for (const role of [
      UserRole.EMPLOYEE,
      UserRole.ADMIN,
      UserRole.SUPER_ADMIN,
    ])
      expect(() => service.supportWhere({ id: 1, role })).toThrow(
        ForbiddenException,
      );
  });

  it('requires an unfinished operational cycle for collaboration without filtering completed subtasks', () => {
    expect(service.collaboratorWhere(20)).toEqual({
      status: {
        in: [
          'NEW',
          'ASSIGNED',
          'IN_PROGRESS',
          'WAITING_FOR_EMPLOYEE',
          'BLOCKED',
        ],
      },
      subtasks: {
        some: { assignedAgentId: 20, createdInCycle: { outcome: null } },
      },
    });
  });

  it('passes the restricted filter to list queries', async () => {
    findMany.mockResolvedValue([]);

    await service.listVisible(manager(30));

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            {
              AND: [
                service.actWhere(manager(30)),
                ...(Array(14).fill({}) as object[]),
              ],
            },
            {},
          ],
        },
        take: 26,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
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
        assignedManagerId: null,
        assignedAgentId: null,
        resolvedAt: null,
        closedAt: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        creationHash: 'private-hash',
        clientRequestId: 'private-request-key',
        aiReason: 'internal recommendation',
        aiSuggestedAgentId: 42,
        assignedTeam: null,
        ratings: [{ score: 4 }],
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
      assignedManagerId: null,
      assignedAgentId: null,
      anonymized: false,
      resolvedAt: null,
      closedAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      rating: 4,
      sla: {
        target: 'RESOLUTION',
        dueAt: undefined,
        state: null,
        outsideHours: false,
      },
    });
  });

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
      assignedManagerId: 5,
      requesterId: 6,
    });
    const where = JSON.stringify(
      (findMany.mock.calls[0] as [{ where: unknown }])[0].where,
    );
    expect(where).toContain('PENDING_APPROVAL');
    expect(where).toContain('"assignedTeamId":3');
    expect(where).toContain('"assignedAgentId":4');
    expect(where).toContain('"assignedManagerId":5');
    expect(where).toContain('"requesterId":6');
    expect(where).not.toContain('teamLeadId');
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
        service.listVisible({ id: 1, role }, { queue: 'mine' }),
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
