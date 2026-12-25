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
import { AutoCloseService } from '../src/tickets/auto-close.service';
import { waitingAutoCloseAfterMs } from '../src/tickets/auto-close.config';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

describe('Closing tickets with no requester reply (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let ticketId: number, teamId: number, categoryId: number;
  let teamName: string;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const server = () => request(app.getHttpServer());
  const get = <P extends string>(path: P, who: string) =>
    server()
      .get(path)
      .set('Authorization', `Bearer ${token(who)}`);
  const rate = (who: string, body: object, id = ticketId) =>
    server()
      .put(`/tickets/${id}/rating`)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const reopen = () =>
    server()
      .post(`/tickets/${ticketId}/reopen`)
      .set('Authorization', `Bearer ${token('employee')}`)
      .send({ reason: 'Still broken' })
      .expect(201);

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
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      stranger: 'EMPLOYEE',
      manager: 'MANAGER',
      otherManager: 'MANAGER',
      agent: 'AGENT',
      lead: 'AGENT',
      collaborator: 'AGENT',
      outsider: 'AGENT',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${prefix}`.slice(0, 50),
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
    teamName = `rated-${prefix}`;
    teamId = (
      await db.team.create({
        data: {
          name: teamName,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager.id } },
        },
      })
    ).id;
    await db.teamMember.createMany({
      data: ['agent', 'lead', 'collaborator'].map((name) => ({
        teamId,
        userId: users[name].id,
      })),
    });
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
    ticketId = (
      await db.ticket.create({
        data: {
          title: 'Printer offline',
          description: 'Nothing prints',
          requesterId: users.employee.id,
          categoryId,
          status: 'IN_PROGRESS',
          assignedTeamId: teamId,
          assignedAgentId: users.agent.id,
          allRegions: true,
          allDepartments: true,
          workCycles: {
            create: {
              sequenceNumber: 1,
              type: 'ORIGINAL',
              startedAt: new Date(),
            },
          },
        },
        include: { workCycles: true },
      })
    ).id;
    const cycle = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId },
    });
    await db.subtask.create({
      data: {
        ticketId,
        createdInCycleId: cycle.id,
        title: 'Check cables',
        description: '',
        assignedTeamId: teamId,
        assignedAgentId: users.collaborator.id,
      },
    });
  });
  afterEach(async () => {
    const ids = Object.values(users).map((u) => u.id);
    await db.notification.deleteMany({
      where: { recipientUserId: { in: ids } },
    });
    await db.subtask.deleteMany({ where: { ticketId } });
    await db.ticket.delete({ where: { id: ticketId } });
    await db.team.delete({ where: { id: teamId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.ticketCategory.delete({ where: { id: categoryId } });
  });

  const DAY = 24 * 60 * 60 * 1000;
  const wait = async (sinceMsAgo: number) => {
    await db.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'WAITING_FOR_EMPLOYEE',
        waitingSince: new Date(Date.now() - sinceMsAgo),
      },
    });
    await db.ticket.update({
      where: { id: ticketId },
      data: { closingWarnedAt: new Date(Date.now() - DAY) },
    });
  };
  const sweep = () => app.get(AutoCloseService).runWaitingSweep(new Date());
  const closures = () =>
    db.notification.count({
      where: {
        ticketId,
        type: 'CLOSED_NO_RESPONSE',
        recipientUserId: users.employee.id,
      },
    });

  it('defaults to seven days', () => {
    expect(waitingAutoCloseAfterMs()).toBe(7 * DAY);
  });

  it('leaves tickets that have waited less than the limit', async () => {
    await wait(waitingAutoCloseAfterMs() - DAY);
    await sweep();
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });
    expect(ticket.status).toBe('WAITING_FOR_EMPLOYEE');
    expect(await closures()).toBe(0);
  });

  it('shows the requester when the ticket will close', async () => {
    const since = Date.now() - DAY;
    await wait(DAY);
    const { body } = await get(`/tickets/${ticketId}`, 'employee').expect(200);
    const closeAt = new Date(
      (body as unknown as { waitingCloseAt: string }).waitingCloseAt,
    ).getTime();
    expect(
      Math.abs(closeAt - (since + waitingAutoCloseAfterMs())),
    ).toBeLessThan(5000);
  });

  it('closes after the limit, records why, and tells the requester once', async () => {
    await wait(waitingAutoCloseAfterMs() + 60_000);
    expect((await sweep()).closed).toBeGreaterThanOrEqual(1);
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      include: { workCycles: true },
    });
    expect(ticket).toMatchObject({
      status: 'CLOSED',
      waitingSince: null,
      resolvedAt: null,
    });
    expect(ticket.closedAt).not.toBeNull();
    expect(ticket.workCycles[0]).toMatchObject({
      outcome: 'CLOSED',
      closeSource: 'NO_RESPONSE',
      closedById: null,
      endedById: null,
      endingAgentId: users.agent.id,
      endingTeamId: teamId,
    });
    expect(await closures()).toBe(1);
    await sweep();
    expect(await closures()).toBe(1);
  });

  it('is not a resolution: no rating request and not listed as unrated', async () => {
    await wait(waitingAutoCloseAfterMs() + 60_000);
    await sweep();
    await get(`/tickets/${ticketId}/rating`, 'employee').expect(200, {
      canRate: false,
      rating: null,
      visible: true,
    });
    await rate('employee', { score: 5 }).expect(409);
    const unrated = (
      await get('/tickets?rating=unrated&pageSize=100', 'manager').expect(200)
    ).body.items.map((t) => t.id);
    expect(unrated).not.toContain(ticketId);
  });

  it('lets the requester reopen by replying', async () => {
    await wait(waitingAutoCloseAfterMs() + 60_000);
    await sweep();
    await reopen();
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      include: { workCycles: { orderBy: { sequenceNumber: 'desc' } } },
    });
    expect(ticket.status).toBe('IN_PROGRESS');
    expect(ticket.workCycles).toHaveLength(2);
    expect(ticket.workCycles[0].outcome).toBeNull();
  });
});
