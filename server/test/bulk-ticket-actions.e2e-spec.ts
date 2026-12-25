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

type Outcome = {
  results: { id: number; ok: boolean; message?: string }[];
  succeeded: number;
  failed: number;
};

describe('Bulk ticket actions (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let teamId: number, otherTeamId: number, categoryId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const bearer = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const bulk = (who: string, body: object) =>
    request(app.getHttpServer())
      .post('/tickets/bulk')
      .set('Authorization', bearer(who))
      .send(body);
  const outcome = async (who: string, body: object) =>
    (await bulk(who, body).expect(200)).body as unknown as Outcome;
  const ticket = async (
    data: {
      team?: number;
      agent?: number | null;
      status?: TicketStatus;
    } = {},
  ) =>
    (
      await db.ticket.create({
        data: {
          title: 'Printer offline',
          description: 'It is offline',
          requesterId: users.employee.id,
          categoryId,
          status: data.status ?? 'IN_PROGRESS',
          priority: 'MEDIUM',
          assignedTeamId: data.team ?? teamId,
          assignedAgentId:
            data.agent === undefined ? users.agent.id : data.agent,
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
      manager: 'MANAGER',
      otherManager: 'MANAGER',
      lead: 'AGENT',
      agent: 'AGENT',
      agent2: 'AGENT',
      outsider: 'AGENT',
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
          name: `bulk-${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager.id } },
          members: {
            create: [
              { userId: users.lead.id },
              { userId: users.agent.id },
              { userId: users.agent2.id },
            ],
          },
        },
      })
    ).id;
    otherTeamId = (
      await db.team.create({
        data: {
          name: `bulk-other-${prefix}`,
          scope: 'GLOBAL',
          members: { create: { userId: users.outsider.id } },
          managers: { create: { managerId: users.otherManager.id } },
        },
      })
    ).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Print ${prefix}` } })
    ).id;
  });

  it('changes priority where the manager may, and reports the rest per ticket', async () => {
    const mine = [await ticket(), await ticket()];
    const elsewhere = await ticket({
      team: otherTeamId,
      agent: users.outsider.id,
    });
    const result = await outcome('manager', {
      action: 'priority',
      priority: 'HIGH',
      tickets: [...mine, elsewhere].map((id) => ({ id })),
    });
    expect(result.succeeded).toBe(2);
    expect(result.failed).toBe(1);
    expect(result.results.find((r) => r.id === elsewhere)).toEqual({
      id: elsewhere,
      ok: false,
      message: expect.stringMatching(/Only a manager/) as string,
    });
    const rows = await db.ticket.findMany({
      where: { id: { in: [...mine, elsewhere] } },
      select: { id: true, priority: true },
    });
    expect(rows.find((r) => r.id === elsewhere)?.priority).toBe('MEDIUM');
    expect(rows.filter((r) => r.priority === 'HIGH')).toHaveLength(2);
    // The same history a single change leaves.
    expect(
      await db.ticketPriorityChange.count({
        where: { ticketId: { in: mine } },
      }),
    ).toBe(2);
    // A plain agent may not change priority, even on their own tickets.
    const refused = await outcome('agent', {
      action: 'priority',
      priority: 'LOW',
      tickets: mine.map((id) => ({ id })),
    });
    expect(refused.succeeded).toBe(0);
  });

  it('changes status on the agent’s tickets and skips one changed since it was listed', async () => {
    const fresh = await ticket();
    const stale = await ticket();
    const listedAt = (
      await db.ticket.findUniqueOrThrow({
        where: { id: stale },
        select: { updatedAt: true },
      })
    ).updatedAt.toISOString();
    await db.ticket.update({
      where: { id: stale },
      data: { title: 'Edited meanwhile' },
    });
    const result = await outcome('agent', {
      action: 'status',
      status: 'WAITING_FOR_EMPLOYEE',
      message: 'What do you see?',
      tickets: [{ id: fresh }, { id: stale, expectedUpdatedAt: listedAt }],
    });
    expect(result.results).toEqual([
      { id: fresh, ok: true },
      {
        id: stale,
        ok: false,
        message: expect.stringContaining('changed while') as string,
      },
    ]);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: fresh } })).status,
    ).toBe('WAITING_FOR_EMPLOYEE');
    expect(
      await db.notification.count({
        where: {
          ticketId: fresh,
          recipientUserId: users.employee.id,
          type: 'WAITING_FOR_EMPLOYEE',
        },
      }),
    ).toBe(1);
    // Resolving needs a summary, which then goes on every ticket.
    await bulk('agent', {
      action: 'status',
      status: 'RESOLVED',
      tickets: [{ id: stale }],
    }).then((response) =>
      expect((response.body as unknown as Outcome).results[0].ok).toBe(false),
    );
    expect(
      (
        await outcome('agent', {
          action: 'status',
          status: 'RESOLVED',
          resolutionSummary: 'Driver reinstalled',
          tickets: [{ id: stale }],
        })
      ).succeeded,
    ).toBe(1);
  });

  it('reassigns for any agent, and asks for a reason to change the team', async () => {
    const ids = [await ticket(), await ticket({ agent: null, status: 'NEW' })];
    const done = await outcome('outsider', {
      action: 'reassign',
      agentId: users.agent2.id,
      tickets: ids.map((id) => ({ id })),
    });
    expect(done.succeeded).toBe(2);
    expect(
      await db.ticket.count({
        where: { id: { in: ids }, assignedAgentId: users.agent2.id },
      }),
    ).toBe(2);
    expect(
      await db.notification.count({
        where: {
          ticketId: { in: ids },
          recipientUserId: users.agent2.id,
          type: 'PRIMARY_AGENT_ASSIGNED',
        },
      }),
    ).toBe(2);
    const move = {
      action: 'reassign',
      teamId: otherTeamId,
      agentId: null,
      tickets: ids.map((id) => ({ id })),
    };
    const refused = await outcome('lead', move);
    expect(refused.failed).toBe(2);
    expect(refused.results[0].message).toContain('Say why');
    expect(
      (await outcome('lead', { ...move, reason: 'These are theirs' }))
        .succeeded,
    ).toBe(2);
    expect(
      await db.ticket.count({
        where: {
          id: { in: ids },
          assignedTeamId: otherTeamId,
          assignedAgentId: null,
          status: 'NEW',
        },
      }),
    ).toBe(2);
  });

  it('offers every active team and its people to agents and managers', async () => {
    const get = (who: string, path: string) =>
      request(app.getHttpServer()).get(path).set('Authorization', bearer(who));
    for (const who of ['agent', 'manager']) {
      const { teams } = (await get(who, '/tickets/bulk/teams').expect(200))
        .body as { teams: { id: number }[] };
      expect(teams.map((team) => team.id)).toEqual(
        expect.arrayContaining([teamId, otherTeamId]),
      );
    }
    const people = async (team: number, search: string) =>
      (
        (
          await get(
            'agent',
            `/tickets/bulk/people?teamId=${team}&search=${search}`,
          ).expect(200)
        ).body as { id: number }[]
      ).map((person) => person.id);
    expect(await people(teamId, 'agent2')).toEqual([users.agent2.id]);
    expect(await people(teamId, 'manager')).toEqual([users.manager.id]);
    expect(await people(otherTeamId, 'agent2')).toEqual([]);
    await db.team.update({
      where: { id: otherTeamId },
      data: { archivedAt: new Date() },
    });
    await get(
      'agent',
      `/tickets/bulk/people?teamId=${otherTeamId}&search=a`,
    ).expect(404);
  });

  it('validates the request as a whole', async () => {
    const id = await ticket();
    await bulk('agent', {
      action: 'status',
      status: 'BLOCKED',
      tickets: [{ id }, { id }],
    }).expect(400);
    await bulk('agent', {
      action: 'status',
      status: 'BLOCKED',
      tickets: Array.from({ length: 51 }, (_, i) => ({ id: i + 1 })),
    }).expect(400);
    await bulk('agent', { action: 'status', tickets: [{ id }] }).expect(400);
    await bulk('agent', { action: 'tag', tickets: [{ id }] }).expect(400);
    await bulk('lead', { action: 'reassign', tickets: [{ id }] }).expect(400);
    await bulk('employee', {
      action: 'status',
      status: 'BLOCKED',
      tickets: [{ id }],
    }).expect(403);
  });
});
