import { OrganizationService } from '../src/organization/organization.service';
import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import {
  Prisma,
  TicketStatus,
  UserRole,
  User,
  Team,
  Ticket,
  Subtask,
} from '../generated/prisma/client';

describe('Organization maintenance (focused PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let teamA: Team, teamB: Team, teamC: Team;
  let owned: Ticket;
  let subtask: Subtask;
  let categoryId: number, regionId: number, departmentId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const get = <P extends string>(path: P, name: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token(name)}`);
  const patch = <P extends string>(path: P, name: string, body: object) =>
    request(app.getHttpServer())
      .patch(path)
      .set('Authorization', `Bearer ${token(name)}`)
      .send(body);
  const post = <P extends string>(path: P, name: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token(name)}`)
      .send(
        path === '/tickets' ? { clientRequestId: randomUUID(), ...body } : body,
      );

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
  });
  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    const prefix = randomUUID().slice(0, 8);
    users = {};
    const region = await db.region.create({
      data: { name: `region-${prefix}` },
    });
    const department = await db.department.create({
      data: { name: `department-${prefix}` },
    });
    regionId = region.id;
    departmentId = department.id;
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      otherEmployee: UserRole.EMPLOYEE,
      manager: UserRole.MANAGER,
      otherManager: UserRole.MANAGER,
      thirdManager: UserRole.MANAGER,
      agent: UserRole.AGENT,
      otherAgent: UserRole.AGENT,
      member: UserRole.AGENT,
      lead: UserRole.AGENT,
      otherLead: UserRole.AGENT,
      admin: UserRole.ADMIN,
      superAdmin: UserRole.SUPER_ADMIN,
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused-test-hash',
          activatedAt: new Date(),
          role,
          regionId,
          departmentId,
        },
      });
    }
    teamA = await db.team.create({
      data: {
        name: `A-${prefix}`,
        scope: 'REGION',
        regionId,
      },
    });
    teamB = await db.team.create({
      data: {
        name: `B-${prefix}`,
        scope: 'GLOBAL',
      },
    });
    teamC = await db.team.create({
      data: { name: `Other-regional-${prefix}`, scope: 'REGION', regionId },
    });
    await db.teamMember.createMany({
      data: [
        ...['agent', 'member', 'lead'].map((name) => ({
          teamId: teamA.id,
          userId: users[name].id,
        })),
        ...['otherAgent', 'otherLead'].map((name) => ({
          teamId: teamB.id,
          userId: users[name].id,
        })),
      ],
    });
    await db.teamManager.createMany({
      data: [
        { teamId: teamA.id, managerId: users.manager.id },
        { teamId: teamB.id, managerId: users.otherManager.id },
        { teamId: teamC.id, managerId: users.otherManager.id },
      ],
    });
    categoryId = (
      await db.ticketCategory.create({ data: { name: `category-${prefix}` } })
    ).id;
    owned = await db.ticket.create({
      data: {
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: new Date(),
          },
        },
        title: 'Owned',
        description: 'Private parent information',
        requesterId: users.employee.id,
        categoryId,
        status: TicketStatus.IN_PROGRESS,
        assignedTeamId: teamA.id,
        assignedAgentId: users.agent.id,
        allRegions: true,
        allDepartments: true,
      },
    });
    subtask = await db.subtask.create({
      data: {
        ticketId: owned.id,
        createdInCycleId: (
          await db.ticketWorkCycle.findFirstOrThrow({
            where: { ticketId: owned.id },
          })
        ).id,
        title: 'Delegated',
        description: 'Subtask work',
        assignedTeamId: teamB.id,
        assignedAgentId: users.otherAgent.id,
      },
    });
  });

  afterEach(async () => {
    if (!db || !users) return;
    const ids = Object.values(users).map((user) => user.id);
    await db.notification.deleteMany({
      where: {
        OR: [{ recipientUserId: { in: ids } }, { actorUserId: { in: ids } }],
      },
    });
    await db.ticketMessage.deleteMany({ where: { authorId: { in: ids } } });
    await db.ticketInternalNote.deleteMany({
      where: { authorId: { in: ids } },
    });
    await db.subtask.deleteMany({
      where: { ticket: { requesterId: { in: ids } } },
    });
    await db.ticket.deleteMany({ where: { requesterId: { in: ids } } });
    await db.team.deleteMany({
      where: { id: { in: [teamA.id, teamB.id, teamC.id] } },
    });
    await db.accountActionToken.deleteMany({
      where: { userId: { in: Object.values(users).map((user) => user.id) } },
    });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.ticketCategory.delete({ where: { id: categoryId } });
    await db.region.delete({ where: { id: regionId } });
    await db.department.delete({ where: { id: departmentId } });
  });

  const archive = (catalog: string, id: number, name = 'admin') =>
    post(`/organization/${catalog}/${id}/archive`, name, {});
  const reactivate = (catalog: string, id: number) =>
    post(`/organization/${catalog}/${id}/reactivate`, 'superAdmin', {});

  it('Team-name uniqueness: GLOBAL create and rename conflicts return 409, including archived names', async () => {
    const otherName = `global-${randomUUID()}`;
    const other = await db.team.create({
      data: { name: otherName, scope: 'GLOBAL' },
    });
    try {
      await post('/organization/teams', 'admin', {
        name: teamB.name,
        scope: 'GLOBAL',
      }).expect(409);
      await patch(`/organization/teams/${other.id}`, 'admin', {
        name: teamB.name,
      }).expect(409);
      expect(
        (await db.team.findUniqueOrThrow({ where: { id: other.id } })).name,
      ).toBe(otherName);
      await archive('teams', teamB.id).expect(201);
      await post('/organization/teams', 'admin', {
        name: teamB.name,
        scope: 'GLOBAL',
      }).expect(409);
      await patch(`/organization/teams/${other.id}`, 'admin', {
        name: teamB.name,
      }).expect(409);
      await expect(
        db.team.create({ data: { name: teamB.name, scope: 'GLOBAL' } }),
      ).rejects.toMatchObject({ code: 'P2002' });
    } finally {
      await db.team.delete({ where: { id: other.id } });
    }
  });

  it('Team-name uniqueness: concurrent GLOBAL creations cannot share a name', async () => {
    const name = `global-race-${randomUUID()}`;
    try {
      const results = await Promise.all([
        post('/organization/teams', 'admin', { name, scope: 'GLOBAL' }),
        post('/organization/teams', 'superAdmin', { name, scope: 'GLOBAL' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await db.team.count({ where: { name, regionId: null } })).toBe(1);
    } finally {
      await db.team.deleteMany({ where: { name, regionId: null } });
    }
  });

  it('Team-name uniqueness: a name is taken in every Region and globally (QA m7)', async () => {
    const secondRegion = await db.region.create({
      data: { name: `region-${randomUUID()}` },
    });
    try {
      await post('/organization/teams', 'admin', {
        name: teamA.name,
        scope: 'REGION',
        regionId: secondRegion.id,
      }).expect(409);
      await post('/organization/teams', 'admin', {
        name: teamA.name,
        scope: 'REGION',
        regionId,
      }).expect(409);
      await patch(`/organization/teams/${teamC.id}`, 'admin', {
        name: teamA.name,
      }).expect(409);
      await post('/organization/teams', 'admin', {
        name: teamA.name,
        scope: 'GLOBAL',
      }).expect(409);
      expect(await db.team.count({ where: { name: teamA.name } })).toBe(1);
    } finally {
      await db.team.deleteMany({
        where: {
          OR: [
            { regionId: secondRegion.id },
            { name: teamA.name, regionId: null },
          ],
        },
      });
      await db.region.delete({ where: { id: secondRegion.id } });
    }
  });

  it('renames all four stable IDs, including archived records; validates and reports conflicts', async () => {
    const specialty = await db.specialty.create({
      data: { name: `specialty-${randomUUID()}` },
    });
    try {
      for (const [catalog, id] of [
        ['regions', regionId],
        ['departments', departmentId],
        ['specialties', specialty.id],
        ['teams', teamA.id],
      ] as const) {
        const name = `renamed-${randomUUID()}`;
        const result = await patch(`/organization/${catalog}/${id}`, 'admin', {
          name: `  ${name}  `,
        }).expect(200);
        expect(result.body).toMatchObject({ id, name, archivedAt: null });
        await patch(`/organization/${catalog}/${id}`, 'admin', {
          name: '   ',
        }).expect(400);
        await patch(`/organization/${catalog}/${id}`, 'admin', {
          name: 'x'.repeat(catalog === 'teams' ? 151 : 101),
        }).expect(400);
        await patch(`/organization/${catalog}/2147483647`, 'admin', {
          name,
        }).expect(404);
      }
      await patch(`/organization/teams/${teamA.id}`, 'admin', {
        name: teamC.name,
      }).expect(409);
      await archive('departments', departmentId).expect(201);
      await patch(`/organization/departments/${departmentId}`, 'superAdmin', {
        name: `archived-name-${randomUUID()}`,
      }).expect(200);
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: users.employee.id } }))
          .departmentId,
      ).toBe(departmentId);
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id: owned.id } }))
          .assignedTeamId,
      ).toBe(teamA.id);
    } finally {
      await db.specialty.delete({ where: { id: specialty.id } });
    }
  });

  it('archives/reactivates catalogs without deleting references and excludes new scope choices', async () => {
    const specialty = await db.specialty.create({
      data: {
        name: `specialty-${randomUUID()}`,
        users: { create: { userId: users.agent.id } },
        teams: { create: { teamId: teamA.id } },
      },
    });
    await db.ticketRegion.create({ data: { ticketId: owned.id, regionId } });
    await db.ticketDepartment.create({
      data: { ticketId: owned.id, departmentId },
    });
    await db.ticket.update({
      where: { id: owned.id },
      data: { allRegions: false, allDepartments: false },
    });
    try {
      const blocked = await archive('regions', regionId).expect(409);
      expect(blocked.body).toMatchObject({
        message: "Archive the region's active teams first.",
      });
      await archive('teams', teamA.id).expect(201);
      await archive('teams', teamC.id).expect(201);
      for (const [catalog, id] of [
        ['regions', regionId],
        ['departments', departmentId],
        ['specialties', specialty.id],
      ] as const) {
        await archive(catalog, id).expect(201);
        const again = await archive(catalog, id).expect(201);
        expect(again.body).toMatchObject({
          id,
          archivedAt: expect.any(String) as unknown,
        });
      }
      expect(
        await db.userSpecialty.count({ where: { specialtyId: specialty.id } }),
      ).toBe(1);
      expect(
        await db.teamSpecialty.count({ where: { specialtyId: specialty.id } }),
      ).toBe(1);
      expect(
        await db.ticketRegion.count({
          where: { ticketId: owned.id, regionId },
        }),
      ).toBe(1);
      expect(
        await db.ticketDepartment.count({
          where: { ticketId: owned.id, departmentId },
        }),
      ).toBe(1);
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: users.employee.id } }))
          .regionId,
      ).toBe(regionId);
      const options = (await get('/ticket-options', 'employee').expect(200))
        .body;
      expect(options.regions.some((r) => r.id === regionId)).toBe(false);
      expect(options.departments.some((d) => d.id === departmentId)).toBe(
        false,
      );
      await post('/organization/teams', 'admin', {
        name: `new-${randomUUID()}`,
        scope: 'REGION',
        regionId,
      }).expect(409);
      await reactivate('teams', teamA.id).expect(409);
      const payload = {
        title: 'New',
        description: 'New ticket',
        categoryId,
        affectedRegionIds: [regionId],
        affectedDepartmentIds: [departmentId],
      };
      await post('/tickets', 'employee', payload).expect(404);
      expect(
        await db.ticket.findUniqueOrThrow({ where: { id: owned.id } }),
      ).toMatchObject({ status: 'NEW', assignedTeamId: null });
      await patch(`/tickets/${owned.id}/assignment`, 'manager', {
        teamId: teamB.id,
        agentId: users.otherAgent.id,
      }).expect(200);
      await patch(`/tickets/${owned.id}/status`, 'otherAgent', {
        status: 'IN_PROGRESS',
      }).expect(200);
      const retainedScope = {
        title: 'Retain scope',
        affectedRegionIds: [regionId],
        affectedDepartmentIds: [departmentId],
      };
      const rejected = await patch(
        `/tickets/${owned.id}`,
        'employee',
        retainedScope,
      ).expect(409);
      expect(rejected.body).toMatchObject({
        message: expect.stringContaining('conversation') as unknown,
      });
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id: owned.id } })).title,
      ).toBe(owned.title);
      await patch(`/tickets/${owned.id}`, 'manager', retainedScope).expect(200);
      const visible = (
        await get(`/tickets/${owned.id}`, 'employee').expect(200)
      ).body;
      expect(visible).toMatchObject({
        affectedRegionIds: [regionId],
        affectedDepartmentIds: [departmentId],
      });
      expect(visible.affectedRegions).toEqual([
        await db.region.findUniqueOrThrow({
          where: { id: regionId },
          select: { id: true, name: true },
        }),
      ]);
      expect(visible.affectedDepartments).toEqual([
        await db.department.findUniqueOrThrow({
          where: { id: departmentId },
          select: { id: true, name: true },
        }),
      ]);
      await reactivate('regions', regionId).expect(201);
      expect(
        (await db.team.findUniqueOrThrow({ where: { id: teamA.id } }))
          .archivedAt,
      ).not.toBeNull();
      await post('/tickets', 'employee', payload).expect(404); // Department still archived.
      await reactivate('departments', departmentId).expect(201);
      await reactivate('specialties', specialty.id).expect(201);
      await post('/tickets', 'employee', payload).expect(201);
      const restored = (await get('/ticket-options', 'employee')).body;
      expect(restored.regions.some((r) => r.id === regionId)).toBe(true);
      expect(restored.departments.some((d) => d.id === departmentId)).toBe(
        true,
      );
    } finally {
      await db.specialty.delete({ where: { id: specialty.id } });
    }
  });

  it('offboards only current actionable responsibility, preserves historical facts and does not restore responsibility', async () => {
    const original = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId: owned.id },
    });
    await db.ticketWorkCycle.update({
      where: { id: original.id },
      data: {
        outcome: 'RESOLVED',
        endedAt: new Date(),
        endingTeamId: teamA.id,
        endingAgentId: users.agent.id,
      },
    });
    const current = await db.ticketWorkCycle.create({
      data: {
        ticketId: owned.id,
        sequenceNumber: 2,
        type: 'REOPENED',
        startedAt: new Date(),
      },
    });
    const historical = await db.subtask.create({
      data: {
        ticketId: owned.id,
        createdInCycleId: original.id,
        title: 'Old unfinished',
        description: 'Work',
        assignedTeamId: teamA.id,
        assignedAgentId: users.agent.id,
      },
    });
    const actionable = await db.subtask.create({
      data: {
        ticketId: owned.id,
        createdInCycleId: current.id,
        title: 'Current',
        description: 'Work',
        assignedTeamId: teamA.id,
        assignedAgentId: users.agent.id,
      },
    });
    const completed = await db.subtask.create({
      data: {
        ticketId: owned.id,
        createdInCycleId: current.id,
        title: 'Completed',
        description: 'Work',
        status: 'COMPLETED',
        assignedTeamId: teamA.id,
        assignedAgentId: users.agent.id,
        completedById: users.agent.id,
        completedAt: new Date(),
      },
    });
    const terminal = await db.ticket.create({
      data: {
        title: 'Secret historical ticket',
        description: 'Private',
        requesterId: users.employee.id,
        categoryId,
        status: 'CLOSED',
        assignedTeamId: teamA.id,
        assignedAgentId: users.agent.id,
      },
    });
    const snapshot = await db.ticketWorkCycle.findUniqueOrThrow({
      where: { id: original.id },
    });
    const archived = await archive('teams', teamA.id).expect(201);
    expect(Object.keys(archived.body as object).sort()).toEqual([
      'archivedAt',
      'id',
      'name',
    ]);
    expect(
      await db.ticket.findUniqueOrThrow({ where: { id: owned.id } }),
    ).toMatchObject({
      status: 'NEW',
      assignedTeamId: null,
      assignedAgentId: null,
    });
    expect(
      (
        await db.notification.findMany({
          where: { ticketId: owned.id },
          orderBy: { id: 'asc' },
        })
      ).map((n) => [n.type, n.recipientUserId, n.subtaskId]),
    ).toEqual([
      ['PRIMARY_AGENT_UNASSIGNED', users.agent.id, null],
      ['SUBTASK_UNASSIGNED', users.agent.id, actionable.id],
    ]);
    expect(
      await db.subtask.findUniqueOrThrow({ where: { id: actionable.id } }),
    ).toMatchObject({ assignedTeamId: null, assignedAgentId: null });
    expect(
      await db.subtask.findUniqueOrThrow({ where: { id: historical.id } }),
    ).toEqual(historical);
    expect(
      await db.subtask.findUniqueOrThrow({ where: { id: completed.id } }),
    ).toEqual(completed);
    expect(
      await db.ticket.findUniqueOrThrow({ where: { id: terminal.id } }),
    ).toEqual(terminal);
    expect(
      await db.ticketWorkCycle.findUniqueOrThrow({
        where: { id: original.id },
      }),
    ).toEqual(snapshot);
    expect(await db.teamMember.count({ where: { teamId: teamA.id } })).toBe(3);
    expect(await db.teamManager.count({ where: { teamId: teamA.id } })).toBe(0);
    const choices = (
      await get(`/ticket-workspace/tickets/${owned.id}`, 'manager')
    ).body;
    expect(choices.teams.some((t) => t.id === teamA.id)).toBe(false);
    expect(choices.subtaskTeams.some((t) => t.id === teamA.id)).toBe(false);
    await patch(`/tickets/${owned.id}/assignment`, 'manager', {
      teamId: teamA.id,
      agentId: null,
    }).expect(409);
    await post(`/tickets/${owned.id}/subtasks`, 'manager', {
      title: 'No',
      description: 'Work',
      assignedTeamId: teamA.id,
    }).expect(409);
    await patch(`/tickets/subtasks/${actionable.id}`, 'manager', {
      assignedTeamId: teamA.id,
    }).expect(409);
    await patch(`/tickets/subtasks/${completed.id}`, 'manager', {
      status: 'TODO',
      reopenReason: 'Needed again',
    }).expect(409);
    await get(
      `/ticket-workspace/tickets/${owned.id}/people?purpose=subtask&teamId=${teamA.id}&search=agent`,
      'manager',
    ).expect(403);
    await get(
      `/organization/teams/${teamA.id}/people?purpose=manager&search=manager`,
      'admin',
    ).expect(409);
    await post(
      `/organization/teams/${teamA.id}/managers/${users.manager.id}`,
      'admin',
      {},
    ).expect(409);
    await post(
      `/organization/teams/${teamA.id}/members/${users.otherAgent.id}`,
      'admin',
      {},
    ).expect(409);
    await get(`/tickets/${owned.id}`, 'admin').expect(200);
    await reactivate('teams', teamA.id).expect(201);
    expect(await db.teamManager.count({ where: { teamId: teamA.id } })).toBe(0);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: owned.id } }))
        .assignedTeamId,
    ).toBeNull();
    expect(
      (await db.subtask.findUniqueOrThrow({ where: { id: actionable.id } }))
        .assignedTeamId,
    ).toBeNull();
  });

  it('reopens a ticket of an archived team without a team, and offers a team again once it is back', async () => {
    const cycle = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId: owned.id },
    });
    await db.ticketWorkCycle.update({
      where: { id: cycle.id },
      data: {
        outcome: 'RESOLVED',
        endedAt: new Date(),
        endingTeamId: teamA.id,
      },
    });
    await db.ticket.update({
      where: { id: owned.id },
      data: { status: 'RESOLVED', resolvedAt: new Date() },
    });
    await archive('teams', teamA.id).expect(201);
    await post(`/tickets/${owned.id}/reopen`, 'employee', {
      reason: 'Please try again',
    }).expect(201);
    expect(
      await db.ticket.findUniqueOrThrow({ where: { id: owned.id } }),
    ).toMatchObject({
      status: 'NEW',
      assignedTeamId: null,
      assignedAgentId: null,
    });
    expect(
      (await db.ticketWorkCycle.findUniqueOrThrow({ where: { id: cycle.id } }))
        .endingTeamId,
    ).toBe(teamA.id);
    await archive('teams', teamB.id).expect(201);
    const archived = (await get('/organization/teams', 'admin')).body.find(
      (t) => t.id === teamB.id,
    );
    expect(archived?.archivedAt).not.toBeNull();
    expect(
      (
        await get(`/ticket-workspace/tickets/${owned.id}`, 'manager')
      ).body.teams.some((t) => t.id === teamB.id),
    ).toBe(false);
    expect((await get('/ticket-workspace', 'otherLead')).body).toEqual({
      teams: [],
    });
    await patch(`/tickets/${owned.id}/assignment`, 'manager', {
      teamId: teamB.id,
    }).expect(409);
    await reactivate('teams', teamB.id).expect(201);
    expect(
      (
        await get(`/ticket-workspace/tickets/${owned.id}`, 'manager')
      ).body.teams.some((t) => t.id === teamB.id),
    ).toBe(true);
    expect((await get('/ticket-workspace', 'otherLead')).body).toEqual({
      teams: [{ id: teamB.id, name: teamB.name }],
    });
    await patch(`/tickets/${owned.id}/assignment`, 'manager', {
      teamId: teamB.id,
      agentId: users.otherAgent.id,
    }).expect(200);
  });

  it('guards every maintenance endpoint and rejects inactive actors and stale sessions', async () => {
    for (const catalog of ['regions', 'departments', 'specialties', 'teams']) {
      for (const role of ['employee', 'agent', 'manager']) {
        await patch(`/organization/${catalog}/${regionId}`, role, {
          name: 'Forbidden',
        }).expect(403);
        await archive(catalog, regionId, role).expect(403);
        await post(
          `/organization/${catalog}/${regionId}/reactivate`,
          role,
          {},
        ).expect(403);
      }
      await request(app.getHttpServer())
        .post(`/organization/${catalog}/${regionId}/archive`)
        .expect(401);
      await archive(catalog, 2147483647).expect(404);
      await reactivate(catalog, 2147483647).expect(404);
    }
    await db.user.update({
      where: { id: users.admin.id },
      data: { status: 'INACTIVE' },
    });
    await archive('teams', teamA.id).expect(401);
    await db.user.update({
      where: { id: users.admin.id },
      data: { status: 'ACTIVE', sessionVersion: { increment: 1 } },
    });
    await archive('teams', teamA.id).expect(401);
  });

  it('rolls back archive and all offboarding on a failure', async () => {
    const service = app.get(OrganizationService);
    const spy = jest.spyOn(
      service as unknown as {
        offboardTeam: (...args: unknown[]) => Promise<void>;
      },
      'offboardTeam',
    );
    spy.mockImplementationOnce(async (tx: unknown) => {
      const transaction =
        tx as import('../generated/prisma/client').Prisma.TransactionClient;
      await transaction.ticket.update({
        where: { id: owned.id },
        data: { assignedTeamId: null, assignedAgentId: null },
      });
      throw new Error('Injected offboarding failure');
    });
    try {
      await archive('teams', teamA.id).expect(500);
    } finally {
      spy.mockRestore();
    }
    expect(
      (await db.team.findUniqueOrThrow({ where: { id: teamA.id } })).archivedAt,
    ).toBeNull();
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: owned.id } }))
        .assignedTeamId,
    ).toBe(teamA.id);
    expect(await db.teamManager.count({ where: { teamId: teamA.id } })).toBe(1);
  });

  it('serializes Team archival against new primary responsibility without partial offboarding', async () => {
    const results = await Promise.all([
      archive('teams', teamB.id),
      patch(`/tickets/${owned.id}/assignment`, 'manager', {
        teamId: teamB.id,
        agentId: users.otherAgent.id,
        reason: 'The other team knows this system',
      }),
    ]);
    expect([201, 409]).toContain(results[0].status);
    expect([200, 409]).toContain(results[1].status);
    expect(results.some((r) => r.status < 300)).toBe(true);
    const team = await db.team.findUniqueOrThrow({ where: { id: teamB.id } });
    if (team.archivedAt) {
      expect(
        await db.ticket.count({
          where: {
            assignedTeamId: teamB.id,
            status: {
              in: [
                'NEW',
                'ASSIGNED',
                'IN_PROGRESS',
                'WAITING_FOR_EMPLOYEE',
                'BLOCKED',
              ],
            },
          },
        }),
      ).toBe(0);
      expect(
        (await db.subtask.findUniqueOrThrow({ where: { id: subtask.id } }))
          .assignedTeamId,
      ).toBeNull();
      const choices = (
        await get(`/ticket-workspace/tickets/${owned.id}`, 'manager')
      ).body;
      expect(choices.teams.some((t) => t.id === teamB.id)).toBe(false);
      await reactivate('teams', teamB.id).expect(201);
      expect(
        (
          await get(`/ticket-workspace/tickets/${owned.id}`, 'manager')
        ).body.teams.some((t) => t.id === teamB.id),
      ).toBe(true);
    }
  });

  it('leaves finished tickets alone and returns every open one to NEW without a team', async () => {
    const records: Ticket[] = [];
    for (const status of [
      'NEW',
      'ASSIGNED',
      'IN_PROGRESS',
      'WAITING_FOR_EMPLOYEE',
      'BLOCKED',
      'RESOLVED',
      'CLOSED',
      'CANCELLED',
    ] as const) {
      records.push(
        await db.ticket.create({
          data: {
            title: status,
            description: 'Private',
            categoryId,
            requesterId: users.employee.id,
            status,
            assignedTeamId: teamA.id,
            assignedAgentId: users.agent.id,
          },
        }),
      );
    }
    await archive('teams', teamA.id, 'superAdmin').expect(201);
    for (const before of records) {
      const after = await db.ticket.findUniqueOrThrow({
        where: { id: before.id },
      });
      if (['RESOLVED', 'CLOSED', 'CANCELLED'].includes(before.status))
        expect(after).toEqual(before);
      else
        expect(after).toMatchObject({
          status: 'NEW',
          waitingSince: null,
          assignedTeamId: null,
          assignedAgentId: null,
        });
    }
  });

  it('serializes Region archival against regional Team creation', async () => {
    await archive('teams', teamA.id).expect(201);
    await archive('teams', teamC.id).expect(201);
    const name = `racing-${randomUUID()}`;
    try {
      const results = await Promise.all([
        archive('regions', regionId),
        post('/organization/teams', 'superAdmin', {
          name,
          scope: 'REGION',
          regionId,
        }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      const region = await db.region.findUniqueOrThrow({
        where: { id: regionId },
      });
      if (region.archivedAt)
        expect(
          await db.team.count({ where: { regionId, archivedAt: null } }),
        ).toBe(0);
    } finally {
      await db.team.deleteMany({ where: { name } });
    }
  });
  describe('responsibility removal cleanup', () => {
    const actor = (user: User) => ({
      id: user.id,
      role: user.role,
      sessionVersion: user.sessionVersion,
    });
    const managers = (
      method: 'post' | 'delete',
      who = 'manager',
      by = 'admin',
      id = teamA.id,
    ) =>
      request(app.getHttpServer())
        [method](`/organization/teams/${id}/managers/${users[who].id}`)
        .set('Authorization', `Bearer ${token(by)}`);

    it('adds several managers, each once, and refuses anyone else', async () => {
      await managers('post', 'otherManager').expect(201);
      expect(
        (await managers('post', 'otherManager').expect(409)).body,
      ).toMatchObject({ message: 'This manager already manages this team' });
      for (const who of ['agent', 'employee', 'admin'])
        await managers('post', who).expect(400);
      await db.user.update({
        where: { id: users.thirdManager.id },
        data: { status: 'INACTIVE' },
      });
      await managers('post', 'thirdManager').expect(400);
      const team = (
        (await get('/organization/teams', 'admin').expect(200))
          .body as unknown as {
          id: number;
          managers: { manager: { id: number } }[];
        }[]
      ).find(({ id }) => id === teamA.id)!;
      expect(team.managers.map(({ manager }) => manager.id)).toEqual([
        users.manager.id,
        users.otherManager.id,
      ]);
      expect(team).not.toHaveProperty('teamLead');
      expect(team).not.toHaveProperty('teamLeadId');
      const audit = await db.auditEvent.findFirstOrThrow({
        where: { action: 'team.manager_assigned', actorId: users.admin.id },
        orderBy: { id: 'desc' },
      });
      expect(audit.details).toEqual({
        manager: users.otherManager.displayName,
        managerId: users.otherManager.id,
      });
      for (const path of ['manager', 'lead'])
        await post(
          `/organization/teams/${teamA.id}/${path}/${users.manager.id}`,
          'admin',
          {},
        ).expect(404);
    });

    it('takes the open work of a removed manager back to the team', async () => {
      await db.ticket.update({
        where: { id: owned.id },
        data: { assignedAgentId: users.manager.id },
      });
      await managers('delete').expect(200);
      expect(
        await db.ticket.findUniqueOrThrow({ where: { id: owned.id } }),
      ).toMatchObject({
        status: 'NEW',
        assignedTeamId: teamA.id,
        assignedAgentId: null,
      });
      expect(
        await db.notification.findMany({
          where: { ticketId: owned.id },
          select: { type: true, recipientUserId: true },
        }),
      ).toEqual([
        {
          type: 'PRIMARY_AGENT_UNASSIGNED',
          recipientUserId: users.manager.id,
        },
      ]);
    });

    it('says how many managers still have to activate their account', async () => {
      const pending = async () =>
        (
          (
            await get(
              `/organization/teams/${teamA.id}/people?purpose=manager`,
              'admin',
            ).expect(200)
          ).body as { pendingActivation: number }
        ).pendingActivation;
      const before = await pending();
      await db.user.update({
        where: { id: users.otherManager.id },
        data: { activatedAt: null },
      });
      expect(await pending()).toBe(before + 1);
    });

    it("removes one manager, keeps the others and the members, and answers 409 for someone who isn't one", async () => {
      const members = await db.teamMember.findMany({
        where: { teamId: teamA.id },
      });
      await managers('post', 'otherManager').expect(201);
      await managers('delete').expect(200, { message: 'Team manager removed' });
      expect(
        (await db.teamManager.findMany({ where: { teamId: teamA.id } })).map(
          ({ managerId }) => managerId,
        ),
      ).toEqual([users.otherManager.id]);
      expect(
        await db.teamMember.findMany({ where: { teamId: teamA.id } }),
      ).toEqual(members);
      const missing = await managers('delete').expect(409);
      expect(missing.body).toMatchObject({
        message: "This person doesn't manage this team",
      });
      await managers('delete', 'manager', 'admin', 2147483647).expect(404);
    });

    it('retains administration guards', async () => {
      for (const who of ['employee', 'agent', 'manager']) {
        await managers('delete', 'manager', who).expect(403);
        await managers('post', 'otherManager', who).expect(403);
      }
      await managers('delete', 'manager', 'superAdmin').expect(200);
    });

    it.each([
      ['inactive', { status: 'INACTIVE' }],
      ['stale session', { sessionVersion: { increment: 1 } }],
      ['changed role', { role: 'EMPLOYEE' }],
    ] as const)(
      'transaction rejects an already-authorized but now %s actor',
      async (_label, data) => {
        const service = app.get(OrganizationService);
        const stale = actor(users.admin);
        await db.user.update({ where: { id: stale.id }, data });
        await expect(
          service.removeManager(teamA.id, users.manager.id, stale),
        ).rejects.toMatchObject({ status: 401 });
        expect(
          await db.teamManager.count({ where: { teamId: teamA.id } }),
        ).toBe(1);
      },
    );

    it('a stale manager removal answers 409 and cannot touch a committed replacement', async () => {
      let signal!: () => void;
      let resume!: () => void;
      const reached = new Promise<void>((resolve) => {
        signal = resolve;
      });
      const released = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const pausedDb = new Proxy(db, {
        get(target, key) {
          if (key === '$transaction')
            return (
              action: (tx: Prisma.TransactionClient) => Promise<unknown>,
              options: { isolationLevel: Prisma.TransactionIsolationLevel },
            ) =>
              target.$transaction(async (tx) => {
                const wrapped = new Proxy(tx, {
                  get(transaction, property) {
                    if (property === '$queryRaw')
                      return async (
                        sql: TemplateStringsArray,
                        ...values: unknown[]
                      ) => {
                        if (sql.join('').includes('FROM "Team"')) {
                          signal();
                          await released;
                        }
                        return transaction.$queryRaw(sql, ...values);
                      };
                    return Reflect.get(transaction, property) as unknown;
                  },
                });
                return action(wrapped);
              }, options);
          return Reflect.get(target, key) as unknown;
        },
      });
      const service = new OrganizationService(pausedDb);
      const pending = service
        .removeManager(teamA.id, users.manager.id, actor(users.admin))
        .then(
          () => null,
          (error: unknown) => error,
        );
      try {
        await reached;
        const live = app.get(OrganizationService);
        await live.removeManager(
          teamA.id,
          users.manager.id,
          actor(users.superAdmin),
        );
        await live.assignManager(
          teamA.id,
          users.otherManager.id,
          actor(users.superAdmin),
        );
      } finally {
        resume();
      }
      expect(await pending).toMatchObject({
        status: 409,
        message: 'Data changed concurrently; reload before retrying',
      });
      expect(
        (
          await db.teamManager.findMany({
            where: { teamId: teamA.id },
            orderBy: { assignedAt: 'asc' },
          })
        ).map(({ managerId }) => managerId),
      ).toEqual([users.otherManager.id]);
    });

    it.each(['P2034', '40001', '40P01'])(
      'maps database conflict %s to 409 without retries',
      async (code) => {
        const conflict = new Prisma.PrismaClientKnownRequestError('conflict', {
          clientVersion: 'test',
          code: code === 'P2034' ? code : 'P2010',
          meta: { driverAdapterError: { cause: { originalCode: code } } },
        });
        const transaction = jest
          .spyOn(db, '$transaction')
          .mockRejectedValue(conflict);
        try {
          const service = app.get(OrganizationService);
          await expect(
            service.removeManager(
              teamA.id,
              users.manager.id,
              actor(users.admin),
            ),
          ).rejects.toMatchObject({ status: 409 });
          expect(transaction).toHaveBeenCalledTimes(1);
        } finally {
          transaction.mockRestore();
        }
      },
    );
  });
});
