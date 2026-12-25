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
import {
  TicketRoutingConfiguration,
  User,
  UserRole,
} from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';

/**
 * QA B1/B2: a database whose routing row is gone (manual-test:reset empties
 * every table, the row the migration inserted included) is a valid state:
 * routing has simply never been saved. The routing page shows the defaults,
 * requests are created unassigned, and the first save stores the row.
 */
describe('Ticket routing before any configuration is saved', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const categories: number[] = [];
  const regions: number[] = [];
  const departments: number[] = [];
  const prefix = randomUUID().slice(0, 8);
  let saved: TicketRoutingConfiguration | null = null;
  const auth = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessions[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const get = (path: string, who: string) =>
    request(app.getHttpServer()).get(path).set('Authorization', auth(who));
  const send = (
    method: 'post' | 'patch',
    path: string,
    who: string,
    body: object,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', auth(who))
      .send(body);
  const seed = async (name: string, role: UserRole) => {
    sessions[name] = randomUUID();
    // No home region or department, like the super admin after /setup.
    users[name] = await db.user.create({
      data: {
        sessions: { create: { id: sessions[name] } },
        displayName: `routing-empty-${name}-${prefix}`,
        email: `routing-empty-${name}-${prefix}@test.invalid`,
        password: 'unused',
        role,
        status: 'ACTIVE',
        activatedAt: new Date(),
      },
    });
  };
  const forgetRouting = () =>
    db.ticketRoutingConfiguration.deleteMany({ where: { id: 1 } });
  const ticketBody = (categoryId: number) => ({
    clientRequestId: randomUUID(),
    title: 'Laptop screen flickers and goes black',
    description:
      'The laptop screen flickers several times an hour and then goes black for a few seconds.',
    categoryId,
    affectedRegionIds: regions,
    affectedDepartmentIds: departments,
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication({ bodyParser: false });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    saved = await db.ticketRoutingConfiguration.findUnique({
      where: { id: 1 },
    });
    await seed('superAdmin', 'SUPER_ADMIN');
    await seed('admin', 'ADMIN');
    await seed('employee', 'EMPLOYEE');
    regions.push(
      (await db.region.create({ data: { name: `routing-empty-${prefix}` } }))
        .id,
    );
    departments.push(
      (
        await db.department.create({
          data: { name: `routing-empty-${prefix}` },
        })
      ).id,
    );
    categories.push(
      (
        await db.ticketCategory.create({
          data: { name: `routing-empty-${prefix}` },
        })
      ).id,
    );
  });
  beforeEach(forgetRouting);
  afterAll(async () => {
    try {
      if (db) {
        // Other suites expect the row the migration inserted.
        const values = {
          enabled: saved?.enabled ?? false,
          strategy: saved?.strategy ?? 'EQUAL_ROUND_ROBIN',
          lastAssignedTeamId: saved?.lastAssignedTeamId ?? null,
        };
        await db.ticketRoutingConfiguration.upsert({
          where: { id: 1 },
          create: { id: 1, ...values },
          update: values,
        });
        await removeFixtures(db, {
          users: Object.values(users).map(({ id }) => id),
          categories,
        });
        await db.region.deleteMany({ where: { id: { in: regions } } });
        await db.department.deleteMany({ where: { id: { in: departments } } });
      }
    } finally {
      await app?.close();
    }
  });

  it('B2: shows the routing page with the defaults, and writes nothing', async () => {
    const response = await get(
      '/ticket-configuration/routing',
      'superAdmin',
    ).expect(200);
    expect(response.body).toMatchObject({
      enabled: false,
      strategy: 'EQUAL_ROUND_ROBIN',
    });
    const body = response.body as { categories: { id: number }[] };
    expect(body.categories.map(({ id }) => id)).toContain(categories[0]);
    await get('/ticket-configuration/routing', 'admin').expect(200);
    expect(await db.ticketRoutingConfiguration.count()).toBe(0);
  });

  it('B1: creates the super admin request unassigned', async () => {
    const created = await send(
      'post',
      '/tickets',
      'superAdmin',
      ticketBody(categories[0]),
    ).expect(201);
    expect(created.body).toMatchObject({
      requesterId: users.superAdmin.id,
      assignedTeamId: null,
      status: 'NEW',
    });
    await send(
      'post',
      '/tickets',
      'employee',
      ticketBody(categories[0]),
    ).expect(201);
    expect(await db.ticketRoutingConfiguration.count()).toBe(0);
  });

  it('stores the configuration on the first save, with an audit entry', async () => {
    const saved = await send(
      'patch',
      '/ticket-configuration/routing',
      'admin',
      { enabled: true, strategy: 'LEAST_ACTIVE_TICKETS' },
    ).expect(200);
    expect(saved.body).toEqual({
      enabled: true,
      strategy: 'LEAST_ACTIVE_TICKETS',
    });
    expect(
      await db.ticketRoutingConfiguration.findUnique({ where: { id: 1 } }),
    ).toMatchObject({ enabled: true, strategy: 'LEAST_ACTIVE_TICKETS' });
    const audit = await db.auditEvent.findFirst({
      where: { action: 'routing.updated', actorId: users.admin.id },
      orderBy: { id: 'desc' },
    });
    expect(audit).not.toBeNull();
  });
});
