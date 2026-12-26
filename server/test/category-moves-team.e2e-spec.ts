import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import request from './http-test';
import { AppModule } from '../src/app.module';
import { jwtConstants } from '../src/auth/auth.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  TicketRoutingConfiguration,
  User,
  UserRole,
} from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { removeFixtures } from './fixture-cleanup';

describe('Changing the category moves the ticket (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const categories: Record<string, number> = {};
  const teams: Record<string, number> = {};
  const specialties: number[] = [];
  const regions: Record<string, number> = {};
  const prefix = randomUUID().slice(0, 8);
  let saved: TicketRoutingConfiguration | null = null;
  let departmentId = 0;

  const auth = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessions[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const seed = async (name: string, role: UserRole) => {
    sessions[name] = randomUUID();
    users[name] = await db.user.create({
      data: {
        sessions: { create: { id: sessions[name] } },
        displayName: `moves-${name}-${prefix}`,
        email: `moves-${name}-${prefix}@test.invalid`,
        password: 'unused',
        role,
        status: 'ACTIVE',
        activatedAt: new Date(),
      },
    });
  };
  const category = async (name: string) => {
    categories[name] = (
      await db.ticketCategory.create({
        data: { name: `moves-${name}-${prefix}` },
      })
    ).id;
  };
  const team = async (
    name: string,
    handles: string[],
    region?: string,
    manager?: string,
  ) => {
    const { id } = await db.specialty.create({
      data: {
        name: `moves-${name}-${prefix}`,
        categories: {
          create: handles.map((item) => ({ categoryId: categories[item] })),
        },
      },
    });
    specialties.push(id);
    teams[name] = (
      await db.team.create({
        data: {
          name: `moves-${name}-${prefix}`,
          scope: region ? 'REGION' : 'GLOBAL',
          regionId: region ? regions[region] : null,
          specialties: { create: { specialtyId: id } },
          ...(manager
            ? { managers: { create: { managerId: users[manager].id } } }
            : {}),
        },
      })
    ).id;
  };
  const routing = (enabled: boolean) =>
    db.ticketRoutingConfiguration.upsert({
      where: { id: 1 },
      create: { id: 1, enabled },
      update: { enabled },
    });
  const raise = async (name = 'hardware', region = 'north') => {
    const { body } = (await request(app.getHttpServer())
      .post('/tickets')
      .set('Authorization', auth('employee'))
      .send({
        clientRequestId: randomUUID(),
        title: 'My payslip is wrong',
        description: 'The amount on my payslip is wrong this month.',
        categoryId: categories[name],
        affectedRegionIds: [regions[region]],
        affectedDepartmentIds: [departmentId],
      })
      .expect(201)) as { body: { id: number } };
    return body.id;
  };
  const edit = (id: number, who: string, body: object, status = 200) =>
    request(app.getHttpServer())
      .patch(`/tickets/${id}`)
      .set('Authorization', auth(who))
      .send(body)
      .expect(status);
  const change = async (id: number, who: string, to: string) => {
    const { updatedAt } = await db.ticket.findUniqueOrThrow({ where: { id } });
    await edit(id, who, {
      categoryId: categories[to],
      expectedUpdatedAt: updatedAt.toISOString(),
    });
    return db.ticket.findUniqueOrThrow({ where: { id } });
  };
  const events = (ticketId: number) =>
    db.ticketEvent.findMany({ where: { ticketId }, orderBy: { id: 'asc' } });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ bodyParser: false });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    saved = await db.ticketRoutingConfiguration.findUnique({
      where: { id: 1 },
    });
    await seed('employee', 'EMPLOYEE');
    await seed('agent', 'AGENT');
    await seed('helper', 'AGENT');
    await seed('payrollManager', 'MANAGER');
    for (const name of ['north', 'south'])
      regions[name] = (
        await db.region.create({ data: { name: `moves-${name}-${prefix}` } })
      ).id;
    departmentId = (
      await db.department.create({ data: { name: `moves-${prefix}` } })
    ).id;
    for (const name of ['hardware', 'laptops', 'payroll', 'nobody'])
      await category(name);
    await team('hardware', ['hardware', 'laptops']);
    await team('payroll', ['payroll'], undefined, 'payrollManager');
    await team('payrollSouth', ['payroll'], 'south');
    await db.teamMember.createMany({
      data: ['agent', 'helper'].map((name) => ({
        teamId: teams.hardware,
        userId: users[name].id,
      })),
    });
  });
  beforeEach(() => routing(true));
  afterAll(async () => {
    try {
      if (db) {
        const values = {
          enabled: saved?.enabled ?? false,
          strategy: saved?.strategy ?? 'EQUAL_ROUND_ROBIN',
          lastAssignedTeamId: saved?.lastAssignedTeamId ?? null,
        };
        await db.ticketRoutingConfiguration.upsert({
          where: { id: 1 },
          create: { id: 1, ...values },
          update: values,
        });
        await removeFixtures(db, {
          users: Object.values(users).map(({ id }) => id),
          teams: Object.values(teams),
          categories: Object.values(categories),
          regions: Object.values(regions),
        });
        await db.specialty.deleteMany({ where: { id: { in: specialties } } });
        await db.department.deleteMany({ where: { id: departmentId } });
      }
    } finally {
      await app?.close();
    }
  });

  it('moves it to the matching team, tells its manager and says why', async () => {
    const id = await raise();
    const moved = await change(id, 'agent', 'payroll');
    expect(moved).toMatchObject({
      assignedTeamId: teams.payroll,
      assignedAgentId: null,
      status: 'NEW',
    });
    expect((await events(id)).at(-1)).toMatchObject({
      fromTeamId: teams.hardware,
      toTeamId: teams.payroll,
      changedById: users.agent.id,
      reason: `Category changed from moves-hardware-${prefix} to moves-payroll-${prefix}`,
    });
    expect(
      await db.notification.count({
        where: {
          ticketId: id,
          type: 'TICKET_REACHED_TEAM',
          recipientUserId: users.payrollManager.id,
        },
      }),
    ).toBe(1);
  });

  it('moves it when the requester changes the category', async () => {
    const id = await raise();
    expect((await change(id, 'employee', 'payroll')).assignedTeamId).toBe(
      teams.payroll,
    );
  });

  it('prefers a team in the affected region', async () => {
    const id = await raise('hardware', 'south');
    expect((await change(id, 'agent', 'payroll')).assignedTeamId).toBe(
      teams.payrollSouth,
    );
  });

  it('takes the agent off, tells them and keeps the waiting time', async () => {
    const id = await raise();
    await db.ticket.update({
      where: { id },
      data: {
        assignedAgentId: users.helper.id,
        status: 'WAITING_FOR_EMPLOYEE',
        waitingSince: new Date(Date.now() - 3 * 86_400_000),
      },
    });
    expect(await change(id, 'agent', 'payroll')).toMatchObject({
      assignedTeamId: teams.payroll,
      assignedAgentId: null,
      status: 'NEW',
      waitingSince: null,
    });
    expect(
      await db.notification.count({
        where: {
          ticketId: id,
          type: 'PRIMARY_AGENT_UNASSIGNED',
          recipientUserId: users.helper.id,
        },
      }),
    ).toBe(1);
  });

  it('stays, with its agent, when the team handles the new category too', async () => {
    const id = await raise();
    await db.ticket.update({
      where: { id },
      data: { assignedAgentId: users.helper.id, status: 'IN_PROGRESS' },
    });
    expect(await change(id, 'agent', 'laptops')).toMatchObject({
      categoryId: categories.laptops,
      assignedTeamId: teams.hardware,
      assignedAgentId: users.helper.id,
      status: 'IN_PROGRESS',
    });
  });

  it('stays when no team handles the new category', async () => {
    const id = await raise();
    expect(await change(id, 'agent', 'nobody')).toMatchObject({
      categoryId: categories.nobody,
      assignedTeamId: teams.hardware,
    });
  });

  it('gives an unassigned ticket its first team', async () => {
    const id = await raise('nobody');
    expect((await events(id))[0].toTeamId).toBeNull();
    expect((await change(id, 'agent', 'payroll')).assignedTeamId).toBe(
      teams.payroll,
    );
  });

  it('stays when automatic routing is off, or only other details change', async () => {
    const id = await raise();
    const { updatedAt } = await db.ticket.findUniqueOrThrow({ where: { id } });
    await edit(id, 'agent', {
      title: 'Another title',
      expectedUpdatedAt: updatedAt.toISOString(),
    });
    expect(await events(id)).toHaveLength(1);
    await routing(false);
    expect((await change(id, 'agent', 'payroll')).assignedTeamId).toBe(
      teams.hardware,
    );
  });

  it('moves many tickets at once while new ones arrive', async () => {
    const ids: number[] = [];
    for (let index = 0; index < 4; index++) ids.push(await raise());
    const [moved] = await Promise.all([
      Promise.all(ids.map((id) => change(id, 'agent', 'payroll'))),
      raise(),
      raise(),
    ]);
    expect(moved.map((ticket) => ticket.assignedTeamId)).toEqual(
      ids.map(() => teams.payroll),
    );
  });
});
