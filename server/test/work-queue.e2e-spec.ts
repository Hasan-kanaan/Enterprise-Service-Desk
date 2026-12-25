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
import { removeFixtures } from './fixture-cleanup';
import { jwtConstants } from '../src/auth/auth.constants';
import {
  TicketPriority,
  TicketStatus,
  User,
  UserRole,
} from '../generated/prisma/client';
import { SystemSettingsService } from '../src/settings/system-settings.service';

type Item = { id: number; stale?: boolean; lastActivityAt: string };
const HOUR = 3_600_000;

describe('Work queues: sorting, stale flag and saved views', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let categoryId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const teams: number[] = [];
  const http = () => request(app.getHttpServer());
  const list = async (who: string, query: Record<string, string>) =>
    (
      await http()
        .get(`/tickets?${new URLSearchParams(query).toString()}`)
        .set('Authorization', `Bearer ${token(who)}`)
        .expect((res) => {
          if (res.status !== 200)
            throw new Error(
              `${res.status} ${JSON.stringify(res.body)} ${JSON.stringify(query)}`,
            );
        })
    ).body as { items: Item[]; total: number; page: number; pageSize: number };
  /** Walks every page (two rows each) and returns the ids in order. */
  const all = async (who: string, query: Record<string, string>) => {
    const ids: number[] = [];
    for (let number = 1; ; number++) {
      const page = await list(who, {
        ...query,
        pageSize: '2',
        page: String(number),
      });
      expect(page).toMatchObject({ page: number, pageSize: 2 });
      ids.push(...page.items.map((item) => item.id));
      if (number * 2 >= page.total) {
        expect(ids).toHaveLength(page.total);
        return ids;
      }
    }
  };
  const ticket = async (data: {
    priority: TicketPriority;
    status?: TicketStatus;
    dueInHours?: number | null;
    responded?: boolean;
    createdHoursAgo: number;
    activityHoursAgo?: number;
  }) => {
    const now = Date.now();
    const due =
      data.dueInHours === undefined || data.dueInHours === null
        ? null
        : new Date(now + data.dueInHours * HOUR);
    const created = await db.ticket.create({
      data: {
        title: `Queue ${randomUUID()}`,
        description: 'Queue test',
        requesterId: users.employee.id,
        categoryId,
        priority: data.priority,
        status: data.status ?? 'IN_PROGRESS',
        assignedAgentId: users.agent.id,
        allRegions: true,
        allDepartments: true,
        createdAt: new Date(now - data.createdHoursAgo * HOUR),
        lastActivityAt: new Date(
          now - (data.activityHoursAgo ?? data.createdHoursAgo) * HOUR,
        ),
        firstRespondedAt: data.responded ? new Date(now - HOUR) : null,
        firstResponseDueAt: data.responded ? null : due,
        resolutionDueAt: data.responded ? due : null,
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: new Date(),
          },
        },
      },
    });
    return created.id;
  };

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
      manager: 'MANAGER',
      agent: 'AGENT',
      other: 'AGENT',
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
          status: 'ACTIVE',
        },
      });
    }
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
  });

  afterEach(async () => {
    await removeFixtures(db, {
      teams: teams.splice(0),
      users: Object.values(users).map((user) => user.id),
      categories: [categoryId],
    });
  });

  it('lists work that is yours by assignment, subtask or team, each once', async () => {
    const make = async (
      status: TicketStatus = 'IN_PROGRESS',
      agent = 'other',
    ) => {
      const id = await ticket({
        priority: 'MEDIUM',
        status,
        createdHoursAgo: 2,
      });
      await db.ticket.update({
        where: { id },
        data: { assignedAgentId: users[agent].id },
      });
      return id;
    };
    const subtask = async (ticketId: number) => {
      const cycle = await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId },
      });
      return db.subtask.create({
        data: {
          ticketId,
          createdInCycleId: cycle.id,
          title: 'Check cable',
          description: 'Do it',
          assignedAgentId: users.agent.id,
        },
      });
    };
    const assigned = await make('IN_PROGRESS', 'agent');
    const helping = await make();
    const both = await make('IN_PROGRESS', 'agent');
    const neither = await make();
    const ended = await make('RESOLVED');
    const endedCycle = await make();
    const task = await subtask(helping);
    await subtask(helping);
    await subtask(both);
    await subtask(ended);
    await subtask(endedCycle);
    await db.ticketWorkCycle.updateMany({
      where: { ticketId: endedCycle },
      data: { outcome: 'RESOLVED', endedAt: new Date() },
    });
    const ids = async (queue?: string) =>
      (
        await all('agent', {
          categoryId: String(categoryId),
          ...(queue ? { queue } : {}),
        })
      ).sort((a, b) => a - b);

    expect(await ids('assigned')).toEqual([assigned, helping, both]);
    expect(await ids()).toEqual([assigned, helping, both]);
    expect(await ids('team')).toEqual([]);
    for (const queue of ['mine', 'primary', 'collaboration', 'intake'])
      await http()
        .get(`/tickets?queue=${queue}`)
        .set('Authorization', `Bearer ${token('agent')}`)
        .expect(400);

    const team = await db.team.create({
      data: {
        name: randomUUID(),
        scope: 'GLOBAL',
        members: { create: { userId: users.agent.id } },
      },
    });
    try {
      await db.ticket.update({
        where: { id: neither },
        data: { assignedTeamId: team.id },
      });
      expect(await ids('team')).toEqual([neither]);
      await db.subtask.updateMany({
        where: { ticketId: { in: [both, ended, endedCycle] } },
        data: { assignedTeamId: team.id },
      });
      expect(await ids('team')).toEqual(
        [both, neither, ended].sort((a, b) => a - b),
      );
      await db.subtask.updateMany({
        where: { ticketId: both },
        data: { status: 'CANCELLED' },
      });
      expect(await ids('team')).toEqual([neither, ended]);
      await db.subtask.updateMany({
        where: { ticketId: both },
        data: { status: 'TODO' },
      });
      await db.subtask.updateMany({
        where: { ticketId: { in: [both, ended, endedCycle] } },
        data: { assignedTeamId: null },
      });
      const unassigned = await ticket({
        priority: 'LOW',
        status: 'NEW',
        createdHoursAgo: 1,
      });
      await db.ticket.update({
        where: { id: unassigned },
        data: { assignedAgentId: null },
      });
      expect(await ids('unassigned')).toEqual([unassigned]);
      expect(
        await all('manager', {
          queue: 'unassigned',
          categoryId: String(categoryId),
        }),
      ).toEqual([unassigned]);
      expect(
        await all('agent', {
          queue: 'all',
          noAgent: 'true',
          categoryId: String(categoryId),
        }),
      ).toEqual([unassigned]);
      await db.ticket.update({
        where: { id: unassigned },
        data: { assignedTeamId: team.id },
      });
      expect(await ids('unassigned')).toEqual([]);
      expect(await ids('team')).toEqual([neither, unassigned]);
      await db.ticket.delete({ where: { id: unassigned } });
      expect(await ids()).toEqual([assigned, helping, both, neither]);
      expect(await ids('assigned')).toEqual([assigned, helping, both]);
      const get = async (path: string) =>
        (
          await http()
            .get(path)
            .set('Authorization', `Bearer ${token('agent')}`)
            .expect(200)
        ).body;
      expect(await get('/tickets/summary')).toMatchObject({
        counts: [3, 1, expect.any(Number)],
      });
      expect(await get('/ticket-workspace/home')).toMatchObject({ open: 3 });

      await db.subtask.updateMany({
        where: { ticketId: task.ticketId },
        data: { assignedAgentId: null },
      });
      expect(await ids('assigned')).toEqual([assigned, both]);
    } finally {
      await db.ticket.updateMany({
        where: { assignedTeamId: team.id },
        data: { assignedTeamId: null },
      });
      await db.team.delete({ where: { id: team.id } });
    }
  });

  it('lists work due before the business day ends and builds the home page', async () => {
    const dueNow = await ticket({
      priority: 'HIGH',
      dueInHours: 0.02,
      createdHoursAgo: 3,
      activityHoursAgo: 3,
    });
    const tomorrow = await ticket({
      priority: 'LOW',
      dueInHours: 30,
      createdHoursAgo: 2,
      activityHoursAgo: 0.5,
    });
    const overdue = await ticket({
      priority: 'LOW',
      dueInHours: -2,
      createdHoursAgo: 5,
      activityHoursAgo: 5,
    });
    const waiting = await ticket({
      priority: 'MEDIUM',
      status: 'WAITING_FOR_EMPLOYEE',
      dueInHours: 0.02,
      responded: true,
      createdHoursAgo: 4,
      activityHoursAgo: 4,
    });
    // Waiting pauses the clock, so it is not "due today" even when its date is.
    expect(await all('agent', { queue: 'assigned', sla: 'due_today' })).toEqual(
      [dueNow],
    );

    // A finished cycle rated in the last 30 days counts; old or cleared ratings do not.
    const rated = async (score: number, daysAgo: number, cleared = false) => {
      const id = await ticket({
        priority: 'LOW',
        status: 'RESOLVED',
        createdHoursAgo: 900,
      });
      const cycle = await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId: id },
      });
      await db.ticketWorkCycle.update({
        where: { id: cycle.id },
        data: {
          outcome: 'RESOLVED',
          endedAt: new Date(),
          endingAgentId: users.agent.id,
        },
      });
      await db.ticketRating.create({
        data: {
          ticketId: id,
          cycleId: cycle.id,
          score,
          createdAt: new Date(Date.now() - daysAgo * 24 * HOUR),
          clearedAt: cleared ? new Date() : null,
        },
      });
    };
    await rated(4, 2);
    await rated(5, 10);
    await rated(1, 40);
    await rated(1, 1, true);

    type Home = {
      open: number;
      unassigned: number;
      overdue: { count: number; items: Item[] };
      dueToday: { count: number; items: Item[] };
      waiting: { count: number; items: Item[] };
      recent: { count: number; items: Item[] };
      rating: { days: number; count: number; average: number | null };
    };
    const home = async (who: string) =>
      (
        await http()
          .get('/ticket-workspace/home')
          .set('Authorization', `Bearer ${token(who)}`)
          .expect(200)
      ).body as Home;
    const mine = await home('agent');
    expect(mine.open).toBe(4);
    expect(mine.unassigned).toEqual(expect.any(Number));
    expect(mine.overdue).toEqual({
      count: 1,
      items: [expect.objectContaining({ id: overdue })],
    });
    expect(mine.dueToday.items.map((item) => item.id)).toEqual([dueNow]);
    expect(mine.waiting.items.map((item) => item.id)).toEqual([waiting]);
    expect(mine.recent.items.map((item) => item.id)).toEqual([
      tomorrow,
      dueNow,
      waiting,
      overdue,
    ]);
    expect(mine.rating).toEqual({ days: 30, count: 2, average: 4.5 });

    const team = await db.team.create({
      data: {
        name: randomUUID(),
        scope: 'GLOBAL',
        managers: { create: { managerId: users.manager.id } },
      },
    });
    teams.push(team.id);
    await db.ticketWorkCycle.updateMany({
      where: { endingAgentId: users.agent.id },
      data: { endingTeamId: team.id },
    });
    const managers = await home('manager');
    expect(managers.unassigned).toEqual(expect.any(Number));
    expect(managers.rating).toEqual({ days: 30, count: 2, average: 4.5 });
    expect((await home('other')).rating).toEqual({
      days: 30,
      count: 0,
      average: null,
    });
    await http()
      .get('/ticket-workspace/home')
      .set('Authorization', `Bearer ${token('employee')}`)
      .expect(403);
  });

  it('opens support queues most urgent first and pages without gaps or repeats', async () => {
    const overdue = await ticket({
      priority: 'LOW',
      dueInHours: -2,
      createdHoursAgo: 1,
    });
    const soonHigh = await ticket({
      priority: 'HIGH',
      dueInHours: 1,
      createdHoursAgo: 5,
    });
    const soonLow = await ticket({
      priority: 'LOW',
      dueInHours: 1,
      createdHoursAgo: 4,
    });
    const later = await ticket({
      priority: 'CRITICAL',
      dueInHours: 10,
      responded: true,
      createdHoursAgo: 3,
    });
    const waiting = await ticket({
      priority: 'CRITICAL',
      status: 'WAITING_FOR_EMPLOYEE',
      dueInHours: -5,
      responded: true,
      createdHoursAgo: 2,
    });
    const noTarget = await ticket({ priority: 'MEDIUM', createdHoursAgo: 6 });
    // Same deadline: higher priority first. Waiting and no target come last.
    expect(await all('agent', { queue: 'assigned' })).toEqual([
      overdue,
      soonHigh,
      soonLow,
      later,
      waiting,
      noTarget,
    ]);
    expect(await all('agent', { queue: 'assigned', sort: 'newest' })).toEqual([
      overdue,
      waiting,
      later,
      soonLow,
      soonHigh,
      noTarget,
    ]);
    expect(await all('agent', { queue: 'assigned', sort: 'oldest' })).toEqual([
      noTarget,
      soonHigh,
      soonLow,
      later,
      waiting,
      overdue,
    ]);
    // Highest priority first, newest first within a priority.
    expect(await all('agent', { queue: 'assigned', sort: 'priority' })).toEqual(
      [waiting, later, soonHigh, noTarget, overdue, soonLow],
    );
    // The employee's own list stays newest first.
    expect((await list('employee', { queue: 'requests' })).items[0].id).toBe(
      overdue,
    );
  });

  it('rejects an invalid page, page size or sort', async () => {
    for (let i = 0; i < 3; i++)
      await ticket({ priority: 'LOW', dueInHours: i, createdHoursAgo: i });
    for (const query of [
      'page=0',
      'page=x',
      'pageSize=0',
      'pageSize=101',
      'cursor=abc',
      'limit=2',
    ])
      await http()
        .get(`/tickets?queue=assigned&sort=oldest&${query}`)
        .set('Authorization', `Bearer ${token('agent')}`)
        .expect(400);
    await http()
      .get('/tickets?queue=assigned&sort=sideways')
      .set('Authorization', `Bearer ${token('agent')}`)
      .expect(400);
  });

  it('flags tickets with no activity for the configured days; any work clears it', async () => {
    const quiet = await ticket({
      priority: 'LOW',
      createdHoursAgo: 100,
      activityHoursAgo: 80,
    });
    const busy = await ticket({
      priority: 'LOW',
      createdHoursAgo: 100,
      activityHoursAgo: 2,
    });
    const waiting = await ticket({
      priority: 'LOW',
      status: 'WAITING_FOR_EMPLOYEE',
      createdHoursAgo: 100,
      activityHoursAgo: 80,
    });
    const flags = async () =>
      Object.fromEntries(
        (await list('agent', { queue: 'assigned', pageSize: '50' })).items.map(
          (item) => [item.id, item.stale],
        ),
      );
    expect(await flags()).toMatchObject({
      [quiet]: true,
      [busy]: false,
      [waiting]: false,
    });
    expect(
      (await list('agent', { queue: 'assigned', stale: 'true' })).items.map(
        (i) => i.id,
      ),
    ).toEqual([quiet]);
    expect(await all('agent', { queue: 'assigned', sort: 'quiet' })).toEqual([
      quiet,
      waiting,
      busy,
    ]);

    // An internal note is activity.
    const cycle = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId: quiet },
    });
    await http()
      .post(`/tickets/${quiet}/internal-notes`)
      .set('Authorization', `Bearer ${token('agent')}`)
      .send({
        content: 'Looking',
        expectedCycleId: cycle.id,
        clientRequestId: randomUUID(),
      })
      .expect(201);
    expect((await flags())[quiet]).toBe(false);

    // Scheduler bookkeeping is not activity; a status change is.
    const before = await db.ticket.findUniqueOrThrow({ where: { id: busy } });
    await db.ticket.update({
      where: { id: busy },
      data: { slaPausedMinutes: 5 },
    });
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: busy } }))
        .lastActivityAt,
    ).toEqual(before.lastActivityAt);
    await db.ticket.update({
      where: { id: busy },
      data: { status: 'BLOCKED' },
    });
    expect(
      (
        await db.ticket.findUniqueOrThrow({ where: { id: busy } })
      ).lastActivityAt.getTime(),
    ).toBeGreaterThan(before.lastActivityAt.getTime());

    // 0 days turns the flag off.
    await http()
      .put('/settings')
      .set('Authorization', `Bearer ${token('superAdmin')}`)
      .send({ staleTicketDays: 0 })
      .expect(200);
    try {
      await app.get(SystemSettingsService).get();
      expect(
        (await list('agent', { queue: 'assigned', stale: 'true' })).items,
      ).toEqual([]);
    } finally {
      await http()
        .put('/settings')
        .set('Authorization', `Bearer ${token('superAdmin')}`)
        .send({ staleTicketDays: 3 })
        .expect(200);
      await app.get(SystemSettingsService).get();
    }
  });

  it('keeps saved views private to their owner and validates them', async () => {
    const created = (
      await http()
        .post('/ticket-views')
        .set('Authorization', `Bearer ${token('agent')}`)
        .send({
          page: 'assigned',
          name: '  My urgent ones ',
          filters: {
            priorities: ['HIGH', 'CRITICAL'],
            sla: 'overdue',
            sort: 'urgent',
            stale: true,
            teamId: 7,
            search: 'printer',
          },
        })
        .expect(201)
    ).body as { id: number; name: string; filters: object };
    expect(created.name).toBe('My urgent ones');
    expect(created.filters).toEqual({
      priorities: ['HIGH', 'CRITICAL'],
      sla: 'overdue',
      sort: 'urgent',
      stale: true,
      teamId: 7,
      search: 'printer',
    });
    await http()
      .post('/ticket-views')
      .set('Authorization', `Bearer ${token('agent')}`)
      .send({ page: 'assigned', name: 'My urgent ones', filters: {} })
      .expect(409);
    for (const bad of [
      { page: 'everything', name: 'x', filters: {} },
      { page: 'assigned', name: '', filters: {} },
      { page: 'assigned', name: 'x', filters: { priorities: ['URGENT'] } },
      { page: 'assigned', name: 'x', filters: { sort: 'random' } },
      { page: 'assigned', name: 'x', filters: { requesterId: 5 } },
    ])
      await http()
        .post('/ticket-views')
        .set('Authorization', `Bearer ${token('agent')}`)
        .send(bad)
        .expect(400);
    await http()
      .post('/ticket-views')
      .set('Authorization', `Bearer ${token('employee')}`)
      .send({ page: 'assigned', name: 'x', filters: {} })
      .expect(403);

    expect(
      (
        await http()
          .get('/ticket-views?page=assigned')
          .set('Authorization', `Bearer ${token('other')}`)
          .expect(200)
      ).body,
    ).toEqual([]);
    await http()
      .patch(`/ticket-views/${created.id}`)
      .set('Authorization', `Bearer ${token('other')}`)
      .send({ name: 'Mine now' })
      .expect(404);
    await http()
      .delete(`/ticket-views/${created.id}`)
      .set('Authorization', `Bearer ${token('other')}`)
      .expect(404);

    const renamed = await http()
      .patch(`/ticket-views/${created.id}`)
      .set('Authorization', `Bearer ${token('agent')}`)
      .send({ name: 'Overdue', filters: { sla: 'overdue' } })
      .expect(200);
    expect(renamed.body).toMatchObject({
      name: 'Overdue',
      filters: { sla: 'overdue' },
    });
    expect(
      (
        await http()
          .get('/ticket-views?page=assigned')
          .set('Authorization', `Bearer ${token('agent')}`)
          .expect(200)
      ).body,
    ).toHaveLength(1);
    expect(
      (
        await http()
          .get('/ticket-views?page=team')
          .set('Authorization', `Bearer ${token('agent')}`)
          .expect(200)
      ).body,
    ).toEqual([]);
    await http()
      .delete(`/ticket-views/${created.id}`)
      .set('Authorization', `Bearer ${token('agent')}`)
      .expect(200);
  });
});
