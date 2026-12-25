import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import supertest from 'supertest';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { jwtConstants } from '../src/auth/auth.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { BackupService } from '../src/backup/backup.service';
import { fileSha256 } from '../src/backup/backup-crypto';
import { scheduledSlot } from '../src/backup/backup-schedule';
import {
  listCommand,
  restoreCommand,
  verifyCommand,
} from '../src/backup/backup-cli';
import { pgClient } from '../src/backup/pg-tools';
import { runtimeSettings } from '../src/settings/runtime-settings';
import { User, UserRole } from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';

type BackupHealthBody = {
  configured: boolean;
  alert: boolean;
  stale: boolean;
  running: boolean;
  nextRunAt: string | null;
  lastRun: { status: string } | null;
  lastVerify: { ok: boolean; runId: number } | null;
  storage: { warning: boolean; fitInLimit: number | null };
  [key: string]: unknown;
};
type Started = { runId: number };

/**
 * Real pg_dump and pg_restore against the test database (install the
 * PostgreSQL client tools; set PG_BIN_DIR when they are not on PATH), into a
 * temporary local backup folder.
 */
describe('Database backups (PostgreSQL, pg_dump and HTTP)', () => {
  let app: NestExpressApplication<Server>;
  let db: PrismaService;
  let backups: BackupService;
  let folder: string;
  const mail = new FakeMailProvider();
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const runIds: number[] = [];
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (who: string) =>
    `Bearer ${jwt.sign({
      sub: users[who].id,
      sid: sessions[who],
      sessionVersion: users[who].sessionVersion,
    })}`;
  const http = () => supertest(app.getHttpServer());
  const health = async () =>
    (
      (
        await http()
          .get('/system-health')
          .set('Authorization', auth('superAdmin'))
          .expect(200)
      ).body as { backup: BackupHealthBody }
    ).backup;
  const out: string[] = [];
  const log = (line: string) => out.push(line);
  const testUrl = () => process.env.DATABASE_URL!;
  const otherDatabase = (name: string) => {
    const url = new URL(testUrl());
    url.pathname = `/${name}`;
    return url.toString();
  };
  const admin = async <T>(
    sql: (client: ReturnType<typeof pgClient>) => Promise<T>,
  ) => {
    const client = pgClient(testUrl());
    await client.connect();
    try {
      return await sql(client);
    } finally {
      await client.end();
    }
  };

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'esd-backups-e2e-'));
    process.env.BACKUP_LOCAL_DIR = folder;
    process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    process.env.BACKUP_ENCRYPTION_KEY_ID = 'e2e-key';
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(mail)
      .compile();
    app = module.createNestApplication<NestExpressApplication<Server>>({
      bodyParser: false,
    });
    configureTestSecurity(app);
    await app.init();
    db = app.get(PrismaService);
    backups = app.get(BackupService);
    for (const [name, role] of Object.entries({
      superAdmin: 'SUPER_ADMIN',
      admin: 'ADMIN',
      agent: 'AGENT',
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `backup-${name}-${randomUUID().slice(0, 8)}`,
          email: `backup-${name}-${randomUUID()}@test.invalid`,
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
  });

  afterEach(async () => {
    await backups.idle();
  });

  afterAll(async () => {
    await backups?.idle();
    const created = await db.backupRun.findMany({
      where: {
        OR: [
          { id: { in: runIds } },
          { requestedById: { in: Object.values(users).map((u) => u.id) } },
        ],
      },
      select: { id: true },
    });
    await db.backupRun.deleteMany({
      where: { id: { in: created.map((run) => run.id) } },
    });
    await db.notificationEmail.deleteMany({
      where: {
        notification: {
          recipientUserId: { in: Object.values(users).map((u) => u.id) },
        },
      },
    });
    await removeFixtures(db, { users: Object.values(users).map((u) => u.id) });
    await app?.close();
    await rm(folder, { recursive: true, force: true });
    delete process.env.BACKUP_LOCAL_DIR;
    delete process.env.BACKUP_ENCRYPTION_KEY;
    delete process.env.BACKUP_ENCRYPTION_KEY_ID;
  });

  it('lets only the super admin see backup health and press "Back up now"', async () => {
    await http().post('/system-health/backups').expect(401);
    for (const who of ['admin', 'agent']) {
      await http()
        .post('/system-health/backups')
        .set('Authorization', auth(who))
        .expect(403);
      await http()
        .get('/system-health')
        .set('Authorization', auth(who))
        .expect(403);
    }
    const backup = await health();
    expect(backup).toMatchObject({
      configured: true,
      target: 'Local folder (development)',
      keyId: 'e2e-key',
      tools: { ok: true },
    });
  });

  it('shows no next run on a development machine where backups are not configured', async () => {
    const key = process.env.BACKUP_ENCRYPTION_KEY;
    delete process.env.BACKUP_ENCRYPTION_KEY;
    try {
      const backup = await health();
      expect(backup.configured).toBe(false);
      expect(backup.nextRunAt).toBeNull();
    } finally {
      process.env.BACKUP_ENCRYPTION_KEY = key;
    }
  });

  it('backs up on request: audited, encrypted, recorded with size and SHA-256, and emailed', async () => {
    mail.messages = [];
    const started = await http()
      .post('/system-health/backups')
      .set('Authorization', auth('superAdmin'))
      .expect(202);
    runIds.push((started.body as Started).runId);
    await backups.idle();
    const run = await db.backupRun.findUniqueOrThrow({
      where: { id: (started.body as Started).runId },
    });
    expect(run).toMatchObject({
      trigger: 'MANUAL',
      status: 'SUCCEEDED',
      requestedById: users.superAdmin.id,
      keyId: 'e2e-key',
      error: null,
    });
    expect(run.objectName).toMatch(
      new RegExp(
        `^(daily|weekly)/\\d{4}-\\d{2}-\\d{2}T\\d{6}Z-run${run.id}\\.dump\\.enc$`,
      ),
    );
    const path = join(folder, ...run.objectName!.split('/'));
    const stored = await readFile(path);
    expect(stored.subarray(0, 9).toString()).toBe('ESDBACKUP');
    // pg_dump's custom format starts with PGDMP; encrypted, it must not show.
    expect(stored.includes(Buffer.from('PGDMP'))).toBe(false);
    expect(Number(run.sizeBytes)).toBe(stored.length);
    expect(run.sha256).toBe(await fileSha256(path));

    const audit = await db.auditEvent.findFirstOrThrow({
      where: { action: 'backup.requested', entityId: String(run.id) },
    });
    expect(audit).toMatchObject({
      scope: 'TECHNICAL',
      entityType: 'Backup',
      actorId: users.superAdmin.id,
    });
    const email = mail.messages.find(
      (message) => message.email === users.superAdmin.email,
    );
    expect(email?.subject).toBe('Database backup succeeded');
    expect(email?.content?.text).toContain(run.objectName);
    expect(email?.content?.text).not.toContain(run.sha256);

    const backup = await health();
    expect(backup).toMatchObject({
      alert: false,
      stale: false,
      running: false,
      lastSuccess: {
        id: run.id,
        sizeBytes: stored.length,
        objectName: run.objectName,
      },
      storage: { warning: false },
    });
    expect(backup.storage.fitInLimit).toBeGreaterThan(1000);
  });

  it('refuses a second backup while one is running (409)', async () => {
    const holder = pgClient(testUrl());
    await holder.connect();
    try {
      await holder.query(
        `SELECT pg_advisory_lock(hashtext('service-desk.database-backup'))`,
      );
      const refused = await http()
        .post('/system-health/backups')
        .set('Authorization', auth('superAdmin'))
        .expect(409);
      expect((refused.body as { message: string }).message).toBe(
        'A backup is already running',
      );
    } finally {
      await holder.end();
    }
  });

  it('records a failure, alerts the super admin in the app and by email, and turns health red', async () => {
    const previous = process.env.PG_BIN_DIR;
    const container = process.env.PG_DOCKER_CONTAINER;
    process.env.PG_DOCKER_CONTAINER = '';
    process.env.PG_BIN_DIR = join(folder, 'no-such-folder');
    try {
      const started = await http()
        .post('/system-health/backups')
        .set('Authorization', auth('superAdmin'))
        .expect(202);
      runIds.push((started.body as Started).runId);
      await backups.idle();
      const run = await db.backupRun.findUniqueOrThrow({
        where: { id: (started.body as Started).runId },
      });
      expect(run.status).toBe('FAILED');
      expect(run.error).toMatch(/pg_dump was not found/);
      const notice = await db.notification.findFirstOrThrow({
        where: { recipientUserId: users.superAdmin.id, type: 'BACKUP_FAILED' },
        include: { email: true },
      });
      expect(notice.ticketId).toBeNull();
      expect(notice.email).not.toBeNull();
      expect(
        await db.notification.count({
          where: { recipientUserId: users.admin.id, type: 'BACKUP_FAILED' },
        }),
      ).toBe(0);
      const backup = await health();
      expect(backup.alert).toBe(true);
      expect(backup.lastRun).toMatchObject({ status: 'FAILED' });
    } finally {
      if (previous === undefined) delete process.env.PG_BIN_DIR;
      else process.env.PG_BIN_DIR = previous;
      if (container === undefined) delete process.env.PG_DOCKER_CONTAINER;
      else process.env.PG_DOCKER_CONTAINER = container;
    }
  });

  it('runs the scheduled backup once per day across processes', async () => {
    const settings = runtimeSettings();
    const now = new Date();
    const { slot, dueAt } = scheduledSlot(now, settings);
    await db.backupRun.deleteMany({ where: { slot } });
    const before = new Date(dueAt.getTime() - 60_000);
    expect(await backups.runScheduled(before)).toBe('waiting');
    const after = new Date(dueAt.getTime() + 60_000);
    expect(await backups.runScheduled(after)).toBe('ran');
    const run = await db.backupRun.findUniqueOrThrow({ where: { slot } });
    runIds.push(run.id);
    expect(run).toMatchObject({ trigger: 'SCHEDULED', status: 'SUCCEEDED' });
    expect(await backups.runScheduled(after)).toBe('done');
    const backup = await health();
    expect(new Date(backup.nextRunAt!).getTime()).toBeGreaterThan(
      now.getTime(),
    );
  });

  it('keeps backup settings for the super admin only', async () => {
    await http()
      .put('/settings')
      .set('Authorization', auth('admin'))
      .send({ backupTimeMinute: 60 })
      .expect(403);
    await http()
      .put('/settings')
      .set('Authorization', auth('superAdmin'))
      .send({ backupTimeMinute: 1440 })
      .expect(400);
    const original = runtimeSettings().backupTimeMinute;
    const saved = await http()
      .put('/settings')
      .set('Authorization', auth('superAdmin'))
      .send({ backupTimeMinute: 75 })
      .expect(200);
    expect((saved.body as { backupTimeMinute: number }).backupTimeMinute).toBe(
      75,
    );
    expect(
      await db.auditEvent.findFirst({
        where: { action: 'settings.updated', scope: 'TECHNICAL' },
        orderBy: { id: 'desc' },
      }),
    ).toMatchObject({
      changes: { backupTimeMinute: { from: original, to: 75 } },
    });
    await http()
      .put('/settings')
      .set('Authorization', auth('superAdmin'))
      .send({ backupTimeMinute: original })
      .expect(200);
  });

  it('lists, restores into an empty database only, and verifies from the terminal', async () => {
    const latest = await db.backupRun.findFirstOrThrow({
      where: { id: { in: runIds }, status: 'SUCCEEDED' },
      orderBy: { finishedAt: 'desc' },
    });
    const listed = await listCommand({}, db, log);
    expect(listed.map((item) => item.name)).toContain(latest.objectName);

    // The live database, however it is spelled, is refused.
    const live = new URL(testUrl());
    live.hostname = live.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
    await expect(
      restoreCommand(
        { object: latest.objectName!, target: live.toString() },
        db,
        log,
      ),
    ).rejects.toThrow(/live database/);

    const name = `esd_restore_e2e_${randomBytes(4).toString('hex')}`;
    await admin((client) => client.query(`CREATE DATABASE "${name}"`));
    try {
      const target = otherDatabase(name);
      const occupied = pgClient(target);
      await occupied.connect();
      await occupied.query('CREATE TABLE "Leftover" (id int)');
      await occupied.end();
      await expect(
        restoreCommand({ object: latest.objectName!, target }, db, log),
      ).rejects.toThrow(/not empty/);
      const cleared = pgClient(target);
      await cleared.connect();
      await cleared.query('DROP TABLE "Leftover"');
      await cleared.end();

      await expect(
        restoreCommand({ object: 'daily/../../etc', target }, db, log),
      ).rejects.toThrow(/not a backup object name/);
      await restoreCommand({ object: latest.objectName!, target }, db, log);
      const restored = pgClient(target);
      await restored.connect();
      try {
        const found = await restored.query<{ count: string }>(
          'SELECT count(*) AS count FROM "User" WHERE email = $1',
          [users.superAdmin.email],
        );
        expect(Number(found.rows[0].count)).toBe(1);
      } finally {
        await restored.end();
      }
    } finally {
      await admin((client) =>
        client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
      );
    }

    const verified = await verifyCommand({}, db, log);
    expect(verified).toMatchObject({ ok: true });
    expect(verified.message).toMatch(/^Restored and checked: User \d+/);
    const leftovers = await admin((client) =>
      client.query(
        `SELECT datname FROM pg_database WHERE datname LIKE 'esd_verify_%'`,
      ),
    );
    expect(leftovers.rows).toEqual([]);
    const backup = await health();
    expect(backup.lastVerify).toMatchObject({
      ok: true,
      runId: verified.runId,
    });
  });

  it('refuses a backup made with another key', async () => {
    const latest = await db.backupRun.findFirstOrThrow({
      where: { id: { in: runIds }, status: 'SUCCEEDED' },
      orderBy: { finishedAt: 'desc' },
    });
    const previous = process.env.BACKUP_ENCRYPTION_KEY_ID;
    process.env.BACKUP_ENCRYPTION_KEY_ID = 'other-key';
    const name = `esd_restore_e2e_${randomBytes(4).toString('hex')}`;
    await admin((client) => client.query(`CREATE DATABASE "${name}"`));
    try {
      await expect(
        restoreCommand(
          { object: latest.objectName!, target: otherDatabase(name) },
          db,
          log,
        ),
      ).rejects.toThrow(/encrypted with key "e2e-key"/);
    } finally {
      process.env.BACKUP_ENCRYPTION_KEY_ID = previous;
      await admin((client) =>
        client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`),
      );
    }
  });
});
