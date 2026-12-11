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

type Links = {
  links: {
    id: number;
    kind: string;
    ticket: { id: number; title?: string };
    canRemove: boolean;
  }[];
  canLink: boolean;
  incident: { affected: number; resolvable: number } | null;
};

describe('Ticket links, duplicates and major incidents (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let teamId: number, categoryId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const bearer = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const http = () => request(app.getHttpServer());
  const link = (
    who: string,
    ticketId: number,
    kind: string,
    otherTicketId: number,
  ) =>
    http()
      .post(`/tickets/${ticketId}/links`)
      .set('Authorization', bearer(who))
      .send({ kind, otherTicketId });
  const links = async (who: string, ticketId: number) =>
    (
      await http()
        .get(`/tickets/${ticketId}/links`)
        .set('Authorization', bearer(who))
        .expect(200)
    ).body as unknown as Links;
  const ticket = async (
    data: { requester?: string; status?: TicketStatus; agent?: string } = {},
  ) =>
    (
      await db.ticket.create({
        data: {
          title: `Email down ${randomUUID().slice(0, 6)}`,
          description: 'No email',
          requesterId: users[data.requester ?? 'employee'].id,
          categoryId,
          status: data.status ?? 'IN_PROGRESS',
          waitingSince:
            data.status === 'WAITING_FOR_EMPLOYEE' ? new Date() : null,
          assignedManagerId: users.manager.id,
          assignedTeamId: teamId,
          assignedAgentId: users[data.agent ?? 'agent'].id,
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
      teams: [teamId],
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
      lead: 'AGENT',
      agent: 'AGENT',
      agent2: 'AGENT',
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
          name: `links-${prefix}`,
          scope: 'GLOBAL',
          teamLeadId: users.lead.id,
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
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Mail ${prefix}` } })
    ).id;
  });

  it('closes a duplicate, points its requester to the main ticket, and keeps it out of resolutions', async () => {
    const main = await ticket();
    const duplicate = await ticket({
      requester: 'employee2',
      status: 'WAITING_FOR_EMPLOYEE',
    });
    await link('agent', duplicate, 'DUPLICATE_OF', main).expect(201);

    const closed = await db.ticket.findUniqueOrThrow({
      where: { id: duplicate },
      include: { workCycles: true },
    });
    expect(closed).toMatchObject({
      status: 'CLOSED',
      resolvedAt: null,
      waitingSince: null,
    });
    expect(closed.workCycles[0]).toMatchObject({
      outcome: 'CLOSED',
      closeSource: 'DUPLICATE',
      closedById: users.agent.id,
      resolutionSummary: null,
    });
    expect(
      await db.ticketWatcher.count({
        where: { ticketId: main, userId: users.employee2.id },
      }),
    ).toBe(1);
    expect(
      await db.notification.count({
        where: {
          ticketId: duplicate,
          recipientUserId: users.employee2.id,
          type: 'CLOSED_DUPLICATE',
        },
      }),
    ).toBe(1);

    // The requester sees where it went, and can now open the main ticket.
    const theirs = await links('employee2', duplicate);
    expect(theirs.links).toEqual([
      expect.objectContaining({
        kind: 'DUPLICATE_OF',
        ticket: expect.objectContaining({
          id: main,
          title: expect.any(String) as unknown,
        }) as unknown,
        canRemove: false,
      }),
    ]);
    expect(theirs.canLink).toBe(false);
    expect(theirs.incident).toBeNull();
    await http()
      .get(`/tickets/${main}`)
      .set('Authorization', bearer('employee2'))
      .expect(200);
    // The main ticket's requester learns nothing about the other request.
    expect((await links('employee', main)).links).toEqual([]);
    expect((await links('agent', main)).links).toEqual([
      expect.objectContaining({
        kind: 'DUPLICATED_BY',
        ticket: expect.objectContaining({ id: duplicate }) as unknown,
      }),
    ]);

    // No chains of duplicates, no relinking a pair, no duplicating a closed ticket.
    const third = await ticket();
    const chain = await link('agent', third, 'DUPLICATE_OF', duplicate).expect(
      409,
    );
    expect((chain.body as unknown as { message: string }).message).toContain(
      `#${main}`,
    );
    await link('agent', main, 'RELATED', duplicate).expect(409);
    await link('agent', main, 'DUPLICATE_OF', third).expect(409);

    // Unlinking leaves the duplicate closed.
    const id = (await links('agent', duplicate)).links[0].id;
    await http()
      .delete(`/tickets/${duplicate}/links/${id}`)
      .set('Authorization', bearer('agent'))
      .expect(200);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: duplicate } })).status,
    ).toBe('CLOSED');
  });

  it('lets only people working a ticket link it, to any ticket they can read', async () => {
    const mine = await ticket();
    const theirs = await ticket({ agent: 'agent2' });
    // agent2 reads this ticket (every agent does) but doesn't work it.
    await link('agent2', mine, 'RELATED', theirs).expect(403);
    // A ticket nobody can read (here: none at all) is not found.
    const hidden = await link('agent', mine, 'RELATED', 2147483647).expect(404);
    expect((hidden.body as unknown as { message: string }).message).toContain(
      '#2147483647',
    );
    // They can see their own requests, but do not work them.
    await link('employee', mine, 'RELATED', theirs).expect(403);
    await link('employee', mine, 'RELATED', mine).expect(400);
    // The other ticket only has to be readable: agent links to agent2's.
    await link('agent', mine, 'RELATED', theirs).expect(201);
    const view = await links('agent', mine);
    expect(view.links).toEqual([
      expect.objectContaining({
        kind: 'RELATED',
        ticket: expect.objectContaining({ id: theirs }) as unknown,
        canRemove: true,
      }),
    ]);
    expect(view.canLink).toBe(true);
    // Other employees still can't read either ticket's links.
    await http()
      .get(`/tickets/${theirs}/links`)
      .set('Authorization', bearer('employee2'))
      .expect(404);
    await http()
      .delete(`/tickets/${mine}/links/${view.links[0].id}`)
      .set('Authorization', bearer('agent'))
      .expect(200);
  });

  it('resolves an incident’s affected tickets with its summary when asked', async () => {
    const incident = await ticket();
    const working = await ticket({ requester: 'employee2' });
    const waiting = await ticket({
      status: 'WAITING_FOR_EMPLOYEE',
      agent: 'agent2',
    });
    const fresh = await ticket({ status: 'NEW' });
    const unrelated = await ticket();
    // From the incident's side, and from an affected ticket's side.
    await link('manager', incident, 'CAUSES', working).expect(201);
    await link('manager', incident, 'CAUSES', fresh).expect(201);
    // agent2 works the affected ticket and can read the incident.
    await link('agent2', waiting, 'CAUSED_BY', incident).expect(201);
    // One incident per ticket, and no incident inside an incident.
    await link('manager', unrelated, 'CAUSED_BY', working).expect(409);
    await link('manager', working, 'CAUSED_BY', unrelated).expect(409);
    await link('manager', incident, 'CAUSED_BY', unrelated).expect(409);

    expect((await links('agent', incident)).incident).toEqual({
      affected: 3,
      resolvable: 2,
    });
    const response = await http()
      .patch(`/tickets/${incident}/status`)
      .set('Authorization', bearer('agent'))
      .send({
        status: 'RESOLVED',
        resolutionSummary: 'Mail relay restarted',
        resolveLinked: true,
      })
      .expect(200);
    expect(
      (response.body as unknown as { linkedResolution: unknown })
        .linkedResolution,
    ).toEqual({
      resolved: [working, waiting],
      skipped: [
        {
          id: fresh,
          message: expect.stringContaining('Not assigned') as string,
        },
      ],
    });
    for (const id of [working, waiting]) {
      const row = await db.ticket.findUniqueOrThrow({
        where: { id },
        include: { workCycles: true },
      });
      expect(row.status).toBe('RESOLVED');
      expect(row.resolvedAt).not.toBeNull();
      expect(row.waitingSince).toBeNull();
      expect(row.workCycles[0]).toMatchObject({
        outcome: 'RESOLVED',
        resolutionSummary: 'Mail relay restarted',
        endedById: users.agent.id,
      });
    }
    expect(
      await db.notification.count({
        where: {
          ticketId: working,
          recipientUserId: users.employee2.id,
          type: 'RESOLVED',
        },
      }),
    ).toBe(1);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: fresh } })).status,
    ).toBe('NEW');
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: unrelated } })).status,
    ).toBe('IN_PROGRESS');
  });

  it('resolves only the incident when not asked to resolve the rest', async () => {
    const incident = await ticket();
    const affected = await ticket();
    await link('agent', affected, 'CAUSED_BY', incident).expect(201);
    const response = await http()
      .patch(`/tickets/${incident}/status`)
      .set('Authorization', bearer('agent'))
      .send({ status: 'RESOLVED', resolutionSummary: 'Fixed' })
      .expect(200);
    expect(response.body).not.toHaveProperty('linkedResolution');
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: affected } })).status,
    ).toBe('IN_PROGRESS');
  });
});
