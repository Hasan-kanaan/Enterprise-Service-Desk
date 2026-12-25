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
import { User, UserRole } from '../generated/prisma/client';
import { RetentionService } from '../src/privacy/retention.service';
import { eraseUser } from '../src/privacy/erasure';
import { formerUserId } from '../src/privacy/anonymize';
import { READ_ONLY_ACCOUNT_MESSAGE } from '../src/prisma/transactions';
import { xlsx } from './fixtures/xlsx';
import { nextCode, setUpMfa } from './mfa-helpers';

type Actor = 'admin' | 'superAdmin';
type Method = 'post' | 'put' | 'patch' | 'delete';

describe('Erased accounts and the Former user placeholder are read-only', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let prefix: string;
  let placeholderId: number;
  let teamId: number;
  let specialtyId: number;
  let regionId: number;
  let departmentId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const send = (method: Method, path: string, who: string, body?: object) => {
    const call = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token(who)}`);
    return body === undefined ? call : call.send(body);
  };

  const person = async (
    name: string,
    role: UserRole,
    data: { regionId?: number; departmentId?: number } = {},
  ) => {
    sessionIds[name] = randomUUID();
    users[name] = await db.user.create({
      data: {
        sessions: { create: { id: sessionIds[name] } },
        displayName: `${name} ${prefix.slice(0, 8)}`,
        email: `${name}-${prefix}@test.invalid`,
        password: 'unused',
        activatedAt: new Date(),
        role,
        status: 'ACTIVE',
        ...data,
      },
    });
    return users[name];
  };
  const erase = async (name: string) => {
    await db.$transaction(async (tx) =>
      eraseUser(tx, users[name].id, await formerUserId(tx), new Date()),
    );
    users[name] = await db.user.findUniqueOrThrow({
      where: { id: users[name].id },
    });
    return users[name];
  };

  const snapshot = async (id: number) => {
    const where = { userId: id };
    return {
      user: await db.user.findUniqueOrThrow({ where: { id } }),
      sessions: await db.userSession.count({ where }),
      tokens: await db.accountActionToken.count({ where }),
      mfa: await db.userMfa.count({ where }),
      lineManagers: await db.userLineManager.count({
        where: { OR: [{ userId: id }, { managerId: id }] },
      }),
      specialties: await db.userSpecialty.count({ where }),
      memberships: await db.teamMember.count({ where }),
      managedTeams: await db.teamManager.count({ where: { managerId: id } }),
      headed: await db.department.count({ where: { headUserId: id } }),
      audit: await db.auditEvent.count({
        where: { entityType: 'User', entityId: String(id) },
      }),
    };
  };

  const writes = (
    id: number,
    actor: Actor,
  ): [string, Method, string, object | undefined][] => [
    ['profile', 'patch', `/users/${id}`, { displayName: 'Leo Again' }],
    ['region', 'patch', `/users/${id}`, { regionId }],
    ['department', 'patch', `/users/${id}`, { departmentId }],
    ['role', 'patch', `/users/${id}/role`, { role: 'AGENT' }],
    ['status', 'patch', `/users/${id}/status`, { status: 'ACTIVE' }],
    [
      'line managers',
      'put',
      `/users/${id}/line-managers`,
      { primaryId: users.manager.id, secondaryIds: [] },
    ],
    [
      'as a line manager',
      'put',
      `/users/${users.employee.id}/line-managers`,
      { primaryId: id, secondaryIds: [] },
    ],
    [
      'password reset',
      'post',
      `/auth/accounts/${id}/reset-password`,
      undefined,
    ],
    ['activation', 'post', `/auth/accounts/${id}/resend-activation`, undefined],
    [
      'two-step reset',
      'post',
      `/users/${id}/mfa/reset`,
      { code: '123456', reason: 'Lost phone' },
    ],
    [
      'two-step requirement',
      'patch',
      `/users/${id}/mfa-required`,
      { required: true },
    ],
    [
      'specialty',
      'post',
      `/organization/agents/${id}/specialties/${specialtyId}`,
      undefined,
    ],
    [
      'specialty removal',
      'delete',
      `/organization/agents/${id}/specialties/${specialtyId}`,
      undefined,
    ],
    [
      'team member',
      'post',
      `/organization/teams/${teamId}/members/${id}`,
      undefined,
    ],
    [
      'team member removal',
      'delete',
      `/organization/teams/${teamId}/members/${id}`,
      undefined,
    ],
    [
      'team manager',
      'post',
      `/organization/teams/${teamId}/managers/${id}`,
      undefined,
    ],
    [
      'department head',
      'put',
      `/organization/departments/${departmentId}/head`,
      { userId: id },
    ],
    ...(actor === 'superAdmin'
      ? ([
          [
            'ownership transfer',
            'post',
            `/users/${id}/transfer-ownership`,
            { password: 'unused', code: '123456' },
          ],
          [
            'erasure',
            'post',
            `/users/${id}/erase`,
            {
              reason: 'Formal erasure request',
              confirmName: 'Former user',
              code: '123456',
            },
          ],
        ] as [string, Method, string, object | undefined][])
      : []),
  ];

  const importFile = (email: string, manager = '') =>
    xlsx(
      {
        People: [
          ['Email', 'Full name', 'Job title', 'Manager email'],
          [email, 'Imported Again', 'Clerk', manager],
        ],
      },
      { deflate: true },
    );
  const importMapping = JSON.stringify({
    email: 0,
    displayName: 1,
    jobTitle: 2,
    primaryLineManager: 3,
  });
  const previewImport = (who: string, bytes: Buffer) =>
    request(app.getHttpServer())
      .post('/users/import/preview')
      .set('Authorization', `Bearer ${token(who)}`)
      .field('sheet', 'People')
      .field('mapping', importMapping)
      .attach('file', bytes, 'people.xlsx');
  const commitImport = (who: string, bytes: Buffer, fingerprint: string) =>
    request(app.getHttpServer())
      .post('/users/import')
      .set('Authorization', `Bearer ${token(who)}`)
      .field('sheet', 'People')
      .field('mapping', importMapping)
      .field('fingerprint', fingerprint)
      .attach('file', bytes, 'people.xlsx');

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
    placeholderId = await db.$transaction((tx) => formerUserId(tx));
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    users = {};
    prefix = randomUUID();
    regionId = (await db.region.create({ data: { name: `R ${prefix}` } })).id;
    departmentId = (
      await db.department.create({ data: { name: `D ${prefix}` } })
    ).id;
    specialtyId = (await db.specialty.create({ data: { name: `S ${prefix}` } }))
      .id;
    await person('admin', 'ADMIN');
    await person('superAdmin', 'SUPER_ADMIN');
    await person('manager', 'MANAGER');
    await person('employee', 'EMPLOYEE');
    await person('agent', 'AGENT');
    await person('leo', 'AGENT', { regionId, departmentId });
    teamId = (
      await db.team.create({
        data: { name: `team-${prefix}`, scope: 'GLOBAL' },
      })
    ).id;
  });
  afterEach(async () => {
    await db.accountActionToken.deleteMany({
      where: { userId: { in: Object.values(users).map((user) => user.id) } },
    });
    await removeFixtures(db, {
      users: Object.values(users).map((user) => user.id),
      teams: [teamId],
      regions: [regionId],
      departments: [departmentId],
    });
    await db.specialty.deleteMany({ where: { id: specialtyId } });
  });

  it('identifies the placeholder by its system account marker, not its id or email', async () => {
    const placeholder = await db.user.findUniqueOrThrow({
      where: { systemAccount: 'FORMER_USER' },
    });
    expect(placeholder.id).toBe(placeholderId);
    expect(placeholder).toMatchObject({
      displayName: 'Former user',
      role: 'EMPLOYEE',
      status: 'INACTIVE',
      password: null,
    });
    expect(placeholder.erasedAt).not.toBeNull();
    await expect(
      db.user.create({
        data: {
          email: `second-${prefix}@test.invalid`,
          displayName: 'Second',
          systemAccount: 'FORMER_USER',
        },
      }),
    ).rejects.toThrow();
  });

  for (const actor of ['admin', 'superAdmin'] as Actor[])
    for (const target of ['erased', 'placeholder'] as const)
      it(`refuses every account write on the ${target} account as ${actor}, and changes nothing`, async () => {
        const id =
          target === 'erased' ? (await erase('leo')).id : placeholderId;
        const before = await snapshot(id);
        const employeeBefore = await snapshot(users.employee.id);
        for (const [label, method, path, body] of writes(id, actor)) {
          const response = await send(method, path, actor, body);
          expect({ label, status: response.status }).toEqual({
            label,
            status: 409,
          });
          expect(response.body).toMatchObject({
            message: READ_ONLY_ACCOUNT_MESSAGE,
          });
        }
        expect(await snapshot(id)).toEqual(before);
        expect(await snapshot(users.employee.id)).toEqual(employeeBefore);
      });

  it('refuses import rows for erased accounts and the placeholder, as either admin', async () => {
    const leo = await erase('leo');
    const placeholder = await db.user.findUniqueOrThrow({
      where: { id: placeholderId },
    });
    for (const who of ['admin', 'superAdmin'])
      for (const [bytes, commitStatus] of [
        [importFile(leo.email), 409],
        [importFile(placeholder.email), 409],
        [importFile(users.employee.email, leo.email), 400],
      ] as [Buffer, number][]) {
        const before = [
          await snapshot(leo.id),
          await snapshot(placeholderId),
          await snapshot(users.employee.id),
        ];
        const shown = (await previewImport(who, bytes).expect(200)).body as {
          fingerprint: string;
          rows: { action: string; problems: { message: string }[] }[];
        };
        expect(shown.rows[0].action).toBe('problem');
        expect(
          shown.rows[0].problems.map((p) => p.message).join(' '),
        ).toContain(READ_ONLY_ACCOUNT_MESSAGE);
        const committed = await commitImport(who, bytes, shown.fingerprint);
        expect(committed.status).toBe(commitStatus);
        expect([
          await snapshot(leo.id),
          await snapshot(placeholderId),
          await snapshot(users.employee.id),
        ]).toEqual(before);
      }
  });

  it('answers a public password or activation request for an erased email as usual and sends nothing', async () => {
    const leo = await erase('leo');
    const mail = app.get<FakeMailProvider>(MailProvider);
    const sent = mail.messages.length;
    for (const path of ['/auth/forgot-password', '/auth/resend-activation']) {
      const response = await supertest(app.getHttpServer())
        .post(path)
        .set('Origin', 'http://localhost:3000')
        .send({ email: leo.email });
      expect(response.status).toBeLessThan(300);
    }
    expect(mail.messages.length).toBe(sent);
    expect(
      await db.accountActionToken.count({ where: { userId: leo.id } }),
    ).toBe(0);
  });

  it('refuses the same writes in the database, so a new endpoint cannot skip the rule', async () => {
    const leo = await erase('leo');
    for (const id of [leo.id, placeholderId]) {
      await expect(
        db.user.update({ where: { id }, data: { displayName: 'Hacked' } }),
      ).rejects.toThrow(/can't be changed|ESD01/);
      await expect(
        db.userSession.create({ data: { userId: id } }),
      ).rejects.toThrow(/can't be changed|ESD01/);
      await expect(
        db.userSpecialty.create({ data: { userId: id, specialtyId } }),
      ).rejects.toThrow(/can't be changed|ESD01/);
      await expect(
        db.userLineManager.create({
          data: {
            userId: users.employee.id,
            managerId: id,
            type: 'PRIMARY',
          },
        }),
      ).rejects.toThrow(/can't be changed|ESD01/);
      await expect(
        db.teamManager.create({ data: { teamId, managerId: id } }),
      ).rejects.toThrow(/can't be changed|ESD01/);
    }
    await expect(
      db.user.update({
        where: { id: users.employee.id },
        data: { systemAccount: 'FORMER_USER' },
      }),
    ).rejects.toThrow();
  });

  it('still deletes an erased person’s leftover sessions and tokens, and never blocks deleting them', async () => {
    const gone = await person('gone', 'EMPLOYEE');
    await db.refreshToken.create({
      data: {
        userId: gone.id,
        sessionId: sessionIds.gone,
        tokenHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await db.user.update({
      where: { id: gone.id },
      data: { erasedAt: new Date(), status: 'INACTIVE' },
    });
    await expect(
      db.userSession.update({
        where: { id: sessionIds.gone },
        data: { lastUsedAt: new Date() },
      }),
    ).rejects.toThrow(/can't be changed|ESD01/);
    await db.refreshToken.deleteMany({ where: { userId: gone.id } });
    await db.userSession.deleteMany({ where: { userId: gone.id } });
    expect(await db.userSession.count({ where: { userId: gone.id } })).toBe(0);
    expect(await db.refreshToken.count({ where: { userId: gone.id } })).toBe(0);
  });

  it('still erases a normal person, and leaves normal accounts editable', async () => {
    const mfa = await setUpMfa(
      (path, bearer) =>
        supertest(app.getHttpServer())
          .post(path)
          .set('Origin', 'http://localhost:3000')
          .set('Authorization', `Bearer ${bearer}`),
      token('superAdmin'),
      app.get<FakeMailProvider>(MailProvider),
    );
    users.superAdmin = await db.user.findUniqueOrThrow({
      where: { id: users.superAdmin.id },
    });
    const name = users.leo.displayName;
    await send('post', `/users/${users.leo.id}/erase`, 'superAdmin', {
      reason: 'Formal erasure request received by email',
      confirmName: name,
      code: await nextCode(db, users.superAdmin.id, mfa.secret),
    }).expect(200);
    const erased = await db.user.findUniqueOrThrow({
      where: { id: users.leo.id },
    });
    expect(erased.displayName).toBe(`Former user #${erased.id}`);
    expect(erased.erasedAt).not.toBeNull();

    for (const actor of ['admin', 'superAdmin'] as Actor[]) {
      await send('patch', `/users/${users.employee.id}`, actor, {
        displayName: `Renamed by ${actor}`,
        regionId,
        departmentId,
      }).expect(200);
      await send('put', `/users/${users.employee.id}/line-managers`, actor, {
        primaryId: users.manager.id,
        secondaryIds: [],
      }).expect(200);
      await send('patch', `/users/${users.employee.id}/mfa-required`, actor, {
        required: actor === 'admin',
      }).expect(200);
      const reset = await send(
        'post',
        `/auth/accounts/${users.employee.id}/reset-password`,
        actor,
      );
      expect(reset.status).toBeLessThan(300);
      await send(
        'put',
        `/organization/departments/${departmentId}/head`,
        actor,
        {
          userId: users.manager.id,
        },
      ).expect(200);
    }
    await send('patch', `/users/${users.agent.id}/role`, 'admin', {
      role: 'EMPLOYEE',
    }).expect(200);
    expect(
      await db.user.findUniqueOrThrow({ where: { id: users.employee.id } }),
    ).toMatchObject({ displayName: 'Renamed by superAdmin', regionId });
  });

  it('archives a department and a region an erased person belonged to, and runs role-wide and retention updates around erased accounts', async () => {
    await erase('leo');
    await db.user
      .create({
        data: {
          email: `legacy-${prefix}@erased.invalid`,
          displayName: 'Former user legacy',
          status: 'INACTIVE',
          erasedAt: new Date(),
          regionId,
          departmentId,
        },
      })
      .then((legacy) => (users.legacy = legacy));
    for (const actor of ['admin', 'superAdmin'] as Actor[]) {
      const status = (archived: boolean) =>
        archived ? 'archive' : 'reactivate';
      for (const archived of [true, false]) {
        const department = await send(
          'post',
          `/organization/departments/${departmentId}/${status(archived)}`,
          actor,
        );
        expect(department.status).toBeLessThan(300);
        const region = await send(
          'post',
          `/organization/regions/${regionId}/${status(archived)}`,
          actor,
        );
        expect(region.status).toBeLessThan(300);
      }
    }
    const settings = await db.systemSettings.findUnique({ where: { id: 1 } });
    for (const required of [true, false])
      await send('put', '/settings', 'admin', {
        mfaRequiredEmployees: required,
        mfaRequiredAgents: required,
      }).expect(200);
    await send('put', '/settings', 'admin', {
      mfaRequiredEmployees: settings?.mfaRequiredEmployees ?? false,
      mfaRequiredAgents: settings?.mfaRequiredAgents ?? false,
    }).expect(200);
    await expect(app.get(RetentionService).run()).resolves.toBeDefined();
    expect(
      await db.user.findUniqueOrThrow({ where: { id: users.legacy.id } }),
    ).toMatchObject({ regionId, departmentId });
  });
});
