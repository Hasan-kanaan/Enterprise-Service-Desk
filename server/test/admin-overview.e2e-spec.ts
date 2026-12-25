import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import request from './http-test';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { jwtConstants } from '../src/auth/auth.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { User, UserRole } from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';

type Overview = {
  approvals: {
    waiting: number;
    oldestRequestedAt: string | null;
    stuck: number;
    waitingForRequester: number;
  };
  lineManagers: { inactive: number; none: number };
  accounts: { notActivated: number; failedInvitations: number };
  mfa: { notSetUp: number; locked: number };
  teamsWithoutManager: number;
  unroutableCategories: { id: number; name: string }[] | null;
  announcement: { id: number } | null;
  recentChanges: { action: string }[];
  system: {
    workersNeedingAttention: unknown[];
    failedEmails: number;
    backup: { alert: boolean };
    mail: { configured: boolean };
  } | null;
};

describe('Administration home overview', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const teams: number[] = [];
  const categories: number[] = [];
  const announcements: number[] = [];
  const prefix = randomUUID().slice(0, 8);
  let routingWasEnabled = false;
  const auth = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessions[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const get = (path: string, who: string) =>
    request(app.getHttpServer()).get(path).set('Authorization', auth(who));
  const post = (path: string, who: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', auth(who))
      .send(body);
  const overview = async (who = 'admin') =>
    (await get('/admin/overview', who).expect(200)).body as Overview;
  const seed = async (
    name: string,
    role: UserRole,
    extra: { activatedAt?: Date | null; mfaRequired?: boolean } = {},
  ) => {
    sessions[name] = randomUUID();
    users[name] = await db.user.create({
      data: {
        sessions: { create: { id: sessions[name] } },
        displayName: `overview-${name}-${prefix}`,
        email: `overview-${name}-${prefix}@test.invalid`,
        password: 'unused',
        role,
        status: 'ACTIVE',
        activatedAt: new Date(),
        ...extra,
      },
    });
    return users[name];
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication({ bodyParser: false });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    routingWasEnabled = (
      await db.ticketRoutingConfiguration.findUniqueOrThrow({
        where: { id: 1 },
      })
    ).enabled;
    await seed('admin', 'ADMIN');
    await seed('superAdmin', 'SUPER_ADMIN');
    await seed('employee', 'EMPLOYEE');
    await seed('manager', 'MANAGER');
    await seed('agent', 'AGENT');
    // Give the bystanders a line manager so they don't move the counts.
    for (const name of ['employee', 'manager', 'agent'])
      await db.userLineManager.create({
        data: {
          userId: users[name].id,
          managerId: users.admin.id,
          type: 'PRIMARY',
        },
      });
  });
  afterAll(async () => {
    try {
      if (db) {
        await db.ticketRoutingConfiguration.update({
          where: { id: 1 },
          data: { enabled: routingWasEnabled },
        });
        await db.announcement.deleteMany({
          where: { id: { in: announcements } },
        });
        const ids = Object.values(users).map((u) => u.id);
        await db.userLineManager.deleteMany({ where: { userId: { in: ids } } });
        await removeFixtures(db, { users: ids, teams, categories });
      }
    } finally {
      await app?.close();
    }
  });

  it('is for administrators only', async () => {
    for (const who of ['employee', 'manager', 'agent'])
      await get('/admin/overview', who).expect(403);
    await request(app.getHttpServer()).get('/admin/overview').expect(401);
  });

  it('counts what needs attention, and shows system health to the super admin only', async () => {
    const before = await overview();
    expect(before.system).toBeNull();

    // A request waiting for approval, with a question to the requester, and
    // an approver who has since been deactivated.
    const requester = await seed('requester', 'EMPLOYEE');
    const boss = await seed('boss', 'EMPLOYEE');
    await db.userLineManager.create({
      data: { userId: requester.id, managerId: boss.id, type: 'PRIMARY' },
    });
    const category = await db.ticketCategory.create({
      data: { name: `overview-${prefix}`, approvalRule: 'PRIMARY' },
    });
    categories.push(category.id);
    const ticket = await post('/tickets', 'requester', {
      clientRequestId: randomUUID(),
      title: 'Overview laptop',
      description: 'A request that waits for approval',
      categoryId: category.id,
      allRegions: true,
      allDepartments: true,
      affectedRegionIds: [],
      affectedDepartmentIds: [],
    }).expect(201);
    const ticketId = (ticket.body as { id: number }).id;
    await post(`/approvals/${ticketId}/questions`, 'boss', {
      text: 'Which model do you need?',
    }).expect(201);
    await db.user.update({
      where: { id: boss.id },
      data: { status: 'INACTIVE' },
    });

    // Required to use two-step sign-in, without a line manager.
    await seed('loner', 'EMPLOYEE', { mfaRequired: true });
    // Not activated yet, without a line manager.
    await seed('newcomer', 'AGENT', { activatedAt: null });
    teams.push(
      (
        await db.team.create({
          data: { name: `overview-${prefix}`, scope: 'GLOBAL' },
        })
      ).id,
    );
    await db.ticketRoutingConfiguration.update({
      where: { id: 1 },
      data: { enabled: true },
    });
    const announcement = await db.announcement.create({
      data: { message: `Overview ${prefix}`, startsAt: new Date() },
    });
    announcements.push(announcement.id);

    const after = await overview();
    expect(after.approvals.waiting - before.approvals.waiting).toBe(1);
    expect(
      after.approvals.waitingForRequester -
        before.approvals.waitingForRequester,
    ).toBe(1);
    expect(after.approvals.stuck - before.approvals.stuck).toBe(1);
    expect(after.approvals.oldestRequestedAt).not.toBeNull();
    // The requester's only line manager is inactive; loner and newcomer have none.
    expect(after.lineManagers.inactive - before.lineManagers.inactive).toBe(1);
    expect(after.lineManagers.none - before.lineManagers.none).toBe(2);
    expect(after.accounts.notActivated - before.accounts.notActivated).toBe(1);
    expect(after.mfa.notSetUp - before.mfa.notSetUp).toBe(1);
    expect(after.teamsWithoutManager - before.teamsWithoutManager).toBe(1);
    expect(after.unroutableCategories).toEqual(
      expect.arrayContaining([{ id: category.id, name: category.name }]),
    );
    expect(after.announcement?.id).toBe(announcement.id);
    expect(after.recentChanges.length).toBeLessThanOrEqual(5);
    expect(after.system).toBeNull();

    const listed = async (filter: string) =>
      (
        (await get(`/users?${filter}`, 'admin').expect(200)).body as {
          total: number;
        }
      ).total;
    expect(await listed('noLineManager=true')).toBe(after.lineManagers.none);
    expect(await listed('lineManagerInactive=true')).toBe(
      after.lineManagers.inactive,
    );
    expect(await listed('notActivated=true')).toBe(after.accounts.notActivated);
    expect(await listed('twoStep=missing')).toBe(after.mfa.notSetUp);
    expect(await listed('twoStep=locked')).toBe(after.mfa.locked);

    const forSuperAdmin = await overview('superAdmin');
    expect(forSuperAdmin.system).toMatchObject({
      failedEmails: expect.any(Number) as unknown,
      backup: { alert: expect.any(Boolean) as unknown },
      mail: { configured: expect.any(Boolean) as unknown },
    });
  });

  it('shows administrators business history only', async () => {
    // The audit log is append-only: this row stays, linked to no account.
    await db.auditEvent.create({
      data: {
        scope: 'SECURITY',
        action: 'auth.login_succeeded',
        entityType: 'User',
        entityLabel: `overview-${prefix}`,
        actorName: `overview-${prefix}`,
        actorRole: 'ADMIN',
      },
    });
    const admin = await overview();
    expect(
      admin.recentChanges.some((e) => e.action === 'auth.login_succeeded'),
    ).toBe(false);
    const superAdmin = await overview('superAdmin');
    expect(superAdmin.recentChanges[0].action).toBe('auth.login_succeeded');
  });
});
