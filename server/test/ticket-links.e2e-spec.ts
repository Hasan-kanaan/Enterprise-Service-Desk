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
import { cleanupDuplicateWatchers } from '../src/tickets/links/duplicate-watchers-cleanup-cli';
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

describe('Ticket links and major incidents (PostgreSQL and HTTP)', () => {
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

  it('lets any agent add and remove a link, never the requesters', async () => {
    const main = await ticket({ agent: 'agent2' });
    const duplicate = await ticket({ requester: 'employee2' });
    const bystander = await db.user.create({
      data: {
        displayName: `bystander ${randomUUID().slice(0, 8)}`,
        email: `bystander-${randomUUID()}@test.invalid`,
        password: 'unused',
        activatedAt: new Date(),
        role: 'AGENT',
        status: 'ACTIVE',
        sessions: { create: { id: (sessionIds.bystander = randomUUID()) } },
      },
    });
    users.bystander = bystander;
    await link('employee', main, 'RELATED', duplicate).expect(403);
    await link('employee2', duplicate, 'RELATED', main).expect(403);
    await link('bystander', duplicate, 'RELATED', main).expect(201);
    const id = (await links('agent', duplicate)).links[0].id;
    await http()
      .delete(`/tickets/${duplicate}/links/${id}`)
      .set('Authorization', bearer('employee2'))
      .expect(403);
    await http()
      .delete(`/tickets/${main}/links/${id}`)
      .set('Authorization', bearer('bystander'))
      .expect(200);
  });

  it('cleans up only watchers that a duplicate link added, with a dry run and one audit entry each', async () => {
    const at = (base: Date, ms: number) => new Date(base.getTime() + ms);
    const oldDuplicate = async (
      main: number,
      requester: string,
      options: { keepLink: boolean; gapMs: number; manual?: boolean },
    ) => {
      const duplicate = await ticket({ requester });
      const linkedAt = new Date(Date.now() - 60_000);
      await db.ticketWorkCycle.updateMany({
        where: { ticketId: duplicate },
        data: {
          outcome: 'CLOSED',
          endedAt: at(linkedAt, 3),
          closedAt: at(linkedAt, 3),
          closedById: users.agent.id,
          closeSource: 'DUPLICATE',
        },
      });
      await db.ticket.update({
        where: { id: duplicate },
        data: {
          status: 'CLOSED',
          closedAt: at(linkedAt, 3),
          ...(options.keepLink
            ? {
                mergedIntoId: main,
                mergedAt: linkedAt,
                mergedById: users.agent.id,
              }
            : {}),
        },
      });
      await db.ticketWatcher.create({
        data: {
          ticketId: main,
          userId: users[requester].id,
          addedById: users.agent.id,
          createdAt: at(linkedAt, options.gapMs),
        },
      });
      if (options.manual)
        await db.notification.create({
          data: {
            recipientUserId: users[requester].id,
            ticketId: main,
            type: 'WATCHER_ADDED',
            actorUserId: users.agent.id,
            watching: true,
          },
        });
      return duplicate;
    };
    const certainMain = await ticket();
    await oldDuplicate(certainMain, 'employee2', { keepLink: true, gapMs: 11 });
    await db.notification.create({
      data: {
        recipientUserId: users.employee2.id,
        ticketId: certainMain,
        type: 'RESOLVED',
        watching: true,
      },
    });
    const unlinkedMain = await ticket();
    await oldDuplicate(unlinkedMain, 'employee2', {
      keepLink: false,
      gapMs: 11,
    });
    const manualMain = await ticket();
    await oldDuplicate(manualMain, 'employee2', {
      keepLink: true,
      gapMs: 11,
      manual: true,
    });
    const laterMain = await ticket();
    await oldDuplicate(laterMain, 'employee2', {
      keepLink: true,
      gapMs: 60_000,
    });
    const scope = [certainMain, unlinkedMain, manualMain, laterMain];
    const watchers = () =>
      db.ticketWatcher.findMany({
        where: { ticketId: { in: scope } },
        select: { ticketId: true },
        orderBy: { ticketId: 'asc' },
      });
    const audits = () =>
      db.auditEvent.findMany({
        where: {
          action: 'ticket.duplicate_watcher_removed',
          entityId: { in: scope.map(String) },
        },
      });
    const lines: string[] = [];
    const out = (line: string) => lines.push(line);

    const dry = await cleanupDuplicateWatchers({
      prisma: db,
      apply: false,
      out,
      scope,
    });
    expect(dry.removed).toBe(0);
    expect(dry.certain.map((m) => m.ticketId)).toEqual([certainMain]);
    expect(dry.uncertain.map((m) => m.ticketId).sort((a, b) => a - b)).toEqual(
      [unlinkedMain, manualMain, laterMain].sort((a, b) => a - b),
    );
    expect(lines.join('\n')).toContain('dry run');
    expect(await watchers()).toHaveLength(4);
    expect(await audits()).toHaveLength(0);

    const applied = await cleanupDuplicateWatchers({
      prisma: db,
      apply: true,
      out,
      scope,
    });
    expect(applied.removed).toBe(1);
    expect((await watchers()).map((w) => w.ticketId)).toEqual(
      [unlinkedMain, manualMain, laterMain].sort((a, b) => a - b),
    );
    const entries = await audits();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      entityType: 'Ticket',
      entityId: String(certainMain),
      actorId: null,
    });
    expect(entries[0].details).toMatchObject({
      userId: users.employee2.id,
      notificationsRemoved: 1,
    });
    expect(
      await db.notification.count({
        where: { ticketId: certainMain, recipientUserId: users.employee2.id },
      }),
    ).toBe(0);

    const again = await cleanupDuplicateWatchers({
      prisma: db,
      apply: true,
      out,
      scope,
    });
    expect(again.removed).toBe(0);
    expect(again.certain).toEqual([]);
    expect(await watchers()).toHaveLength(3);
    expect(await audits()).toHaveLength(1);
  });

  it('lets agents link any ticket they can read, and nobody else', async () => {
    const mine = await ticket();
    const theirs = await ticket({ agent: 'agent2' });
    // A ticket nobody can read (here: none at all) is not found.
    const hidden = await link('agent', mine, 'RELATED', 2147483647).expect(404);
    expect((hidden.body as unknown as { message: string }).message).toContain(
      '#2147483647',
    );
    // They can see their own requests, but do not work them.
    await link('employee', mine, 'RELATED', theirs).expect(403);
    await link('employee', mine, 'RELATED', mine).expect(400);
    await link('agent2', mine, 'RELATED', theirs).expect(201);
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
          message: expect.stringContaining('Nobody has it yet') as string,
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
