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
        assignedManagerId: users.manager.id,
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
                  endingManagerId: users.manager.id,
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
    await send('post', `/users/${users.employee.id}/erase`, 'superAdmin', {
      ...body,
      code: await nextCode(db, users.superAdmin.id, mfa.secret),
    }).expect(200);

    const erased = await db.user.findUniqueOrThrow({
      where: { id: users.employee.id },
    });
    expect(erased.displayName).toBe(`Former user #${erased.id}`);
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
