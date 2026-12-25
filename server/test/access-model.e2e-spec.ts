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
import { TicketStatus, User, UserRole } from '../generated/prisma/client';
import { ADMIN_READ_ONLY_MESSAGE } from '../src/tickets/ticket-access';

/**
 * The read model: every staff role reads every ticket (except those still
 * waiting for approval), only the people working a ticket change it, and
 * admins read without acting, except as requesters on their own tickets.
 */
describe('Ticket access model (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let teamId: number, otherTeamId: number, categoryId: number;
  let working: number, other: number, pending: number, adminOwn: number;
  let cycleId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const bearer = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const http = () => request(app.getHttpServer());
  const get = (path: string, who: string) =>
    http().get(path).set('Authorization', bearer(who));
  /** Response bodies are untyped JSON; this reads the fields a test checks. */
  type Body = {
    staffAccess?: string;
    canPost?: boolean;
    canLink?: boolean;
  };
  const send = (
    method: 'post' | 'patch' | 'put' | 'delete',
    path: string,
    who: string,
    body: object = {},
  ) => http()[method](path).set('Authorization', bearer(who)).send(body);
  const ids = (body: unknown) =>
    (body as { items: { id: number }[] }).items
      .map((row) => row.id)
      .sort((a, b) => a - b);
  const ticket = async (data: {
    requester: string;
    status?: TicketStatus;
    agent?: string | null;
    team?: number | null;
    createdAt?: Date;
  }) =>
    (
      await db.ticket.create({
        data: {
          title: `Printer jam ${randomUUID().slice(0, 6)}`,
          description: 'Paper stuck',
          requesterId: users[data.requester].id,
          categoryId,
          status: data.status ?? 'IN_PROGRESS',
          assignedTeamId: data.team === undefined ? teamId : data.team,
          assignedAgentId:
            data.agent === null ? null : users[data.agent ?? 'agent'].id,
          allRegions: true,
          allDepartments: true,
          ...(data.createdAt ? { createdAt: data.createdAt } : {}),
          workCycles: {
            create: {
              sequenceNumber: 1,
              type: 'ORIGINAL',
              startedAt: new Date(),
            },
          },
        },
      })
    ).id;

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
      teams: [teamId, otherTeamId],
      categories: [categoryId],
    });
  });
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      employee2: 'EMPLOYEE',
      manager: 'MANAGER',
      otherManager: 'MANAGER',
      agent: 'AGENT',
      reader: 'AGENT',
      admin: 'ADMIN',
      superAdmin: 'SUPER_ADMIN',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name} ${prefix.slice(0, 8)}`,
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
          name: `access-${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager.id } },
          members: { create: [{ userId: users.agent.id }] },
        },
      })
    ).id;
    otherTeamId = (
      await db.team.create({
        data: {
          name: `access-other-${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.otherManager.id } },
          members: { create: [{ userId: users.reader.id }] },
        },
      })
    ).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Print ${prefix}` } })
    ).id;
    working = await ticket({
      requester: 'employee',
      createdAt: new Date('2026-03-10T09:00:00Z'),
    });
    other = await ticket({
      requester: 'employee2',
      agent: 'reader',
      team: otherTeamId,
      createdAt: new Date('2026-04-20T09:00:00Z'),
    });
    pending = await ticket({
      requester: 'employee2',
      status: 'PENDING_APPROVAL',
      agent: null,
      team: null,
    });
    adminOwn = await ticket({
      requester: 'admin',
      status: 'NEW',
      agent: null,
      team: null,
    });
    cycleId = (
      await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId: working },
      })
    ).id;
    await send('post', `/tickets/${working}/messages`, 'employee', {
      content: 'It jammed again',
      expectedCycleId: cycleId,
      clientRequestId: randomUUID(),
    }).expect(201);
    await send('post', `/tickets/${working}/internal-notes`, 'agent', {
      content: 'Roller worn out',
      expectedCycleId: cycleId,
      clientRequestId: randomUUID(),
    }).expect(201);
  });

  it('lists every approved ticket for staff, with filters and pagination', async () => {
    const all = `/tickets?queue=all&categoryId=${categoryId}`;
    for (const who of ['reader', 'manager', 'otherManager', 'admin']) {
      const body = (await get(all, who).expect(200)).body;
      // Never the ticket still waiting for approval.
      expect(ids(body)).toEqual(
        [working, other, adminOwn].sort((a, b) => a - b),
      );
    }
    const filtered = async (query: string) =>
      ids((await get(`${all}&${query}`, 'reader').expect(200)).body);
    expect(await filtered(`teamId=${otherTeamId}`)).toEqual([other]);
    expect(await filtered(`assignedAgentId=${users.agent.id}`)).toEqual([
      working,
    ]);
    expect(await filtered('noAgent=true')).toEqual([adminOwn]);
    expect(await filtered(`requesterId=${users.employee.id}`)).toEqual([
      working,
    ]);
    expect(
      await filtered('createdFrom=2026-03-01&createdTo=2026-03-31'),
    ).toEqual([working]);
    // The end date is inclusive.
    expect(
      await filtered('createdFrom=2026-04-20&createdTo=2026-04-20'),
    ).toEqual([other]);
    await get(`${all}&createdFrom=2026-05-01&createdTo=2026-04-01`, 'reader')
      .expect(400)
      .expect((res) =>
        expect((res.body as { message: string }).message).toContain(
          'start date',
        ),
      );
    await get(`${all}&createdFrom=01-05-2026`, 'reader').expect(400);
    await get(`${all}&teamId=0`, 'reader').expect(400);
    // Numbered pages walk the same set without repeats; the total counts
    // only what this reader can see.
    type Page = {
      items: { id: number }[];
      total: number;
      page: number;
      pageSize: number;
    };
    const first = (await get(`${all}&pageSize=2`, 'reader').expect(200))
      .body as Page;
    expect(first.items).toHaveLength(2);
    expect(first).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    const second = (await get(`${all}&pageSize=2&page=2`, 'reader').expect(200))
      .body as Page;
    expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(second.items).toHaveLength(1);
    expect(
      [...first.items, ...second.items]
        .map((row) => row.id)
        .sort((a, b) => a - b),
    ).toEqual([working, other, adminOwn].sort((a, b) => a - b));
    await db.ticketWatcher.create({
      data: { ticketId: pending, userId: users.reader.id },
    });
    expect(ids((await get(all, 'reader').expect(200)).body)).toEqual(
      [working, other, pending, adminOwn].sort((a, b) => a - b),
    );
    expect(ids((await get(all, 'manager').expect(200)).body)).toEqual(
      [working, other, adminOwn].sort((a, b) => a - b),
    );
    await db.ticket.update({
      where: { id: pending },
      data: { requesterId: users.manager.id },
    });
    expect(ids((await get(all, 'manager').expect(200)).body)).toEqual(
      [working, other, pending, adminOwn].sort((a, b) => a - b),
    );
    for (const who of ['employee', 'employee2'])
      await get('/tickets?queue=all', who).expect(403);
  });

  it('offers staff the teams and people to filter the all-tickets list by', async () => {
    type Option = { id: number; name?: string; displayName?: string };
    for (const who of ['reader', 'manager', 'admin', 'superAdmin']) {
      const teams = (await get('/ticket-options/teams', who).expect(200))
        .body as Option[];
      expect(teams.map((team) => team.id)).toEqual(
        expect.arrayContaining([teamId, otherTeamId]),
      );
    }
    const prefix = users.agent.displayName.split(' ')[1];
    const people = async (kind: string, search: string) =>
      (
        (
          await get(
            `/ticket-options/people?kind=${kind}&search=${encodeURIComponent(search)}`,
            'reader',
          ).expect(200)
        ).body as Option[]
      ).map((person) => person.id);
    expect((await people('agent', prefix)).sort()).toEqual(
      [
        users.agent.id,
        users.reader.id,
        users.manager.id,
        users.otherManager.id,
      ].sort(),
    );
    await get(`/ticket-options/people?kind=manager&search=ab`, 'reader').expect(
      400,
    );
    expect(await people('requester', `employee ${prefix}`)).toEqual([
      users.employee.id,
    ]);
    // Too short a search lists nobody.
    expect(await people('requester', 'e')).toEqual([]);
    const one = (
      await get(
        `/ticket-options/people?kind=agent&search=${prefix}`,
        'reader',
      ).expect(200)
    ).body as Option[];
    for (const person of one)
      expect(Object.keys(person).sort()).toEqual([
        'department',
        'displayName',
        'id',
        'region',
      ]);
    // By id, to label a chosen filter; the kind still applies.
    expect(
      (
        await get(
          `/ticket-options/people?kind=requester&id=${users.employee.id}`,
          'admin',
        ).expect(200)
      ).body,
    ).toEqual([
      {
        id: users.employee.id,
        displayName: users.employee.displayName,
        department: null,
        region: null,
      },
    ]);
    expect(
      (
        await get(
          `/ticket-options/people?kind=agent&id=${users.employee.id}`,
          'admin',
        ).expect(200)
      ).body,
    ).toEqual([]);
    await get('/ticket-options/people?kind=agent&id=abc', 'admin').expect(400);
    await get('/ticket-options/people?kind=admin&search=ab', 'reader').expect(
      400,
    );
    await get('/ticket-options/teams', 'employee').expect(403);
    await get('/ticket-options/people?kind=agent&search=ab', 'employee').expect(
      403,
    );
  });

  it('lets agents and managers of any team work on a ticket', async () => {
    for (const who of ['reader', 'otherManager']) {
      const detail = (await get(`/tickets/${working}`, who).expect(200))
        .body as Body;
      expect(detail.staffAccess).toBe('WORKING');
      const messages = (
        await get(`/tickets/${working}/messages`, who).expect(200)
      ).body as Body;
      expect(JSON.stringify(messages)).toContain('It jammed again');
      expect(messages.canPost).toBe(true);
      const notes = (
        await get(`/tickets/${working}/internal-notes`, who).expect(200)
      ).body;
      expect(JSON.stringify(notes)).toContain('Roller worn out');
      const links = (await get(`/tickets/${working}/links`, who).expect(200))
        .body as Body;
      expect(links.canLink).toBe(true);
      expect(
        (await get(`/tickets/${working}/rating`, who).expect(200)).body,
      ).toEqual({ canRate: false, rating: null, visible: false });
      await send('post', `/tickets/${working}/messages`, who, {
        content: `Here to help, ${who}`,
        expectedCycleId: cycleId,
        clientRequestId: randomUUID(),
      }).expect(201);
      await send('post', `/tickets/${working}/internal-notes`, who, {
        content: 'Ordered a new roller',
        expectedCycleId: cycleId,
        clientRequestId: randomUUID(),
      }).expect(201);
      await send('patch', `/tickets/${working}`, who, {
        title: `Renamed by ${who}`,
      }).expect(200);
      await send('patch', `/tickets/${working}`, who, {
        priority: 'CRITICAL',
      }).expect(403);
      await send('post', `/tickets/${working}/decline`, who, {
        category: 'OUT_OF_SCOPE',
        reason: 'Not something we support',
      }).expect(403);
      await send('patch', `/tickets/${working}/status`, who, {
        status: 'BLOCKED',
        message: 'Waiting for the roller',
      }).expect(200);
      await send('patch', `/tickets/${working}/status`, who, {
        status: 'IN_PROGRESS',
      }).expect(200);
    }
    await send('post', `/tickets/${working}/links`, 'reader', {
      kind: 'RELATED',
      otherTicketId: other,
    }).expect(201);
    await send('patch', `/tickets/${working}/status`, 'reader', {
      status: 'RESOLVED',
      resolutionSummary: 'New roller fitted',
    }).expect(200);
    await send('patch', `/tickets/${working}/status`, 'otherManager', {
      status: 'CLOSED',
    }).expect(403);
    await send('patch', `/tickets/${working}/status`, 'manager', {
      status: 'CLOSED',
    }).expect(200);
  });

  it('keeps the requester and other employees away from support actions', async () => {
    for (const [who, status] of [
      ['employee', 403],
      ['employee2', 404],
    ] as const) {
      await send('post', `/tickets/${working}/take`, who, { teamId }).expect(
        status,
      );
      await send('patch', `/tickets/${working}/assignment`, who, {
        teamId,
        agentId: null,
      }).expect(status);
      await send('patch', `/tickets/${working}/status`, who, {
        status: 'RESOLVED',
        resolutionSummary: 'Done',
      }).expect(status);
      await send('post', `/tickets/${working}/subtasks`, who, {
        title: 'Check',
        description: 'Check it',
      }).expect(status);
      await send('post', `/tickets/${working}/decline`, who, {
        category: 'OUT_OF_SCOPE',
        reason: 'Not something we support',
      }).expect(status);
    }
  });

  it.each(['admin', 'superAdmin'])(
    'gives %s read-only access and refuses every ticket action',
    async (who) => {
      expect(
        ((await get(`/tickets/${working}`, who).expect(200)).body as Body)
          .staffAccess,
      ).toBe('VIEWING');
      for (const path of [
        'messages',
        'internal-notes',
        'history',
        'attachments',
        'links',
      ])
        await get(`/tickets/${working}/${path}`, who).expect(200);
      const refused: ['post' | 'patch' | 'put' | 'delete', string, object][] = [
        ['patch', '', { title: 'Renamed' }],
        ['patch', '/assignment', { teamId }],
        ['post', '/take', { teamId }],
        ['patch', '/status', { status: 'BLOCKED' }],
        ['post', '/cancel', { reason: 'Not needed any more' }],
        [
          'post',
          '/decline',
          { category: 'OUT_OF_SCOPE', reason: 'Not something we support' },
        ],
        ['post', '/reopen', { reason: 'Still broken' }],
        ['post', '/subtasks', { title: 'Check', description: 'Check it' }],
        [
          'post',
          '/messages',
          {
            content: 'Hello',
            expectedCycleId: cycleId,
            clientRequestId: randomUUID(),
          },
        ],
        [
          'post',
          '/internal-notes',
          {
            content: 'Hello',
            expectedCycleId: cycleId,
            clientRequestId: randomUUID(),
          },
        ],
        ['post', '/links', { kind: 'RELATED', otherTicketId: other }],
        ['post', '/watchers', { userId: users.employee2.id }],
      ];
      for (const [method, suffix, body] of refused) {
        const response = await send(
          method,
          `/tickets/${working}${suffix}`,
          who,
          body,
        );
        expect([method, suffix, response.status]).toEqual([
          method,
          suffix,
          403,
        ]);
        expect((response.body as { message: string }).message).toBe(
          ADMIN_READ_ONLY_MESSAGE,
        );
      }
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id: working } })).status,
      ).toBe('IN_PROGRESS');
    },
  );

  it('keeps requester actions for an admin on their own ticket', async () => {
    const cycle = (
      await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId: adminOwn },
      })
    ).id;
    await send('post', `/tickets/${adminOwn}/messages`, 'admin', {
      content: 'Any news?',
      expectedCycleId: cycle,
      clientRequestId: randomUUID(),
    }).expect(201);
    await send('post', `/tickets/${adminOwn}/cancel`, 'admin', {
      reason: 'Fixed it myself',
    }).expect(201);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: adminOwn } })).status,
    ).toBe('CANCELLED');
  });

  it('hides tickets waiting for approval from staff, and leaves employees unchanged', async () => {
    for (const who of ['reader', 'manager', 'admin', 'superAdmin'])
      await get(`/tickets/${pending}`, who).expect(404);
    await get(`/tickets/${pending}`, 'employee2').expect(200);
    // Employees still see only their own requests, never internal notes.
    await get(`/tickets/${working}`, 'employee2').expect(404);
    await get(`/tickets/${working}/messages`, 'employee2').expect(404);
    await get(`/tickets/${working}/internal-notes`, 'employee').expect(403);
    expect(
      ids((await get('/tickets?queue=requests', 'employee').expect(200)).body),
    ).toEqual([working]);
  });
});
