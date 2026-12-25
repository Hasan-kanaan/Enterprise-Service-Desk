import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request, { type HttpTest } from './http-test';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { SystemSettings, User, UserRole } from '../generated/prisma/client';
import { runtimeSettings } from '../src/settings/runtime-settings';
import { autoCloseAfterMs } from '../src/tickets/auto-close.config';

describe('Administrator feature switches (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let original: SystemSettings | null;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (who: string) =>
    `Bearer ${jwt.sign({
      sub: users[who].id,
      sid: sessionIds[who],
      sessionVersion: users[who].sessionVersion,
    })}`;
  const server = () => request(app.getHttpServer());
  const save = (who: string, body: object) =>
    server().put('/settings').set('Authorization', auth(who)).send(body);
  const disabled = {
    statusCode: 403,
    message: 'Disabled by administration',
    error: 'Forbidden',
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    original = await db.systemSettings.findUnique({ where: { id: 1 } });
    await db.systemSettings.deleteMany({ where: { id: 1 } });
    users = {};
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      agent: 'AGENT',
      manager: 'MANAGER',
      admin: 'ADMIN',
      superAdmin: 'SUPER_ADMIN',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${randomUUID().slice(0, 8)}`,
          email: `${name}-${randomUUID()}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
  });
  afterAll(async () => {
    await db.systemSettings.deleteMany({ where: { id: 1 } });
    if (original) await db.systemSettings.create({ data: original });
    await db.user.deleteMany({
      where: { id: { in: Object.values(users).map((u) => u.id) } },
    });
    await app?.close();
  });

  it('starts with the assistant off and everything else on', async () => {
    for (const who of ['employee', 'agent', 'admin'])
      await server()
        .get('/settings/features')
        .set('Authorization', auth(who))
        .expect(200, {
          aiVoiceDictation: true,
          aiKnowledgeSuggestions: true,
          aiAgent: false,
          helpSearchMode: 'HYBRID',
          staleTicketDays: 3,
        });
  });

  it('lets only the super admin change switches, and validates them', async () => {
    for (const who of ['employee', 'manager', 'admin'])
      await save(who, { aiAgent: true }).expect(403);
    await save('superAdmin', { aiAgent: 'no' }).expect(400);
    await save('superAdmin', { helpSearchMode: 'MAGIC' }).expect(400);
    await save('superAdmin', { somethingElse: true }).expect(400);
    const { body } = await save('superAdmin', {
      helpSearchMode: 'KEYWORD',
    }).expect(200);
    expect(body).toMatchObject({ helpSearchMode: 'KEYWORD' });
    expect(
      (await db.systemSettings.findUniqueOrThrow({ where: { id: 1 } }))
        .updatedById,
    ).toBe(users.superAdmin.id);
  });

  it('lets an admin change business rules but not technical settings', async () => {
    await server()
      .get('/settings')
      .set('Authorization', auth('manager'))
      .expect(403);
    await server()
      .get('/settings')
      .set('Authorization', auth('admin'))
      .expect(200);
    const { body } = await save('admin', {
      staleTicketDays: 5,
      businessDayStartMinute: 480,
    }).expect(200);
    expect(body).toMatchObject({
      staleTicketDays: 5,
      businessDayStartMinute: 480,
    });
    // Technical settings, even mixed with business ones, stay with the super admin.
    for (const technical of [
      { helpSearchHourlyLimit: 30 },
      { notificationEmailDelaySeconds: 10 },
      { helpSearchMode: 'KEYWORD' },
      { staleTicketDays: 4, aiKnowledgeSuggestions: true },
    ])
      await save('admin', technical).expect(403);
    expect(
      (await db.systemSettings.findUniqueOrThrow({ where: { id: 1 } }))
        .staleTicketDays,
    ).toBe(5);
    await save('superAdmin', {
      staleTicketDays: 3,
      businessDayStartMinute: 540,
    }).expect(200);
  });

  it('refuses a resolution target shorter than the first response (QA m13)', async () => {
    const response = await save('admin', {
      slaHighResponseMinutes: 600,
      slaHighResolutionMinutes: 300,
    }).expect(400);
    expect((response.body as { message: string }).message).toBe(
      "High priority: the resolution target can't be shorter than the first response target.",
    );
    // Checked against the stored value of the other target too.
    await save('admin', { slaLowResolutionMinutes: 1 }).expect(400);
    // Equal is allowed.
    await save('admin', {
      slaMediumResponseMinutes: 480,
      slaMediumResolutionMinutes: 480,
    }).expect(200);
    await save('admin', { slaMediumResolutionMinutes: 2400 }).expect(200);
  });

  it('lets the super admin change ticket timings and search limits, applied immediately', async () => {
    const { body } = await server()
      .get('/settings')
      .set('Authorization', auth('superAdmin'))
      .expect(200);
    expect(body).toMatchObject({
      autoCloseAfterHours: 72,
      waitingAutoCloseAfterHours: 168,
      helpSearchHourlyLimit: 20,
    });
    for (const bad of [
      { autoCloseAfterHours: 0 },
      { autoCloseAfterHours: 1.5 },
      { waitingReminderMax: 11 },
      { notificationEmailDelaySeconds: -1 },
      { helpSearchHourlyLimit: '30' },
    ])
      await save('superAdmin', bad).expect(400);
    await save('superAdmin', {
      autoCloseAfterHours: 48,
      helpSearchHourlyLimit: 30,
    }).expect(200);
    expect(runtimeSettings()).toMatchObject({
      autoCloseAfterHours: 48,
      helpSearchHourlyLimit: 30,
    });
    expect(autoCloseAfterMs()).toBe(48 * 3600000);
    // Employees never see timings or limits.
    const { body: features } = await server()
      .get('/settings/features')
      .set('Authorization', auth('employee'))
      .expect(200);
    expect(features).not.toHaveProperty('autoCloseAfterHours');
    await save('superAdmin', {
      autoCloseAfterHours: 72,
      helpSearchHourlyLimit: 20,
    }).expect(200);
  });

  it('refuses a warning longer than half of either closing time (m35)', async () => {
    const refused = async (body: object, message: string) => {
      const response = await save('admin', body).expect(400);
      expect(
        [(response.body as { message: string | string[] }).message].flat(),
      ).toEqual([message]);
    };
    const half = (label: string, hours: number) =>
      `Warn before closing can be at most half of "${label}": ${hours / 2} hours or less when that is ${hours} hours.`;
    const resolved = 'Close resolved tickets after';
    const waiting = 'Close tickets with no requester reply after';
    await refused({ autoCloseWarningHours: 37 }, half(resolved, 72));
    await refused({ autoCloseAfterHours: 46 }, half(resolved, 46));
    await refused({ waitingAutoCloseAfterHours: 46 }, half(waiting, 46));
    await refused(
      { autoCloseAfterHours: 2, autoCloseWarningHours: 2 },
      half(resolved, 2),
    );
    await save('admin', {
      autoCloseWarningHours: 36,
      waitingAutoCloseAfterHours: 0,
    }).expect(200);
    await refused({ waitingAutoCloseAfterHours: 48 }, half(waiting, 48));
    await save('admin', {
      autoCloseAfterHours: 2,
      autoCloseWarningHours: 1,
      waitingAutoCloseAfterHours: 2,
    }).expect(200);
    await save('admin', {
      autoCloseAfterHours: 72,
      autoCloseWarningHours: 24,
      waitingAutoCloseAfterHours: 168,
    }).expect(200);
  });

  it.each([
    [
      { autoCloseAfterHours: 1 },
      'Close resolved tickets after must be a whole number from 2 to 8760.',
    ],
    [
      { autoCloseWarningHours: -3 },
      'Warn before closing must be a whole number from 1 to 8760.',
    ],
    [
      { autoCloseWarningHours: null },
      'Warn before closing must be a whole number from 1 to 8760.',
    ],
    [
      { waitingAutoCloseAfterHours: 1 },
      'Close tickets with no requester reply after must be 0 (off) or a whole number from 2 to 8760.',
    ],
    [
      { ticketExportMaxTickets: 0 },
      'Most tickets in one export must be a whole number from 100 to 100000.',
    ],
  ])('says what is wrong with %j (m35)', async (body, message) => {
    const response = await save('superAdmin', body).expect(400);
    expect(
      [(response.body as { message: string | string[] }).message].flat(),
    ).toEqual([message]);
  });

  it('blocks each AI feature immediately when switched off, without a restart', async () => {
    const calls: [string, () => HttpTest<unknown>][] = [
      [
        'aiKnowledgeSuggestions',
        () =>
          server()
            .get('/tickets/2147483647/knowledge-suggestions/latest')
            .set('Authorization', auth('agent')),
      ],
      [
        'aiAgent',
        () =>
          server()
            .post('/assistant/conversations')
            .set('Authorization', auth('employee')),
      ],
    ];
    for (const [key, call] of calls) {
      await save('superAdmin', { [key]: false }).expect(200);
      await call().expect(403, disabled);
      await save('superAdmin', { [key]: true }).expect(200);
      const response = await call();
      expect(response.body).not.toEqual(disabled);
    }
  });
});
