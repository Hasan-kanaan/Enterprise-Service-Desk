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
import { removeFixtures } from './fixture-cleanup';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

type Detail = {
  updatedAt: string;
  watching: boolean;
  watchers: { user: { id: number }; addedBy: { id: number } | null }[];
};

describe('Ticket watchers (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let categoryId: number, regionId: number, ticketId: number, cycleId: number;
  /** People and departments a test makes on top of the shared fixtures. */
  let extraUsers: number[] = [];
  let departments: number[] = [];
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  const add = (who: string, name: string) =>
    server()
      .post(`/tickets/${ticketId}/watchers`)
      .set('Authorization', auth(who))
      .send({ userId: users[name].id });
  const remove = (who: string, name: string) =>
    server()
      .delete(`/tickets/${ticketId}/watchers/${users[name].id}`)
      .set('Authorization', auth(who));
  const detail = (who: string) =>
    server().get(`/tickets/${ticketId}`).set('Authorization', auth(who));
  const message = (who: string) =>
    server()
      .post(`/tickets/${ticketId}/messages`)
      .set('Authorization', auth(who))
      .send({
        content: `Hello from ${who}`,
        expectedCycleId: cycleId,
        clientRequestId: randomUUID(),
      });
  const notes = (name: string) =>
    db.notification.findMany({
      where: { recipientUserId: users[name].id, ticketId },
      orderBy: { id: 'asc' },
      select: { type: true, watching: true },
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
      users: [...Object.values(users).map((user) => user.id), ...extraUsers],
      categories: [categoryId],
      regions: [regionId],
    });
    if (departments.length)
      await db.department.deleteMany({ where: { id: { in: departments } } });
    extraUsers = [];
    departments = [];
  });

  beforeEach(async () => {
    const prefix = randomUUID().slice(0, 8);
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Laptops ${prefix}` } })
    ).id;
    users = {};
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      // An employee: staff roles read every ticket anyway, so only an
      // employee shows what following alone grants.
      boss: UserRole.EMPLOYEE,
      colleague: UserRole.EMPLOYEE,
      stranger: UserRole.EMPLOYEE,
      manager: UserRole.MANAGER,
      admin: UserRole.ADMIN,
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
    ticketId = (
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
    await db.ticket.update({
      where: { id: ticketId },
      data: { assignedAgentId: users.manager.id, status: 'ASSIGNED' },
    });
    cycleId = (
      await db.ticketWorkCycle.findFirstOrThrow({
        where: { ticketId, endedAt: null },
      })
    ).id;
  });

  it('lets the requester add a watcher who can read but not change the ticket', async () => {
    await detail('boss').expect(404);
    const added = (await add('employee', 'boss').expect(201))
      .body as unknown as {
      addedBy: { id: number };
    };
    expect(added.addedBy.id).toBe(users.employee.id);
    // Adding again is harmless.
    await add('employee', 'boss').expect(201);
    expect(await notes('boss')).toEqual([
      { type: 'WATCHER_ADDED', watching: true },
    ]);
    const seen = (await detail('boss').expect(200)).body as Detail;
    expect(seen.watching).toBe(true);
    expect(seen.watchers.map((w) => w.user.id)).toEqual([users.boss.id]);
    expect((await detail('employee').expect(200)).body).toMatchObject({
      watching: false,
    });
    for (const path of ['messages', 'history', 'attachments'])
      await server()
        .get(`/tickets/${ticketId}/${path}`)
        .set('Authorization', auth('boss'))
        .expect(200);
    const following = (
      await server()
        .get('/tickets?queue=watching')
        .set('Authorization', auth('boss'))
        .expect(200)
    ).body as { items: { id: number }[] };
    expect(following.items.map((t) => t.id)).toEqual([ticketId]);
    // Read only.
    expect((await message('boss')).status).toBeGreaterThanOrEqual(400);
    expect(
      (
        await server()
          .patch(`/tickets/${ticketId}`)
          .set('Authorization', auth('boss'))
          .send({ title: 'Changed', expectedUpdatedAt: seen.updatedAt })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    await server()
      .post(`/tickets/${ticketId}/cancel`)
      .set('Authorization', auth('boss'))
      .send({ reason: 'no' })
      .expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));
    await add('boss', 'colleague').expect(403);
    await server()
      .get(`/tickets/${ticketId}/internal-notes`)
      .set('Authorization', auth('boss'))
      .expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));
    // A watcher can stop following; then the ticket is gone for them.
    await remove('boss', 'boss').expect(200);
    await detail('boss').expect(404);
  });

  it('tells watchers about support replies, not requester replies', async () => {
    await add('employee', 'boss').expect(201);
    await message('employee').expect(201);
    await message('manager').expect(201);
    expect(await notes('boss')).toEqual([
      { type: 'WATCHER_ADDED', watching: true },
      { type: 'SUPPORT_MESSAGE', watching: true },
    ]);
    expect(await notes('employee')).toEqual([
      { type: 'SUPPORT_MESSAGE', watching: false },
    ]);
  });

  it('tells the agent and the followers when the requester closes or cancels', async () => {
    await add('employee', 'boss').expect(201);
    await server()
      .post(`/tickets/${ticketId}/cancel`)
      .set('Authorization', auth('employee'))
      .expect(201);
    expect(await notes('boss')).toEqual([
      { type: 'WATCHER_ADDED', watching: true },
      { type: 'REQUESTER_CANCELLED', watching: true },
    ]);
    expect(await notes('manager')).toEqual([
      { type: 'REQUESTER_CANCELLED', watching: false },
    ]);
    expect(await notes('employee')).toEqual([]);
  });

  it('limits who manages and who can be added', async () => {
    await add('stranger', 'boss').expect(404);
    await add('employee', 'employee').expect(400);
    await add('employee', 'admin').expect(400);
    const found = async (who: string, search: string) =>
      (
        (
          await server()
            .get(`/tickets/${ticketId}/watchers/candidates`)
            .query({ search })
            .set('Authorization', auth(who))
        ).body as unknown as { id: number }[]
      ).map((p) => p.id);
    const prefix = users.boss.displayName.split('-')[1];
    const everyone = await found('employee', prefix);
    expect(everyone).toEqual(
      expect.arrayContaining([users.boss.id, users.colleague.id]),
    );
    expect(everyone).not.toContain(users.employee.id);
    expect(everyone).not.toContain(users.admin.id);
    expect(await found('employee', 'b')).toEqual([]);
    await add('employee', 'colleague').expect(201);
    expect(await found('employee', prefix)).not.toContain(users.colleague.id);
    await server()
      .get(`/tickets/${ticketId}/watchers/candidates`)
      .query({ search: prefix })
      .set('Authorization', auth('colleague'))
      .expect(403);
    await remove('colleague', 'boss').expect(403);
    await remove('manager', 'colleague').expect(200);
    await db.ticket.update({
      where: { id: ticketId },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    await add('employee', 'boss').expect(409);
  });

  it('search shows name, job title and department only, five at most', async () => {
    const department = await db.department.create({
      data: { name: `Finance ${randomUUID().slice(0, 8)}` },
    });
    departments.push(department.id);
    await db.user.update({
      where: { id: users.boss.id },
      data: { departmentId: department.id },
    });
    const search = async (text: string) =>
      (
        await server()
          .get(`/tickets/${ticketId}/watchers/candidates`)
          .query({ search: text })
          .set('Authorization', auth('employee'))
          .expect(200)
      ).body as unknown as {
        id: number;
        displayName: string;
        jobTitle: string | null;
        department: string | null;
        lineManager: boolean;
      }[];
    const byName = await search(users.boss.displayName);
    expect(byName).toEqual([
      {
        id: users.boss.id,
        displayName: users.boss.displayName,
        jobTitle: null,
        department: department.name,
        lineManager: false,
      },
    ]);
    // Emails are never shown and cannot be guessed by prefix...
    expect(await search(users.boss.email.split('@')[0] + '@test')).toEqual([]);
    // ...but a full address typed exactly finds the person.
    expect(
      (await search(users.boss.email.toUpperCase())).map((p) => p.id),
    ).toEqual([users.boss.id]);
    const shared = `many-${randomUUID().slice(0, 8)}`;
    const many = await db.user.createManyAndReturn({
      select: { id: true },
      data: Array.from({ length: 7 }, (_, i) => ({
        displayName: `${shared}-${i}`,
        email: `${shared}-${i}@test.invalid`,
        password: 'unused-test-hash',
        activatedAt: new Date(),
        role: UserRole.EMPLOYEE,
      })),
    });
    extraUsers.push(...many.map((u) => u.id));
    expect(await search(shared)).toHaveLength(5);
  });

  it('caps a ticket at ten watchers', async () => {
    const extra = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        db.user.create({
          data: {
            displayName: `extra-${i}-${randomUUID().slice(0, 6)}`,
            email: `extra-${i}-${randomUUID()}@test.invalid`,
            password: 'unused-test-hash',
            activatedAt: new Date(),
            role: UserRole.EMPLOYEE,
          },
        }),
      ),
    );
    extraUsers.push(...extra.map((u) => u.id));
    await db.ticketWatcher.createMany({
      data: extra.map((u) => ({ ticketId, userId: u.id })),
    });
    await add('employee', 'boss').expect(409);
  });
});
