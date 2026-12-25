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
import { User, UserRole } from '../generated/prisma/client';

describe('Ticket ratings (PostgreSQL and HTTP)', () => {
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
  const resolve = () =>
    server()
      .patch(`/tickets/${ticketId}/status`)
      .set('Authorization', `Bearer ${token('manager')}`)
      .send({
        status: 'RESOLVED',
        resolutionSummary: 'Issue addressed and verified',
        openSubtasksConfirmed: true,
      })
      .expect(200);
  const reopen = () =>
    server()
      .post(`/tickets/${ticketId}/reopen`)
      .set('Authorization', `Bearer ${token('employee')}`)
      .send({ reason: 'Still broken' })
      .expect(201);
  const lowAlerts = () =>
    db.notification.count({
      where: {
        ticketId,
        type: 'LOW_RATING',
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
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      stranger: 'EMPLOYEE',
      manager: 'MANAGER',
      secondManager: 'MANAGER',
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
          managers: {
            create: [
              { managerId: users.manager.id },
              { managerId: users.secondManager.id },
            ],
          },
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

  it('only accepts a rating once the ticket is resolved', async () => {
    await get(`/tickets/${ticketId}/rating`, 'employee').expect(200, {
      canRate: false,
      rating: null,
      visible: true,
    });
    await rate('employee', { score: 5 }).expect(409);
    await resolve();
    expect(
      await db.notification.count({
        where: {
          ticketId,
          type: 'RESOLVED',
          recipientUserId: users.employee.id,
        },
      }),
    ).toBe(1);
    const body = (await get(`/tickets/${ticketId}/rating`, 'employee')).body;
    expect(body).toEqual({ canRate: true, rating: null, visible: true });
  });

  it('lets the requester rate, edit and clear the comment on one row', async () => {
    await resolve();
    const first = await rate('employee', {
      score: 4,
      comment: '  Quick and friendly  ',
    }).expect(200);
    expect(first.body).toMatchObject({
      canRate: true,
      rating: { score: 4, comment: 'Quick and friendly' },
    });
    const edited = await rate('employee', { score: 5, comment: '' }).expect(
      200,
    );
    expect(edited.body).toMatchObject({
      rating: { score: 5, comment: null },
    });
    expect(await db.ticketRating.count({ where: { ticketId } })).toBe(1);
  });

  it('rejects invalid scores and comments', async () => {
    await resolve();
    for (const body of [
      {},
      { score: 0 },
      { score: 6 },
      { score: 2.5 },
      { score: '5' },
      { score: 3, comment: 'x'.repeat(2001) },
      { score: 3, extra: true },
    ])
      await rate('employee', body).expect(400);
  });

  it('shows the rating to the requester, the agent and the team managers only', async () => {
    await resolve();
    await rate('employee', { score: 3, comment: 'Took a while' }).expect(200);
    for (const who of ['employee', 'agent', 'secondManager', 'manager']) {
      const { body } = await get(`/tickets/${ticketId}/rating`, who).expect(
        200,
      );
      expect(body.rating).toMatchObject({ score: 3, comment: 'Took a while' });
      expect(body.canRate).toBe(who === 'employee');
    }
    // Staff who only read the ticket learn nothing about the rating.
    for (const who of ['collaborator', 'lead', 'outsider', 'otherManager'])
      await get(`/tickets/${ticketId}/rating`, who).expect(200, {
        canRate: false,
        rating: null,
        visible: false,
      });
    await get(`/tickets/${ticketId}/rating`, 'stranger').expect(404);
    for (const who of ['agent', 'manager', 'outsider'])
      await rate(who, { score: 5 }).expect(403);
    await rate('stranger', { score: 5 }).expect(404);
    await rate('employee', { score: 5 }, 2147483647).expect(404);
  });

  it("alerts each of the team's managers once when a rating becomes low", async () => {
    await resolve();
    await rate('employee', { score: 4 }).expect(200);
    expect(await lowAlerts()).toBe(0);
    await rate('employee', { score: 2, comment: 'Rude' }).expect(200);
    expect(await lowAlerts()).toBe(2);
    await rate('employee', { score: 1 }).expect(200);
    expect(await lowAlerts()).toBe(2);
    await rate('employee', { score: 5 }).expect(200);
    await rate('employee', { score: 2 }).expect(200);
    expect(await lowAlerts()).toBe(4);
    expect(
      (
        await db.notification.groupBy({
          by: ['recipientUserId'],
          where: { ticketId, type: 'LOW_RATING' },
          _count: { _all: true },
        })
      ).map((row) => [row.recipientUserId, row._count._all]),
    ).toEqual(
      expect.arrayContaining([
        [users.manager.id, 2],
        [users.secondManager.id, 2],
      ]),
    );
    const alert = await db.notification.findFirstOrThrow({
      where: { ticketId, type: 'LOW_RATING' },
      include: { email: true },
    });
    expect(alert.actorUserId).toBe(users.employee.id);
    expect(alert.email?.status).toBe('PENDING');
  });

  it('clears the rating on reopen and asks again after the next resolution', async () => {
    await resolve();
    await rate('employee', { score: 2 }).expect(200);
    await reopen();
    await get(`/tickets/${ticketId}/rating`, 'employee').expect(200, {
      canRate: false,
      rating: null,
      visible: true,
    });
    await rate('employee', { score: 5 }).expect(409);
    expect(
      (await db.ticketRating.findFirstOrThrow({ where: { ticketId } }))
        .clearedAt,
    ).not.toBeNull();
    await resolve();
    expect(
      await db.notification.count({
        where: {
          ticketId,
          type: 'RESOLVED',
          recipientUserId: users.employee.id,
        },
      }),
    ).toBe(2);
    await get(`/tickets/${ticketId}/rating`, 'manager').expect(200, {
      canRate: false,
      rating: null,
      visible: true,
    });
    await rate('employee', { score: 5 }).expect(200);
    expect(await db.ticketRating.count({ where: { ticketId } })).toBe(2);
    expect(
      await db.ticketRating.count({ where: { ticketId, clearedAt: null } }),
    ).toBe(1);
  });

  it('can still be rated or edited after the ticket closes', async () => {
    await resolve();
    await db.ticket.update({
      where: { id: ticketId },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    await rate('employee', { score: 4 }).expect(200);
    await rate('employee', { score: 3 }).expect(200);
  });

  it.each([
    ['was its agent', 'agent', 'manager'],
    ['resolved it', 'lead', 'lead'],
  ])(
    'refuses a rating from a requester who %s',
    async (_name, requester, resolver) => {
      await db.ticket.update({
        where: { id: ticketId },
        data: { requesterId: users[requester].id },
      });
      await server()
        .patch(`/tickets/${ticketId}/status`)
        .set('Authorization', `Bearer ${token(resolver)}`)
        .send({
          status: 'RESOLVED',
          resolutionSummary: 'Fixed the printer',
          openSubtasksConfirmed: true,
        })
        .expect(200);
      const seen = (await get(`/tickets/${ticketId}/rating`, requester)).body;
      expect(seen).toEqual({ canRate: false, rating: null, visible: true });
      const refused = await rate(requester, { score: 5 }).expect(403);
      expect((refused.body as { message: string }).message).toBe(
        "You worked on this request yourself, so you can't rate it",
      );
      expect(await db.ticketRating.count({ where: { ticketId } })).toBe(0);
    },
  );

  it('filters support lists by rating and shows the score on rows', async () => {
    await resolve();
    const ids = async (who: string, rating: string) =>
      (
        await get(`/tickets?rating=${rating}&pageSize=100`, who).expect(200)
      ).body.items.map((t) => t.id);
    expect(await ids('manager', 'unrated')).toContain(ticketId);
    await rate('employee', { score: 5 }).expect(200);
    expect(await ids('manager', 'unrated')).not.toContain(ticketId);
    expect(await ids('manager', 'high')).toContain(ticketId);
    expect(await ids('manager', 'low')).not.toContain(ticketId);
    expect(await ids('secondManager', 'high')).toContain(ticketId);
    expect(await ids('lead', 'high')).not.toContain(ticketId);
    expect(await ids('otherManager', 'high')).not.toContain(ticketId);
    await rate('employee', { score: 3 }).expect(200);
    expect(await ids('agent', 'neutral')).toContain(ticketId);
    const row = (
      await get('/tickets?pageSize=100', 'manager').expect(200)
    ).body.items.find((t) => t.id === ticketId);
    expect(row?.rating).toBe(3);
    const own = (
      await get('/tickets?queue=requests', 'employee').expect(200)
    ).body.items.find((t) => t.id === ticketId);
    expect(own?.rating).toBe(3);
    await get('/tickets?rating=great', 'manager').expect(400);
  });

  it('reports averages per team, category and agent in analytics', async () => {
    await resolve();
    await rate('employee', { score: 2 }).expect(200);
    const { body } = await server()
      .get('/analytics?days=7')
      .set('Authorization', `Bearer ${token('manager')}`)
      .expect(200);
    const ratings = (
      body as {
        ratings: Record<
          'teams' | 'categories' | 'agents',
          {
            rows: {
              name: string;
              count: number;
              average: number;
              low: number;
            }[];
          }
        > & {
          count: number;
          low: number;
          distribution: { score: number; count: number }[];
        };
      }
    ).ratings;
    expect(ratings.count).toBeGreaterThanOrEqual(1);
    expect(ratings.distribution).toHaveLength(5);
    const row = { count: 1, average: 2, low: 1 };
    expect(ratings.teams.rows).toContainEqual({ name: teamName, ...row });
    expect(ratings.agents.rows).toContainEqual({
      name: users.agent.displayName,
      ...row,
    });
    const category = await db.ticketCategory.findUniqueOrThrow({
      where: { id: categoryId },
    });
    expect(ratings.categories.rows).toContainEqual({
      name: category.name,
      ...row,
    });
  });

  it('offers low-rating alert settings to managers only', async () => {
    const types = async (who: string) =>
      (await get('/notifications/preferences', who).expect(200)).body.items.map(
        (p) => p.type,
      );
    expect(await types('manager')).toContain('LOW_RATING');
    expect(await types('agent')).not.toContain('LOW_RATING');
    expect(await types('employee')).not.toContain('LOW_RATING');
  });
});
