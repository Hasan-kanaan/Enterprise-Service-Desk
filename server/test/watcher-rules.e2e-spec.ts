import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { User, UserRole } from '../generated/prisma/client';
import { AppModule } from '../src/app.module';
import { jwtConstants } from '../src/auth/auth.constants';
import { MailProvider } from '../src/auth/mail.provider';
import { notificationEmailDelayMs } from '../src/notifications/notification-email.config';
import { NotificationEmailService } from '../src/notifications/notification-email.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ADMIN_READ_ONLY_MESSAGE } from '../src/tickets/ticket-access';
import { HANDLER_REFUSAL_MESSAGE } from '../src/tickets/watcher-rules';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';

type Person = {
  id: number;
  displayName: string;
  jobTitle: string | null;
  department: string | null;
  lineManager?: boolean;
};

const roles: Record<string, UserRole> = {
  requester: 'EMPLOYEE',
  boss: 'EMPLOYEE',
  secondBoss: 'MANAGER',
  inactiveBoss: 'EMPLOYEE',
  adminBoss: 'ADMIN',
  colleague: 'EMPLOYEE',
  stranger: 'EMPLOYEE',
  watcher: 'EMPLOYEE',
  agent: 'AGENT',
  lead: 'AGENT',
  otherAgent: 'AGENT',
  manager: 'MANAGER',
  otherManager: 'MANAGER',
  admin: 'ADMIN',
  superAdmin: 'SUPER_ADMIN',
};
const handlers = ['agent', 'otherAgent', 'manager', 'otherManager'];

describe('Who may add watchers (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let prefix: string;
  let users: Record<string, User>;
  let ticketId: number;
  let teamId: number;
  let categoryId: number;
  let regionId: number;
  let departmentId: number;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const send = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    who: string,
    body?: object,
  ) => {
    const call = request(app.getHttpServer())
      [method](path)
      .set('Authorization', auth(who));
    return body ? call.send(body) : call;
  };
  const add = (who: string, target: string, ticket = ticketId) =>
    send('post', `/tickets/${ticket}/watchers`, who, {
      userId: users[target].id,
    });
  const remove = (who: string, target: string) =>
    send('delete', `/tickets/${ticketId}/watchers/${users[target].id}`, who);
  const candidates = (who: string, search: string, ticket = ticketId) =>
    send(
      'get',
      `/tickets/${ticket}/watchers/candidates?search=${encodeURIComponent(search)}`,
      who,
    );
  const lineManagers = (who: string) =>
    send('get', `/tickets/${ticketId}/watchers/line-managers`, who);
  const names = (people: unknown) =>
    (people as Person[])
      .map(
        ({ id }) =>
          Object.entries(users).find(([, user]) => user.id === id)?.[0],
      )
      .sort();
  const findable = async (who: string) => {
    const found: string[] = [];
    for (const name of Object.keys(roles)) {
      const body: unknown = (
        await candidates(who, users[name].email).expect(200)
      ).body;
      if (names(body).includes(name)) found.push(name);
    }
    return found.sort();
  };
  const message = (response: { body: unknown }) =>
    (response.body as { message: string }).message;
  const watching = async (ticket = ticketId) =>
    (
      await db.ticketWatcher.findMany({
        where: { ticketId: ticket },
        select: { userId: true },
      })
    ).map(({ userId }) => userId);
  const clearWatchers = () =>
    db.ticketWatcher.deleteMany({ where: { ticketId } });
  const audits = (ticket = ticketId) =>
    db.auditEvent.findMany({
      where: {
        entityType: 'Ticket',
        entityId: String(ticket),
        action: { startsWith: 'ticket.watcher' },
      },
      orderBy: { id: 'asc' },
    });
  const notices = () =>
    db.notification.findMany({
      where: {
        recipientUserId: users.requester.id,
        type: 'REQUEST_WATCHER_ADDED',
      },
      include: { email: true },
      orderBy: { id: 'asc' },
    });
  const newTicket = () =>
    db.ticket
      .create({
        data: {
          title: 'Laptop is broken',
          description: 'It does not start.',
          requesterId: users.requester.id,
          categoryId,
          status: 'IN_PROGRESS',
          assignedAgentId: users.agent.id,
          assignedTeamId: teamId,
        },
      })
      .then(({ id }) => id);
  const mail = () => app.get<FakeMailProvider>(MailProvider);
  const deliver = async () => {
    mail().messages = [];
    await app
      .get(NotificationEmailService)
      .runBatch(new Date(Date.now() + notificationEmailDelayMs() + 1000));
    return mail().messages.filter(
      ({ email }) => email === users.requester.email,
    );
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
    prefix = randomUUID().slice(0, 8);
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    departmentId = (
      await db.department.create({ data: { name: `Finance ${prefix}` } })
    ).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Laptops ${prefix}` } })
    ).id;
    users = {};
    for (const [name, role] of Object.entries(roles)) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: {
            create: { id: sessions[name], mfaVerifiedAt: new Date() },
          },
          displayName: `${name}-${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused-test-hash',
          activatedAt: new Date(),
          status: name === 'inactiveBoss' ? 'INACTIVE' : 'ACTIVE',
          role,
          regionId,
          ...(name === 'boss'
            ? { jobTitle: 'Head of Finance', departmentId }
            : {}),
        },
      });
    }
    await db.userLineManager.createMany({
      data: ['boss', 'secondBoss', 'inactiveBoss', 'adminBoss'].map(
        (name, i) => ({
          userId: users.requester.id,
          managerId: users[name].id,
          type: i ? ('SECONDARY' as const) : ('PRIMARY' as const),
        }),
      ),
    });
    teamId = (
      await db.team.create({
        data: {
          name: `team-${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager.id } },
          members: {
            create: [{ userId: users.agent.id }, { userId: users.lead.id }],
          },
        },
      })
    ).id;
    ticketId = await newTicket();
    await db.ticketWatcher.create({
      data: {
        ticketId,
        userId: users.watcher.id,
        addedById: users.requester.id,
      },
    });
  });
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users).map(({ id }) => id),
      teams: [teamId],
      categories: [categoryId],
      regions: [regionId],
      departments: [departmentId],
    });
  });

  it('lets the requester find and add any active colleague', async () => {
    const allowed = [
      'agent',
      'boss',
      'colleague',
      'lead',
      'manager',
      'otherAgent',
      'otherManager',
      'secondBoss',
      'stranger',
    ];
    expect(await findable('requester')).toEqual(allowed);
    for (const name of Object.keys(roles)) {
      const expected = allowed.includes(name) || name === 'watcher' ? 201 : 400;
      expect([name, (await add('requester', name)).status]).toEqual([
        name,
        expected,
      ]);
      if (name !== 'watcher')
        await db.ticketWatcher.deleteMany({
          where: { ticketId, userId: users[name].id },
        });
    }
    expect(await notices()).toEqual([]);
  });

  it.each(handlers)(
    'lets the %s find and add only line managers, agents and managers',
    async (who) => {
      const allowed = [
        'agent',
        'boss',
        'lead',
        'manager',
        'otherAgent',
        'otherManager',
        'secondBoss',
      ];
      expect(await findable(who)).toEqual(allowed);
      expect(names((await lineManagers(who).expect(200)).body)).toEqual([
        'boss',
        'secondBoss',
      ]);
      for (const name of Object.keys(roles)) {
        if (name === 'requester') continue;
        const response = await add(who, name);
        expect([name, response.status]).toEqual([
          name,
          allowed.includes(name) ? 201 : 403,
        ]);
        if (response.status === 403)
          expect(message(response)).toBe(HANDLER_REFUSAL_MESSAGE);
      }
      await add(who, 'requester').expect(400);
    },
  );

  it('keeps the requester rule for a requester who also handles the ticket', async () => {
    await db.ticket.update({
      where: { id: ticketId },
      data: { requesterId: users.agent.id },
    });
    await add('agent', 'colleague').expect(201);
    expect(
      names((await candidates('agent', 'stranger').expect(200)).body),
    ).toEqual(['stranger']);
  });

  it('refuses everyone else, on add, search and line managers', async () => {
    for (const who of ['watcher']) {
      await add(who, 'boss').expect(403);
      await candidates(who, 'boss').expect(403);
      await lineManagers(who).expect(403);
      await remove(who, 'boss').expect(403);
    }
    for (const who of ['admin', 'superAdmin']) {
      const calls = [
        await add(who, 'boss'),
        await candidates(who, 'boss'),
        await lineManagers(who),
        await remove(who, 'watcher'),
      ];
      for (const response of calls) {
        expect(response.status).toBe(403);
        expect(message(response)).toBe(ADMIN_READ_ONLY_MESSAGE);
      }
    }
    for (const who of ['stranger', 'boss']) {
      await add(who, 'colleague').expect(404);
      await candidates(who, 'colleague').expect(404);
      await lineManagers(who).expect(404);
      await remove(who, 'watcher').expect(404);
    }
    expect(await watching()).toEqual([users.watcher.id]);
    expect(await audits()).toEqual([]);
  });

  it('checks access before answering a short search', async () => {
    for (const text of ['', ' ', 'b', ' b ']) {
      await candidates('stranger', text).expect(404);
      await candidates('watcher', text).expect(403);
      await candidates('admin', text).expect(403);
      await candidates('requester', text, 2_000_000_000).expect(404);
      for (const who of ['requester', ...handlers])
        expect((await candidates(who, text).expect(200)).body).toEqual([]);
    }
    await send(
      'get',
      `/tickets/${ticketId}/watchers/candidates`,
      'stranger',
    ).expect(404);
  });

  it('shows name, job title, department and line manager, never an email', async () => {
    const boss = {
      id: users.boss.id,
      displayName: users.boss.displayName,
      jobTitle: 'Head of Finance',
      department: `Finance ${prefix}`,
    };
    for (const who of ['requester', 'agent']) {
      expect(
        (await candidates(who, users.boss.email).expect(200)).body,
      ).toEqual([{ ...boss, lineManager: true }]);
      expect(
        (await candidates(who, users.otherAgent.displayName).expect(200)).body,
      ).toEqual([
        {
          id: users.otherAgent.id,
          displayName: users.otherAgent.displayName,
          jobTitle: null,
          department: null,
          lineManager: false,
        },
      ]);
    }
    expect((await lineManagers('agent').expect(200)).body).toContainEqual(boss);
  });

  it('checks the rule again on add when it changed after the search', async () => {
    expect(names((await candidates('agent', users.boss.email)).body)).toEqual([
      'boss',
    ]);
    await db.userLineManager.deleteMany({
      where: { userId: users.requester.id, managerId: users.boss.id },
    });
    expect(message(await add('agent', 'boss').expect(403))).toBe(
      HANDLER_REFUSAL_MESSAGE,
    );
    expect(
      names((await candidates('agent', users.otherAgent.displayName)).body),
    ).toEqual(['otherAgent']);
    await db.user.update({
      where: { id: users.otherAgent.id },
      data: { role: 'EMPLOYEE' },
    });
    expect(message(await add('agent', 'otherAgent').expect(403))).toBe(
      HANDLER_REFUSAL_MESSAGE,
    );
    await db.user.update({
      where: { id: users.colleague.id },
      data: { status: 'INACTIVE' },
    });
    expect(message(await add('requester', 'colleague').expect(400))).toBe(
      'This person cannot follow tickets.',
    );
    expect(message(await add('watcher', 'secondBoss').expect(403))).toBe(
      'Only the requester, agents and managers can change who follows this ticket.',
    );
    expect(await watching()).toEqual([users.watcher.id]);
  });

  it.each(['line manager', 'role'])(
    'refuses an add that waited for a %s change to finish',
    async (kind) => {
      const target = kind === 'role' ? 'otherAgent' : 'boss';
      const started = await db.$transaction(async (tx) => {
        if (kind === 'role')
          await tx.user.update({
            where: { id: users.otherAgent.id },
            data: { role: 'EMPLOYEE' },
          });
        else
          await tx.userLineManager.deleteMany({
            where: { userId: users.requester.id, managerId: users.boss.id },
          });
        const pending = add('agent', target).then((response) => response);
        await new Promise((resolve) => setTimeout(resolve, 400));
        return { pending };
      });
      const response = await started.pending;
      expect(response.status).toBe(403);
      expect(message(response)).toBe(HANDLER_REFUSAL_MESSAGE);
      expect(await watching()).toEqual([users.watcher.id]);
    },
  );

  it('tells the requester who was added, in the app and by email', async () => {
    await add('agent', 'boss').expect(201);
    await add('agent', 'boss').expect(201);
    const [notice, ...rest] = await notices();
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({
      ticketId,
      actorUserId: users.agent.id,
      subjectUserId: users.boss.id,
      watching: false,
      email: { status: 'PENDING' },
    });
    const listed = (
      await send(
        'get',
        '/notifications?type=REQUEST_WATCHER_ADDED',
        'requester',
      ).expect(200)
    ).body as { items: { subject: object }[] };
    expect(listed.items[0].subject).toEqual({
      id: users.boss.id,
      displayName: users.boss.displayName,
    });
    const sent = await deliver();
    expect(sent).toHaveLength(1);
    expect(sent[0].content?.text).toContain(
      `${users.agent.displayName} added ${users.boss.displayName} as a follower on ticket #${ticketId}. They can read the whole ticket. You can remove them on the request page.`,
    );
    expect(sent[0].content?.text).toContain(`/tickets/${ticketId}`);
  });

  it('says so when someone from support adds themselves', async () => {
    await add('lead', 'lead').expect(201);
    expect((await deliver())[0].content?.text).toContain(
      `${users.lead.displayName} now follows ticket #${ticketId}. They can read the whole ticket.`,
    );
  });

  it('follows the email settings and skips a watcher who is gone', async () => {
    await add('agent', 'boss').expect(201);
    await remove('requester', 'boss').expect(200);
    expect(await deliver()).toEqual([]);
    expect((await notices())[0].email?.status).toBe('SKIPPED');
    await db.notificationPreference.create({
      data: {
        userId: users.requester.id,
        type: 'REQUEST_WATCHER_ADDED',
        email: false,
      },
    });
    await add('agent', 'boss').expect(201);
    const last = (await notices()).at(-1);
    expect(last).toMatchObject({ subjectUserId: users.boss.id, email: null });
  });

  it('records who added and removed whom, once each', async () => {
    await add('agent', 'boss').expect(201);
    await add('agent', 'boss').expect(201);
    await remove('requester', 'boss').expect(200);
    await remove('requester', 'boss').expect(200);
    await add('requester', 'colleague').expect(201);
    await remove('colleague', 'colleague').expect(200);
    await remove('manager', 'watcher').expect(200);
    const row = (action: string, actor: string, member: string) =>
      expect.objectContaining({
        action: `ticket.watcher_${action}`,
        entityLabel: `#${ticketId}`,
        scope: 'BUSINESS',
        actorId: users[actor].id,
        createdAt: expect.any(Date) as Date,
        details: {
          member: users[member].displayName,
          memberId: users[member].id,
        },
      }) as object;
    expect(await audits()).toEqual([
      row('added', 'agent', 'boss'),
      row('removed', 'requester', 'boss'),
      row('added', 'requester', 'colleague'),
      row('removed', 'colleague', 'colleague'),
      row('removed', 'manager', 'watcher'),
    ]);
    const seen = (
      await send(
        'get',
        `/audit-events?entityType=Ticket&entityId=${ticketId}`,
        'admin',
      ).expect(200)
    ).body as { items: unknown[] };
    expect(seen.items).toHaveLength(5);
  });

  it('lets the requester remove any watcher, also on a closed ticket', async () => {
    await add('agent', 'boss').expect(201);
    await add('agent', 'otherAgent').expect(201);
    await db.ticket.update({
      where: { id: ticketId },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    await add('agent', 'otherManager').expect(409);
    for (const name of ['boss', 'otherAgent', 'watcher'])
      await remove('requester', name).expect(200);
    expect(await watching()).toEqual([]);
  });

  it('keeps existing watchers a handler could not add today', async () => {
    await db.ticketWatcher.create({
      data: {
        ticketId,
        userId: users.colleague.id,
        addedById: users.agent.id,
      },
    });
    await add('agent', 'boss').expect(201);
    await send('get', `/tickets/${ticketId}`, 'colleague').expect(200);
    await add('agent', 'colleague').expect(403);
    expect(await watching()).toContain(users.colleague.id);
  });

  it('adds one watcher and one notice when two people add at once', async () => {
    const results = await Promise.all([
      add('agent', 'boss'),
      add('manager', 'boss'),
      add('lead', 'boss'),
    ]);
    expect(results.map(({ status }) => status)).toEqual([201, 201, 201]);
    expect((await watching()).sort()).toEqual(
      [users.boss.id, users.watcher.id].sort(),
    );
    expect(await notices()).toHaveLength(1);
    expect(await audits()).toHaveLength(1);
  });

  describe('when someone becomes an employee', () => {
    const impact = (who: string, target: string, role: UserRole) =>
      send('get', `/users/${users[target].id}/role-impact?role=${role}`, who);
    const change = async (target: string, role: UserRole) => {
      await send('patch', `/users/${users[target].id}/role`, 'superAdmin', {
        role,
      }).expect(200);
      const fresh = await db.user.findUniqueOrThrow({
        where: { id: users[target].id },
      });
      users[target] = fresh;
      sessions[target] = randomUUID();
      await db.userSession.create({
        data: { id: sessions[target], userId: fresh.id },
      });
    };

    it('stops the watching others gave them, and promotion does not bring it back', async () => {
      const added = [await newTicket(), await newTicket(), await newTicket()];
      const own = await newTicket();
      for (const ticket of added)
        await add('agent', 'otherAgent', ticket).expect(201);
      await add('requester', 'otherAgent', own).expect(201);

      expect((await impact('admin', 'otherAgent', 'EMPLOYEE')).body).toEqual({
        ticketsNoLongerFollowed: 3,
      });
      expect((await impact('admin', 'otherAgent', 'MANAGER')).body).toEqual({
        ticketsNoLongerFollowed: 0,
      });
      await change('otherAgent', 'MANAGER');
      expect(await watching(added[0])).toEqual([users.otherAgent.id]);

      await change('otherAgent', 'EMPLOYEE');
      for (const ticket of added) {
        expect(await watching(ticket)).toEqual([]);
        await send('get', `/tickets/${ticket}`, 'otherAgent').expect(404);
        expect((await audits(ticket)).at(-1)).toMatchObject({
          action: 'ticket.watcher_removed',
          actorId: users.superAdmin.id,
          details: {
            member: users.otherAgent.displayName,
            memberId: users.otherAgent.id,
            reason: 'Role changed to employee',
          },
        });
      }
      await send('get', `/tickets/${own}`, 'otherAgent').expect(200);
      expect(
        await db.auditEvent.findFirst({
          where: {
            action: 'account.role_changed',
            entityId: String(users.otherAgent.id),
          },
          orderBy: { id: 'desc' },
        }),
      ).toMatchObject({ details: { ticketsNoLongerFollowed: 3 } });

      await change('otherAgent', 'AGENT');
      for (const ticket of added) expect(await watching(ticket)).toEqual([]);
      const list = (
        await send('get', '/tickets?queue=watching', 'otherAgent').expect(200)
      ).body as { items: { id: number }[] };
      expect(list.items.map(({ id }) => id)).toEqual([own]);
    });

    it("keeps the requester's line managers", async () => {
      await add('agent', 'secondBoss').expect(201);
      expect(
        (await impact('superAdmin', 'secondBoss', 'EMPLOYEE')).body,
      ).toEqual({ ticketsNoLongerFollowed: 0 });
      await change('secondBoss', 'EMPLOYEE');
      expect(await watching()).toContain(users.secondBoss.id);
      await send('get', `/tickets/${ticketId}`, 'secondBoss').expect(200);
    });

    it('shows the count only to people who can change that role', async () => {
      await impact('agent', 'otherAgent', 'EMPLOYEE').expect(403);
      await impact('requester', 'otherAgent', 'EMPLOYEE').expect(403);
      await impact('admin', 'adminBoss', 'EMPLOYEE').expect(403);
      await impact('superAdmin', 'adminBoss', 'EMPLOYEE').expect(200);
      await impact('admin', 'otherAgent', 'SUPER_ADMIN').expect(400);
    });

    it('never leaves an employee watching when an add and the change race', async () => {
      for (let round = 0; round < 4; round++) {
        await clearWatchers();
        const [added, changed] = await Promise.all([
          add('agent', 'otherAgent'),
          send('patch', `/users/${users.otherAgent.id}/role`, 'superAdmin', {
            role: 'EMPLOYEE',
          }),
        ]);
        expect([201, 403]).toContain(added.status);
        expect(changed.status).toBe(200);
        expect(await watching()).toEqual([]);
        await db.user.update({
          where: { id: users.otherAgent.id },
          data: { role: 'AGENT' },
        });
      }
    });
  });
});
