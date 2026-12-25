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
import { SubtaskStatus, User, UserRole } from '../generated/prisma/client';
import { SlaEscalationService } from '../src/tickets/sla-escalation.service';
import { AutoCloseService } from '../src/tickets/auto-close.service';
import { AnalyticsService } from '../src/analytics/analytics.service';
import { anonymizeTicket, formerUserId } from '../src/privacy/anonymize';

type Item = {
  kind: string;
  reason: string | null;
  changedBy: { id: number; displayName: string } | null;
  subtask: { id: number; title: string } | null;
  status: { from: string | null; to: string | null } | null;
  priority: { from: string; to: string } | null;
  team: { from: Named; to: Named } | null;
  agent: { from: Person; to: Person } | null;
};
type Named = { id: number; name: string } | null;
type Person = { id: number; displayName: string } | null;

describe('Teams of a ticket and its history (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let network: { id: number; name: string };
  let security: { id: number; name: string };
  let categoryId: number, ticketId: number, cycleId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const bearer = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const send = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    who: string,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', bearer(who))
      .send(body);
  const read = async <T>(path: string, who: string) =>
    (await send('get', path, who).expect(200)).body as T;
  const t = (suffix = '') => `/tickets/${ticketId}${suffix}`;
  const status = (who: string, body: object) =>
    send('patch', t('/status'), who, body);
  const resolve = (who: string, extra: object = {}) =>
    status(who, {
      status: 'RESOLVED',
      resolutionSummary: 'Replaced the cable',
      ...extra,
    });
  const person = (name: string) => ({
    id: users[name].id,
    displayName: users[name].displayName,
  });
  const events = async (id = ticketId) =>
    (await read<{ items: Item[] }>(`/tickets/${id}/events?limit=50`, 'reader'))
      .items;
  const help = async (
    data: { status?: SubtaskStatus; agent?: string | null } = {},
  ) =>
    (
      await db.subtask.create({
        data: {
          ticketId,
          createdInCycleId: cycleId,
          title: 'Check the firewall',
          description: '',
          status: data.status ?? 'TODO',
          assignedTeamId: security.id,
          assignedAgentId: data.agent ? users[data.agent].id : null,
        },
      })
    ).id;
  const listed = async (who: string, query: string) =>
    (
      await read<{ items: { id: number; helpingTeams: Named[] }[] }>(
        `/tickets?categoryId=${categoryId}&${query}`,
        who,
      )
    ).items;
  const told = async (type: 'SLA_BREACHED' | 'LOW_RATING') =>
    (
      await db.notification.findMany({
        where: { ticketId, type },
        orderBy: { recipientUserId: 'asc' },
        select: { recipientUserId: true },
      })
    ).map((row) => row.recipientUserId);
  const waitForLock = async (query: string) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const [{ count }] = await db.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE ${query}`;
      if (count) return;
      await new Promise((done) => setTimeout(done, 20));
    }
    throw new Error(`Nothing waits for ${query}`);
  };
  const holding = async (work: (tx: PrismaService) => Promise<unknown>) => {
    let release!: () => void, ready!: () => void;
    const locked = new Promise<void>((done) => (ready = done));
    const gate = new Promise<void>((done) => (release = done));
    const finished = db.$transaction(
      async (tx) => {
        await work(tx as PrismaService);
        ready();
        await gate;
      },
      { timeout: 15000 },
    );
    await locked;
    return async () => {
      release();
      await finished;
    };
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
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [network.id, security.id],
      categories: [categoryId],
      tickets: [ticketId],
    });
  });
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID().slice(0, 8);
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      follower: 'EMPLOYEE',
      stranger: 'EMPLOYEE',
      manager: 'MANAGER',
      secondManager: 'MANAGER',
      securityManager: 'MANAGER',
      outsideManager: 'MANAGER',
      agent: 'AGENT',
      securityAgent: 'AGENT',
      reader: 'AGENT',
      admin: 'ADMIN',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name} ${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
        },
      });
    }
    const team = (name: string, managers: string[], members: string[]) =>
      db.team.create({
        data: {
          name: `${name} ${prefix}`,
          scope: 'GLOBAL',
          managers: {
            create: managers.map((who) => ({ managerId: users[who].id })),
          },
          members: {
            create: members.map((who) => ({ userId: users[who].id })),
          },
        },
        select: { id: true, name: true },
      });
    network = await team('Network', ['manager', 'secondManager'], ['agent']);
    security = await team('Security', ['securityManager'], ['securityAgent']);
    categoryId = (
      await db.ticketCategory.create({ data: { name: `category ${prefix}` } })
    ).id;
    const ticket = await db.ticket.create({
      data: {
        title: 'No connection',
        description: 'The network is down',
        requesterId: users.employee.id,
        categoryId,
        status: 'IN_PROGRESS',
        assignedTeamId: network.id,
        assignedAgentId: users.agent.id,
        allRegions: true,
        allDepartments: true,
        watchers: { create: { userId: users.follower.id } },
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
    ticketId = ticket.id;
    cycleId = ticket.workCycles[0].id;
  });

  describe('rights of the managers', () => {
    const act = {
      priority: (who: string) =>
        send('patch', t(), who, { priority: 'CRITICAL' }),
      decline: (who: string) =>
        send('post', t('/decline'), who, {
          category: 'OUT_OF_SCOPE',
          reason: 'We do not support this',
        }),
    };

    it.each(['priority', 'decline'] as const)(
      'refuses a %s that waited for the removal of the manager',
      async (action) => {
        const release = await holding(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Team" WHERE id = ${network.id} FOR UPDATE`;
          await tx.teamManager.delete({
            where: {
              teamId_managerId: {
                teamId: network.id,
                managerId: users.manager.id,
              },
            },
          });
        });
        const waiting = act[action]('manager').then((response) => response);
        try {
          await waitForLock('SELECT id FROM "Team" WHERE id IN%');
        } finally {
          await release();
        }
        expect((await waiting).status).toBe(403);
        expect(
          await db.ticket.findUniqueOrThrow({ where: { id: ticketId } }),
        ).toMatchObject({ status: 'IN_PROGRESS', priority: 'MEDIUM' });
      },
    );

    it('lets the removal of a manager wait for the decline that is running', async () => {
      const release = await holding(
        (tx) =>
          tx.$queryRaw`SELECT id FROM "User" WHERE id = ${users.employee.id} FOR UPDATE`,
      );
      const declined = act.decline('manager').then((response) => response);
      let removed: Promise<{ status: number }> | undefined;
      try {
        await waitForLock('SELECT id FROM "User" WHERE id IN%FOR SHARE');
        removed = send(
          'delete',
          `/organization/teams/${network.id}/managers/${users.manager.id}`,
          'admin',
        ).then((response) => response);
        await waitForLock('SELECT id FROM "Team" WHERE id =%FOR UPDATE');
        expect(
          await db.teamManager.count({
            where: { teamId: network.id, managerId: users.manager.id },
          }),
        ).toBe(1);
      } finally {
        await release();
      }
      expect((await declined).status).toBe(201);
      if ((await removed).status === 409)
        await send(
          'delete',
          `/organization/teams/${network.id}/managers/${users.manager.id}`,
          'admin',
        ).expect(200);
      expect((await events())[0]).toMatchObject({
        changedBy: person('manager'),
        status: { to: 'DECLINED' },
      });
    });

    it('gives the managers of a helping team the same rights while its subtask counts', async () => {
      await act.priority('securityManager').expect(403);
      const subtask = await help({ status: 'COMPLETED' });
      await act.priority('securityManager').expect(200);
      await act.decline('outsideManager').expect(403);
      await act.decline('reader').expect(403);
      await resolve('securityAgent').expect(200);
      await status('outsideManager', { status: 'CLOSED' }).expect(403);
      await status('securityManager', { status: 'CLOSED' }).expect(200);
      await send('post', t('/reopen'), 'securityManager', {
        reason: 'It happened again',
      }).expect(201);
      await act.decline('securityManager').expect(403);
      await db.subtask.delete({ where: { id: subtask } });
    });

    it('lets any manager step in only when none of the teams has a manager', async () => {
      await help();
      await db.teamManager.deleteMany({ where: { teamId: network.id } });
      await act.priority('outsideManager').expect(403);
      await db.user.update({
        where: { id: users.securityManager.id },
        data: { status: 'INACTIVE' },
      });
      await act.priority('outsideManager').expect(200);
      await act.decline('outsideManager').expect(201);
    });
  });

  it('shows a helping team on the ticket and puts the ticket in its lists', async () => {
    const mine = () => listed('securityAgent', 'queue=team');
    expect(await mine()).toEqual([]);
    const subtask = await help();
    const own = await db.subtask.create({
      data: {
        ticketId,
        createdInCycleId: cycleId,
        title: 'Own team',
        description: '',
        assignedTeamId: network.id,
      },
    });
    expect((await mine()).map(({ helpingTeams }) => helpingTeams)).toEqual([
      [security],
    ]);
    for (const [who, query, found] of [
      ['securityManager', 'queue=team&noAgent=true', 1],
      ['securityAgent', 'queue=team&noAgent=true', 1],
      ['reader', 'queue=team', 0],
      ['reader', `queue=all&teamId=${security.id}`, 1],
      ['reader', `queue=all&teamId=${security.id}&noAgent=true`, 1],
      ['admin', `queue=all&teamId=${security.id}`, 1],
      ['reader', 'queue=all&noAgent=true', 0],
    ] as const)
      expect([who, query, (await listed(who, query)).length]).toEqual([
        who,
        query,
        found,
      ]);
    for (const who of ['reader', 'employee'])
      expect(
        (await read<{ ownership: { helpingTeams: unknown } }>(t(), who))
          .ownership.helpingTeams,
      ).toEqual([{ ...security, managers: [person('securityManager')] }]);
    await send(
      'post',
      `/tickets/subtasks/${subtask}/take`,
      'securityAgent',
    ).expect(201);
    expect(await listed('securityManager', 'queue=team&noAgent=true')).toEqual(
      [],
    );
    expect(await mine()).toHaveLength(1);
    await db.subtask.delete({ where: { id: own.id } });
    await send('patch', `/tickets/subtasks/${subtask}`, 'securityAgent', {
      status: 'COMPLETED',
    }).expect(200);
    await resolve('agent').expect(200);
    expect(await mine()).toHaveLength(1);
    await send('post', t('/reopen'), 'employee', {
      reason: 'It happened again',
    }).expect(201);
    expect(await mine()).toEqual([]);
  });

  it('drops a helping team whose subtask was cancelled', async () => {
    await help({ status: 'CANCELLED' });
    expect(await listed('securityAgent', 'queue=team')).toEqual([]);
    expect(
      (await read<{ ownership: { helpingTeams: unknown[] } }>(t(), 'reader'))
        .ownership.helpingTeams,
    ).toEqual([]);
    await resolve('agent').expect(200);
  });

  it('tells the managers of all teams about a late ticket and a low rating', async () => {
    await help({ status: 'COMPLETED' });
    const managers = ['manager', 'secondManager', 'securityManager'].map(
      (name) => users[name].id,
    );
    await db.ticket.update({
      where: { id: ticketId },
      data: {
        firstRespondedAt: new Date('2026-01-01'),
        resolutionDueAt: new Date('2026-01-02'),
      },
    });
    await app.get(SlaEscalationService).runSweep(new Date());
    expect(await told('SLA_BREACHED')).toEqual(managers);
    await resolve('agent').expect(200);
    await send('put', t('/rating'), 'employee', { score: 2 }).expect(200);
    expect(await told('LOW_RATING')).toEqual(managers);
    expect(
      (
        await read<{ visible: boolean; rating: { score: number } | null }>(
          t('/rating'),
          'securityManager',
        )
      ).rating?.score,
    ).toBe(2);
    expect(
      await listed('securityManager', 'queue=team&rating=low'),
    ).toHaveLength(1);
  });

  it('asks before resolving a ticket with open subtasks', async () => {
    const subtask = await help({ agent: 'securityAgent' });
    await status('agent', { status: 'RESOLVED' }).expect(400);
    const refused = await resolve('agent').expect(409);
    const message = `The subtask "Check the firewall" (${security.name}) isn't finished yet.`;
    expect(refused.body).toEqual({
      statusCode: 409,
      error: 'Conflict',
      code: 'OPEN_SUBTASKS',
      message,
      subtasks: [
        {
          id: subtask,
          title: 'Check the firewall',
          team: security,
          agent: person('securityAgent'),
        },
      ],
    });
    const bulk = await send('post', '/tickets/bulk', 'agent', {
      action: 'status',
      status: 'RESOLVED',
      resolutionSummary: 'Replaced the cable',
      tickets: [{ id: ticketId }],
    });
    expect(bulk.body).toMatchObject({
      failed: 1,
      results: [{ id: ticketId, ok: false, message }],
    });
    await resolve('employee', { openSubtasksConfirmed: true }).expect(403);
    await resolve('agent', { openSubtasksConfirmed: true }).expect(200);
    await send('patch', `/tickets/subtasks/${subtask}`, 'securityAgent', {
      status: 'COMPLETED',
    }).expect(409);
  });

  it('counts a resolved ticket for its team and for the teams that finished a subtask', async () => {
    await help({ status: 'COMPLETED' });
    await help({ status: 'COMPLETED' });
    await resolve('agent').expect(200);
    const { teams } = await app
      .get(AnalyticsService)
      .overview({ days: '7' }, new Date(Date.now() + 1000));
    for (const { name } of [network, security])
      expect(teams.rows.find((row) => row.name === name)?.resolved).toBe(1);
  });

  it('keeps every change with who, before, after and why', async () => {
    const team = (value: { id: number; name: string }) => ({
      id: value.id,
      name: value.name,
    });
    const created = await send('post', t('/subtasks'), 'agent', {
      title: 'Check the firewall',
      description: '',
      assignedTeamId: security.id,
    }).expect(201);
    const subtaskId = (created.body as { id: number }).id;
    await send(
      'post',
      `/tickets/subtasks/${subtaskId}/take`,
      'securityAgent',
    ).expect(201);
    await send('patch', `/tickets/subtasks/${subtaskId}`, 'securityAgent', {
      status: 'COMPLETED',
    }).expect(200);
    await send('patch', `/tickets/subtasks/${subtaskId}`, 'agent', {
      status: 'IN_PROGRESS',
      reopenReason: 'The rule is still there',
    }).expect(200);
    await send('patch', t(), 'manager', { priority: 'HIGH' }).expect(200);
    await status('agent', {
      status: 'BLOCKED',
      message: 'Waiting for a new switch',
    }).expect(200);
    await status('agent', { status: 'IN_PROGRESS' }).expect(200);
    const long = 'Security runs this service. '.repeat(40).trim();
    await send('patch', t('/assignment'), 'manager', {
      teamId: security.id,
      reason: long,
    }).expect(200);
    await send('post', t('/take'), 'securityAgent').expect(201);
    const rows = await events();
    const plain = {
      kind: 'CHANGED',
      reason: null,
      subtask: null,
      status: null,
      priority: null,
      team: null,
      agent: null,
      mergedInto: null,
    };
    const subtask = { id: subtaskId, title: 'Check the firewall' };
    expect(rows.map((row) => ({ ...row, id: 0, createdAt: 0 }))).toEqual(
      [
        {
          ...plain,
          kind: 'TICKET_CREATED',
          changedBy: null,
          status: { from: null, to: 'IN_PROGRESS' },
          team: { from: null, to: team(network) },
          agent: { from: null, to: person('agent') },
        },
        {
          ...plain,
          kind: 'SUBTASK_CREATED',
          changedBy: person('agent'),
          subtask,
          status: { from: null, to: 'TODO' },
          team: { from: null, to: team(security) },
        },
        {
          ...plain,
          changedBy: person('securityAgent'),
          subtask,
          agent: { from: null, to: person('securityAgent') },
        },
        {
          ...plain,
          changedBy: person('securityAgent'),
          subtask,
          status: { from: 'TODO', to: 'COMPLETED' },
        },
        {
          ...plain,
          changedBy: person('agent'),
          subtask,
          reason: 'The rule is still there',
          status: { from: 'COMPLETED', to: 'IN_PROGRESS' },
        },
        {
          ...plain,
          changedBy: person('manager'),
          priority: { from: 'MEDIUM', to: 'HIGH' },
        },
        {
          ...plain,
          changedBy: person('agent'),
          reason: 'Waiting for a new switch',
          status: { from: 'IN_PROGRESS', to: 'BLOCKED' },
        },
        {
          ...plain,
          changedBy: person('agent'),
          status: { from: 'BLOCKED', to: 'IN_PROGRESS' },
        },
        {
          ...plain,
          changedBy: person('manager'),
          reason: long,
          status: { from: 'IN_PROGRESS', to: 'NEW' },
          team: { from: team(network), to: team(security) },
          agent: { from: person('agent'), to: null },
        },
        {
          ...plain,
          changedBy: person('securityAgent'),
          status: { from: 'NEW', to: 'ASSIGNED' },
          agent: { from: null, to: person('securityAgent') },
        },
      ]
        .reverse()
        .map((row) => ({ ...row, id: 0, createdAt: 0 })),
    );
    type Page = {
      items: { id: number }[];
      hasMore: boolean;
      nextCursor: string;
    };
    const first = await read<Page>(t('/events?limit=4'), 'admin');
    expect(first).toMatchObject({ hasMore: true });
    const next = await read<Page>(
      t(`/events?limit=50&cursor=${encodeURIComponent(first.nextCursor)}`),
      'admin',
    );
    expect(next.hasMore).toBe(false);
    expect([...first.items, ...next.items].map(({ id }) => id)).toEqual(
      (await read<Page>(t('/events?limit=50'), 'manager')).items.map(
        ({ id }) => id,
      ),
    );
    for (const who of ['employee', 'follower', 'stranger'])
      await send('get', t('/events'), who).expect(403);
  });

  it('records changes made by the organization pages and by the app itself', async () => {
    await send(
      'delete',
      `/organization/teams/${network.id}/members/${users.agent.id}`,
      'admin',
    ).expect(200);
    expect((await events())[0]).toMatchObject({
      changedBy: person('admin'),
      status: { from: 'IN_PROGRESS', to: 'NEW' },
      agent: { from: person('agent'), to: null },
    });
    await send('patch', t('/assignment'), 'manager', {
      agentId: users.manager.id,
    }).expect(200);
    await status('manager', { status: 'IN_PROGRESS' }).expect(200);
    await resolve('manager').expect(200);
    const past = new Date('2026-01-01');
    await db.ticket.update({
      where: { id: ticketId },
      data: { resolvedAt: past },
    });
    await db.ticket.update({
      where: { id: ticketId },
      data: { closingWarnedAt: past },
    });
    await app.get(AutoCloseService).runSweep(new Date());
    expect((await events()).slice(0, 2)).toMatchObject([
      { changedBy: null, status: { from: 'RESOLVED', to: 'CLOSED' } },
      {
        changedBy: person('manager'),
        reason: 'Replaced the cable',
        status: { from: 'IN_PROGRESS', to: 'RESOLVED' },
      },
    ]);
  });

  it('uses a reason once, and says the app restarted a merged ticket', async () => {
    const original = await send('post', '/tickets', 'stranger', {
      clientRequestId: randomUUID(),
      title: 'The same problem',
      description: 'No network',
      categoryId,
      allRegions: true,
      allDepartments: true,
      affectedRegionIds: [],
      affectedDepartmentIds: [],
    }).expect(201);
    const originalId = (original.body as { id: number }).id;
    expect((await events(originalId))[0]).toMatchObject({
      kind: 'TICKET_CREATED',
      changedBy: person('stranger'),
      status: { from: null, to: 'NEW' },
    });
    await send('post', t('/merge'), 'agent', {
      intoTicketId: originalId,
    }).expect(201);
    await send('post', `/tickets/${originalId}/decline`, 'manager', {
      category: 'OUT_OF_SCOPE',
      reason: 'We do not support this',
    }).expect(201);
    expect((await events(originalId))[0]).toMatchObject({
      changedBy: person('manager'),
      reason: 'We do not support this',
      status: { to: 'DECLINED' },
    });
    expect((await events())[0]).toMatchObject({
      changedBy: null,
      reason: `Ticket #${originalId} was declined.`,
      status: null,
      mergedInto: { from: { id: originalId }, to: null },
    });
  });

  it('refuses to change or delete the history, and lets it go with the ticket', async () => {
    const { id } = await db.ticketEvent.findFirstOrThrow({
      where: { ticketId },
    });
    for (const data of [
      { toStatus: 'NEW' as const },
      { reason: 'Another story' },
      { changedById: users.reader.id },
      { toAgentId: users.reader.id },
      { createdAt: new Date() },
    ])
      await expect(
        db.ticketEvent.update({ where: { id }, data }),
      ).rejects.toThrow('Ticket events are immutable');
    await expect(db.ticketEvent.delete({ where: { id } })).rejects.toThrow(
      'Ticket events are immutable',
    );
    const subtask = await help();
    await db.subtask.delete({ where: { id: subtask } });
    expect(await db.ticketEvent.count({ where: { ticketId } })).toBe(1);
    await db.team.delete({ where: { id: network.id } });
    await db.user.delete({ where: { id: users.agent.id } });
    expect(await db.ticketEvent.count({ where: { ticketId } })).toBe(3);
  });

  it('takes the words and the requester out of the history of an anonymized ticket', async () => {
    await status('agent', {
      status: 'WAITING_FOR_EMPLOYEE',
      message: 'What is your home address?',
    }).expect(200);
    await send('post', t('/messages'), 'employee', {
      content: 'Private answer',
      expectedCycleId: cycleId,
      clientRequestId: randomUUID(),
    }).expect(201);
    expect((await events())[0]).toMatchObject({
      changedBy: person('employee'),
      status: { from: 'WAITING_FOR_EMPLOYEE', to: 'IN_PROGRESS' },
    });
    await db.$transaction(async (tx) => {
      const former = await formerUserId(tx);
      expect(
        await anonymizeTicket(tx, ticketId, former, new Date(), {
          evenIfOpen: true,
        }),
      ).toBe(true);
    });
    const kept = await db.ticketEvent.findMany({ where: { ticketId } });
    expect(kept).toHaveLength(3);
    for (const event of kept) {
      expect(event.reason).toBeNull();
      expect(event.messageId).toBeNull();
      expect(event.changedById).not.toBe(users.employee.id);
    }
    const names = (await events()).map((row) => row.changedBy?.displayName);
    expect(new Set(names)).toEqual(new Set([undefined, 'Name removed']));
  });

  it('shows the reason or question in a box until the status changes', async () => {
    type Notice = {
      kind: string;
      text: string | null;
      by: Person;
      since: string;
    } | null;
    const notice = async (who: string) =>
      (await read<{ currentNotice: Notice }>(t(), who)).currentNotice;
    expect(await notice('employee')).toBeNull();
    await status('agent', {
      status: 'BLOCKED',
      message: 'Waiting for a new switch',
    }).expect(200);
    const blocked = await notice('employee');
    expect(blocked).toEqual({
      kind: 'BLOCKED',
      text: 'Waiting for a new switch',
      by: person('agent'),
      since: expect.any(String) as unknown,
    });
    for (const who of ['follower', 'reader', 'securityManager', 'admin'])
      expect(await notice(who)).toEqual(blocked);
    await send('patch', t('/assignment'), 'manager', {
      agentId: users.secondManager.id,
    }).expect(200);
    expect(await notice('employee')).toEqual(blocked);
    await status('agent', { status: 'IN_PROGRESS' }).expect(200);
    expect(await notice('employee')).toBeNull();
    const question = await send('post', t('/messages'), 'agent', {
      content: 'Which room?',
      expectedCycleId: cycleId,
      clientRequestId: randomUUID(),
    }).expect(201);
    const messageId = (question.body as { id: number }).id;
    await status('agent', {
      status: 'WAITING_FOR_EMPLOYEE',
      replyMessageId: messageId,
    }).expect(200);
    expect(await notice('employee')).toMatchObject({
      kind: 'WAITING',
      text: 'Which room?',
      by: person('agent'),
    });
    await send('patch', t(`/messages/${messageId}`), 'agent', {
      content: 'Which room and floor?',
      expectedCycleId: cycleId,
    }).expect(200);
    expect((await notice('employee'))?.text).toBe('Which room and floor?');
    await db.ticketMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date() },
    });
    expect(await notice('employee')).toMatchObject({
      kind: 'WAITING',
      text: null,
    });
    expect((await events())[0].reason).toBeNull();
    await send('post', t('/messages'), 'employee', {
      content: 'Room 12',
      expectedCycleId: cycleId,
      clientRequestId: randomUUID(),
    }).expect(201);
    expect(await notice('employee')).toBeNull();
  });

  it('keeps former work in the work history of an agent who worked on it', async () => {
    type History = {
      items: { ticketId: number; kind: string; contributions: string[] }[];
    };
    const history = async (who: string, query = '') =>
      (await read<History>(`/my-work-history?${query}`, who)).items;
    await send('patch', t('/assignment'), 'manager', {
      agentId: users.secondManager.id,
    }).expect(200);
    expect(await history('agent')).toEqual([]);
    await send('patch', t('/assignment'), 'manager', {
      agentId: users.agent.id,
    }).expect(200);
    await status('agent', {
      status: 'BLOCKED',
      message: 'Waiting for a new switch',
    }).expect(200);
    expect(await history('agent')).toEqual([]);
    await send('patch', t('/assignment'), 'manager', {
      teamId: security.id,
      reason: 'They run this service',
    }).expect(200);
    for (const query of ['', 'contribution=FORMER_AGENT'])
      expect(await history('agent', query)).toMatchObject([
        { ticketId, kind: 'FORMER', contributions: ['FORMER_AGENT'] },
      ]);
    expect(await history('secondManager')).toEqual([]);
  });
});
