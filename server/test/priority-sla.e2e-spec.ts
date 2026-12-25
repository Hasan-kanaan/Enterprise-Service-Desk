import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { removeFixtures } from './fixture-cleanup';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

type Sla = {
  firstResponse: { dueAt: string; respondedAt: string | null; state: string };
  resolution: { dueAt: string; state: string };
  current: { target: string; dueAt: string | null; state: string | null };
};
type Detail = {
  priority: string;
  updatedAt: string;
  sla: Sla;
  priorityChanges?: { fromPriority: string; toPriority: string }[];
};

describe('Priority and response targets (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let categoryId: number, regionId: number, teamId: number;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  const createTicket = async (body: object = {}) =>
    (
      await server()
        .post('/tickets')
        .set('Authorization', auth('employee'))
        .send({
          clientRequestId: randomUUID(),
          title: 'Printer is jammed',
          description: 'The printer on floor two keeps jamming.',
          categoryId,
          allRegions: false,
          allDepartments: true,
          affectedRegionIds: [regionId],
          affectedDepartmentIds: [],
          ...body,
        })
    ).body as { id: number };
  const getTicket = async (id: number, name = 'manager') =>
    (
      await server()
        .get(`/tickets/${id}`)
        .set('Authorization', auth(name))
        .expect(200)
    ).body as Detail;
  const setPriority = async (id: number, priority: string, name: string) =>
    server()
      .patch(`/tickets/${id}`)
      .set('Authorization', auth(name))
      .send({ priority, expectedUpdatedAt: (await getTicket(id)).updatedAt });
  const own = (id: number) =>
    db.ticket.update({
      where: { id },
      data: {
        assignedTeamId: teamId,
        assignedAgentId: users.agent.id,
        status: 'ASSIGNED',
      },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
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
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [teamId],
      categories: [categoryId],
      regions: [regionId],
    });
  });

  beforeEach(async () => {
    const prefix = randomUUID().slice(0, 8);
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Printers ${prefix}` } })
    ).id;
    users = {};
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      manager: UserRole.MANAGER,
      secondManager: UserRole.MANAGER,
      otherManager: UserRole.MANAGER,
      lead: UserRole.AGENT,
      agent: UserRole.AGENT,
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `${name}-${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused-test-hash',
          activatedAt: new Date(),
          role,
          regionId,
        },
      });
    }
    teamId = (
      await db.team.create({
        data: {
          name: `Desk ${prefix}`,
          scope: 'GLOBAL',
          members: {
            create: [{ userId: users.lead.id }, { userId: users.agent.id }],
          },
          managers: {
            create: [
              { managerId: users.manager.id },
              { managerId: users.secondManager.id },
            ],
          },
        },
      })
    ).id;
  });

  it('starts at the default priority with due times, and rejects requester priority', async () => {
    await server()
      .post('/tickets')
      .set('Authorization', auth('employee'))
      .send({
        clientRequestId: randomUUID(),
        title: 'Urgent',
        description: 'Please make it critical.',
        categoryId,
        allRegions: true,
        allDepartments: true,
        affectedRegionIds: [],
        affectedDepartmentIds: [],
        priority: 'CRITICAL',
      })
      .expect(400);
    const { id } = await createTicket();
    const row = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect(row.priority).toBe('MEDIUM');
    expect(row.firstResponseDueAt!.getTime()).toBeGreaterThan(
      row.createdAt.getTime(),
    );
    expect(row.resolutionDueAt!.getTime()).toBeGreaterThan(
      row.firstResponseDueAt!.getTime(),
    );
    const mine = await getTicket(id, 'employee');
    expect(Object.keys(mine.sla)).toEqual(['current']);
    expect(mine.sla.current).toMatchObject({
      target: 'FIRST_RESPONSE',
      dueAt: row.firstResponseDueAt!.toISOString(),
    });
    expect(mine.priorityChanges).toBeUndefined();
  });

  it("lets only the team's managers change priority, recomputing and logging", async () => {
    const { id } = await createTicket();
    await own(id);
    const before = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect((await setPriority(id, 'HIGH', 'employee')).status).toBe(403);
    for (const who of ['agent', 'lead', 'otherManager'])
      expect((await setPriority(id, 'HIGH', who)).status).toBe(403);
    expect((await setPriority(id, 'CRITICAL', 'manager')).status).toBe(200);
    const after = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect(after.priority).toBe('CRITICAL');
    // Recomputed from the original start, not from now.
    expect(after.firstResponseDueAt!.getTime()).toBeLessThan(
      before.firstResponseDueAt!.getTime(),
    );
    expect((await setPriority(id, 'LOW', 'secondManager')).status).toBe(200);
    const detail = await getTicket(id);
    expect(detail.priorityChanges).toEqual([
      expect.objectContaining({ fromPriority: 'CRITICAL', toPriority: 'LOW' }),
      expect.objectContaining({
        fromPriority: 'MEDIUM',
        toPriority: 'CRITICAL',
      }),
    ]);
    await expect(
      db.$executeRaw`UPDATE "TicketPriorityChange" SET "toPriority" = 'HIGH' WHERE "ticketId" = ${id}`,
    ).rejects.toThrow();
  });

  it.each([
    ['no team', { assignedTeamId: null, assignedAgentId: null, status: 'NEW' }],
    ['a team without a manager', {}],
  ] as const)(
    'lets any manager set the priority of a ticket with %s, and nobody else',
    async (name, data) => {
      const { id } = await createTicket();
      await own(id);
      await db.ticket.update({ where: { id }, data });
      if (name === 'a team without a manager')
        await db.teamManager.deleteMany({ where: { teamId } });
      for (const who of ['employee', 'agent'])
        expect((await setPriority(id, 'HIGH', who)).status).toBe(403);
      expect((await setPriority(id, 'HIGH', 'otherManager')).status).toBe(200);
    },
  );

  it('records the first support reply and pauses resolution while waiting', async () => {
    const { id } = await createTicket();
    await own(id);
    const cycle = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId: id, endedAt: null },
    });
    const post = (name: string) =>
      server()
        .post(`/tickets/${id}/messages`)
        .set('Authorization', auth(name))
        .send({
          content: 'Hello',
          expectedCycleId: cycle.id,
          clientRequestId: randomUUID(),
        });
    await post('employee').expect(201);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id } })).firstRespondedAt,
    ).toBeNull();
    await post('manager').expect(201);
    const replied = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect(replied.firstRespondedAt).not.toBeNull();
    // Critical counts around the clock, so the pause does not depend on when this runs.
    expect((await setPriority(id, 'CRITICAL', 'manager')).status).toBe(200);
    const critical = await db.ticket.findUniqueOrThrow({ where: { id } });
    await db.ticket.update({
      where: { id },
      data: {
        status: 'WAITING_FOR_EMPLOYEE',
        waitingSince: new Date(Date.now() - 3 * 3600_000),
      },
    });
    expect((await getTicket(id)).sla.resolution.state).toBe('PAUSED');
    await post('employee').expect(201);
    const resumed = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect(resumed.status).not.toBe('WAITING_FOR_EMPLOYEE');
    expect(resumed.slaPausedMinutes).toBeGreaterThanOrEqual(179);
    expect(
      resumed.resolutionDueAt!.getTime() - critical.resolutionDueAt!.getTime(),
    ).toBe(resumed.slaPausedMinutes * 60_000);
    // The first reply time is kept.
    expect(resumed.firstRespondedAt).toEqual(replied.firstRespondedAt);
  });

  it('filters queues by priority, overdue and due soon', async () => {
    const late = await createTicket({ title: 'Late one' });
    const soon = await createTicket({ title: 'Soon one' });
    const fine = await createTicket({ title: 'Fine one' });
    for (const t of [late, soon, fine]) await own(t.id);
    const hour = 3600_000;
    await db.ticket.update({
      where: { id: late.id },
      data: {
        priority: 'HIGH',
        firstResponseDueAt: new Date(Date.now() - hour),
        firstResponseWarnAt: new Date(Date.now() - 2 * hour),
      },
    });
    await db.ticket.update({
      where: { id: soon.id },
      data: {
        firstResponseDueAt: new Date(Date.now() + hour),
        firstResponseWarnAt: new Date(Date.now() - hour),
      },
    });
    const ids = async (query: string) =>
      (
        (
          await server()
            .get(`/tickets?queue=team&${query}`)
            .set('Authorization', auth('manager'))
            .expect(200)
        ).body as { items: { id: number; sla: { state: string } }[] }
      ).items.map((t) => t.id);
    expect(await ids('priorities=HIGH')).toEqual([late.id]);
    expect((await ids('priorities=MEDIUM,LOW')).sort()).toEqual(
      [soon.id, fine.id].sort(),
    );
    expect(await ids('sla=overdue')).toEqual([late.id]);
    expect(await ids('sla=due_soon')).toEqual([soon.id]);
    await server()
      .get('/tickets?priorities=URGENT')
      .set('Authorization', auth('manager'))
      .expect(400);
  });
});
