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
import { NotificationEmailService } from '../src/notifications/notification-email.service';
import { notificationEmailDelayMs } from '../src/notifications/notification-email.config';
import { removeFixtures } from './fixture-cleanup';
import { TicketStatus, User, UserRole } from '../generated/prisma/client';

const REASON = 'Personal phone repairs are outside what IT supports.';

describe('Declining tickets (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let ticketId: number, cycleId: number, subtaskId: number;
  let teamId: number, categoryId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const server = () => request(app.getHttpServer());
  /** The fields this suite reads from the routes it calls. */
  type Body = {
    status: string;
    message: string;
    currentCycle: Record<string, unknown>;
    sla: { current: { state: string | null } };
    permissions: { decline: boolean; reopen: boolean; statuses: string[] };
    canPost: boolean;
    items: { id: number; type: string; ticketEnded?: boolean }[];
    counts: number[];
  };
  const json = (response: { body: unknown }) => response.body as Body;
  const get = (path: string, who: string) =>
    server().get(path).set('Authorization', auth(who));
  const post = (path: string, who: string, body: object = {}) =>
    server().post(path).set('Authorization', auth(who)).send(body);
  const decline = (who: string, body: object = {}, id = ticketId) =>
    post(`/tickets/${id}/decline`, who, {
      category: 'OUT_OF_SCOPE',
      reason: REASON,
      ...body,
    });

  async function createTicket(
    status: TicketStatus,
    managed = true,
  ): Promise<{ id: number; cycleId: number }> {
    const ticket = await db.ticket.create({
      data: {
        title: 'Fix my personal phone',
        description: 'The screen is cracked',
        requesterId: users.employee.id,
        categoryId,
        status,
        assignedTeamId: managed && status !== 'NEW' ? teamId : null,
        assignedAgentId: managed && status !== 'NEW' ? users.agent.id : null,
        allRegions: true,
        allDepartments: true,
        firstResponseDueAt: new Date(Date.now() + 3_600_000),
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: new Date(),
          },
        },
      },
      include: { workCycles: true },
    });
    return { id: ticket.id, cycleId: ticket.workCycles[0].id };
  }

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
      watcher: 'EMPLOYEE',
      manager: 'MANAGER',
      secondManager: 'MANAGER',
      otherManager: 'MANAGER',
      agent: 'AGENT',
      lead: 'AGENT',
      admin: 'ADMIN',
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
    teamId = (
      await db.team.create({
        data: {
          name: `decline-${prefix}`,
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
      data: ['agent', 'lead'].map((name) => ({
        teamId,
        userId: users[name].id,
      })),
    });
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
    ({ id: ticketId, cycleId } = await createTicket('IN_PROGRESS'));
    await db.ticketWatcher.create({
      data: {
        ticketId,
        userId: users.watcher.id,
        addedById: users.employee.id,
      },
    });
    subtaskId = (
      await db.subtask.create({
        data: {
          ticketId,
          createdInCycleId: cycleId,
          title: 'Check warranty',
          description: '',
          assignedTeamId: teamId,
          assignedAgentId: users.agent.id,
        },
      })
    ).id;
  });
  afterEach(async () => {
    await db.notificationPreference.deleteMany({
      where: { userId: { in: Object.values(users).map((u) => u.id) } },
    });
    await removeFixtures(db, {
      users: Object.values(users).map((u) => u.id),
      teams: [teamId],
      categories: [categoryId],
    });
  });

  it("lets only the team's managers decline", async () => {
    for (const who of [
      'employee',
      'watcher',
      'agent',
      'lead',
      'otherManager',
      'admin',
    ])
      await decline(who).expect(403);
    expect(
      json(await get(`/ticket-workspace/tickets/${ticketId}`, 'lead'))
        .permissions.decline,
    ).toBe(false);
    expect(
      json(await get(`/ticket-workspace/tickets/${ticketId}`, 'manager'))
        .permissions.decline,
    ).toBe(true);
    await decline('secondManager').expect(201);
  });

  it('lets any manager decline a ticket without a team, or whose team has no manager', async () => {
    const unassigned = await createTicket('NEW', false);
    await decline('agent', {}, unassigned.id).expect(403);
    await decline('employee', {}, unassigned.id).expect(403);
    await decline('admin', {}, unassigned.id).expect(403);
    await decline('otherManager', {}, unassigned.id).expect(201);

    await db.teamManager.deleteMany({
      where: { teamId, managerId: users.secondManager.id },
    });
    await db.user.update({
      where: { id: users.manager.id },
      data: { status: 'INACTIVE' },
    });
    for (const who of ['agent', 'lead', 'employee', 'admin'])
      await decline(who).expect(403);
    await decline('otherManager').expect(201);
  });

  it('requires a listed category and a reason of 10 to 2,000 characters', async () => {
    await decline('manager', { category: undefined }).expect(400);
    await decline('manager', { category: 'BECAUSE' }).expect(400);
    await decline('manager', { reason: '   too short   ' }).expect(400);
    await decline('manager', { reason: 'x'.repeat(2001) }).expect(400);
    await decline('manager', {
      expectedUpdatedAt: new Date(0).toISOString(),
    }).expect(409);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status,
    ).toBe('IN_PROGRESS');
  });

  it('ends the work cycle as DECLINED and leaves open subtasks frozen', async () => {
    const body = json(
      await decline('manager', {
        category: 'NOT_SUPPORTED',
        reason: `  ${REASON}  `,
      }).expect(201),
    );
    expect(body.status).toBe('DECLINED');
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      include: { workCycles: true },
    });
    expect(ticket.firstRespondedAt).not.toBeNull();
    expect(ticket.workCycles[0]).toMatchObject({
      outcome: 'DECLINED',
      declineSource: 'SUPPORT',
      declineCategory: 'NOT_SUPPORTED',
      declineReason: REASON,
      endedById: users.manager.id,
      endingTeamId: teamId,
      endingAgentId: users.agent.id,
    });
    expect(
      (await db.subtask.findUniqueOrThrow({ where: { id: subtaskId } })).status,
    ).toBe('TODO');
    const detail = json(await get(`/tickets/${ticketId}`, 'employee'));
    expect(detail.currentCycle).toMatchObject({
      outcome: 'DECLINED',
      declineCategory: 'NOT_SUPPORTED',
      declineReason: REASON,
      endedBy: { id: users.manager.id },
    });
    expect(detail.sla.current.state).toBeNull();
  });

  it('is final: no reopening (reply-to-reopen included), rating, replies or changes', async () => {
    await decline('manager').expect(201);
    await decline('manager').expect(409);
    // The requester page's "reply to reopen" calls reopen with this reason.
    const reason = 'Replied after the ticket closed with no response';
    await post(`/tickets/${ticketId}/reopen`, 'employee', { reason }).expect(
      409,
    );
    await post(`/tickets/${ticketId}/reopen`, 'manager', {
      reason: 'It happened again',
    }).expect(409);
    await server()
      .put(`/tickets/${ticketId}/rating`)
      .set('Authorization', auth('employee'))
      .send({ score: 1 })
      .expect(409);
    for (const who of ['employee', 'manager'])
      await post(`/tickets/${ticketId}/messages`, who, {
        content: 'Can you reconsider?',
        expectedCycleId: cycleId,
        clientRequestId: randomUUID(),
      }).expect(409);
    await server()
      .patch(`/tickets/${ticketId}/status`)
      .set('Authorization', auth('manager'))
      .send({ status: 'IN_PROGRESS' })
      .expect(409);
    await post(`/tickets/${ticketId}/watchers`, 'employee', {
      userId: users.lead.id,
    }).expect(409);
    const conversation = json(
      await get(`/tickets/${ticketId}/messages`, 'employee'),
    );
    expect(conversation.canPost).toBe(false);
    const operations = json(
      await get(`/ticket-workspace/tickets/${ticketId}`, 'manager'),
    ).permissions;
    expect(operations).toMatchObject({
      decline: false,
      reopen: false,
      statuses: [],
    });
    expect(
      await db.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    ).toMatchObject({ status: 'DECLINED' });
  });

  it('notifies the requester and watchers, and always emails them', async () => {
    // Even an old stored opt-out and an in-app read do not stop the email.
    await db.notificationPreference.create({
      data: {
        userId: users.employee.id,
        type: 'TICKET_DECLINED',
        email: false,
      },
    });
    await decline('manager').expect(201);
    const notes = await db.notification.findMany({
      where: { ticketId, type: 'TICKET_DECLINED' },
      select: { recipientUserId: true, watching: true, id: true },
    });
    expect(notes.map((n) => [n.recipientUserId, n.watching]).sort()).toEqual(
      [
        [users.employee.id, false],
        [users.watcher.id, true],
      ].sort(),
    );
    await server()
      .patch('/notifications/read-all')
      .set('Authorization', auth('employee'))
      .expect(200);
    const mail = app.get<FakeMailProvider>(MailProvider);
    mail.messages = [];
    // Drain the whole queue: in a full run, earlier suites' emails may fill
    // the first batches (oldest first, 25 at a time).
    const emails = app.get(NotificationEmailService);
    const due = new Date(Date.now() + notificationEmailDelayMs() + 1000);
    for (let i = 0; i < 40; i++) {
      const done = await emails.runBatch(due);
      if (!Object.values(done).some(Boolean)) break;
    }
    const toRequester = mail.messages.filter(
      (m) => m.email === users.employee.email,
    );
    expect(toRequester).toHaveLength(1);
    expect(
      toRequester[0].subject?.startsWith(
        `Support declined ticket #${ticketId} (Out of scope)`,
      ),
    ).toBe(true);
    expect(toRequester[0].headers).toEqual({});
    expect(toRequester[0].content?.text).not.toMatch(/Unsubscribe/);
    expect(toRequester[0].content?.text).toMatch(/always sent/);
    // The free-text reason stays in the app, like every message body.
    expect(JSON.stringify(toRequester[0])).not.toContain(REASON);
    expect(
      mail.messages.filter((m) => m.email === users.watcher.email),
    ).toHaveLength(1);
  });

  it('has no email setting, and refuses saving one', async () => {
    const types = json(
      await get('/notifications/preferences', 'employee'),
    ).items.map((item) => item.type);
    expect(types).not.toContain('TICKET_DECLINED');
    await server()
      .put('/notifications/preferences')
      .set('Authorization', auth('employee'))
      .send({ items: [{ type: 'TICKET_DECLINED', email: false }] })
      .expect(400);
    await server()
      .put('/notifications/preferences')
      .set('Authorization', auth('employee'))
      .send({ items: [{ type: 'RESOLVED', email: false }] })
      .expect(200);
  });

  it('enforces the decline details in the database', async () => {
    await expect(
      db.ticketWorkCycle.update({
        where: { id: cycleId },
        data: { outcome: 'DECLINED', endedAt: new Date() },
      }),
    ).rejects.toThrow();
    await expect(
      db.ticketWorkCycle.update({
        where: { id: cycleId },
        data: {
          declineSource: 'SUPPORT',
          declineCategory: 'OTHER',
          declineReason: REASON,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.ticketWorkCycle.update({
        where: { id: cycleId },
        data: {
          outcome: 'DECLINED',
          endedAt: new Date(),
          declineSource: 'SUPPORT',
          declineCategory: 'OTHER',
          declineReason: '   short  ',
        },
      }),
    ).rejects.toThrow();
  });

  it('counts declines by category in analytics, never as resolved', async () => {
    const overview = async () =>
      json(
        await get('/analytics?days=7', 'manager').expect(200),
      ) as unknown as {
        period: { declined: number; resolved: number };
        declines: { category: string; count: number }[];
      };
    const before = await overview();
    await decline('manager', { category: 'AGAINST_POLICY' }).expect(201);
    const after = await overview();
    expect(after.period.declined).toBe(before.period.declined + 1);
    expect(after.period.resolved).toBe(before.period.resolved);
    const count = (o: typeof before) =>
      o.declines.find((row) => row.category === 'AGAINST_POLICY')?.count;
    expect(count(after)).toBe((count(before) ?? 0) + 1);
    expect(after.declines.map((row) => row.category)).toEqual([
      'OUT_OF_SCOPE',
      'NOT_SUPPORTED',
      'AGAINST_POLICY',
      'OTHER',
    ]);
  });

  it.each(['decline', 'cancel'] as const)(
    'drops frozen subtasks from current work after a %s, and labels them in the full list',
    async (ending) => {
      if (ending === 'decline') await decline('manager').expect(201);
      else {
        await db.ticket.update({
          where: { id: ticketId },
          data: { status: 'ASSIGNED' },
        });
        await post(`/tickets/${ticketId}/cancel`, 'employee').expect(201);
      }
      const current = json(
        await get('/tickets/subtasks?currentWork=true', 'agent'),
      ).items.map((task) => task.id);
      expect(current).not.toContain(subtaskId);
      const summary = json(await get('/tickets/summary', 'agent')).counts;
      expect(summary[2]).toBe(0);
      const all = json(await get('/tickets/subtasks', 'agent')).items;
      expect(all).toEqual([
        expect.objectContaining({
          id: subtaskId,
          status: 'TODO',
          ticketEnded: true,
        }),
      ]);
      // The list now names the team instead of "Team unavailable".
      expect(all[0]).toHaveProperty('assignedTeam.id', teamId);
    },
  );

  it('labels nothing while the ticket is still open', async () => {
    const all = json(await get('/tickets/subtasks', 'agent')).items;
    expect(all).toEqual([
      expect.objectContaining({ id: subtaskId, ticketEnded: false }),
    ]);
  });
});
