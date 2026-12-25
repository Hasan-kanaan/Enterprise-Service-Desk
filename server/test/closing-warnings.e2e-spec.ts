import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import {
  NotificationType,
  SystemSettings,
  User,
  UserRole,
} from '../generated/prisma/client';
import { AppModule } from '../src/app.module';
import { jwtConstants } from '../src/auth/auth.constants';
import { MailProvider } from '../src/auth/mail.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { runtimeSettings } from '../src/settings/runtime-settings';
import { SystemSettingsService } from '../src/settings/system-settings.service';
import { AutoCloseService } from '../src/tickets/auto-close.service';
import { TicketRemindersService } from '../src/tickets/ticket-reminders.service';
import { NotificationEmailService } from '../src/notifications/notification-email.service';
import { FakeMailProvider } from './fake-mail.provider';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';

const HOUR = 3_600_000;
const MINUTE = 60_000;

describe('Warnings before tickets close by themselves (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let mail: FakeMailProvider;
  let ticketId: number, teamId: number, categoryId: number;
  let users: Record<string, User>;
  let original: SystemSettings | null;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const as = (who: string) =>
    `Bearer ${jwt.sign({
      sub: users[who].id,
      sid: sessions[who],
      sessionVersion: users[who].sessionVersion,
    })}`;
  const server = () => request(app.getHttpServer());

  beforeAll(async () => {
    mail = new FakeMailProvider();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(mail)
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    original = await db.systemSettings.findUnique({ where: { id: 1 } });
  });
  afterAll(async () => {
    if (original) await db.systemSettings.create({ data: original });
    await app?.close();
  });
  beforeEach(async () => {
    await db.systemSettings.deleteMany({ where: { id: 1 } });
    await app.get(SystemSettingsService).get();
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      manager: 'MANAGER',
      agent: 'AGENT',
      admin: 'ADMIN',
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `${name}-${prefix}`.slice(0, 50),
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
    teamId = (
      await db.team.create({ data: { name: `t-${prefix}`, scope: 'GLOBAL' } })
    ).id;
    await db.teamMember.create({ data: { teamId, userId: users.agent.id } });
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
    ticketId = (
      await db.ticket.create({
        data: {
          title: 'Printer offline',
          description: 'Nothing prints',
          requesterId: users.employee.id,
          categoryId,
          status: 'IN_PROGRESS',
          assignedTeamId: teamId,
          assignedAgentId: users.agent.id,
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
  });
  afterEach(async () => {
    const ids = Object.values(users).map((user) => user.id);
    await db.systemSettings.deleteMany({ where: { id: 1 } });
    await app.get(SystemSettingsService).get();
    await db.notification.deleteMany({
      where: { recipientUserId: { in: ids } },
    });
    await db.ticketMessage.deleteMany({ where: { ticketId } });
    await db.ticket.delete({ where: { id: ticketId } });
    await db.team.delete({ where: { id: teamId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.ticketCategory.delete({ where: { id: categoryId } });
  });

  const setStatus = async (
    status: 'RESOLVED' | 'WAITING_FOR_EMPLOYEE',
    who = 'agent',
  ) => {
    await server()
      .patch(`/tickets/${ticketId}/status`)
      .set('Authorization', as(who))
      .send({
        status,
        ...(status === 'RESOLVED'
          ? { resolutionSummary: 'Fixed it' }
          : { message: 'What do you see?' }),
      })
      .expect(200);
  };
  const message = async (who: string) => {
    const { workCycles } = await db.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      include: { workCycles: { orderBy: { sequenceNumber: 'desc' }, take: 1 } },
    });
    return server()
      .post(`/tickets/${ticketId}/messages`)
      .set('Authorization', as(who))
      .send({
        content: 'Here is more',
        expectedCycleId: workCycles[0].id,
        clientRequestId: randomUUID(),
      });
  };
  const reopen = () =>
    server()
      .post(`/tickets/${ticketId}/reopen`)
      .set('Authorization', as('employee'))
      .send({ reason: 'Still broken' })
      .expect(201);
  const settings = (body: object) =>
    server().put('/settings').set('Authorization', as('admin')).send(body);
  const read = () => db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
  const at = (time: number) => new Date(time);
  const warn = (time: number) =>
    app.get(TicketRemindersService).runSweep(at(time));
  const close = async (time: number) => {
    await app.get(AutoCloseService).runSweep(at(time));
    await app.get(AutoCloseService).runWaitingSweep(at(time));
    return (await read()).status;
  };
  const notices = (type: NotificationType) =>
    db.notification.findMany({ where: { ticketId, type } });
  const shownDate = async (field: 'autoCloseAt' | 'waitingCloseAt') => {
    const { body } = await server()
      .get(`/tickets/${ticketId}`)
      .set('Authorization', as('employee'))
      .expect(200);
    return new Date(
      (body as unknown as Record<string, string>)[field],
    ).getTime();
  };

  const kinds = [
    {
      name: 'resolved',
      status: 'RESOLVED' as const,
      since: 'resolvedAt' as const,
      after: () => runtimeSettings().autoCloseAfterHours * HOUR,
      warning: 'AUTO_CLOSE_WARNING' as const,
      closed: 'CLOSED_AUTOMATICALLY' as const,
      field: 'autoCloseAt' as const,
      setting: 'autoCloseAfterHours',
    },
    {
      name: 'waiting',
      status: 'WAITING_FOR_EMPLOYEE' as const,
      since: 'waitingSince' as const,
      after: () => runtimeSettings().waitingAutoCloseAfterHours * HOUR,
      warning: 'WAITING_CLOSE_WARNING' as const,
      closed: 'CLOSED_NO_RESPONSE' as const,
      field: 'waitingCloseAt' as const,
      setting: 'waitingAutoCloseAfterHours',
    },
  ];
  const lead = () => runtimeSettings().autoCloseWarningHours * HOUR;

  describe.each(kinds)('$name tickets', (kind) => {
    const start = async () => {
      await setStatus(kind.status);
      return (await read())[kind.since]!.getTime();
    };

    it('warns on time and closes on the date first shown', async () => {
      const since = await start();
      const due = since + kind.after();
      expect(await shownDate(kind.field)).toBe(due);
      await warn(due - lead() - MINUTE);
      expect(await notices(kind.warning)).toHaveLength(0);
      await warn(due - lead());
      await warn(due - lead() + MINUTE);
      expect(await notices(kind.warning)).toEqual([
        expect.objectContaining({ recipientUserId: users.employee.id }),
      ]);
      expect(await shownDate(kind.field)).toBe(due);
      expect(await close(due - 1)).toBe(kind.status);
      expect(await close(due)).toBe('CLOSED');
      expect(await notices(kind.closed)).toEqual([
        expect.objectContaining({
          recipientUserId: users.employee.id,
          actorUserId: null,
        }),
      ]);
    });

    it('never closes without a warning, and a late one still gives the full time', async () => {
      const late = (await start()) + kind.after() + 5 * HOUR;
      expect(await close(late)).toBe(kind.status);
      await warn(late);
      expect(await notices(kind.warning)).toHaveLength(1);
      expect(await shownDate(kind.field)).toBe(late + lead());
      expect(await close(late + lead() - 1)).toBe(kind.status);
      expect(await close(late + lead())).toBe('CLOSED');
    });

    it('sends one warning and one closing notice from two servers at once', async () => {
      const late = (await start()) + kind.after();
      await Promise.all([warn(late), warn(late)]);
      expect(await notices(kind.warning)).toHaveLength(1);
      await Promise.all([close(late + lead()), close(late + lead())]);
      expect(await close(late + lead())).toBe('CLOSED');
      expect(await notices(kind.closed)).toHaveLength(1);
    });

    it('closes for a deactivated requester without a notice', async () => {
      const due = (await start()) + kind.after();
      await db.user.update({
        where: { id: users.employee.id },
        data: { status: 'INACTIVE' },
      });
      await warn(due);
      expect(await notices(kind.warning)).toHaveLength(0);
      expect(await close(due)).toBe(kind.status);
      expect(await close(due + lead())).toBe('CLOSED');
    });

    it('lets the requester reopen the closed ticket with a reason', async () => {
      const due = (await start()) + kind.after();
      await warn(due);
      expect(await close(due + lead())).toBe('CLOSED');
      expect((await message('employee')).status).toBe(409);
      await reopen();
      expect((await read()).status).toBe('IN_PROGRESS');
      const cycle = await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId },
        orderBy: { sequenceNumber: 'desc' },
      });
      expect(cycle).toMatchObject({
        sequenceNumber: 2,
        startReason: 'Still broken',
      });
    });

    it('never closes sooner than the date already given when settings change', async () => {
      const since = await start();
      const given = await shownDate(kind.field);
      expect(given).toBe(since + kind.after());
      await settings({
        autoCloseWarningHours: 1,
        [kind.setting]: 2,
      }).expect(200);
      expect(await shownDate(kind.field)).toBe(given);
      await warn(given - HOUR - MINUTE);
      expect(await notices(kind.warning)).toHaveLength(0);
      await warn(given - HOUR);
      expect(await notices(kind.warning)).toHaveLength(1);
      expect(await close(given - 1)).toBe(kind.status);
      expect(await close(given)).toBe('CLOSED');
    });

    it('keeps a longer date that was shown before the time is shortened again', async () => {
      const since = await start();
      await settings({ [kind.setting]: 400 }).expect(200);
      const given = await shownDate(kind.field);
      expect(given).toBe(since + 400 * HOUR);
      await settings({ [kind.setting]: 100 }).expect(200);
      expect(await shownDate(kind.field)).toBe(given);
      await warn(given - lead());
      expect(await close(given - 1)).toBe(kind.status);
      expect(await close(given)).toBe('CLOSED');
    });

    it('keeps the date of a warning already sent when the warning time is shortened', async () => {
      const late = Date.now() + 2000 * HOUR;
      await start();
      await warn(late);
      const given = await shownDate(kind.field);
      expect(given).toBe(late + 24 * HOUR);
      await settings({ autoCloseWarningHours: 1 }).expect(200);
      expect(await shownDate(kind.field)).toBe(given);
      expect(await close(given - 1)).toBe(kind.status);
      expect(await close(given)).toBe('CLOSED');
    });

    it('does not count a warning as activity', async () => {
      const since = await start();
      const before = await read();
      await warn(since + kind.after());
      const after = await read();
      expect(after.closingWarnedAt).not.toBeNull();
      expect(after.updatedAt).toEqual(before.updatedAt);
      expect(after.lastActivityAt).toEqual(before.lastActivityAt);
      expect(after.requesterActivityAt).toEqual(before.requesterActivityAt);
    });
  });

  it('starts over when a warned ticket is reopened and resolved again', async () => {
    await setStatus('RESOLVED');
    const first = (await read()).resolvedAt!.getTime() + 72 * HOUR;
    await warn(first - lead());
    expect((await read()).closingWarnedAt).not.toBeNull();
    await reopen();
    expect(await read()).toMatchObject({
      closingWarnedAt: null,
      closingNotBefore: null,
    });
    await setStatus('RESOLVED');
    const second = (await read()).resolvedAt!.getTime() + 72 * HOUR;
    expect(await close(second + HOUR)).toBe('RESOLVED');
    await warn(second + HOUR);
    expect(await notices('AUTO_CLOSE_WARNING')).toHaveLength(2);
    expect(await close(second + HOUR + lead() - 1)).toBe('RESOLVED');
    expect(await close(second + HOUR + lead())).toBe('CLOSED');
  });

  it('starts over when a warned requester replies and support waits again', async () => {
    await setStatus('WAITING_FOR_EMPLOYEE');
    const first = (await read()).waitingSince!.getTime() + 168 * HOUR;
    await warn(first - lead());
    expect((await read()).closingWarnedAt).not.toBeNull();
    expect((await message('employee')).status).toBe(201);
    expect(await read()).toMatchObject({
      status: 'IN_PROGRESS',
      closingWarnedAt: null,
      closingNotBefore: null,
    });
    await setStatus('WAITING_FOR_EMPLOYEE');
    const second = (await read()).waitingSince!.getTime() + 168 * HOUR;
    expect(await close(second + HOUR)).toBe('WAITING_FOR_EMPLOYEE');
    await warn(second + HOUR);
    expect(await notices('WAITING_CLOSE_WARNING')).toHaveLength(2);
    expect(await close(second + HOUR + lead() - 1)).toBe(
      'WAITING_FOR_EMPLOYEE',
    );
    expect(await close(second + HOUR + lead())).toBe('CLOSED');
  });

  it('warns again after support writes to a warned requester', async () => {
    await setStatus('WAITING_FOR_EMPLOYEE');
    const due = (await read()).waitingSince!.getTime() + 168 * HOUR;
    await warn(due - lead());
    expect((await message('agent')).status).toBe(201);
    expect(await read()).toMatchObject({
      status: 'WAITING_FOR_EMPLOYEE',
      closingWarnedAt: null,
    });
    expect(await close(due)).toBe('WAITING_FOR_EMPLOYEE');
    await warn(due);
    expect(await notices('WAITING_CLOSE_WARNING')).toHaveLength(2);
    expect(await close(due + lead())).toBe('CLOSED');
  });

  it('neither warns nor closes waiting tickets when no-reply closing is off', async () => {
    await settings({ waitingAutoCloseAfterHours: 0 }).expect(200);
    await setStatus('WAITING_FOR_EMPLOYEE');
    const later = Date.now() + 5000 * HOUR;
    await warn(later);
    expect(await notices('WAITING_CLOSE_WARNING')).toHaveLength(0);
    expect(await close(later)).toBe('WAITING_FOR_EMPLOYEE');
  });

  it('emails the warning with the real time left and the closing notice', async () => {
    await setStatus('RESOLVED');
    const late = (await read()).resolvedAt!.getTime() + 100 * HOUR;
    await warn(late);
    const send = jest.spyOn(mail, 'sendNotification');
    const subjects = () =>
      send.mock.calls
        .filter(([to]) => to === users.employee.email)
        .map(([, subject]) => subject);
    try {
      const outbox = () => app.get(NotificationEmailService);
      while ((await outbox().runBatch(at(late))).sent);
      expect(subjects()).toContain(
        `Ticket #${ticketId} will close automatically in about 24 hours. Reopen it if the issue isn't fixed`,
      );
      await close(late + 24 * HOUR);
      while ((await outbox().runBatch(at(late + 25 * HOUR))).sent);
      expect(subjects()).toContain(
        `Ticket #${ticketId} was resolved and has now closed automatically. If the problem is still there, open it and reopen it with a reason`,
      );
    } finally {
      send.mockRestore();
    }
  });
});

describe('Closing warnings migration', () => {
  it('fits stored settings to the new rules, keeps warnings already sent and copies email opt-outs', async () => {
    const client = new Client({
      connectionString: process.env.TEST_DATABASE_URL,
    });
    await client.connect();
    const sql = (name: string) =>
      readFileSync(
        join(__dirname, '../prisma/migrations', name, 'migration.sql'),
        'utf8',
      ).replace(/\r\n/g, '\n');
    try {
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA closing_migration`);
      await client.query(`SET LOCAL search_path TO closing_migration`);
      await client.query(`
        CREATE TYPE "NotificationType" AS ENUM ('AUTO_CLOSE_WARNING', 'CLOSED_NO_RESPONSE', 'RESOLVED');
        CREATE TABLE "Ticket" (id int PRIMARY KEY, status text, "resolvedAt" timestamp(3), "waitingSince" timestamp(3));
        CREATE TABLE "TicketMessage" (id int, "ticketId" int);
        CREATE TABLE "Notification" ("ticketId" int, type "NotificationType", "createdAt" timestamp(3));
        CREATE TABLE "NotificationPreference" ("userId" int, type "NotificationType", email boolean, "updatedAt" timestamp(3), PRIMARY KEY ("userId", type));
        CREATE TABLE "SystemSettings" (id int, "autoCloseAfterHours" int, "autoCloseWarningHours" int, "waitingAutoCloseAfterHours" int);
        INSERT INTO "Ticket" VALUES
          (1, 'RESOLVED', '2026-01-02', NULL), (2, 'RESOLVED', '2026-01-05', NULL), (3, 'IN_PROGRESS', NULL, NULL);
        INSERT INTO "Notification" VALUES
          (1, 'AUTO_CLOSE_WARNING', '2026-01-04'), (2, 'AUTO_CLOSE_WARNING', '2026-01-04'), (3, 'AUTO_CLOSE_WARNING', '2026-01-04');
        INSERT INTO "SystemSettings" VALUES (1, 1, 1, 168), (2, 48, 48, 0), (3, 72, 24, 1), (4, 72, 24, 168);
        INSERT INTO "NotificationPreference" VALUES
          (1, 'AUTO_CLOSE_WARNING', false, now()), (2, 'CLOSED_NO_RESPONSE', false, now()),
          (3, 'AUTO_CLOSE_WARNING', true, now()), (4, 'RESOLVED', false, now());`);
      const first = sql('20261222180000_closing_warnings').split('\n\n');
      expect(first[0]).toContain('ADD VALUE');
      for (const statement of first.slice(1)) await client.query(statement);
      const warned = await client.query<{ id: number; at: Date | null }>(
        `SELECT id, "closingWarnedAt" AS at FROM "Ticket" ORDER BY id`,
      );
      expect(warned.rows.map((row) => row.at !== null)).toEqual([
        true,
        false,
        false,
      ]);
      const settings = await client.query(
        `SELECT "autoCloseAfterHours" AS a, "autoCloseWarningHours" AS w, "waitingAutoCloseAfterHours" AS n FROM "SystemSettings" ORDER BY id`,
      );
      expect(settings.rows).toEqual([
        { a: 2, w: 1, n: 168 },
        { a: 48, w: 24, n: 0 },
        { a: 72, w: 1, n: 2 },
        { a: 72, w: 24, n: 168 },
      ]);
      await client.query('SAVEPOINT bad');
      await expect(
        client.query(
          `UPDATE "SystemSettings" SET "autoCloseWarningHours" = 40 WHERE id = 4`,
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await client.query('ROLLBACK TO SAVEPOINT bad');
      await client.query(`
        ALTER TABLE "NotificationPreference" ALTER COLUMN type TYPE text;
        DROP TYPE "NotificationType" CASCADE;
        CREATE TYPE "NotificationType" AS ENUM ('AUTO_CLOSE_WARNING', 'CLOSED_NO_RESPONSE', 'RESOLVED', 'WAITING_CLOSE_WARNING', 'CLOSED_AUTOMATICALLY');
        ALTER TABLE "NotificationPreference" ALTER COLUMN type TYPE "NotificationType" USING type::"NotificationType";`);
      await client.query(sql('20261222180100_closing_notification_optouts'));
      const copied = await client.query(
        `SELECT "userId", type::text, email FROM "NotificationPreference" WHERE type IN ('WAITING_CLOSE_WARNING', 'CLOSED_AUTOMATICALLY') ORDER BY 1`,
      );
      expect(copied.rows).toEqual([
        { userId: 1, type: 'WAITING_CLOSE_WARNING', email: false },
        { userId: 2, type: 'CLOSED_AUTOMATICALLY', email: false },
      ]);
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      await client.end();
    }
  });
});
