import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { removeFixtures } from './fixture-cleanup';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import supertest from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { TicketStatus, User, UserRole } from '../generated/prisma/client';
import { SystemSettingsService } from '../src/settings/system-settings.service';
import { RetentionService } from '../src/privacy/retention.service';
import { DataExportService } from '../src/privacy/exports/data-export.service';
import { FORMER_USER_EMAIL, NAME_REMOVED } from '../src/privacy/anonymize';
import { nextCode, setUpMfa } from './mfa-helpers';

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Data protection: the export cap and the super admin alert, exports and
 * their downloads, retention (anonymization keeps Work History counting),
 * legal holds, erasure and the audit log's narrow maintenance exception.
 */
describe('Data protection (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let teamId: number, categoryId: number;
  const extraTickets: number[] = [];
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const http = () => request(app.getHttpServer());
  const get = (path: string, who: string) =>
    http()
      .get(path)
      .set('Authorization', `Bearer ${token(who)}`);
  const send = (
    method: 'post' | 'put' | 'patch',
    path: string,
    who: string,
    body: object = {},
  ) =>
    http()
      [method](path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const setCap = async (value: number) => {
    await db.systemSettings.upsert({
      where: { id: 1 },
      create: { id: 1, ticketExportMaxTickets: value },
      update: { ticketExportMaxTickets: value },
    });
    await app.get(SystemSettingsService).get();
  };
  const ticket = async (data: {
    requester: string;
    status?: TicketStatus;
    closedAt?: Date;
    createdAt?: Date;
  }) => {
    const closed = data.status === 'CLOSED';
    const created = await db.ticket.create({
      data: {
        title: `VPN drops ${randomUUID().slice(0, 6)}`,
        description: 'It disconnects every hour',
        requesterId: users[data.requester].id,
        categoryId,
        status: data.status ?? 'IN_PROGRESS',
        assignedTeamId: teamId,
        assignedAgentId: users.agent.id,
        allRegions: true,
        allDepartments: true,
        ...(data.createdAt ? { createdAt: data.createdAt } : {}),
        ...(closed
          ? { closedAt: data.closedAt, resolvedAt: data.closedAt }
          : {}),
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: data.createdAt ?? new Date(),
            ...(closed
              ? {
                  outcome: 'RESOLVED',
                  endedAt: data.closedAt,
                  endedById: users.agent.id,
                  closedAt: data.closedAt,
                  closeSource: 'AUTO_TIMEOUT',
                  resolutionSummary: 'Replaced the router for the requester',
                  ownershipSnapshotBasis: 'END_OF_WORK',
                  ownershipCapturedAt: data.closedAt,
                  endingAgentId: users.agent.id,
                  endingTeamId: teamId,
                }
              : {}),
          },
        },
      },
      include: { workCycles: true },
    });
    const cycle = created.workCycles[0];
    await db.ticketMessage.create({
      data: {
        ticketId: created.id,
        createdInCycleId: cycle.id,
        authorId: users[data.requester].id,
        content: 'My home address is 12 Example Street',
        clientRequestId: randomUUID(),
        creationHash: 'a'.repeat(64),
      },
    });
    await db.ticketInternalNote.create({
      data: {
        ticketId: created.id,
        createdInCycleId: cycle.id,
        authorId: users.agent.id,
        content: 'Called the requester at home',
        clientRequestId: randomUUID(),
        creationHash: 'b'.repeat(64),
      },
    });
    return created.id;
  };

  const conversation = async (
    owner: string,
    data: { lastMessageAt?: Date; ticketId?: number } = {},
  ) => {
    const at = data.lastMessageAt ?? new Date();
    const marker = `${owner} chat ${randomUUID().slice(0, 8)}`;
    const created = await db.assistantConversation.create({
      data: {
        userId: users[owner].id,
        title: marker,
        createdAt: at,
        lastMessageAt: at,
        messages: {
          create: [
            {
              role: 'USER',
              content: `${marker} my laptop is slow`,
              createdAt: at,
            },
            {
              role: 'TOOL',
              content: '',
              toolName: 'search_help',
              toolArgs: { query: `${marker} laptop slow` },
              toolResult: { kind: 'articles', articles: [] },
              createdAt: new Date(at.getTime() + 1),
            },
          ],
        },
      },
    });
    await db.assistantTicketDraft.create({
      data: {
        conversationId: created.id,
        userId: users[owner].id,
        status: data.ticketId ? 'CREATED' : 'PROPOSED',
        payload: {
          title: `${marker} draft`,
          description: 'Slow since Monday',
          categoryId,
          categoryName: 'Network',
          formVersionId: null,
          formAnswers: {},
        },
        ticketId: data.ticketId ?? null,
        createdAt: at,
        decidedAt: data.ticketId ? at : null,
      },
    });
    return { id: created.id, marker };
  };
  const chatRows = async (ids: string[]) => ({
    conversations: await db.assistantConversation.count({
      where: { id: { in: ids } },
    }),
    messages: await db.assistantMessage.count({
      where: { conversationId: { in: ids } },
    }),
    drafts: await db.assistantTicketDraft.count({
      where: { conversationId: { in: ids } },
    }),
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
    await setCap(10000);
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [teamId],
      categories: [categoryId],
      tickets: extraTickets.splice(0),
    });
  });
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      employee2: 'EMPLOYEE',
      manager: 'MANAGER',
      agent: 'AGENT',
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
          name: `privacy-${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager.id } },
          members: { create: [{ userId: users.agent.id }] },
        },
      })
    ).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Network ${prefix}` } })
    ).id;
  });

  it('refuses an all-tickets export over the cap, and alerts every super admin about one that runs', async () => {
    await setCap(100);
    const base = {
      title: 'Bulk',
      description: 'Bulk',
      requesterId: users.employee.id,
      categoryId,
      status: 'CLOSED' as const,
      assignedTeamId: teamId,
      allRegions: true,
      allDepartments: true,
    };
    await db.ticket.createMany({
      data: Array.from({ length: 101 }, (_, i) => ({
        ...base,
        createdAt: new Date(Date.UTC(2026, 0, 1 + (i % 28))),
      })),
    });
    const filters = { requesterId: users.employee.id };
    const reason = 'Quarterly service review for the network team';
    const tooMany = await send('post', '/exports', 'manager', {
      kind: 'ALL_TICKETS',
      format: 'CSV',
      filters,
      reason,
    }).expect(400);
    expect((tooMany.body as { message: string }).message).toContain(
      '101 tickets',
    );
    expect((tooMany.body as { message: string }).message).toContain('100');
    expect(
      await db.dataExport.count({ where: { requestedById: users.manager.id } }),
    ).toBe(0);
    // A reason is required; agents cannot export everything.
    await send('post', '/exports', 'manager', {
      kind: 'ALL_TICKETS',
      filters,
    }).expect(400);
    await send('post', '/exports', 'agent', {
      kind: 'ALL_TICKETS',
      filters,
      reason,
    }).expect(403);
    // Narrowed to January 1-14: within the cap.
    const narrowed = {
      ...filters,
      createdFrom: '2026-01-01',
      createdTo: '2026-01-14',
    };
    const created = await send('post', '/exports', 'manager', {
      kind: 'ALL_TICKETS',
      format: 'CSV',
      filters: narrowed,
      reason,
    }).expect(201);
    const exportId = (created.body as { id: number; ticketCount: number }).id;
    const count = (created.body as { ticketCount: number }).ticketCount;
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(100);
    // One running export per person.
    await send('post', '/exports', 'manager', {
      kind: 'ALL_TICKETS',
      filters: narrowed,
      reason,
    }).expect(409);
    const alert = await db.notification.findFirstOrThrow({
      where: {
        recipientUserId: users.superAdmin.id,
        type: 'DATA_EXPORT_REQUESTED',
        dataExportId: exportId,
      },
      include: { email: true },
    });
    expect(alert.actorUserId).toBe(users.manager.id);
    // Always emailed: the outbox has it whatever the settings say.
    expect(alert.email).not.toBeNull();
    const listed = await get('/notifications', 'superAdmin').expect(200);
    expect(
      (
        listed.body as { items: { type: string; dataExport: unknown }[] }
      ).items.find((n) => n.type === 'DATA_EXPORT_REQUESTED')?.dataExport,
    ).toEqual({ id: exportId, format: 'CSV', ticketCount: count });
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { action: 'data.export_requested', entityId: String(exportId) },
    });
    expect(audit.details).toMatchObject({
      kind: 'ALL_TICKETS',
      format: 'CSV',
      ticketCount: count,
      reason,
      filters: narrowed,
    });

    // Built in the background; only the person who asked downloads it.
    await app.get(DataExportService).tick();
    const ready = await db.dataExport.findUniqueOrThrow({
      where: { id: exportId },
    });
    expect(ready.status).toBe('READY');
    const file = await supertest(app.getHttpServer())
      .get(`/exports/${exportId}/file`)
      .set('Authorization', `Bearer ${token('manager')}`)
      .expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    expect(String(file.text)).toContain('Ticket,Title,Status');
    await get(`/exports/${exportId}/file`, 'admin').expect(404);
    // After 24 hours it is gone.
    await db.dataExport.update({
      where: { id: exportId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await get(`/exports/${exportId}/file`, 'manager').expect(410);
    await app.get(DataExportService).tick();
    expect(
      (await db.dataExport.findUniqueOrThrow({ where: { id: exportId } }))
        .status,
    ).toBe('EXPIRED');
  });

  it('lets anyone download their own data once a day, following the read rules', async () => {
    const id = await ticket({ requester: 'employee' });
    const first = await send('post', '/exports', 'employee', {
      kind: 'MY_DATA',
    }).expect(201);
    await app.get(DataExportService).tick();
    const exportId = (first.body as { id: number }).id;
    const zip = await supertest(app.getHttpServer())
      .get(`/exports/${exportId}/file`)
      .set('Authorization', `Bearer ${token('employee')}`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const bytes = zip.body as Buffer;
    expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const names = zipNames(bytes);
    expect(names).toEqual(
      expect.arrayContaining(['profile.json', 'requests.jsonl', 'README.txt']),
    );
    // Their own export speaks to them throughout.
    const readme = zipEntry(bytes, 'README.txt');
    expect(readme).toContain('the requests you raised');
    expect(readme).not.toContain('this person');
    expect(readme).toContain('files/ (if any)');
    const requests = zipEntry(bytes, 'requests.jsonl');
    expect(requests).toContain(`"id":${id}`);
    expect(requests).toContain('12 Example Street');
    // Employees never get internal notes, not even on their own requests.
    expect(requests).not.toContain('Called the requester at home');
    const again = await send('post', '/exports', 'employee', {
      kind: 'MY_DATA',
    }).expect(429);
    expect(again.body).toMatchObject({
      message: 'You can download your data once a day. Try again tomorrow.',
    });
    expect((again.body as { retryAfter: number }).retryAfter).toBeGreaterThan(
      86000,
    );
  });

  it('skips the retention run another server finished while this one waited', async () => {
    const audits = () =>
      db.auditEvent.count({ where: { action: 'retention.run' } });
    const before = await audits();
    const done = jest.fn().mockResolvedValue(true);
    expect(await app.get(RetentionService).run(new Date(), done)).toBe('done');
    expect(done).toHaveBeenCalledTimes(1);
    expect(await audits()).toBe(before);
  });

  it('anonymizes closed tickets after the retention period; Work History and analytics keep counting', async () => {
    const old = new Date(Date.now() - 4 * YEAR_MS);
    const recent = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const expired = await ticket({
      requester: 'employee',
      status: 'CLOSED',
      closedAt: old,
      createdAt: new Date(old.getTime() - 86_400_000),
    });
    const held = await ticket({
      requester: 'employee2',
      status: 'CLOSED',
      closedAt: old,
      createdAt: new Date(old.getTime() - 86_400_000),
    });
    const kept = await ticket({
      requester: 'employee',
      status: 'CLOSED',
      closedAt: recent,
      createdAt: new Date(recent.getTime() - 86_400_000),
    });
    extraTickets.push(expired, held, kept);
    await send('post', '/legal-holds', 'superAdmin', {
      ticketId: held,
      reason: 'Litigation about the VPN outage',
    }).expect(201);
    await send('post', '/legal-holds', 'superAdmin', {
      ticketId: held,
      reason: 'Litigation about the VPN outage',
    }).expect(409);
    await send('post', '/legal-holds', 'admin', {
      ticketId: held,
      reason: 'Litigation about the VPN outage',
    }).expect(403);
    const history = async () =>
      (
        (await get('/my-work-history?pageSize=100', 'agent').expect(200))
          .body as {
          items: { ticketId: number }[];
        }
      ).items.filter((row) => [expired, held, kept].includes(row.ticketId))
        .length;
    const before = await history();
    expect(before).toBe(3);
    await app.get(RetentionService).run();

    const after = await db.ticket.findUniqueOrThrow({
      where: { id: expired },
      include: { requester: true, workCycles: true },
    });
    expect(after.anonymizedAt).not.toBeNull();
    expect(after.title).toBe(`Ticket #${expired}`);
    expect(after.description).toBe('');
    expect(after.requester.email).toBe(FORMER_USER_EMAIL);
    // Staff ids stay: the cycle still credits the agent and the manager.
    expect(after.workCycles[0].endingAgentId).toBe(users.agent.id);
    expect(after.workCycles[0].resolutionSummary).toBeNull();
    expect(await db.ticketMessage.count({ where: { ticketId: expired } })).toBe(
      0,
    );
    expect(
      await db.ticketInternalNote.count({ where: { ticketId: expired } }),
    ).toBe(0);
    expect(await history()).toBe(before);
    // The page shows the team, never the people.
    const page = await get(`/tickets/${expired}`, 'manager').expect(200);
    const body = page.body as {
      ownership: { agent: { displayName: string }; team: { name: string } };
    };
    expect(body.ownership.agent.displayName).toBe(NAME_REMOVED);
    expect(body.ownership.team.name).toContain('privacy-');
    expect(page.body).toHaveProperty('requester.displayName', NAME_REMOVED);
    const list = await get(
      `/tickets?queue=all&search=${expired}`,
      'manager',
    ).expect(200);
    const listed = (
      list.body as { items: { id: number; assignedTeam: { name: string } }[] }
    ).items.find((item) => item.id === expired);
    expect(listed).toMatchObject({
      assignedAgentId: null,
      assignedAgent: null,
    });
    expect(listed!.assignedTeam.name).toContain('privacy-');
    // Held and recent tickets keep everything.
    for (const id of [held, kept])
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id } })).anonymizedAt,
      ).toBeNull();
    expect(
      await db.auditEvent.count({ where: { action: 'retention.run' } }),
    ).toBeGreaterThan(0);
  });

  it('applies a shorter retention period only after 7 days, a longer one at once', async () => {
    const current = (await get('/settings/retention', 'admin').expect(200))
      .body as { periods: { anonymizeAfterDays: number } };
    await send('put', '/settings/retention', 'admin', {
      anonymizeAfterDays: 800,
    }).expect(403);
    await send('put', '/settings/retention', 'superAdmin', {
      attachmentDays: 10,
    }).expect(400);
    try {
      const shorter = await send('put', '/settings/retention', 'superAdmin', {
        anonymizeAfterDays: 800,
      }).expect(200);
      const result = shorter.body as {
        periods: { anonymizeAfterDays: number };
        pending: {
          anonymizeAfterDays?: { value: number; effectiveAt: string };
        };
      };
      expect(result.periods.anonymizeAfterDays).toBe(
        current.periods.anonymizeAfterDays,
      );
      expect(result.pending.anonymizeAfterDays?.value).toBe(800);
      const days =
        (new Date(result.pending.anonymizeAfterDays!.effectiveAt).getTime() -
          Date.now()) /
        86_400_000;
      expect(days).toBeGreaterThan(6.9);
      const preview = await send(
        'post',
        '/settings/retention/preview',
        'superAdmin',
        { anonymizeAfterDays: 800 },
      ).expect(200);
      expect(preview.body).toMatchObject({
        ticketsAnonymized: expect.any(Number) as number,
      });
      const longer = await send('put', '/settings/retention', 'superAdmin', {
        anonymizeAfterDays: 2000,
      }).expect(200);
      expect(
        (longer.body as { periods: { anonymizeAfterDays: number } }).periods
          .anonymizeAfterDays,
      ).toBe(2000);
      expect(
        (longer.body as { pending: Record<string, unknown> }).pending,
      ).toEqual({});
    } finally {
      await db.retentionSettings.update({
        where: { id: 1 },
        data: {
          anonymizeAfterDays: current.periods.anonymizeAfterDays,
          pending: {},
        },
      });
    }
  });

  it('erases a person only after handover, with a fresh code and their name typed in', async () => {
    const mfa = await setUpMfa(
      (path, bearer) =>
        supertest(app.getHttpServer())
          .post(path)
          .set('Origin', 'http://localhost:3000')
          .set('Authorization', `Bearer ${bearer}`),
      token('superAdmin'),
      app.get<FakeMailProvider>(MailProvider),
    );
    const open = await ticket({ requester: 'employee' });
    const name = users.employee.displayName;
    await db.auditEvent.create({
      data: {
        action: 'account.updated',
        entityType: 'User',
        entityId: String(users.employee.id),
        entityLabel: name,
        actorId: users.employee.id,
        actorName: name,
        ipAddress: '203.0.113.9',
        details: { email: users.employee.email, note: 'kept' },
      },
    });
    const check = await get(
      `/users/${users.employee.id}/erasure-check`,
      'superAdmin',
    ).expect(200);
    expect(check.body).toMatchObject({
      blocked: true,
      work: { requestedTickets: [open] },
    });
    const body = {
      reason: 'Formal erasure request received by email',
      confirmName: name,
      code: await nextCode(db, users.superAdmin.id, mfa.secret),
    };
    await send(
      'post',
      `/users/${users.employee.id}/erase`,
      'superAdmin',
      body,
    ).expect(409);
    await db.ticket.update({
      where: { id: open },
      data: { status: 'CANCELLED' },
    });
    await send('post', `/users/${users.employee.id}/erase`, 'superAdmin', {
      ...body,
      confirmName: 'someone else',
    }).expect(400);
    await send(
      'post',
      `/users/${users.employee.id}/erase`,
      'admin',
      body,
    ).expect(403);
    const notice = await db.notification.create({
      data: {
        recipientUserId: users.superAdmin.id,
        type: 'REQUEST_WATCHER_ADDED',
        subjectUserId: users.employee.id,
      },
    });
    await send('post', `/users/${users.employee.id}/erase`, 'superAdmin', {
      ...body,
      code: await nextCode(db, users.superAdmin.id, mfa.secret),
    }).expect(200);

    const erased = await db.user.findUniqueOrThrow({
      where: { id: users.employee.id },
    });
    expect(erased.displayName).toBe(`Former user #${erased.id}`);
    expect(
      await db.notification.findUniqueOrThrow({ where: { id: notice.id } }),
    ).toMatchObject({ subjectUserId: null });
    expect(erased.email).toBe(`erased-${erased.id}@erased.invalid`);
    expect(erased.status).toBe('INACTIVE');
    expect(erased.erasedAt).not.toBeNull();
    expect(await db.userSession.count({ where: { userId: erased.id } })).toBe(
      0,
    );
    const anonymized = await db.ticket.findUniqueOrThrow({
      where: { id: open },
    });
    expect(anonymized.anonymizedAt).not.toBeNull();
    extraTickets.push(open);
    const row = await db.auditEvent.findFirstOrThrow({
      where: { action: 'account.updated', entityId: String(erased.id) },
    });
    expect(row.actorName).toBe(`Former user #${erased.id}`);
    expect(row.entityLabel).toBe(`Former user #${erased.id}`);
    expect(row.ipAddress).toBeNull();
    expect(row.details).toEqual({
      email: `Former user #${erased.id}`,
      note: 'kept',
    });
    expect(
      await db.auditEvent.count({
        where: { action: 'user.erased', entityId: String(erased.id) },
      }),
    ).toBe(1);
    // An erased account stays inactive.
    await send('patch', `/users/${erased.id}/status`, 'admin', {
      status: 'ACTIVE',
    }).expect((response) => expect([403, 404, 409]).toContain(response.status));
  });

  it("exports a person's assistant conversations with their own data and nobody else's", async () => {
    const mine = await conversation('employee');
    const theirs = await conversation('employee2');
    const hidden = await conversation('employee', {
      lastMessageAt: new Date(Date.now() + 1000),
    });
    await db.assistantConversation.update({
      where: { id: mine.id },
      data: { summary: 'Asked about a slow laptop.' },
    });
    await db.assistantConversation.update({
      where: { id: hidden.id },
      data: { deletedAt: new Date() },
    });
    const first = await send('post', '/exports', 'employee', {
      kind: 'MY_DATA',
    }).expect(201);
    await app.get(DataExportService).tick();
    const zip = await supertest(app.getHttpServer())
      .get(`/exports/${(first.body as { id: number }).id}/file`)
      .set('Authorization', `Bearer ${token('employee')}`)
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const bytes = zip.body as Buffer;
    expect(zipNames(bytes)).toContain('assistant-conversations.jsonl');
    expect(zipEntry(bytes, 'README.txt')).toContain(
      'assistant-conversations.jsonl: your conversations with the assistant',
    );
    const lines = zipEntry(bytes, 'assistant-conversations.jsonl')
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as {
            id: string;
            title: string;
            deletedAt: string | null;
            messages: {
              role: string;
              content: string;
              toolName: string;
              toolArgs: unknown;
            }[];
            drafts: { status: string; payload: { title: string } }[];
          },
      );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ id: hidden.id });
    expect(lines[1].deletedAt).not.toBeNull();
    expect(lines[0].deletedAt).toBeNull();
    expect(lines[0]).toMatchObject({
      id: mine.id,
      title: mine.marker,
      summary: 'Asked about a slow laptop.',
      messages: [
        { role: 'USER', content: `${mine.marker} my laptop is slow` },
        {
          role: 'TOOL',
          toolName: 'search_help',
          toolArgs: { query: `${mine.marker} laptop slow` },
        },
      ],
      drafts: [
        { status: 'PROPOSED', payload: { title: `${mine.marker} draft` } },
      ],
    });
    expect(zipEntry(bytes, 'assistant-conversations.jsonl')).not.toContain(
      theirs.marker,
    );
  });

  it("erases a person's assistant conversations, messages and drafts and leaves others'", async () => {
    const mfa = await setUpMfa(
      (path, bearer) =>
        supertest(app.getHttpServer())
          .post(path)
          .set('Origin', 'http://localhost:3000')
          .set('Authorization', `Bearer ${bearer}`),
      token('superAdmin'),
      app.get<FakeMailProvider>(MailProvider),
    );
    const mine = [
      (await conversation('employee')).id,
      (await conversation('employee')).id,
    ];
    const theirs = [(await conversation('employee2')).id];
    expect(await chatRows(mine)).toEqual({
      conversations: 2,
      messages: 4,
      drafts: 2,
    });
    await send('post', `/users/${users.employee.id}/erase`, 'superAdmin', {
      reason: 'Formal erasure request received by email',
      confirmName: users.employee.displayName,
      code: await nextCode(db, users.superAdmin.id, mfa.secret),
    }).expect(200);
    expect(await chatRows(mine)).toEqual({
      conversations: 0,
      messages: 0,
      drafts: 0,
    });
    expect(
      await db.assistantTicketDraft.count({
        where: { userId: users.employee.id },
      }),
    ).toBe(0);
    expect(await chatRows(theirs)).toEqual({
      conversations: 1,
      messages: 2,
      drafts: 1,
    });
  });

  it('deletes assistant conversations after their period, except for a person on legal hold', async () => {
    const day = 86_400_000;
    const old = new Date(Date.now() - 91 * day);
    const expired = await conversation('employee', { lastMessageAt: old });
    const recent = await conversation('employee', {
      lastMessageAt: new Date(Date.now() - 10 * day),
    });
    const held = await conversation('employee2', { lastMessageAt: old });
    const closedAt = new Date(Date.now() - 4 * YEAR_MS);
    const anonymized = await ticket({
      requester: 'employee',
      status: 'CLOSED',
      closedAt,
      createdAt: new Date(closedAt.getTime() - day),
    });
    extraTickets.push(anonymized);
    const created = await conversation('employee', { ticketId: anonymized });
    await send('post', '/legal-holds', 'superAdmin', {
      userId: users.employee2.id,
      reason: 'Litigation about the VPN outage',
    }).expect(201);
    const current = await db.retentionSettings.findUnique({
      where: { id: 1 },
    });
    if (current && current.assistantConversationDays !== 90)
      await db.retentionSettings.update({
        where: { id: 1 },
        data: { assistantConversationDays: 90 },
      });
    try {
      const counts = (await app.get(RetentionService).run()) as {
        assistantConversationsDeleted: number;
      };
      expect(counts.assistantConversationsDeleted).toBeGreaterThanOrEqual(1);
    } finally {
      if (current && current.assistantConversationDays !== 90)
        await db.retentionSettings.update({
          where: { id: 1 },
          data: {
            assistantConversationDays: current.assistantConversationDays,
          },
        });
    }
    expect(await chatRows([expired.id])).toEqual({
      conversations: 0,
      messages: 0,
      drafts: 0,
    });
    expect(await chatRows([recent.id, held.id])).toEqual({
      conversations: 2,
      messages: 4,
      drafts: 2,
    });
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: anonymized } }))
        .anonymizedAt,
    ).not.toBeNull();
    expect(await chatRows([created.id])).toEqual({
      conversations: 1,
      messages: 2,
      drafts: 0,
    });
    const run = await db.auditEvent.findFirstOrThrow({
      where: { action: 'retention.run' },
      orderBy: { id: 'desc' },
    });
    expect(run.details).toMatchObject({
      assistantConversationsDeleted: expect.any(Number) as number,
    });
  });

  it('counts each assistant message by its own age, purges hidden conversations unless held, and scrubs anonymized ticket titles', async () => {
    const day = 86_400_000;
    const old = new Date(Date.now() - 91 * day);
    const mixed = await conversation('employee', { lastMessageAt: old });
    const fresh = await db.assistantMessage.create({
      data: {
        conversationId: mixed.id,
        role: 'USER',
        content: `${mixed.marker} still slow today`,
        createdAt: new Date(Date.now() - 5 * day),
      },
    });
    const hidden = await conversation('employee');
    const heldHidden = await conversation('employee2');
    await db.assistantConversation.updateMany({
      where: { id: { in: [hidden.id, heldHidden.id] } },
      data: { deletedAt: new Date() },
    });
    const closedAt = new Date(Date.now() - 4 * YEAR_MS);
    const anonymized = await ticket({
      requester: 'employee',
      status: 'CLOSED',
      closedAt,
      createdAt: new Date(closedAt.getTime() - day),
    });
    extraTickets.push(anonymized);
    const kept = await ticket({ requester: 'employee' });
    const secret = await db.ticket.findUniqueOrThrow({
      where: { id: anonymized },
      select: { title: true },
    });
    const snapshots = await conversation('employee');
    const colleague = await conversation('agent');
    const heldColleague = await conversation('employee2');
    await db.assistantConversation.updateMany({
      where: {
        id: {
          in: [mixed.id, snapshots.id, colleague.id, heldColleague.id],
        },
      },
      data: { summary: `Asked about ${secret.title}` },
    });
    for (const { id, who } of [
      { id: colleague.id, who: 'agent' },
      { id: heldColleague.id, who: 'employee2' },
    ]) {
      const replyDraft = await db.assistantTicketDraft.create({
        data: {
          conversationId: id,
          userId: users[who].id,
          kind: 'REPLY',
          payload: { ticketId: anonymized, title: secret.title, text: 'Hi' },
          ticketId: anonymized,
        },
      });
      await db.assistantMessage.createMany({
        data: [
          {
            conversationId: id,
            role: 'TOOL',
            content: '',
            toolName: 'prepare_reply',
            toolArgs: { ticketId: anonymized, text: secret.title },
            toolResult: { kind: 'draft', draftId: replyDraft.id },
          },
          {
            conversationId: id,
            role: 'TOOL',
            content: '',
            toolName: 'find_my_requests',
            toolArgs: { words: secret.title },
            toolResult: {
              kind: 'tickets',
              tickets: [{ id: anonymized, title: secret.title, status: 'NEW' }],
            },
          },
        ],
      });
    }
    const linkedDraft = await db.assistantTicketDraft.create({
      data: {
        conversationId: snapshots.id,
        userId: users.employee.id,
        status: 'CREATED',
        payload: { title: secret.title },
        ticketId: anonymized,
        decidedAt: new Date(),
      },
    });
    await db.assistantMessage.createMany({
      data: [
        {
          conversationId: snapshots.id,
          role: 'TOOL',
          content: '',
          toolName: 'create_ticket',
          toolArgs: { title: secret.title, description: 'Linked draft' },
          toolResult: { kind: 'draft', draftId: linkedDraft.id },
        },
        {
          conversationId: snapshots.id,
          role: 'TOOL',
          content: '',
          toolName: 'get_my_ticket',
          toolArgs: { id: anonymized },
          toolResult: {
            kind: 'ticket',
            ticket: { id: anonymized, title: secret.title, status: 'CLOSED' },
          },
        },
        {
          conversationId: snapshots.id,
          role: 'TOOL',
          content: '',
          toolName: 'get_my_ticket',
          toolArgs: { id: kept },
          toolResult: {
            kind: 'ticket',
            ticket: { id: kept, title: 'Kept title', status: 'NEW' },
          },
        },
        {
          conversationId: snapshots.id,
          role: 'TOOL',
          content: '',
          toolName: 'list_my_tickets',
          toolResult: {
            kind: 'tickets',
            tickets: [
              { id: anonymized, title: secret.title, status: 'CLOSED' },
              { id: kept, title: 'Kept title', status: 'NEW' },
            ],
          },
        },
        {
          conversationId: snapshots.id,
          role: 'TOOL',
          content: '',
          toolName: 'create_ticket',
          toolResult: {
            kind: 'created',
            ticket: { id: anonymized, title: secret.title },
          },
        },
      ],
    });
    await send('post', '/legal-holds', 'superAdmin', {
      userId: users.employee2.id,
      reason: 'Litigation about the VPN outage',
    }).expect(201);
    const current = await db.retentionSettings.findUnique({
      where: { id: 1 },
    });
    const setDays = (days: number) =>
      db.retentionSettings.update({
        where: { id: 1 },
        data: { assistantConversationDays: days },
      });
    if (current && current.assistantConversationDays !== 90) await setDays(90);
    try {
      const counts = (await app.get(RetentionService).run()) as {
        assistantMessagesDeleted: number;
      };
      expect(counts.assistantMessagesDeleted).toBeGreaterThanOrEqual(2);
      const left = await db.assistantMessage.findMany({
        where: { conversationId: mixed.id },
        select: { id: true },
      });
      expect(left).toEqual([{ id: fresh.id }]);
      expect(await chatRows([mixed.id])).toMatchObject({
        conversations: 1,
        drafts: 0,
      });
      expect(await chatRows([hidden.id])).toEqual({
        conversations: 0,
        messages: 0,
        drafts: 0,
      });
      expect((await chatRows([heldHidden.id])).conversations).toBe(1);
      const results = (
        await db.assistantMessage.findMany({
          where: { conversationId: snapshots.id, role: 'TOOL' },
          select: { toolResult: true },
        })
      ).map((row) => JSON.stringify(row.toolResult));
      expect(results.join()).not.toContain(secret.title);
      const args = await db.assistantMessage.findMany({
        where: {
          conversationId: snapshots.id,
          toolName: { not: 'search_help' },
        },
        select: { toolName: true, toolArgs: true },
        orderBy: { createdAt: 'asc' },
      });
      expect(JSON.stringify(args)).not.toContain(secret.title);
      expect(args).toEqual(
        expect.arrayContaining([
          { toolName: 'get_my_ticket', toolArgs: { id: kept } },
        ]),
      );
      expect(
        args.filter(
          (row) =>
            row.toolArgs !== null &&
            (row.toolName === 'create_ticket' ||
              JSON.stringify(row.toolArgs) === `{"id":${anonymized}}`),
        ),
      ).toEqual([]);
      expect(
        await db.assistantTicketDraft.count({ where: { id: linkedDraft.id } }),
      ).toBe(0);
      expect(results.join()).toContain('Kept title');
      const everythingIn = async (id: string) =>
        JSON.stringify(
          await db.assistantConversation.findUniqueOrThrow({
            where: { id },
            select: { summary: true, messages: true, drafts: true },
          }),
        );
      for (const id of [mixed.id, snapshots.id, colleague.id])
        expect(await everythingIn(id)).not.toContain(secret.title);
      expect(
        await db.assistantTicketDraft.count({
          where: { conversationId: colleague.id, kind: 'REPLY' },
        }),
      ).toBe(0);
      const held = await everythingIn(heldColleague.id);
      expect(held.split(secret.title).length - 1).toBe(5);
      expect(results).toEqual(
        expect.arrayContaining([
          expect.stringContaining(`{"id":${anonymized},"title":null`),
        ]),
      );
      await db.legalHold.updateMany({
        where: { userId: users.employee2.id, releasedAt: null },
        data: {
          releasedAt: new Date(),
          releasedById: users.superAdmin.id,
          releaseReason: 'Case closed',
        },
      });
      await app.get(RetentionService).run();
      expect((await chatRows([heldHidden.id])).conversations).toBe(0);
    } finally {
      if (current && current.assistantConversationDays !== 90)
        await setDays(current.assistantConversationDays);
    }
  });

  it('keeps old assistant messages and drafts tied to a ticket under legal hold', async () => {
    const day = 86_400_000;
    const old = new Date(Date.now() - 91 * day);
    const heldTicket = await ticket({ requester: 'employee' });
    const listedTicket = await ticket({ requester: 'employee' });
    const freeTicket = await ticket({ requester: 'employee' });
    extraTickets.push(heldTicket, listedTicket, freeTicket);
    const shown = await conversation('employee', { lastMessageAt: old });
    const listed = await conversation('employee', { lastMessageAt: old });
    const drafted = await conversation('employee', {
      lastMessageAt: old,
      ticketId: listedTicket,
    });
    const free = await conversation('employee', {
      lastMessageAt: old,
      ticketId: freeTicket,
    });
    const tool = (conversationId: string, toolResult: object) => ({
      conversationId,
      role: 'TOOL' as const,
      content: '',
      toolName: 'read_ticket',
      toolResult,
      createdAt: old,
    });
    await db.assistantMessage.createMany({
      data: [
        tool(shown.id, {
          kind: 'ticket',
          ticket: { id: heldTicket, title: 'x', status: 'OPEN' },
        }),
        tool(listed.id, {
          kind: 'tickets',
          tickets: [
            { id: freeTicket, title: 'y', status: 'OPEN' },
            { id: listedTicket, title: 'x', status: 'OPEN' },
          ],
        }),
        tool(free.id, {
          kind: 'created',
          ticket: { id: freeTicket, title: 'y' },
        }),
      ],
    });
    const holds = [
      (
        await send('post', '/legal-holds', 'superAdmin', {
          ticketId: heldTicket,
          reason: 'Dispute about this request',
        }).expect(201)
      ).body as { id: number },
      (
        await send('post', '/legal-holds', 'superAdmin', {
          ticketId: listedTicket,
          reason: 'Dispute about this request',
        }).expect(201)
      ).body as { id: number },
    ];
    const current = await db.retentionSettings.findUnique({
      where: { id: 1 },
    });
    if (current && current.assistantConversationDays !== 90)
      await db.retentionSettings.update({
        where: { id: 1 },
        data: { assistantConversationDays: 90 },
      });
    try {
      await app.get(RetentionService).run();
      const kinds = async (id: string) =>
        (
          await db.assistantMessage.findMany({
            where: { conversationId: id },
            select: { toolResult: true },
          })
        ).map((m) => (m.toolResult as { kind?: string } | null)?.kind);
      expect(await kinds(shown.id)).toEqual(['ticket']);
      expect(await kinds(listed.id)).toEqual(['tickets']);
      expect(await chatRows([drafted.id])).toEqual({
        conversations: 1,
        messages: 0,
        drafts: 1,
      });
      expect(await chatRows([free.id])).toEqual({
        conversations: 0,
        messages: 0,
        drafts: 0,
      });
    } finally {
      await db.legalHold.updateMany({
        where: { id: { in: holds.map((h) => h.id) } },
        data: {
          releasedAt: new Date(),
          releasedById: users.superAdmin.id,
          releaseReason: 'Case closed',
        },
      });
      if (current && current.assistantConversationDays !== 90)
        await db.retentionSettings.update({
          where: { id: 1 },
          data: {
            assistantConversationDays: current.assistantConversationDays,
          },
        });
    }
  });

  it('refuses keeping assistant messages longer than 365 days', async () => {
    await send('put', '/settings/retention', 'superAdmin', {
      assistantConversationDays: 366,
    }).expect(400);
  });

  it('lets the super admin set how long assistant conversations are kept, 7 days at least', async () => {
    const current = (await get('/settings/retention', 'admin').expect(200))
      .body as {
      periods: { assistantConversationDays: number };
      minimums: { assistantConversationDays: number };
    };
    expect(current.minimums.assistantConversationDays).toBe(7);
    await send('put', '/settings/retention', 'superAdmin', {
      assistantConversationDays: 6,
    }).expect(400);
    await send('put', '/settings/retention', 'superAdmin', {
      assistantConversationDays: null,
    }).expect(400);
    try {
      const longer = await send('put', '/settings/retention', 'superAdmin', {
        assistantConversationDays:
          current.periods.assistantConversationDays + 30,
      }).expect(200);
      expect(
        (longer.body as { periods: { assistantConversationDays: number } })
          .periods.assistantConversationDays,
      ).toBe(current.periods.assistantConversationDays + 30);
      const shorter = await send('put', '/settings/retention', 'superAdmin', {
        assistantConversationDays: 7,
      }).expect(200);
      const result = shorter.body as {
        periods: { assistantConversationDays: number };
        pending: { assistantConversationDays?: { value: number } };
      };
      expect(result.periods.assistantConversationDays).toBe(
        current.periods.assistantConversationDays + 30,
      );
      expect(result.pending.assistantConversationDays?.value).toBe(7);
      const preview = await send(
        'post',
        '/settings/retention/preview',
        'superAdmin',
        { assistantConversationDays: 7 },
      ).expect(200);
      expect(preview.body).toMatchObject({
        assistantConversationsDeleted: expect.any(Number) as number,
      });
    } finally {
      await db.retentionSettings.update({
        where: { id: 1 },
        data: {
          assistantConversationDays: current.periods.assistantConversationDays,
          pending: {},
        },
      });
    }
  });

  it('keeps the audit log append-only outside the maintenance exception', async () => {
    const row = await db.auditEvent.create({
      data: { action: 'test.row', entityType: 'User', actorName: 'Someone' },
    });
    await expect(
      db.auditEvent.update({
        where: { id: row.id },
        data: { actorName: 'Changed' },
      }),
    ).rejects.toThrow();
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL esd.audit_maintenance = 'erasure'`;
        await tx.auditEvent.update({
          where: { id: row.id },
          data: { action: 'test.changed' },
        });
      }),
    ).rejects.toThrow();
    // A recent row cannot be deleted even by retention.
    await expect(
      db.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL esd.audit_maintenance = 'retention'`;
        await tx.auditEvent.delete({ where: { id: row.id } });
      }),
    ).rejects.toThrow();
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL esd.audit_maintenance = 'erasure'`;
      await tx.auditEvent.update({
        where: { id: row.id },
        data: { actorName: 'Former user' },
      });
    });
  });

  it('serves the privacy notice without signing in', async () => {
    const notice = await http().get('/privacy').expect(200);
    expect(notice.body).toMatchObject({
      contact: expect.any(Object) as object,
      retention: {
        anonymizeAfterDays: expect.any(Number) as number,
        auditIpDays: 90,
      },
      backups: { dailyDays: 7, weeklyDays: 28 },
    });
  });
});

/** Entry names from a ZIP's central directory. */
function zipNames(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const length = zip.readUInt16LE(offset + 28);
    const extra = zip.readUInt16LE(offset + 30);
    const comment = zip.readUInt16LE(offset + 32);
    names.push(
      zip.subarray(offset + 46, offset + 46 + length).toString('utf8'),
    );
    offset += 46 + length + extra + comment;
  }
  return names;
}

/** One entry's text, inflated. */
function zipEntry(zip: Buffer, name: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { inflateRawSync } = require('node:zlib') as typeof import('node:zlib');
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const method = zip.readUInt16LE(offset + 8);
    const size = zip.readUInt32LE(offset + 18);
    const length = zip.readUInt16LE(offset + 26);
    const extra = zip.readUInt16LE(offset + 28);
    const entry = zip
      .subarray(offset + 30, offset + 30 + length)
      .toString('utf8');
    const start = offset + 30 + length + extra;
    const data = zip.subarray(start, start + size);
    if (entry === name)
      return (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    offset = start + size;
  }
  throw new Error(`${name} not in the ZIP`);
}
