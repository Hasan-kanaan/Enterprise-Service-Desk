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
import { NotificationsGateway } from '../src/notifications/notifications.gateway';
import { NotificationEmailService } from '../src/notifications/notification-email.service';
import { notificationEmailDelayMs } from '../src/notifications/notification-email.config';
import { createUnsubscribeToken } from '../src/notifications/notification-unsubscribe';
import { TicketRemindersService } from '../src/tickets/ticket-reminders.service';
import {
  autoCloseAfterMs,
  autoCloseWarningLeadMs,
} from '../src/tickets/auto-close.config';
import {
  waitingReminderIntervalMs,
  waitingReminderMax,
} from '../src/tickets/ticket-reminders.config';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

describe('Persistent notifications (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let ticketId: number, subtaskId: number, teamId: number, otherTeamId: number;
  let cycleId: number, oldCycleId: number, categoryId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const get = <P extends string>(path: P, who: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token(who)}`);
  const patch = <P extends string>(path: P, who: string, body = {}) =>
    request(app.getHttpServer())
      .patch(path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const post = <P extends string>(path: P, who: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const rows = () =>
    db.notification.findMany({ where: { ticketId }, orderBy: { id: 'asc' } });
  const message = (
    who = 'employee',
    key = randomUUID(),
    kind: 'messages' | 'internal-notes' = 'messages',
  ) =>
    post(`/tickets/${ticketId}/${kind}`, who, {
      content: 'Sensitive content must not appear in notifications',
      expectedCycleId: cycleId,
      clientRequestId: key,
    });
  const assign = (name: string | null, body: object = {}) =>
    patch(`/tickets/${ticketId}/assignment`, 'manager', {
      agentId: name ? users[name].id : null,
      ...body,
    });
  const told = async (...types: string[]) =>
    (await rows())
      .filter((n) => !types.length || types.includes(n.type))
      .map((n) => [
        n.type,
        Object.keys(users).find((name) => users[name].id === n.recipientUserId),
      ])
      .sort();
  const status = (value: string) =>
    patch(`/tickets/${ticketId}/status`, 'manager', {
      status: value,
      ...(value === 'RESOLVED'
        ? {
            resolutionSummary: 'Issue addressed and verified',
            openSubtasksConfirmed: true,
          }
        : value === 'WAITING_FOR_EMPLOYEE'
          ? { message: 'What do you see?' }
          : {}),
    });
  const reopen = (who: string) =>
    post(`/tickets/${ticketId}/reopen`, who, {
      reason: 'Private reopening reason',
    });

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
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      manager: 'MANAGER',
      secondManager: 'MANAGER',
      nextManager: 'MANAGER',
      agent: 'AGENT',
      second: 'AGENT',
      lead: 'AGENT',
      collaborator: 'AGENT',
      historical: 'AGENT',
      inactive: 'AGENT',
      admin: 'ADMIN',
      superAdmin: 'SUPER_ADMIN',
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
          status: name === 'inactive' ? 'INACTIVE' : 'ACTIVE',
        },
      });
    }
    teamId = (
      await db.team.create({
        data: {
          name: `primary-${prefix}`,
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
    otherTeamId = (
      await db.team.create({
        data: {
          name: `other-${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.nextManager.id } },
        },
      })
    ).id;
    await db.teamMember.createMany({
      data: [
        ...['agent', 'second', 'lead'].map((name) => ({
          teamId,
          userId: users[name].id,
        })),
        ...['collaborator', 'historical', 'inactive'].map((name) => ({
          teamId: otherTeamId,
          userId: users[name].id,
        })),
      ],
    });
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
    ticketId = (
      await db.ticket.create({
        data: {
          title: 'Secret ticket title',
          description: 'Secret description',
          requesterId: users.employee.id,
          categoryId,
          status: 'IN_PROGRESS',
          assignedTeamId: teamId,
          assignedAgentId: users.agent.id,
          allRegions: true,
          allDepartments: true,
          workCycles: {
            create: [
              {
                sequenceNumber: 1,
                type: 'ORIGINAL',
                startedAt: new Date(),
                endedAt: new Date(),
                outcome: 'RESOLVED',
              },
              { sequenceNumber: 2, type: 'REOPENED', startedAt: new Date() },
            ],
          },
        },
      })
    ).id;
    const cycles = await db.ticketWorkCycle.findMany({
      where: { ticketId },
      orderBy: { sequenceNumber: 'asc' },
    });
    [oldCycleId, cycleId] = cycles.map((c) => c.id);
    subtaskId = (
      await db.subtask.create({
        data: {
          ticketId,
          createdInCycleId: cycleId,
          title: 'Secret task',
          description: '',
          assignedTeamId: otherTeamId,
          assignedAgentId: users.collaborator.id,
        },
      })
    ).id;
    await db.subtask.create({
      data: {
        ticketId,
        createdInCycleId: oldCycleId,
        title: 'Old',
        description: '',
        assignedTeamId: otherTeamId,
        assignedAgentId: users.historical.id,
      },
    });
  });
  afterEach(async () => {
    const ids = Object.values(users).map((u) => u.id);
    await db.notification.deleteMany({
      where: { recipientUserId: { in: ids } },
    });
    await db.ticketMessage.deleteMany({ where: { ticketId } });
    await db.ticketInternalNote.deleteMany({ where: { ticketId } });
    await db.subtask.deleteMany({ where: { ticketId } });
    await db.ticket.delete({ where: { id: ticketId } });
    await db.team.deleteMany({ where: { id: { in: [teamId, otherTeamId] } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.ticketCategory.delete({ where: { id: categoryId } });
  });

  it.each(['agent', 'manager'])(
    'excludes the %s working their own request while notifying other recipients',
    async (who) => {
      await db.ticket.update({
        where: { id: ticketId },
        data: { requesterId: users[who].id },
      });
      await message(who).expect(201);
      expect((await rows()).map((n) => n.recipientUserId).sort()).toEqual(
        ['agent', 'collaborator']
          .filter((name) => name !== who)
          .map((name) => users[name].id)
          .sort(),
      );
      expect((await rows()).every((n) => n.type === 'REQUESTER_MESSAGE')).toBe(
        true,
      );
      await db.notification.deleteMany({ where: { ticketId } });
      await patch(`/tickets/${ticketId}/status`, who, {
        status: 'RESOLVED',
        resolutionSummary: 'Issue addressed and verified',
        openSubtasksConfirmed: true,
      }).expect(200);
      expect(await rows()).toHaveLength(0);
    },
  );

  it('tells the agent who gets a ticket and the one who loses it, not no-ops', async () => {
    await assign('agent').expect(200);
    expect(await rows()).toHaveLength(0);
    for (const name of ['second', 'agent', null, 'second'])
      await assign(name).expect(200);
    await assign('second').expect(200);
    expect(
      (await rows()).map((n) => [
        n.type,
        n.actorUserId === users.manager.id,
        Object.keys(users).find((name) => users[name].id === n.recipientUserId),
      ]),
    ).toEqual([
      ['PRIMARY_AGENT_UNASSIGNED', true, 'agent'],
      ['PRIMARY_AGENT_ASSIGNED', true, 'second'],
      ['PRIMARY_AGENT_UNASSIGNED', true, 'second'],
      ['PRIMARY_AGENT_ASSIGNED', true, 'agent'],
      ['PRIMARY_AGENT_UNASSIGNED', true, 'agent'],
      ['PRIMARY_AGENT_ASSIGNED', true, 'second'],
    ]);
  });

  it('tells the old agent and every manager of the new team when the team changes', async () => {
    await patch(`/tickets/${ticketId}/assignment`, 'agent', {
      teamId: otherTeamId,
      reason: 'This is about the network',
    }).expect(200);
    expect(await told()).toEqual([['TICKET_REACHED_TEAM', 'nextManager']]);
    await db.notification.deleteMany({ where: { ticketId } });

    await patch(`/tickets/${ticketId}/assignment`, 'collaborator', {
      teamId,
      agentId: users.second.id,
      reason: 'Back to you',
    }).expect(200);
    await patch(`/tickets/${ticketId}/assignment`, 'collaborator', {
      teamId: null,
      agentId: null,
      reason: 'Not sure whose this is',
    }).expect(200);
    expect(await told()).toEqual([
      ['PRIMARY_AGENT_ASSIGNED', 'second'],
      ['PRIMARY_AGENT_UNASSIGNED', 'second'],
      ['TICKET_REACHED_TEAM', 'manager'],
      ['TICKET_REACHED_TEAM', 'secondManager'],
    ]);
    await db.notification.deleteMany({ where: { ticketId } });

    await post(`/tickets/${ticketId}/take`, 'manager', {}).expect(201);
    expect(await told()).toEqual([['TICKET_REACHED_TEAM', 'secondManager']]);
  });

  it("tells a subtask's old and new agent, and a team's managers when it has no agent", async () => {
    await post(`/tickets/${ticketId}/subtasks`, 'manager', {
      title: 'New task',
      description: '',
      assignedTeamId: otherTeamId,
      assignedAgentId: users.collaborator.id,
    }).expect(201);
    for (const name of ['collaborator', 'historical', null]) {
      await patch(`/tickets/subtasks/${subtaskId}`, 'manager', {
        assignedAgentId: name ? users[name].id : null,
      }).expect(200);
    }
    expect((await rows()).map((n) => [n.type, n.recipientUserId])).toEqual([
      ['SUBTASK_ASSIGNED', users.collaborator.id],
      ['SUBTASK_UNASSIGNED', users.collaborator.id],
      ['SUBTASK_ASSIGNED', users.historical.id],
      ['SUBTASK_UNASSIGNED', users.historical.id],
    ]);
    expect((await rows()).every((n) => n.subtaskId !== null)).toBe(true);
    await db.notification.deleteMany({ where: { ticketId } });
    await post(`/tickets/${ticketId}/subtasks`, 'manager', {
      title: 'For the other team',
      description: '',
      assignedTeamId: otherTeamId,
    }).expect(201);
    await patch(`/tickets/subtasks/${subtaskId}`, 'lead', {
      assignedTeamId: teamId,
    }).expect(200);
    expect(await told()).toEqual([
      ['SUBTASK_REACHED_TEAM', 'manager'],
      ['SUBTASK_REACHED_TEAM', 'nextManager'],
      ['SUBTASK_REACHED_TEAM', 'secondManager'],
    ]);
  });

  it('notifies the agent and the agents of current subtasks exactly once per requester message', async () => {
    await db.subtask.update({
      where: { id: subtaskId },
      data: { status: 'COMPLETED' },
    });
    await db.subtask.createMany({
      data: ['agent', 'lead', 'inactive'].map((name) => ({
        ticketId,
        createdInCycleId: cycleId,
        title: 'Overlap',
        description: '',
        assignedAgentId: users[name].id,
      })),
    });
    await message().expect(201);
    expect((await rows()).map((n) => n.recipientUserId).sort()).toEqual(
      ['agent', 'lead', 'collaborator'].map((name) => users[name].id).sort(),
    );
    expect((await rows()).every((n) => n.type === 'REQUESTER_MESSAGE')).toBe(
      true,
    );
    expect(
      (await get('/notifications', 'second').expect(200)).body.items,
    ).toEqual([]);
    expect(
      (await get('/notifications', 'historical').expect(200)).body.items,
    ).toEqual([]);
  });

  it("falls back to the team's managers when nobody works on the ticket", async () => {
    await db.subtask.update({
      where: { id: subtaskId },
      data: { assignedAgentId: null },
    });
    await message().expect(201);
    expect(await told()).toEqual([['REQUESTER_MESSAGE', 'agent']]);
    await db.notification.deleteMany({ where: { ticketId } });
    await db.ticket.update({
      where: { id: ticketId },
      data: { assignedAgentId: null, status: 'NEW' },
    });
    await message().expect(201);
    expect(await told()).toEqual([
      ['REQUESTER_MESSAGE', 'manager'],
      ['REQUESTER_MESSAGE', 'secondManager'],
    ]);
    await db.notification.deleteMany({ where: { ticketId } });
    await db.ticket.update({
      where: { id: ticketId },
      data: { assignedTeamId: null },
    });
    await message().expect(201);
    expect(await rows()).toHaveLength(0);
  });

  it.each(['cancel', 'close'] as const)(
    'tells the agents and the followers once when the requester presses %s',
    async (action) => {
      await db.ticketWatcher.createMany({
        data: ['collaborator', 'historical'].map((name) => ({
          ticketId,
          userId: users[name].id,
        })),
      });
      if (action === 'cancel') {
        await db.ticket.update({
          where: { id: ticketId },
          data: { status: 'ASSIGNED' },
        });
        await post(`/tickets/${ticketId}/cancel`, 'employee', {}).expect(201);
      } else {
        await status('RESOLVED').expect(200);
        await patch(`/tickets/${ticketId}/status`, 'employee', {
          status: 'CLOSED',
        }).expect(200);
      }
      const type =
        action === 'cancel' ? 'REQUESTER_CANCELLED' : 'REQUESTER_CLOSED';
      expect(await told(type)).toEqual([
        [type, 'agent'],
        [type, 'collaborator'],
        [type, 'historical'],
      ]);
      expect(
        (await rows())
          .filter((n) => n.type === type && n.watching)
          .map((n) => n.recipientUserId),
      ).toEqual([users.historical.id]);
    },
  );

  it.each(['manager', 'agent', 'lead', 'collaborator'])(
    'notifies only the requester for public support messages by %s',
    async (who) => {
      await message(who).expect(201);
      expect(await rows()).toEqual([
        expect.objectContaining({
          type: 'SUPPORT_MESSAGE',
          recipientUserId: users.employee.id,
          actorUserId: users[who].id,
        }),
      ]);
    },
  );

  it('creates no notifications for internal notes, message edits or idempotent replay', async () => {
    await message('manager', randomUUID(), 'internal-notes').expect(201);
    expect(await rows()).toHaveLength(0);
    const key = randomUUID();
    const first = await message('employee', key).expect(201);
    const sent = await rows();
    await patch(`/tickets/${ticketId}/messages/${first.body.id}`, 'employee', {
      content: 'Edited',
      expectedCycleId: cycleId,
    }).expect(200);
    await message('employee', key).expect(201);
    expect(await rows()).toEqual(sent);
    const supportKey = randomUUID();
    await message('collaborator', supportKey).expect(201);
    await message('collaborator', supportKey).expect(201);
    expect(
      (await rows()).filter((n) => n.type === 'SUPPORT_MESSAGE'),
    ).toHaveLength(1);
  });

  it('preserves waiting reply transition and sends one waiting event per actual transition', async () => {
    await status('WAITING_FOR_EMPLOYEE').expect(200);
    await status('WAITING_FOR_EMPLOYEE').expect(409);
    expect(
      (await rows()).filter((n) => n.type === 'WAITING_FOR_EMPLOYEE'),
    ).toHaveLength(1);
    await message().expect(201);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status,
    ).toBe('IN_PROGRESS');
    await status('WAITING_FOR_EMPLOYEE').expect(200);
    expect(
      (await rows()).filter((n) => n.type === 'WAITING_FOR_EMPLOYEE'),
    ).toHaveLength(2);
  });

  it('creates one recipient set for concurrent message creation and later recovery', async () => {
    const key = randomUUID();
    const responses = await Promise.all([
      message('employee', key),
      message('employee', key),
    ]);
    expect(responses.some((r) => r.status === 201)).toBe(true);
    expect(responses.every((r) => [201, 409].includes(r.status))).toBe(true);
    await message('employee', key).expect(201);
    expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(1);
    expect(await rows()).toHaveLength(2);
  });

  it('does not send to inactive retained support participants', async () => {
    await db.user.updateMany({
      where: {
        id: {
          in: [
            users.manager.id,
            users.secondManager.id,
            users.agent.id,
            users.collaborator.id,
          ],
        },
      },
      data: { status: 'INACTIVE' },
    });
    await message().expect(201);
    expect(await rows()).toHaveLength(0);
  });

  it.each(['employee', 'manager'])(
    'notifies resolution and uses %s reopening recipients without old collaborators',
    async (who) => {
      await status('RESOLVED').expect(200);
      await status('RESOLVED').expect(409);
      expect((await rows()).filter((n) => n.type === 'RESOLVED')).toEqual([
        expect.objectContaining({ recipientUserId: users.employee.id }),
      ]);
      await reopen(who).expect(201);
      expect(
        (await rows())
          .filter((n) => n.type === 'REOPENED')
          .map((n) => n.recipientUserId)
          .sort(),
      ).toEqual(
        (who === 'employee' ? ['agent'] : ['employee'])
          .map((name) => users[name].id)
          .sort(),
      );
    },
  );

  it('tells the managers about a reopened ticket whose agent is gone, and returns it to NEW', async () => {
    await status('RESOLVED').expect(200);
    await patch(`/tickets/${ticketId}/status`, 'employee', {
      status: 'CLOSED',
    }).expect(200);
    await db.user.update({
      where: { id: users.agent.id },
      data: { status: 'INACTIVE' },
    });
    await reopen('employee').expect(201);
    expect(await told('REOPENED')).toEqual([
      ['REOPENED', 'manager'],
      ['REOPENED', 'secondManager'],
    ]);
    expect(
      await db.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    ).toMatchObject({
      status: 'NEW',
      assignedTeamId: teamId,
      assignedAgentId: null,
    });
  });

  it('pages minimal history with an all-history unread count and idempotent recipient-only reads', async () => {
    await db.notification.createMany({
      data: Array.from({ length: 55 }, () => ({
        ticketId,
        recipientUserId: users.agent.id,
        actorUserId: users.manager.id,
        type: 'PRIMARY_AGENT_ASSIGNED' as const,
      })),
    });
    await get(
      `/notifications?recipientUserId=${users.agent.id}`,
      'agent',
    ).expect(400);
    const response = await get('/notifications?limit=50', 'agent').expect(200);
    const page = response.body as typeof response.body & {
      hasMore: boolean;
      nextCursor: string;
    };
    const list = page.items;
    expect(list).toHaveLength(50);
    expect(page.hasMore).toBe(true);
    expect(list.map((n) => n.id)).toEqual(
      list.map((n) => n.id).sort((a, b) => b - a),
    );
    expect(Object.keys(list[0]).sort()).toEqual(
      [
        'id',
        'type',
        'ticketId',
        'subtaskId',
        'createdAt',
        'readAt',
        'watching',
        'actor',
        'subject',
        'dataExport',
      ].sort(),
    );
    expect(list[0].actor).toEqual({
      id: users.manager.id,
      displayName: users.manager.displayName,
    });
    const rest = (
      await get(
        `/notifications?limit=50&cursor=${page.nextCursor}`,
        'agent',
      ).expect(200)
    ).body;
    expect(rest.items).toHaveLength(5);
    expect(rest).toMatchObject({ hasMore: false, nextCursor: null });
    expect(new Set([...list, ...rest.items].map((n) => n.id)).size).toBe(55);
    expect(
      (await get('/notifications', 'agent').expect(200)).body.items,
    ).toHaveLength(25);
    expect(
      (await get('/notifications/unread-count', 'agent').expect(200)).body,
    ).toEqual({ count: 55 });
    for (const who of ['employee', 'manager', 'admin', 'superAdmin']) {
      expect((await get('/notifications', who).expect(200)).body.items).toEqual(
        [],
      );
      await patch(`/notifications/${list[0].id}/read`, who).expect(404);
      await patch('/notifications/read-all', who).expect(200);
    }
    await patch(`/notifications/${list[0].id}/read`, 'agent').expect(200);
    const once = (await rows()).find((n) => n.id === list[0].id)!.readAt;
    await patch(`/notifications/${list[0].id}/read`, 'agent').expect(200);
    expect((await rows()).find((n) => n.id === list[0].id)!.readAt).toEqual(
      once,
    );
    expect(
      (await get('/notifications/unread-count', 'agent').expect(200)).body
        .count,
    ).toBe(54);
    await patch('/notifications/read-all', 'agent').expect(200);
    const read = await rows();
    await patch('/notifications/read-all', 'agent').expect(200);
    expect(await rows()).toEqual(read);
    expect(
      (await get('/notifications/unread-count', 'agent').expect(200)).body
        .count,
    ).toBe(0);
    await request(app.getHttpServer())
      .delete(`/notifications/${list[0].id}`)
      .set('Authorization', `Bearer ${token('agent')}`)
      .expect(404);
  });

  it('filters notification history by read state and type for the recipient only', async () => {
    const [read, unread] = await Promise.all(
      (['RESOLVED', 'REOPENED'] as const).map((type) =>
        db.notification.create({
          data: { ticketId, recipientUserId: users.agent.id, type },
        }),
      ),
    );
    await db.notification.update({
      where: { id: read.id },
      data: { readAt: new Date() },
    });
    await db.notification.create({
      data: { ticketId, recipientUserId: users.manager.id, type: 'REOPENED' },
    });
    const ids = async (query: string) =>
      (
        await get(`/notifications?${query}`, 'agent').expect(200)
      ).body.items.map((n) => n.id);
    expect(await ids('status=unread')).toEqual([unread.id]);
    expect(await ids('status=read')).toEqual([read.id]);
    expect(await ids('type=REOPENED')).toEqual([unread.id]);
    expect(await ids('type=RESOLVED&status=unread')).toEqual([]);
    const extra = await db.notification.create({
      data: { ticketId, recipientUserId: users.agent.id, type: 'RESOLVED' },
    });
    await patch('/notifications/read-all?type=REOPENED', 'agent').expect(200);
    expect(await ids('status=unread')).toEqual([extra.id]);
    await patch('/notifications/read-all?type=BOGUS', 'agent').expect(400);
    for (const query of [
      'status=archived',
      'type=UNKNOWN',
      'limit=0',
      'limit=101',
      'cursor=not*base64',
    ])
      await get(`/notifications?${query}`, 'agent').expect(400);
  });

  it('signals live clients only after the notification transaction commits', async () => {
    const publish = jest
      .spyOn(app.get(NotificationsGateway), 'publish')
      .mockResolvedValue();
    const waitFor = async (check: () => boolean | Promise<boolean>) => {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Timed out waiting for condition');
    };
    try {
      await waitFor(
        async () =>
          (
            await db.$queryRaw<{ count: bigint }[]>`
              SELECT count(*) AS count FROM pg_stat_activity
              WHERE datname = current_database()
                AND query = 'LISTEN notifications_changed'`
          )[0].count > 0n,
      );
      await message().expect(201);
      await waitFor(() => publish.mock.calls.length > 0);
      expect(publish).toHaveBeenCalledWith(
        expect.arrayContaining([users.agent.id, users.collaborator.id]),
        'created',
      );
      expect(publish.mock.calls[0][0]).not.toContain(users.employee.id);

      publish.mockClear();
      await patch('/notifications/read-all', 'agent').expect(200);
      await waitFor(() => publish.mock.calls.length > 0);
      expect(publish).toHaveBeenCalledWith([users.agent.id], 'read');
      publish.mockClear();
      await patch('/notifications/read-all', 'agent').expect(200);

      const functionName = `fail_commit_${randomUUID().replaceAll('-', '')}`;
      await db.$executeRawUnsafe(
        `CREATE FUNCTION "${functionName}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test commit failure'; END $$`,
      );
      await db.$executeRawUnsafe(
        `CREATE CONSTRAINT TRIGGER "${functionName}" AFTER INSERT ON "Notification" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW."ticketId" = ${ticketId}) EXECUTE FUNCTION "${functionName}"()`,
      );
      try {
        const sent = await rows();
        await message().expect(500);
        expect(await rows()).toEqual(sent);
      } finally {
        await db.$executeRawUnsafe(
          `DROP TRIGGER "${functionName}" ON "Notification"`,
        );
        await db.$executeRawUnsafe(`DROP FUNCTION "${functionName}"()`);
      }
      await message().expect(201);
      await waitFor(() => publish.mock.calls.length > 0);
      expect(publish).toHaveBeenCalledTimes(1);
    } finally {
      publish.mockRestore();
    }
  });

  it('stores per-type email preferences scoped to the role and the caller', async () => {
    const employee = (
      await get('/notifications/preferences', 'employee').expect(200)
    ).body.items;
    expect(employee).toEqual(
      [
        'SUPPORT_MESSAGE',
        'WAITING_FOR_EMPLOYEE',
        'RESOLVED',
        'REOPENED',
        'AUTO_CLOSE_WARNING',
        'WAITING_REMINDER',
        'CLOSED_NO_RESPONSE',
        'WAITING_CLOSE_WARNING',
        'CLOSED_AUTOMATICALLY',
        'REQUESTER_CANCELLED',
        'REQUESTER_CLOSED',
        'WATCHER_ADDED',
        'REQUEST_WATCHER_ADDED',
        'TICKET_MERGED',
        'TICKET_UNMERGED',
        // Anyone can be a requester waiting for approval, or an approver.
        'APPROVAL_GRANTED',
        'APPROVAL_STILL_WAITING',
        'APPROVAL_REQUESTED',
        'APPROVAL_REMINDER',
        'APPROVAL_ESCALATED',
        'APPROVAL_WITHDRAWN',
        'APPROVAL_DECIDED',
        'APPROVED_TICKET_DECLINED',
        'APPROVAL_ADMIN_APPROVED',
        'APPROVAL_ADMIN_SKIPPED',
        'APPROVAL_ADMIN_ACTED',
        'APPROVAL_QUESTION',
        'APPROVAL_QUESTION_REMINDER',
        'APPROVAL_ANSWERED',
      ].map((type) => ({ type, email: true })),
    );
    const agent = (await get('/notifications/preferences', 'agent').expect(200))
      .body.items;
    expect(agent).toHaveLength(37);

    const put = (who: string, body: object) =>
      request(app.getHttpServer())
        .put('/notifications/preferences')
        .set('Authorization', `Bearer ${token(who)}`)
        .send(body);
    const updated = (
      await put('employee', {
        items: [{ type: 'SUPPORT_MESSAGE', email: false }],
      }).expect(200)
    ).body as { items: { type: string; email: boolean }[] };
    expect(updated.items).toContainEqual({
      type: 'SUPPORT_MESSAGE',
      email: false,
    });
    expect(
      (await get('/notifications/preferences', 'agent').expect(200)).body.items,
    ).toEqual(agent);
    await put('employee', {
      items: [{ type: 'SUPPORT_MESSAGE', email: true }],
    }).expect(200);
    expect(
      await db.notificationPreference.findMany({
        where: { userId: users.employee.id },
        select: { type: true, email: true },
      }),
    ).toEqual([{ type: 'SUPPORT_MESSAGE', email: true }]);

    for (const body of [
      { items: [] },
      { items: [{ type: 'UNKNOWN', email: false }] },
      { items: [{ type: 'RESOLVED', email: 'no' }] },
      {
        items: [
          { type: 'RESOLVED', email: false },
          { type: 'RESOLVED', email: true },
        ],
      },
      { items: [{ type: 'RESOLVED', email: false, userId: users.agent.id }] },
    ])
      await put('employee', body).expect(400);
    await request(app.getHttpServer())
      .put('/notifications/preferences')
      .send({ items: [{ type: 'RESOLVED', email: false }] })
      .expect(401);
    await put('inactive', {
      items: [{ type: 'RESOLVED', email: false }],
    }).expect(401);
  });

  it('queues delayed emails in the notification transaction and honours opt-outs', async () => {
    await db.notificationPreference.create({
      data: {
        userId: users.collaborator.id,
        type: 'REQUESTER_MESSAGE',
        email: false,
      },
    });
    const before = Date.now();
    await message().expect(201);
    const queued = await db.notificationEmail.findMany({
      where: { notification: { ticketId } },
      select: {
        status: true,
        nextAttemptAt: true,
        notification: { select: { recipientUserId: true } },
      },
    });
    expect(queued.map((e) => e.notification.recipientUserId).sort()).toEqual([
      users.agent.id,
    ]);
    for (const email of queued) {
      expect(email.status).toBe('PENDING');
      expect(email.nextAttemptAt.getTime()).toBeGreaterThanOrEqual(
        before + notificationEmailDelayMs() - 1000,
      );
    }
  });

  it('emails unread notifications after the delay and skips ones already read', async () => {
    const mail = app.get<FakeMailProvider>(MailProvider);
    mail.messages = [];
    await message().expect(201);
    await patch('/notifications/read-all', 'collaborator').expect(200);
    const emails = app.get(NotificationEmailService);
    const ticketEmails = () =>
      db.notificationEmail.findMany({
        where: { notification: { ticketId } },
        select: { status: true, attempts: true },
      });
    await emails.runBatch(new Date());
    expect(
      (await ticketEmails()).every(
        (e) => e.status === 'PENDING' && e.attempts === 0,
      ),
    ).toBe(true);
    const later = new Date(Date.now() + notificationEmailDelayMs() + 1000);
    await emails.runBatch(later);
    const statuses = await db.notificationEmail.findMany({
      where: { notification: { ticketId } },
      select: {
        status: true,
        attempts: true,
        notification: { select: { recipientUserId: true } },
      },
    });
    const byUser = new Map(
      statuses.map((s) => [s.notification.recipientUserId, s]),
    );
    expect(byUser.get(users.collaborator.id)).toMatchObject({
      status: 'SKIPPED',
    });
    expect(byUser.get(users.agent.id)).toMatchObject({
      status: 'SENT',
      attempts: 1,
    });
    const sent = mail.messages.filter(
      (m) => m.type === 'notification' && m.email === users.agent.email,
    );
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(
      `${users.employee.displayName} replied on ticket #${ticketId}`,
    );
    expect(sent[0].content?.text).toContain(`/tickets/${ticketId}`);
    expect(JSON.stringify(sent[0])).not.toContain('Sensitive content');
    expect(
      mail.messages.some((m) => m.email === users.collaborator.email),
    ).toBe(false);

    mail.messages = [];
    await emails.runBatch(later);
    expect(
      mail.messages.some((m) =>
        Object.values(users).some((u) => u.email === m.email),
      ),
    ).toBe(false);
  });

  it('unsubscribes in one click from the emailed link without signing in', async () => {
    const mail = app.get<FakeMailProvider>(MailProvider);
    mail.messages = [];
    await message().expect(201);
    await app
      .get(NotificationEmailService)
      .runBatch(new Date(Date.now() + notificationEmailDelayMs() + 1000));
    const sent = mail.messages.find((m) => m.email === users.agent.email)!;
    expect(sent.headers?.['List-Unsubscribe']).toMatch(/\/unsubscribe#token=/);
    const token = decodeURIComponent(
      /unsubscribe#token=([^\s>]+)/.exec(sent.content!.text)![1],
    );

    await request(app.getHttpServer())
      .get(`/notifications/unsubscribe?token=${encodeURIComponent(token)}`)
      .expect(404);
    expect(
      await db.notificationPreference.count({
        where: { userId: users.agent.id },
      }),
    ).toBe(0);

    expect(
      (
        await request(app.getHttpServer())
          .post(`/notifications/unsubscribe?token=${encodeURIComponent(token)}`)
          .type('form')
          .send('List-Unsubscribe=One-Click')
          .expect(200)
      ).body,
    ).toEqual({ type: 'REQUESTER_MESSAGE', scope: 'type' });
    expect(
      await db.notificationPreference.findMany({
        where: { userId: users.agent.id },
        select: { type: true, email: true },
      }),
    ).toEqual([{ type: 'REQUESTER_MESSAGE', email: false }]);

    await request(app.getHttpServer())
      .post('/notifications/unsubscribe')
      .send({ token, scope: 'all' })
      .expect(200);
    expect(
      (
        await get('/notifications/preferences', 'agent').expect(200)
      ).body.items.every((p) => !p.email),
    ).toBe(true);

    const other = createUnsubscribeToken({
      userId: users.employee.id,
      type: 'RESOLVED',
    });
    for (const bad of [
      `${other.split('.')[0]}.${token.split('.')[1]}`,
      'not-a-token',
      createUnsubscribeToken(
        { userId: users.employee.id, type: 'RESOLVED' },
        new Date('2020-01-01'),
      ),
    ])
      await request(app.getHttpServer())
        .post('/notifications/unsubscribe')
        .send({ token: bad })
        .expect(400);
    await request(app.getHttpServer())
      .post('/notifications/unsubscribe')
      .send({ token: other, scope: 'everything' })
      .expect(400);
    expect(
      await db.notificationPreference.count({
        where: { userId: users.employee.id },
      }),
    ).toBe(0);
  });

  it('warns the requester once per resolution before automatic closing', async () => {
    const reminders = app.get(TicketRemindersService);
    const warnings = () =>
      db.notification.findMany({
        where: { ticketId, type: 'AUTO_CLOSE_WARNING' },
      });
    await status('RESOLVED').expect(200);
    await reminders.runSweep(new Date());
    expect(await warnings()).toEqual([]);

    const resolvedAt = new Date(
      Date.now() - (autoCloseAfterMs() - autoCloseWarningLeadMs()) - 60_000,
    );
    await db.ticket.update({ where: { id: ticketId }, data: { resolvedAt } });
    await db.notification.create({
      data: {
        ticketId,
        recipientUserId: users.employee.id,
        type: 'AUTO_CLOSE_WARNING',
        createdAt: new Date(resolvedAt.getTime() - 1000),
      },
    });
    await reminders.runSweep(new Date());
    const sent = (await warnings()).filter((n) => n.createdAt >= resolvedAt);
    expect(sent).toEqual([
      expect.objectContaining({
        recipientUserId: users.employee.id,
        actorUserId: null,
      }),
    ]);
    expect(
      await db.notificationEmail.count({
        where: { notificationId: sent[0].id },
      }),
    ).toBe(1);
    await reminders.runSweep(new Date());
    expect(await warnings()).toHaveLength(2);

    await db.ticket.update({
      where: { id: ticketId },
      data: { resolvedAt: new Date(Date.now() - autoCloseAfterMs() - 1000) },
    });
    await db.notification.deleteMany({
      where: { ticketId, type: 'AUTO_CLOSE_WARNING' },
    });
    await reminders.runSweep(new Date());
    expect(await warnings()).toHaveLength(1);
  });

  it('reminds a waiting requester on schedule up to the limit and stops when they reply', async () => {
    const reminders = app.get(TicketRemindersService);
    const sent = () =>
      db.notification.count({ where: { ticketId, type: 'WAITING_REMINDER' } });
    await status('WAITING_FOR_EMPLOYEE').expect(200);
    const { waitingSince } = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });
    expect(waitingSince).not.toBeNull();
    const at = (intervals: number) =>
      new Date(
        waitingSince!.getTime() +
          intervals * waitingReminderIntervalMs() +
          1000,
      );

    await reminders.runSweep(new Date());
    expect(await sent()).toBe(0);
    await reminders.runSweep(at(1));
    expect(await sent()).toBe(1);
    await reminders.runSweep(at(1));
    expect(await sent()).toBe(1);
    await reminders.runSweep(at(waitingReminderMax() + 5));
    expect(await sent()).toBe(2);
    await reminders.runSweep(at(waitingReminderMax() + 5));
    expect(await sent()).toBe(waitingReminderMax());
    expect(
      await db.notification.findMany({
        where: { ticketId, type: 'WAITING_REMINDER' },
        select: { recipientUserId: true, actorUserId: true },
      }),
    ).toEqual(
      Array(waitingReminderMax()).fill({
        recipientUserId: users.employee.id,
        actorUserId: null,
      }),
    );

    await message('employee').expect(201);
    expect(
      await db.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
    ).toMatchObject({ status: 'IN_PROGRESS', waitingSince: null });
    const mail = app.get<FakeMailProvider>(MailProvider);
    mail.messages = [];
    await app
      .get(NotificationEmailService)
      .runBatch(new Date(Date.now() + notificationEmailDelayMs() + 1000));
    expect(
      await db.notificationEmail.findMany({
        where: {
          notification: {
            ticketId,
            type: { in: ['WAITING_REMINDER', 'WAITING_FOR_EMPLOYEE'] },
          },
        },
        select: { status: true },
      }),
    ).toEqual(Array(waitingReminderMax() + 1).fill({ status: 'SKIPPED' }));
    expect(mail.messages.some((m) => m.email === users.employee.email)).toBe(
      false,
    );
  });

  it('purges finished emails past retention but keeps pending and recent ones', async () => {
    const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const make = async (
      status: 'PENDING' | 'SENT' | 'SKIPPED',
      createdAt: Date,
    ) => {
      const notification = await db.notification.create({
        data: { ticketId, recipientUserId: users.agent.id, type: 'RESOLVED' },
      });
      return db.notificationEmail.create({
        data: {
          notificationId: notification.id,
          status,
          createdAt,
          nextAttemptAt: createdAt,
        },
      });
    };
    const oldSent = await make('SENT', old);
    const oldSkipped = await make('SKIPPED', old);
    const oldPending = await make('PENDING', old);
    const recentSent = await make('SENT', new Date());
    await app.get(NotificationEmailService).purgeFinished();
    const left = (
      await db.notificationEmail.findMany({
        where: {
          id: {
            in: [oldSent.id, oldSkipped.id, oldPending.id, recentSent.id],
          },
        },
        select: { id: true },
      })
    ).map((e) => e.id);
    expect(left.sort()).toEqual([oldPending.id, recentSent.id].sort());
  });

  it('skips reminders for inactive requesters without blocking others', async () => {
    await status('WAITING_FOR_EMPLOYEE').expect(200);
    await db.user.update({
      where: { id: users.employee.id },
      data: { status: 'INACTIVE' },
    });
    await app
      .get(TicketRemindersService)
      .runSweep(new Date(Date.now() + waitingReminderIntervalMs() * 10 + 1000));
    expect(
      await db.notification.count({
        where: { ticketId, type: 'WAITING_REMINDER' },
      }),
    ).toBe(0);
  });

  it('retries failed deliveries with backoff', async () => {
    const mail = app.get<FakeMailProvider>(MailProvider);
    const emails = app.get(NotificationEmailService);
    await assign('second').expect(200);
    const later = new Date(Date.now() + notificationEmailDelayMs() + 1000);
    const find = () =>
      db.notificationEmail.findFirstOrThrow({
        where: {
          notification: { ticketId, recipientUserId: users.second.id },
        },
      });
    mail.fail = true;
    try {
      await emails.runBatch(later);
    } finally {
      mail.fail = false;
    }
    const email = await find();
    expect(email).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      lastError: 'Error',
    });
    expect(email.nextAttemptAt.getTime()).toBeGreaterThan(later.getTime());
    await emails.runBatch(later);
    expect(await find()).toMatchObject({ status: 'PENDING', attempts: 1 });
    await emails.runBatch(email.nextAttemptAt);
    expect(
      await db.notificationEmail.findUniqueOrThrow({ where: { id: email.id } }),
    ).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  it('retains notification history without giving admins notifications', async () => {
    await message().expect(201);
    const sent = (await get('/notifications', 'collaborator').expect(200)).body
      .items;
    await patch(`/tickets/subtasks/${subtaskId}`, 'manager', {
      assignedAgentId: null,
    }).expect(200);
    expect(
      (await get('/notifications', 'collaborator').expect(200)).body.items,
    ).toEqual([
      expect.objectContaining({ type: 'SUBTASK_UNASSIGNED' }),
      ...sent,
    ]);
    await patch(`/notifications/${sent[0].id}/read`, 'collaborator').expect(
      200,
    );
    const after = await get(`/tickets/${ticketId}`, 'collaborator').expect(200);
    expect((after.body as { staffAccess?: string }).staffAccess).toBe(
      'WORKING',
    );
    for (const who of ['admin', 'superAdmin']) {
      expect((await get('/notifications', who).expect(200)).body.items).toEqual(
        [],
      );
      await get(`/tickets/${ticketId}`, who).expect(200);
    }
  });

  it.each(['anonymous', 'inactive', 'invalid-session'])(
    'rejects %s access to all notification APIs',
    async (state) => {
      if (state === 'invalid-session')
        await db.user.update({
          where: { id: users.agent.id },
          data: { sessionVersion: 1 },
        });
      for (const [method, path] of [
        ['get', '/notifications'],
        ['get', '/notifications/unread-count'],
        ['patch', '/notifications/1/read'],
        ['patch', '/notifications/read-all'],
      ] as const) {
        const req = request(app.getHttpServer())[method](path);
        if (state !== 'anonymous')
          req.set(
            'Authorization',
            `Bearer ${token(state === 'inactive' ? 'inactive' : 'agent')}`,
          );
        await req.expect(401);
      }
    },
  );

  it.each(['assignment', 'subtask', 'message', 'status', 'reopen', 'team'])(
    'rolls back %s and notifications together when notification insertion fails',
    async (action) => {
      if (action === 'reopen') await status('RESOLVED').expect(200);
      if (action === 'message')
        await status('WAITING_FOR_EMPLOYEE').expect(200);
      const before = await db.ticket.findUniqueOrThrow({
        where: { id: ticketId },
      });
      const sent = await rows();
      const written = await db.ticketMessage.count({ where: { ticketId } });
      const functionName = `fail_notification_${randomUUID().replaceAll('-', '')}`;
      await db.$executeRawUnsafe(
        `CREATE FUNCTION "${functionName}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test notification rollback'; END $$`,
      );
      await db.$executeRawUnsafe(
        `CREATE TRIGGER "${functionName}" BEFORE INSERT ON "Notification" FOR EACH ROW WHEN (NEW."ticketId" = ${ticketId}) EXECUTE FUNCTION "${functionName}"()`,
      );
      try {
        const mutate =
          action === 'assignment'
            ? assign('second')
            : action === 'subtask'
              ? patch(`/tickets/subtasks/${subtaskId}`, 'manager', {
                  assignedAgentId: users.historical.id,
                })
              : action === 'message'
                ? message()
                : action === 'status'
                  ? status('RESOLVED')
                  : action === 'reopen'
                    ? reopen('employee')
                    : patch(`/tickets/${ticketId}/assignment`, 'manager', {
                        teamId: otherTeamId,
                        reason: 'This is about the network',
                      });
        await mutate.expect(500);
        expect(await rows()).toEqual(sent);
        expect(
          await db.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
        ).toEqual(before);
        expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(
          written,
        );
        expect(await db.ticketWorkCycle.count({ where: { ticketId } })).toBe(2);
        expect(
          (await db.subtask.findUniqueOrThrow({ where: { id: subtaskId } }))
            .assignedAgentId,
        ).toBe(users.collaborator.id);
      } finally {
        await db.$executeRawUnsafe(
          `DROP TRIGGER "${functionName}" ON "Notification"`,
        );
        await db.$executeRawUnsafe(`DROP FUNCTION "${functionName}"()`);
      }
    },
  );
});
