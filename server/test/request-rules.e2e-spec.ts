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
import { User, UserRole } from '../generated/prisma/client';

type Body = Record<string, unknown>;

describe('Request rules (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let categoryId: number, regionId: number, teamId: number;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  const createTicket = async (body: object = {}) =>
    (
      await server()
        .post('/tickets')
        .set('Authorization', auth('employee'))
        .send({
          clientRequestId: randomUUID(),
          title: 'Printer is jammed',
          description: 'The printer on floor two keeps jamming.',
          categoryId,
          allRegions: false,
          allDepartments: true,
          affectedRegionIds: [regionId],
          affectedDepartmentIds: [],
          ...body,
        })
    ).body as { id: number };
  const send = (
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    name: string,
    body?: object,
  ) => server()[method](path).set('Authorization', auth(name)).send(body);
  const own = (id: number) =>
    db.ticket.update({
      where: { id },
      data: {
        assignedTeamId: teamId,
        assignedAgentId: users.agent.id,
        status: 'ASSIGNED',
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
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [teamId],
      categories: [categoryId],
      regions: [regionId],
    });
  });

  beforeEach(async () => {
    const prefix = randomUUID().slice(0, 8);
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Printers ${prefix}` } })
    ).id;
    users = {};
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      manager: UserRole.MANAGER,
      lead: UserRole.AGENT,
      agent: UserRole.AGENT,
      stranger: UserRole.EMPLOYEE,
      owner: UserRole.SUPER_ADMIN,
      admin: UserRole.ADMIN,
    })) {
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
          role,
          regionId,
        },
      });
    }
    teamId = (
      await db.team.create({
        data: {
          name: `Desk ${prefix}`,
          scope: 'GLOBAL',
          members: {
            create: [{ userId: users.lead.id }, { userId: users.agent.id }],
          },
          managers: { create: [{ managerId: users.manager.id }] },
        },
      })
    ).id;
  });

  describe('waiting for the employee', () => {
    const working = async () => {
      const { id } = await createTicket();
      await own(id);
      await db.ticket.update({
        where: { id },
        data: { status: 'IN_PROGRESS' },
      });
      return id;
    };
    const wait = (id: number, body: object = {}) =>
      send('patch', `/tickets/${id}/status`, 'agent', {
        status: 'WAITING_FOR_EMPLOYEE',
        ...body,
      });
    const notices = (id: number) =>
      db.notification.findMany({
        where: { ticketId: id, recipientUserId: users.employee.id },
        select: { type: true },
      });

    it('needs a question, and saves it with the status as one message and one notice', async () => {
      const id = await working();
      await wait(id).expect(400);
      await wait(id, { message: '   ' }).expect(400);
      expect(await db.ticketMessage.count({ where: { ticketId: id } })).toBe(0);
      await wait(id, { message: ' Which printer is it? ' }).expect(200);
      const [message] = await db.ticketMessage.findMany({
        where: { ticketId: id },
      });
      expect(message).toMatchObject({
        content: 'Which printer is it?',
        authorId: users.agent.id,
      });
      const ticket = await db.ticket.findUniqueOrThrow({ where: { id } });
      expect(ticket.status).toBe('WAITING_FOR_EMPLOYEE');
      expect(ticket.firstRespondedAt).not.toBeNull();
      expect(await notices(id)).toEqual([{ type: 'WAITING_FOR_EMPLOYEE' }]);
      await wait(id, { message: 'Again?' }).expect(409);
      expect(await db.ticketMessage.count({ where: { ticketId: id } })).toBe(1);
    });

    it('accepts the reply just sent instead, without a second notice', async () => {
      const id = await working();
      const cycle = await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId: id },
      });
      const reply = async (name: string) =>
        (
          (
            await send('post', `/tickets/${id}/messages`, name, {
              content: 'Which printer?',
              expectedCycleId: cycle.id,
              clientRequestId: randomUUID(),
            }).expect(201)
          ).body as { id: number }
        ).id;
      const theirs = await reply('employee');
      await wait(id, { replyMessageId: theirs }).expect(400);
      const mine = await reply('agent');
      await wait(id, { replyMessageId: mine }).expect(200);
      expect(await notices(id)).toEqual([{ type: 'WAITING_FOR_EMPLOYEE' }]);
    });

    it('sends one question on every ticket in bulk, and refuses it for other statuses', async () => {
      const ids = [await working(), await working()];
      const bulk = (body: object) =>
        send('post', '/tickets/bulk', 'agent', {
          action: 'status',
          tickets: ids.map((id) => ({ id })),
          ...body,
        });
      expect(
        (await bulk({ status: 'WAITING_FOR_EMPLOYEE' })).body,
      ).toMatchObject({ succeeded: 0, failed: 2 });
      expect((await bulk({ status: 'BLOCKED' })).body).toMatchObject({
        succeeded: 0,
        failed: 2,
      });
      expect(
        (await bulk({ status: 'WAITING_FOR_EMPLOYEE', message: 'Still?' }))
          .body,
      ).toMatchObject({ succeeded: 2 });
      expect(
        await db.ticketMessage.count({ where: { ticketId: { in: ids } } }),
      ).toBe(2);
    });
  });

  describe('blocked', () => {
    const working = async () => {
      const { id } = await createTicket();
      await own(id);
      await db.ticket.update({
        where: { id },
        data: { status: 'IN_PROGRESS' },
      });
      return id;
    };
    const block = (id: number, body: object = {}) =>
      send('patch', `/tickets/${id}/status`, 'agent', {
        status: 'BLOCKED',
        ...body,
      });
    const notices = (id: number) =>
      db.notification.findMany({
        where: { ticketId: id, recipientUserId: users.employee.id },
        select: { type: true },
      });

    it('needs a reason, which the requester gets as a message', async () => {
      const id = await working();
      expect((await block(id).expect(400)).body).toMatchObject({
        message: 'Write why the ticket is blocked',
      });
      await block(id, { message: 'The part arrives on Monday.' }).expect(200);
      expect(
        await db.ticketMessage.findMany({
          where: { ticketId: id },
          select: { content: true, authorId: true },
        }),
      ).toEqual([
        { content: 'The part arrives on Monday.', authorId: users.agent.id },
      ]);
      expect(await notices(id)).toEqual([{ type: 'SUPPORT_MESSAGE' }]);
    });

    it('accepts the reply just sent and keeps its notice', async () => {
      const id = await working();
      const cycle = await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId: id },
      });
      const { body } = await send('post', `/tickets/${id}/messages`, 'agent', {
        content: 'The part arrives on Monday.',
        expectedCycleId: cycle.id,
        clientRequestId: randomUUID(),
      }).expect(201);
      await block(id, { replyMessageId: (body as { id: number }).id }).expect(
        200,
      );
      expect(await notices(id)).toEqual([{ type: 'SUPPORT_MESSAGE' }]);
      expect(await db.ticketMessage.count({ where: { ticketId: id } })).toBe(1);
    });
  });

  it('answers 404 to an employee for every change to a ticket they cannot see', async () => {
    const { id } = await createTicket();
    await send('get', `/tickets/${id}`, 'stranger').expect(404);
    await send('patch', `/tickets/${id}`, 'stranger', {
      title: 'Not mine',
    }).expect(404);
    await send('patch', `/tickets/${id}/status`, 'stranger', {
      status: 'CLOSED',
    }).expect(404);
    await send('post', `/tickets/${id}/cancel`, 'stranger', {}).expect(404);
  });

  it('asks for a reopening reason of at least 10 characters', async () => {
    const { id } = await createTicket();
    await own(id);
    await db.ticket.update({ where: { id }, data: { status: 'IN_PROGRESS' } });
    await send('patch', `/tickets/${id}/status`, 'agent', {
      status: 'RESOLVED',
      resolutionSummary: 'Cleared the jam',
    }).expect(200);
    await send('post', `/tickets/${id}/reopen`, 'employee', {
      reason: ' no      ',
    }).expect(400);
    await send('post', `/tickets/${id}/reopen`, 'employee', {
      reason: 'It jams again',
    }).expect(201);
  });

  it('checks the role before the content of a help article', async () => {
    await send('post', '/help/articles', 'employee', {}).expect(403);
    await send('post', '/help/articles', 'agent', {}).expect(400);
  });

  it('refuses a manual backup when backups are not set up', async () => {
    const saved = process.env.BACKUP_GCS_BUCKET;
    delete process.env.BACKUP_GCS_BUCKET;
    try {
      const { body } = await send(
        'post',
        '/system-health/backups',
        'owner',
        {},
      ).expect(409);
      expect((body as Body).message).toMatch(/^Backups are not set up/);
    } finally {
      if (saved !== undefined) process.env.BACKUP_GCS_BUCKET = saved;
    }
  });

  it('keeps tags with the support team', async () => {
    const tag = await db.ticketTag.create({
      data: { name: `vip-${randomUUID()}` },
    });
    try {
      const options = async (name: string) =>
        (
          (await send('get', '/ticket-options', name).expect(200)).body as {
            tags: { id: number }[];
          }
        ).tags.map(({ id }) => id);
      expect(await options('employee')).toEqual([]);
      expect(await options('agent')).toContain(tag.id);
      const refused = await createTicket({ tagIds: [tag.id] });
      expect(refused).toMatchObject({ statusCode: 403 });
      const { id } = await createTicket();
      await send('patch', `/tickets/${id}`, 'employee', {
        tagIds: [tag.id],
      }).expect(403);
      await send('patch', `/tickets/${id}`, 'employee', {
        title: 'Still mine',
        tagIds: [],
      }).expect(200);
      await own(id);
      await send('patch', `/tickets/${id}`, 'manager', {
        tagIds: [tag.id],
      }).expect(200);
      const seen = async (path: string, name: string) =>
        JSON.stringify((await send('get', path, name).expect(200)).body);
      for (const path of [`/tickets/${id}`, `/tickets/${id}/changes`]) {
        expect(await seen(path, 'employee')).not.toContain(tag.name);
        expect(await seen(path, 'manager')).toContain(tag.name);
      }
    } finally {
      await db.ticketTagOnTicket.deleteMany({ where: { tagId: tag.id } });
      await db.ticketTag.delete({ where: { id: tag.id } });
    }
  });

  it('keeps a finished subtask as it was, and records why it is reopened', async () => {
    const { id } = await createTicket();
    await own(id);
    const task = (
      await send('post', `/tickets/${id}/subtasks`, 'manager', {
        title: 'Replace cable',
        description: 'Floor two',
        assignedTeamId: teamId,
        assignedAgentId: users.agent.id,
      }).expect(201)
    ).body as { id: number };
    const patch = (body: object) =>
      send('patch', `/tickets/subtasks/${task.id}`, 'agent', body);
    await patch({ status: 'IN_PROGRESS', reopenReason: 'No reason' }).expect(
      400,
    );
    await patch({ status: 'COMPLETED' }).expect(200);
    await patch({ title: 'Something else' }).expect(409);
    await patch({
      title: 'Replace cable',
      description: 'Floor two',
      status: 'COMPLETED',
    }).expect(200);
    await patch({ status: 'IN_PROGRESS' }).expect(400);
    await patch({ status: 'IN_PROGRESS', reopenReason: 'x' }).expect(400);
    await patch({
      status: 'IN_PROGRESS',
      reopenReason: 'The cable failed again',
    }).expect(200);
    await patch({ title: 'Replace the cable' }).expect(200);
    const { body } = await send(
      'get',
      `/ticket-workspace/subtasks/${task.id}`,
      'agent',
    ).expect(200);
    expect(body).toMatchObject({
      subtask: {
        reopenings: [
          {
            reason: 'The cable failed again',
            previousStatus: 'COMPLETED',
            reopenedBy: { displayName: users.agent.displayName },
            completedBy: { displayName: users.agent.displayName },
          },
        ],
      },
    });
  });

  it('gives accounts only to the allowed company domains', async () => {
    const before = await db.systemSettings.findUnique({ where: { id: 1 } });
    const create = (email: string) =>
      send('post', '/auth/accounts', 'admin', {
        displayName: 'New Person',
        jobTitle: 'Clerk',
        email,
        role: 'EMPLOYEE',
      });
    const address = `new-${randomUUID().slice(0, 8)}`;
    try {
      await send('put', '/settings', 'admin', {
        allowedEmailDomains: ['kino.example'],
      }).expect(403);
      await send('put', '/settings', 'owner', {
        allowedEmailDomains: ['not a domain'],
      }).expect(400);
      const saved = await send('put', '/settings', 'owner', {
        allowedEmailDomains: ['@Kino.example', 'kino.example'],
      }).expect(200);
      expect((saved.body as Body).allowedEmailDomains).toEqual([
        'kino.example',
      ]);
      for (const domain of [
        'gmail.example',
        'sub.kino.example',
        'kino.example.evil.example',
      ]) {
        const refused = await create(`${address}@${domain}`).expect(400);
        expect((refused.body as Body).message).toBe(
          'Use a company email address (@kino.example).',
        );
      }
      await create(`${address}@KINO.example`).expect(201);
      await send('get', '/users/profile', 'employee').expect(200);
      await send('put', '/settings', 'owner', {
        allowedEmailDomains: [],
      }).expect(200);
      await create(`${address}@gmail.example`).expect(201);
    } finally {
      await send('put', '/settings', 'owner', { allowedEmailDomains: [] });
      if (!before) await db.systemSettings.deleteMany({ where: { id: 1 } });
      const added = await db.user.findMany({
        where: { email: { startsWith: address } },
        select: { id: true },
      });
      const ids = added.map(({ id }) => id);
      await db.accountActionToken.deleteMany({
        where: { userId: { in: ids } },
      });
      await removeFixtures(db, { users: ids });
    }
  });

  it('routes to teams of the affected region first, then to teams for all regions', async () => {
    const before = await db.ticketRoutingConfiguration.findUnique({
      where: { id: 1 },
    });
    const prefix = randomUUID().slice(0, 8);
    const specialty = await db.specialty.create({
      data: {
        name: `Printing ${prefix}`,
        categories: { create: { categoryId } },
      },
    });
    const other = await db.region.create({ data: { name: `far-${prefix}` } });
    const teams: number[] = [];
    const team = async (name: string, region: number | null) => {
      const { id } = await db.team.create({
        data: {
          name: `T-${name}-${prefix}`,
          scope: region === null ? 'GLOBAL' : 'REGION',
          regionId: region,
          specialties: { create: { specialtyId: specialty.id } },
        },
      });
      teams.push(id);
      return id;
    };
    const near = await team('near', regionId);
    const far = await team('far', other.id);
    const unserved = await db.region.create({
      data: { name: `unserved-${prefix}` },
    });
    try {
      await db.ticketRoutingConfiguration.upsert({
        where: { id: 1 },
        create: { id: 1, enabled: true },
        update: { enabled: true, strategy: 'EQUAL_ROUND_ROBIN' },
      });
      const teamOf = async (body: object = {}) => {
        const { id } = await createTicket(body);
        const row = await db.ticket.findUniqueOrThrow({ where: { id } });
        expect(row).toMatchObject({ status: 'NEW', assignedAgentId: null });
        return row.assignedTeamId;
      };
      for (let i = 0; i < 3; i++) {
        expect(await teamOf()).toBe(near);
        expect(await teamOf({ affectedRegionIds: [other.id] })).toBe(far);
      }
      const everywhere = { allRegions: true, affectedRegionIds: [] };
      expect(await teamOf(everywhere)).toBeNull();
      expect(await teamOf({ affectedRegionIds: [unserved.id] })).toBeNull();
      const global = [
        await team('global-a', null),
        await team('global-b', null),
      ];
      expect(await teamOf()).toBe(near);
      expect([await teamOf(everywhere), await teamOf(everywhere)]).toEqual(
        global,
      );
      expect(await teamOf({ affectedRegionIds: [unserved.id] })).toBe(
        global[0],
      );
      await db.ticketRoutingConfiguration.update({
        where: { id: 1 },
        data: { strategy: 'LEAST_ACTIVE_TICKETS' },
      });
      expect(await teamOf(everywhere)).toBe(global[1]);
      await db.ticket.updateMany({
        where: { assignedTeamId: global[0] },
        data: { status: 'CLOSED' },
      });
      expect(await teamOf(everywhere)).toBe(global[0]);
      expect(await teamOf(everywhere)).toBe(global[0]);
    } finally {
      await db.ticketRoutingConfiguration.update({
        where: { id: 1 },
        data: {
          enabled: before?.enabled ?? false,
          strategy: before?.strategy ?? 'EQUAL_ROUND_ROBIN',
        },
      });
      await db.ticket.deleteMany({
        where: { requesterId: users.employee.id },
      });
      await db.team.deleteMany({ where: { id: { in: teams } } });
      await db.specialty.delete({ where: { id: specialty.id } });
      await db.region.deleteMany({
        where: { id: { in: [other.id, unserved.id] } },
      });
    }
  });
});
