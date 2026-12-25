import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import supertest from 'supertest';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

type AuditRow = {
  id: number;
  action: string;
  scope: string;
  entityId: string | null;
  actorName: string | null;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  details: Record<string, unknown> | null;
  sessionId?: string;
  ipAddress?: string;
};
type AuditPage = {
  items: AuditRow[];
  total: number;
  page: number;
  pageSize: number;
};

describe('Audit log and monitoring (PostgreSQL and HTTP)', () => {
  let app: NestExpressApplication<Server>, db: PrismaService;
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const names: Record<string, string> = {};
  const password = 'AuditPassword123!';
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (who: string) =>
    `Bearer ${jwt.sign({
      sub: users[who].id,
      sid: sessions[who],
      sessionVersion: users[who].sessionVersion,
    })}`;
  const http = () => supertest(app.getHttpServer());
  const audit = async (who: string, query: Record<string, string>) =>
    (
      await http()
        .get('/audit-events')
        .query(query)
        .set('Authorization', auth(who))
        .expect(200)
    ).body as AuditPage;
  const refresh = async (who: string) => {
    users[who] = await db.user.findUniqueOrThrow({
      where: { id: users[who].id },
    });
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<NestExpressApplication<Server>>({
      bodyParser: false,
    });
    configureTestSecurity(app);
    await app.init();
    db = app.get(PrismaService);
    const hash = await bcrypt.hash(password, 10);
    for (const [name, role] of Object.entries({
      superAdmin: 'SUPER_ADMIN',
      admin: 'ADMIN',
      sara: 'AGENT',
      employee: 'EMPLOYEE',
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `${name}-${randomUUID().slice(0, 8)}`,
          email: `audit-${name}-${randomUUID()}@test.invalid`,
          password: hash,
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
      names[name] = users[name].displayName;
    }
  });

  afterAll(async () => {
    // Audit rows stay: the table refuses deletes by design.
    await db.user.deleteMany({
      where: { id: { in: Object.values(users).map((user) => user.id) } },
    });
    await app?.close();
  });

  it('records a role change with only the changed field, the actor and the session', async () => {
    await http()
      .patch(`/users/${users.sara.id}/role`)
      .set('Authorization', auth('admin'))
      .send({ role: 'MANAGER' })
      .expect(200);
    const { items } = await audit('superAdmin', {
      entityType: 'User',
      entityId: String(users.sara.id),
      action: 'account.role_changed',
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      action: 'account.role_changed',
      scope: 'BUSINESS',
      actorName: users.admin.displayName,
      changes: { role: { from: 'AGENT', to: 'MANAGER' } },
      sessionId: sessions.admin,
    });
    const stored = await db.auditEvent.findUniqueOrThrow({
      where: { id: items[0].id },
    });
    expect(stored.actorId).toBe(users.admin.id);
    expect(stored.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(stored)).not.toMatch(/password|tokenHash/i);
  });

  it('saves the audit row in the same transaction: if it fails, the change is undone', async () => {
    await refresh('sara');
    const marker = `audit-fail-${randomUUID().slice(0, 8)}`;
    await db.user.update({
      where: { id: users.sara.id },
      data: { displayName: marker },
    });
    // A test-only trigger makes this one audit insert fail.
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION "AuditTestFailInsert"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."entityLabel" = '${marker}' THEN
          RAISE EXCEPTION 'audit insert failed on purpose';
        END IF;
        RETURN NEW;
      END $$`);
    await db.$executeRawUnsafe(`
      CREATE TRIGGER "AuditTestFailInsert" BEFORE INSERT ON "AuditEvent"
      FOR EACH ROW EXECUTE FUNCTION "AuditTestFailInsert"()`);
    try {
      await http()
        .patch(`/users/${users.sara.id}/role`)
        .set('Authorization', auth('admin'))
        .send({ role: 'EMPLOYEE' })
        .expect(500);
    } finally {
      await db.$executeRawUnsafe(
        'DROP TRIGGER IF EXISTS "AuditTestFailInsert" ON "AuditEvent"',
      );
      await db.$executeRawUnsafe(
        'DROP FUNCTION IF EXISTS "AuditTestFailInsert"()',
      );
    }
    await refresh('sara');
    expect(users.sara.role).toBe('MANAGER');
  });

  it('refuses to edit, delete or truncate audit rows, even from the application', async () => {
    const row = await db.auditEvent.findFirstOrThrow({
      where: { entityId: String(users.sara.id) },
    });
    await expect(
      db.auditEvent.update({
        where: { id: row.id },
        data: { action: 'tampered' },
      }),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.auditEvent.delete({ where: { id: row.id } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe('TRUNCATE "AuditEvent"')).rejects.toThrow(
      /append-only/,
    );
    expect(
      (await db.auditEvent.findUniqueOrThrow({ where: { id: row.id } })).action,
    ).toBe(row.action);
  });

  it('records sign-ins, failed sign-ins and sign-outs as security events', async () => {
    const post = (path: string) =>
      http().post(path).set('X-Requested-With', 'service-desk');
    await post('/auth/login')
      .send({ email: users.employee.email, password: 'WrongPassword1!' })
      .expect(401);
    const login = await post('/auth/login')
      .send({ email: users.employee.email, password })
      .expect(201);
    const cookie = login.headers['set-cookie'] as unknown as string[];
    await post('/auth/logout').set('Cookie', cookie).expect(201);
    const { items } = await audit('superAdmin', {
      entityType: 'User',
      entityId: String(users.employee.id),
    });
    expect(items.map((item) => item.action).sort()).toEqual([
      'auth.sign_in',
      'auth.sign_in_failed',
    ]);
    expect(
      items.find((item) => item.action === 'auth.sign_in_failed'),
    ).toMatchObject({
      scope: 'SECURITY',
      actorName: null,
      details: { reason: 'wrong password' },
    });
    const signOut = await audit('superAdmin', {
      action: 'auth.sign_out',
      person: users.employee.displayName,
    });
    expect(signOut.items[0]).toMatchObject({
      actorName: users.employee.displayName,
      scope: 'SECURITY',
    });
  });

  it('shows admins business history only, never security or technical events', async () => {
    const settingsResponse = await http()
      .get('/settings')
      .set('Authorization', auth('superAdmin'))
      .expect(200);
    const original = settingsResponse.body as {
      staleTicketDays: number;
      helpSearchHourlyLimit: number;
    };
    try {
      await http()
        .put('/settings')
        .set('Authorization', auth('superAdmin'))
        .send({
          staleTicketDays: original.staleTicketDays + 1,
          helpSearchHourlyLimit: original.helpSearchHourlyLimit + 1,
        })
        .expect(200);
      const latest = await audit('superAdmin', {
        action: 'settings.updated',
        actorId: String(users.superAdmin.id),
      });
      expect(latest.items.map((item) => item.scope).sort()).toEqual([
        'BUSINESS',
        'TECHNICAL',
      ]);
      expect(latest.total).toBe(2);
      const adminView = await audit('admin', {
        action: 'settings.updated',
        actorId: String(users.superAdmin.id),
      });
      expect(adminView.items).toHaveLength(1);
      // The total follows the same scope rule as the rows.
      expect(adminView).toMatchObject({ total: 1, page: 1, pageSize: 20 });
      // Only the field that changed, not every setting the form could hold.
      expect(adminView.items[0]).toMatchObject({ scope: 'BUSINESS' });
      expect(adminView.items[0].changes).toEqual({
        staleTicketDays: {
          from: original.staleTicketDays,
          to: original.staleTicketDays + 1,
        },
      });
      expect(adminView.items[0]).not.toHaveProperty('sessionId');
      expect(adminView.items[0]).not.toHaveProperty('ipAddress');
      const security = await audit('admin', {
        entityType: 'User',
        entityId: String(users.employee.id),
      });
      expect(security).toMatchObject({ items: [], total: 0 });
    } finally {
      await http()
        .put('/settings')
        .set('Authorization', auth('superAdmin'))
        .send({
          staleTicketDays: original.staleTicketDays,
          helpSearchHourlyLimit: original.helpSearchHourlyLimit,
        })
        .expect(200);
    }
  });

  it('filters by person, action group and date, and keeps the page closed to others', async () => {
    // Rows keep the name a person had at the time.
    const byPerson = await audit('admin', { person: names.sara });
    expect(byPerson.items.length).toBeGreaterThan(0);
    const group = await audit('admin', {
      action: 'account',
      entityId: String(users.sara.id),
    });
    expect(
      group.items.every((item) => item.action.startsWith('account.')),
    ).toBe(true);
    const tomorrow = new Date(Date.now() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(
      (
        await audit('admin', {
          from: tomorrow,
          entityId: String(users.sara.id),
        })
      ).items,
    ).toEqual([]);
    await http()
      .get('/audit-events')
      .query({ action: 'DROP TABLE' })
      .set('Authorization', auth('admin'))
      .expect(400);
    await http()
      .get('/audit-events')
      .set('Authorization', auth('employee'))
      .expect(403);
  });

  it('answers health checks and shows the system health page to the super admin only', async () => {
    await http()
      .get('/health/live')
      .expect(200)
      .expect((response) =>
        expect(response.body).toMatchObject({ status: 'ok' }),
      );
    await http()
      .get('/health/ready')
      .expect(200)
      .expect((response) =>
        expect(response.body).toMatchObject({
          status: 'ready',
          checks: { database: 'ok' },
        }),
      );
    await http()
      .get('/system-health')
      .set('Authorization', auth('admin'))
      .expect(403);
    const healthResponse = await http()
      .get('/system-health')
      .set('Authorization', auth('superAdmin'))
      .expect(200);
    const report = healthResponse.body as {
      database: { ok: boolean };
      workers: { name: string; status: string }[];
      queues: { emails: { waiting: number; failed: number } };
      services: { mail: object; docling: object; gemini: object };
    };
    expect(report.database.ok).toBe(true);
    expect(report.workers.map((worker) => worker.name)).toEqual([
      'notificationEmails',
      'autoClose',
      'ticketReminders',
      'helpEmbeddings',
      'knowledgeEmbeddings',
      'documentProcessing',
      'retention',
      'dataExports',
      'assistantSummaries',
    ]);
    expect(typeof report.queues.emails.waiting).toBe('number');
    expect(Object.keys(report.services).sort()).toEqual([
      'docling',
      'gemini',
      'mail',
      'valkey',
    ]);
  });

  it('does not call the email queue healthy while the mail server is down', async () => {
    const saved = { host: process.env.SMTP_HOST, port: process.env.SMTP_PORT };
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = '1';
    const done = new Date(Date.now() + 1000);
    const healthy = {
      lastStartedAt: new Date(done.getTime() - 1000),
      lastSuccessAt: done,
      lastFailureAt: null,
      lastError: null,
      consecutiveFailures: 0,
    };
    await db.workerHeartbeat.upsert({
      where: { name: 'notificationEmails' },
      create: { name: 'notificationEmails', ...healthy },
      update: healthy,
    });
    try {
      const response = await http()
        .get('/system-health')
        .set('Authorization', auth('superAdmin'))
        .expect(200);
      expect(
        (
          response.body as {
            workers: { name: string; status: string; lastError: string }[];
          }
        ).workers[0],
      ).toMatchObject({
        name: 'notificationEmails',
        status: 'FAILING',
        lastError: expect.stringContaining(
          "The mail server can't be reached",
        ) as unknown,
      });
    } finally {
      for (const [key, value] of [
        ['SMTP_HOST', saved.host],
        ['SMTP_PORT', saved.port],
      ] as const)
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      await db.workerHeartbeat.deleteMany({
        where: { name: 'notificationEmails' },
      });
    }
  });

  it('gives every response a request ID, keeping a sane one the caller sent', async () => {
    const generated = await http().get('/health/live').expect(200);
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const kept = await http()
      .get('/health/live')
      .set('X-Request-Id', 'trace-12345678')
      .expect(200);
    expect(kept.headers['x-request-id']).toBe('trace-12345678');
    const replaced = await http()
      .get('/health/live')
      .set('X-Request-Id', 'bad id with spaces')
      .expect(200);
    expect(replaced.headers['x-request-id']).not.toBe('bad id with spaces');
  });
});
