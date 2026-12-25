import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';
import { removeFixtures } from './fixture-cleanup';

type Person = { id: number; displayName: string };
type View = { primary: Person | null; secondary: Person[] };

describe('Line managers (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let prefix: string;
  let regionId: number;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  const put = (
    who: string,
    target: string,
    primary: string | null,
    secondary: string[] = [],
  ) =>
    server()
      .put(`/users/${users[target].id}/line-managers`)
      .set('Authorization', auth(who))
      .send({
        primaryId: primary ? users[primary].id : null,
        secondaryIds: secondary.map((name) => users[name].id),
      });
  const setStatus = (who: string, target: string, status: string) =>
    server()
      .patch(`/users/${users[target].id}/status`)
      .set('Authorization', auth(who))
      .send({ status });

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
    users = {};
    for (const [name, role] of Object.entries({
      superAdmin: UserRole.SUPER_ADMIN,
      admin: UserRole.ADMIN,
      otherAdmin: UserRole.ADMIN,
      employee: UserRole.EMPLOYEE,
      boss: UserRole.EMPLOYEE,
      bigBoss: UserRole.MANAGER,
      agent: UserRole.AGENT,
      supportManager: UserRole.MANAGER,
      e1: UserRole.EMPLOYEE,
      e2: UserRole.EMPLOYEE,
      e3: UserRole.EMPLOYEE,
      e4: UserRole.EMPLOYEE,
      e5: UserRole.EMPLOYEE,
      e6: UserRole.EMPLOYEE,
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `${name}-${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused-test-hash',
          activatedAt: new Date(),
          role,
          regionId,
        },
      });
    }
  });
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users).map((u) => u.id),
      regions: [regionId],
    });
  });

  it('lets an admin set line managers, audits it and tells the person in the app only', async () => {
    const view = (await put('admin', 'employee', 'boss', ['agent']).expect(200))
      .body as View;
    expect(view.primary?.id).toBe(users.boss.id);
    expect(view.secondary.map((p) => p.id)).toEqual([users.agent.id]);
    const read = (
      await server()
        .get(`/users/${users.employee.id}/line-managers`)
        .set('Authorization', auth('admin'))
        .expect(200)
    ).body as View & { reports: number };
    expect(read).toEqual({ ...view, reports: 0 });
    // QA m12: before deactivating the boss, the admin sees who reports to them.
    const boss = (
      await server()
        .get(`/users/${users.boss.id}/line-managers`)
        .set('Authorization', auth('admin'))
        .expect(200)
    ).body as { reports: number };
    expect(boss.reports).toBe(1);

    const audit = await db.auditEvent.findFirstOrThrow({
      where: {
        action: 'account.line_managers_changed',
        entityId: String(users.employee.id),
      },
    });
    expect(audit.actorId).toBe(users.admin.id);
    const notices = await db.notification.findMany({
      where: { recipientUserId: users.employee.id },
      include: { email: true },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      type: 'LINE_MANAGERS_CHANGED',
      ticketId: null,
      actorUserId: users.admin.id,
      email: null,
    });

    // Saving the same set again changes nothing and tells nobody.
    await put('admin', 'employee', 'boss', ['agent']).expect(200);
    expect(
      await db.notification.count({
        where: { recipientUserId: users.employee.id },
      }),
    ).toBe(1);

    // Clearing is valid: no line manager is a real state.
    expect(
      (await put('admin', 'employee', null).expect(200)).body as View,
    ).toEqual({ primary: null, secondary: [] });
  });

  it('keeps line managers out of reach of non-administrators', async () => {
    for (const who of ['employee', 'agent', 'supportManager']) {
      await put(who, 'e1', 'boss').expect(403);
      await server()
        .get(`/users/${users.e1.id}/line-managers`)
        .set('Authorization', auth(who))
        .expect(403);
    }
    await server().get(`/users/${users.e1.id}/line-managers`).expect(401);
  });

  it('stops an admin from editing admin accounts but not from picking an admin as line manager', async () => {
    await put('admin', 'otherAdmin', 'superAdmin').expect(403);
    await put('admin', 'superAdmin', 'otherAdmin').expect(403);
    await put('superAdmin', 'otherAdmin', 'superAdmin').expect(200);
    // Nobody changes the super admin's line managers, the super admin included.
    await put('superAdmin', 'superAdmin', 'otherAdmin').expect(403);
    await put('admin', 'employee', 'otherAdmin').expect(200);
    // Admins may still read an admin's line managers.
    const read = (
      await server()
        .get(`/users/${users.otherAdmin.id}/line-managers`)
        .set('Authorization', auth('admin'))
        .expect(200)
    ).body as View;
    expect(read.primary?.id).toBe(users.superAdmin.id);
  });

  it('refuses invalid sets', async () => {
    await put('admin', 'employee', 'employee').expect(400);
    await put('admin', 'employee', null, ['employee']).expect(400);
    await put('admin', 'employee', 'boss', ['boss']).expect(400);
    await put('admin', 'employee', null, [
      'e1',
      'e2',
      'e3',
      'e4',
      'e5',
      'e6',
    ]).expect(400);
    await put('admin', 'employee', null, ['e1', 'e2', 'e3', 'e4', 'e5']).expect(
      200,
    );
    await db.user.update({
      where: { id: users.boss.id },
      data: { status: 'INACTIVE' },
    });
    await put('admin', 'employee', 'boss').expect(400);
    await server()
      .put(`/users/${users.employee.id}/line-managers`)
      .set('Authorization', auth('admin'))
      .send({ primaryId: 2147483000, secondaryIds: [] })
      .expect(404);
  });

  it('enforces one primary and no self-links in the database itself', async () => {
    await put('admin', 'employee', 'boss').expect(200);
    await expect(
      db.userLineManager.create({
        data: {
          userId: users.employee.id,
          managerId: users.bigBoss.id,
          type: 'PRIMARY',
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.userLineManager.create({
        data: {
          userId: users.e1.id,
          managerId: users.e1.id,
          type: 'SECONDARY',
        },
      }),
    ).rejects.toThrow();
    // One person can't be both primary and secondary for the same user.
    await expect(
      db.userLineManager.create({
        data: {
          userId: users.employee.id,
          managerId: users.boss.id,
          type: 'SECONDARY',
        },
      }),
    ).rejects.toThrow();
  });

  it('refuses loops along primary links but allows a secondary link back up', async () => {
    await put('admin', 'employee', 'boss').expect(200);
    await put('admin', 'boss', 'bigBoss').expect(200);
    const refused = await put('admin', 'bigBoss', 'employee').expect(409);
    expect((refused.body as { message: string }).message).toBe(
      `This would create a loop: bigBoss-${prefix} → employee-${prefix} → boss-${prefix} → bigBoss-${prefix}.`,
    );
    // Matrix case: the boss's boss reports to the employee for a project.
    await put('admin', 'bigBoss', null, ['employee']).expect(200);
  });

  it('lists active people with no line manager at all', async () => {
    await put('admin', 'employee', 'boss').expect(200);
    await put('admin', 'e1', null, ['boss']).expect(200);
    await setStatus('admin', 'agent', 'INACTIVE').expect(200);
    const listed = (
      (
        await server()
          .get('/users')
          .query({ search: prefix, noLineManager: 'true', pageSize: 100 })
          .set('Authorization', auth('admin'))
          .expect(200)
      ).body as { items: { id: number; status: string }[] }
    ).items;
    const ids = listed.map((u) => u.id);
    // A primary or only an additional line manager both count as having one.
    expect(ids).not.toContain(users.employee.id);
    expect(ids).not.toContain(users.e1.id);
    expect(ids).toContain(users.boss.id);
    // Deactivated people are left out.
    expect(ids).not.toContain(users.agent.id);
    expect(listed.every((u) => u.status === 'ACTIVE')).toBe(true);
    await server()
      .get('/users')
      .query({ noLineManager: 'yes' })
      .set('Authorization', auth('admin'))
      .expect(400);
  });

  it('flags people whose line manager is deactivated, without reassigning them', async () => {
    await put('admin', 'employee', 'boss').expect(200);
    await put('admin', 'e1', null, ['boss']).expect(200);
    const result = (await setStatus('admin', 'boss', 'INACTIVE').expect(200))
      .body as {
      peopleWithInactiveLineManager: { count: number; people: Person[] };
    };
    expect(result.peopleWithInactiveLineManager.count).toBe(2);
    expect(
      result.peopleWithInactiveLineManager.people.map((p) => p.id).sort(),
    ).toEqual([users.employee.id, users.e1.id].sort());
    expect(
      await db.userLineManager.count({ where: { managerId: users.boss.id } }),
    ).toBe(2);

    const flagged = async () =>
      (
        (
          await server()
            .get('/users')
            .query({
              search: prefix,
              lineManagerInactive: 'true',
              pageSize: 100,
            })
            .set('Authorization', auth('admin'))
            .expect(200)
        ).body as { items: { id: number; lineManagerInactive: boolean }[] }
      ).items;
    const listed = await flagged();
    expect(listed.map((u) => u.id).sort()).toEqual(
      [users.employee.id, users.e1.id].sort(),
    );
    expect(listed.every((u) => u.lineManagerInactive)).toBe(true);

    // Editing other links keeps the existing link to the deactivated person.
    await put('admin', 'employee', 'boss', ['agent']).expect(200);

    await setStatus('admin', 'boss', 'ACTIVE').expect(200);
    expect(await flagged()).toEqual([]);
  });

  it('shows people their own line managers and nobody else’s', async () => {
    await put('admin', 'employee', 'boss', ['agent']).expect(200);
    const own = (
      await server()
        .get('/users/profile/line-managers')
        .set('Authorization', auth('employee'))
        .expect(200)
    ).body as View;
    expect(own.primary?.id).toBe(users.boss.id);
    expect(own.secondary.map((p) => p.id)).toEqual([users.agent.id]);
    const none = (
      await server()
        .get('/users/profile/line-managers')
        .set('Authorization', auth('e1'))
        .expect(200)
    ).body as View;
    expect(none).toEqual({ primary: null, secondary: [] });
  });

  it('gives line managers no ticket access until they are added as watchers', async () => {
    await put('admin', 'employee', 'boss', ['otherAdmin']).expect(200);
    const categoryId = (
      await db.ticketCategory.create({ data: { name: `Laptops ${prefix}` } })
    ).id;
    const ticketId = (
      (
        await server()
          .post('/tickets')
          .set('Authorization', auth('employee'))
          .send({
            clientRequestId: randomUUID(),
            title: 'My work laptop is broken',
            description: 'It does not turn on since this morning.',
            categoryId,
            allRegions: false,
            allDepartments: true,
            affectedRegionIds: [regionId],
            affectedDepartmentIds: [],
          })
          .expect(201)
      ).body as { id: number }
    ).id;
    await server()
      .get(`/tickets/${ticketId}`)
      .set('Authorization', auth('boss'))
      .expect(404);
    await server()
      .post(`/tickets/${ticketId}/watchers`)
      .set('Authorization', auth('employee'))
      .send({ userId: users.boss.id })
      .expect(201);
    await server()
      .get(`/tickets/${ticketId}`)
      .set('Authorization', auth('boss'))
      .expect(200);
    // An admin line manager can't follow tickets.
    await server()
      .post(`/tickets/${ticketId}/watchers`)
      .set('Authorization', auth('employee'))
      .send({ userId: users.otherAdmin.id })
      .expect(400);
  });
});
