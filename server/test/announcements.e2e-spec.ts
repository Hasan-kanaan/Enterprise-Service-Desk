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

type Item = {
  id: number;
  message: string;
  level: string;
  state: string;
  updatedAt: string;
  endsAt: string | null;
};

describe('Announcements (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  const active = async (name = 'employee') =>
    (
      (
        await server()
          .get('/announcements/active')
          .set('Authorization', auth(name))
          .expect(200)
      ).body as { announcements: Item[] }
    ).announcements;
  const create = (body: object, name = 'admin') =>
    server().post('/announcements').set('Authorization', auth(name)).send(body);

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
    await db.announcement.deleteMany();
    const prefix = randomUUID().slice(0, 8);
    users = {};
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      agent: UserRole.AGENT,
      manager: UserRole.MANAGER,
      admin: UserRole.ADMIN,
      root: UserRole.SUPER_ADMIN,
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
        },
      });
    }
  });

  afterEach(async () => {
    const ids = Object.values(users).map((user) => user.id);
    await db.announcement.deleteMany({
      where: {
        OR: [{ createdById: { in: ids } }, { updatedById: { in: ids } }],
      },
    });
    await removeFixtures(db, { users: ids });
  });

  it('lets admins publish, and shows it to everyone without author details', async () => {
    for (const name of ['employee', 'agent', 'manager'])
      await create({ message: 'Hi', level: 'INFO' }, name).expect(403);
    await server()
      .get('/announcements')
      .set('Authorization', auth('manager'))
      .expect(403);
    const made = (
      await create({
        message: '  Email is down, we are on it  ',
        level: 'OUTAGE',
      }).expect(201)
    ).body as Item & { createdBy: { id: number } };
    expect(made).toMatchObject({
      message: 'Email is down, we are on it',
      state: 'ACTIVE',
      createdBy: { id: users.admin.id },
    });
    await create({ message: 'Root notice', level: 'INFO' }, 'root').expect(201);
    for (const name of ['employee', 'agent', 'manager', 'admin', 'root']) {
      const seen = await active(name);
      expect(seen.map((a) => a.level)).toEqual(['OUTAGE', 'INFO']);
      expect(Object.keys(seen[0]).sort()).toEqual(
        ['endsAt', 'id', 'level', 'message', 'startsAt', 'updatedAt'].sort(),
      );
    }
    await server().get('/announcements/active').expect(401);
  });

  it('validates input and the time window', async () => {
    await create({ message: '   ', level: 'INFO' }).expect(400);
    await create({ message: 'x'.repeat(301), level: 'INFO' }).expect(400);
    await create({ message: 'Hi', level: 'URGENT' }).expect(400);
    await create({ message: 'Hi', level: 'INFO', extra: 1 }).expect(400);
    const hour = 3600_000;
    const past = await create({
      message: 'Hi',
      level: 'INFO',
      endsAt: new Date(Date.now() - hour).toISOString(),
    }).expect(400);
    // QA m20: not "must be after the start time" when no start was given.
    expect((past.body as { message: string }).message).toBe(
      'The end time is in the past.',
    );
    const reversed = await create({
      message: 'Hi',
      level: 'INFO',
      startsAt: new Date(Date.now() + 2 * hour).toISOString(),
      endsAt: new Date(Date.now() + hour).toISOString(),
    }).expect(400);
    expect((reversed.body as { message: string }).message).toBe(
      'The end time must be after the start time.',
    );
  });

  it('schedules, edits with conflict protection, ends, and says which ones wait their turn', async () => {
    const hour = 3600_000;
    const later = (
      await create({
        message: 'Maintenance tonight',
        level: 'WARNING',
        startsAt: new Date(Date.now() + hour).toISOString(),
      }).expect(201)
    ).body as Item;
    expect(later.state).toBe('SCHEDULED');
    expect(await active()).toEqual([]);
    const now = (
      await create({ message: 'VPN slow', level: 'INFO' }).expect(201)
    ).body as Item;
    const edited = (
      await server()
        .patch(`/announcements/${now.id}`)
        .set('Authorization', auth('root'))
        .send({
          message: 'VPN slow in Riyadh',
          level: 'WARNING',
          endsAt: null,
          expectedUpdatedAt: now.updatedAt,
        })
        .expect(200)
    ).body as Item & { updatedBy: { id: number } };
    expect(edited).toMatchObject({
      message: 'VPN slow in Riyadh',
      updatedBy: { id: users.root.id },
    });
    await server()
      .patch(`/announcements/${now.id}`)
      .set('Authorization', auth('admin'))
      .send({
        message: 'Stale',
        level: 'INFO',
        expectedUpdatedAt: now.updatedAt,
      })
      .expect(409);
    await server()
      .post(`/announcements/${now.id}/end`)
      .set('Authorization', auth('admin'))
      .send({ expectedUpdatedAt: edited.updatedAt })
      .expect(201);
    expect(await active()).toEqual([]);
    // Cancelling a scheduled one ends it without it ever showing.
    const cancelled = (
      await server()
        .post(`/announcements/${later.id}/end`)
        .set('Authorization', auth('admin'))
        .send({ expectedUpdatedAt: later.updatedAt })
        .expect(201)
    ).body as Item;
    expect(cancelled.state).toBe('ENDED');
    const list = (
      await server()
        .get('/announcements')
        .set('Authorization', auth('admin'))
        .expect(200)
    ).body as { announcements: Item[] };
    expect(list.announcements.map((a) => a.state)).toEqual(['ENDED', 'ENDED']);
    for (const level of ['INFO', 'INFO', 'WARNING', 'OUTAGE'])
      await create({ message: level, level }).expect(201);
    expect((await active()).map((a) => a.level)).toEqual([
      'OUTAGE',
      'WARNING',
      'INFO',
      'INFO',
    ]);
    const all = (
      await server()
        .get('/announcements')
        .set('Authorization', auth('admin'))
        .expect(200)
    ).body as { announcements: (Item & { waiting: boolean })[] };
    expect(
      all.announcements.filter((a) => a.waiting).map((a) => a.level),
    ).toEqual(['INFO']);
  });

  it('deletes only announcements that have ended', async () => {
    const item = (
      await create({ message: 'Old news', level: 'INFO' }).expect(201)
    ).body as Item;
    const remove = (name = 'admin') =>
      server()
        .delete(`/announcements/${item.id}`)
        .set('Authorization', auth(name));
    await remove('manager').expect(403);
    await remove().expect(409);
    await server()
      .post(`/announcements/${item.id}/end`)
      .set('Authorization', auth('admin'))
      .send({ expectedUpdatedAt: item.updatedAt })
      .expect(201);
    await remove().expect(200);
    await remove().expect(404);
    expect(
      await db.auditEvent.count({
        where: { action: 'announcement.deleted', entityId: String(item.id) },
      }),
    ).toBe(1);
  });
});
