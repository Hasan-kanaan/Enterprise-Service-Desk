import { nextCode, setUpMfa } from './mfa-helpers';
import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';

import request from 'supertest';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, UserRole, type User } from '../generated/prisma/client';
import { LimitPolicies } from '../src/limits/limit-policies';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureTestSecurity } from './security-test-app';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as bcrypt from 'bcryptjs';
import type { Server } from 'node:http';

type Login = { accessToken: string; user: { passwordChangeRequired: boolean } };

describe('Account activation and recovery (isolated PostgreSQL + fake mail)', () => {
  const mail = new FakeMailProvider();
  const schema = `hardening_${randomUUID().replaceAll('-', '')}`;
  const sql = new Client({ connectionString: process.env.TEST_DATABASE_URL });
  const secret = 'test-bootstrap-9xQ4rT7vB2nM6pL8-fixture';
  const originalSecret = process.env.INITIAL_SETUP_SECRET;
  const originalStorage = process.env.ATTACHMENT_STORAGE_DIR;
  let app: NestExpressApplication<Server>, db: PrismaClient, directory: string;
  const password = 'InitialPassword123!';
  const nextPassword = 'ReplacementPassword456!';
  const post = (path: string, token?: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Origin', 'http://localhost:3000')
      .set('Authorization', token ? `Bearer ${token}` : '');
  // Signs in all the way: admins set up an authenticator on first sign-in,
  // and enter its next code after that.
  const authenticators = new Map<number, string>();
  const login = async (user: User, value = password) => {
    let response = await post('/auth/login')
      .send({ email: user.email, password: value })
      .expect(201);
    const first = response.body as Login & {
      mfaRequired?: true;
      challenge?: string;
      user?: { mfaSetupRequired?: boolean };
    };
    if (first.mfaRequired)
      response = await post('/auth/login/mfa')
        .send({
          challenge: first.challenge,
          code: await nextCode(db, user.id, authenticators.get(user.id)!),
        })
        .expect(201);
    else if (first.user?.mfaSetupRequired)
      authenticators.set(
        user.id,
        (await setUpMfa(post, first.accessToken, mail)).secret,
      );
    return {
      token: (response.body as Login).accessToken,
      cookie: response.headers['set-cookie'] as unknown as string[],
      body: response.body as Login,
    };
  };
  const seed = async (role: UserRole) =>
    db.user.create({
      data: {
        displayName: randomUUID(),
        email: `${randomUUID()}@example.test`,
        role,
        password: await bcrypt.hash(password, 10),
        activatedAt: new Date(),
      },
    });
  beforeAll(async () => {
    await sql.connect();
    await sql.query(`CREATE SCHEMA "${schema}"`);
    await sql.query(`SET search_path TO "${schema}"`);
    for (const migration of readdirSync(join(__dirname, '../prisma/migrations'))
      .filter((name) => /^\d/.test(name))
      .sort()) {
      if (migration === '20260927180000_account_activation')
        await sql.query(
          'INSERT INTO "User" (username, email, password, "updatedAt", "passwordChangeRequired") VALUES ($1, $2, $3, NOW(), true)',
          ['legacy', 'legacy@example.test', await bcrypt.hash(password, 10)],
        );
      if (migration === '20261011120000_remove_username') {
        await sql.query(`INSERT INTO "User" (username, email, "displayName", "updatedAt") VALUES
          ('old-valid', 'valid-name@example.test', 'Valid Name', NOW()),
          ('old-blank', 'blank-name@example.test', '   ', NOW())`);
      }
      if (migration === '20260927180000_user_sessions')
        await sql.query(
          `INSERT INTO "RefreshToken" ("tokenHash", "userId", "expiresAt") SELECT 'legacy-refresh-digest', id, NOW() + INTERVAL '7 days' FROM "User" WHERE email = 'legacy@example.test'`,
        );
      await sql.query(
        readFileSync(
          join(__dirname, '../prisma/migrations', migration, 'migration.sql'),
          'utf8',
        ),
      );
    }
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
    });
    directory = await mkdtemp(join(tmpdir(), 'eds-hardening-'));
    process.env.INITIAL_SETUP_SECRET = secret;
    process.env.ATTACHMENT_STORAGE_DIR = directory;
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(MailProvider)
      .useValue(mail)
      .compile();
    app = module.createNestApplication<NestExpressApplication<Server>>({
      bodyParser: false,
    });
    configureTestSecurity(app);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
    await sql.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await sql.end();
    if (directory) await rm(directory, { recursive: true, force: true });
    if (originalSecret === undefined) delete process.env.INITIAL_SETUP_SECRET;
    else process.env.INITIAL_SETUP_SECRET = originalSecret;
    if (originalStorage === undefined)
      delete process.env.ATTACHMENT_STORAGE_DIR;
    else process.env.ATTACHMENT_STORAGE_DIR = originalStorage;
  });

  it('migrates legacy credentials truthfully and preserves forced-change compatibility', async () => {
    const legacy = await db.user.findUniqueOrThrow({
      where: { email: 'legacy@example.test' },
    });
    const oldRefresh = await db.refreshToken.findUniqueOrThrow({
      where: { tokenHash: 'legacy-refresh-digest' },
    });
    expect(oldRefresh.sessionId).toBeNull();
    expect(oldRefresh.revokedAt).not.toBeNull();
    expect(await db.userSession.count({ where: { userId: legacy.id } })).toBe(
      0,
    );
    expect(
      (
        await db.user.findUniqueOrThrow({
          where: { email: 'valid-name@example.test' },
        })
      ).displayName,
    ).toBe('Valid Name');
    expect(
      (
        await db.user.findUniqueOrThrow({
          where: { email: 'blank-name@example.test' },
        })
      ).displayName,
    ).toBe('old-blank');
    expect(legacy.displayName).toBe('legacy');
    expect(legacy).not.toHaveProperty('username');
    expect(legacy.activatedAt).toEqual(legacy.createdAt);
    expect(legacy.emailVerifiedAt).toBeNull();
    const session = await login(legacy);
    expect(session.body.user.passwordChangeRequired).toBe(true);
    expect(session.body.user).not.toHaveProperty('username');
    await request(app.getHttpServer())
      .get('/ticket-options')
      .set('Authorization', `Bearer ${session.token}`)
      .expect(403);
    await post('/auth/password', session.token)
      .send({ currentPassword: password, newPassword: nextPassword })
      .expect(201);
    expect(
      (await login(legacy, nextPassword)).body.user.passwordChangeRequired,
    ).toBe(false);
    expect(mail.messages.at(-1)).toMatchObject({
      type: 'changed',
      email: legacy.email,
    });
  });
  it('does not send email for ordinary ticket events', async () => {
    const employee = await seed('EMPLOYEE');
    const session = await login(employee);
    const category = await db.ticketCategory.create({
      data: { name: randomUUID() },
    });
    const count = mail.messages.length;
    await post('/tickets', session.token)
      .send({
        clientRequestId: randomUUID(),
        title: 'Ordinary ticket',
        description: 'Test',
        categoryId: category.id,
        allRegions: true,
        allDepartments: true,
        affectedRegionIds: [],
        affectedDepartmentIds: [],
      })
      .expect(201);
    expect(mail.messages).toHaveLength(count);
  });
  const provision = async (role: UserRole = 'EMPLOYEE') => {
    const admin = await seed('ADMIN');
    const session = await login(admin);
    const email = `${randomUUID()}@example.test`;
    const response = await post('/auth/accounts', session.token)
      .send({
        email,
        role,
        displayName: 'Test User',
        jobTitle: 'Employee',
        phoneNumber: '+961 (70) 123-456',
      })
      .expect(201);
    const body = response.body as { user: { id: number }; delivery: string };
    expect(body.delivery).toBe('SENT');
    expect(JSON.stringify(body)).not.toContain(mail.token(email, 'activation'));
    const user = await db.user.findUniqueOrThrow({
      where: { id: body.user.id },
    });
    expect(user).toMatchObject({
      password: null,
      activatedAt: null,
      emailVerifiedAt: null,
      phoneNumber: '+96170123456',
      phoneVerifiedAt: null,
      status: 'ACTIVE',
    });
    return user;
  };
  const expireCooldown = (id: number) =>
    db.accountActionToken.updateMany({
      where: { userId: id },
      data: { createdAt: new Date(Date.now() - 61000) },
    });
  it('provisions pending users, verifies email on activation, never auto logs in, rejects replay and wrong purpose', async () => {
    const user = await provision();
    await post('/auth/login').send({ email: user.email, password }).expect(401);
    const token = mail.token(user.email, 'activation');
    const stored = await db.accountActionToken.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.tokenHash).toHaveLength(64);
    await post('/auth/reset-password')
      .send({ token, newPassword: password })
      .expect(400);
    await post('/auth/activate')
      .send({ token, newPassword: 'short' })
      .expect(400);
    // Common passwords and the person's own name are refused, any case;
    // the link stays usable.
    const common = await post('/auth/activate')
      .send({ token, newPassword: 'BASEBALL1' })
      .expect(400);
    expect((common.body as { message: string }).message).toBe(
      'This password is too common. Choose one that is harder to guess.',
    );
    const named = await post('/auth/activate')
      .send({ token, newPassword: 'my-USER-is-long-9' })
      .expect(400);
    expect((named.body as { message: string }).message).toMatch(
      /^Your password must not contain "user.*", which is part of your name or email address\.$/,
    );
    const usable = async (action = 'activate', value = token) =>
      (
        await post('/auth/link-check')
          .send({ action, token: value })
          .expect(200)
      ).body as unknown;
    expect(await usable()).toEqual({ usable: true });
    expect(await usable('reset-password')).toEqual({ usable: false });
    expect(await usable('activate', 'nonsense')).toEqual({ usable: false });
    await post('/auth/link-check').send({ action: 'other', token }).expect(400);
    const response = await post('/auth/activate')
      .send({ token, newPassword: password })
      .expect(201);
    expect(await usable()).toEqual({ usable: false });
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).not.toHaveProperty('accessToken');
    const activated = await db.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(activated.activatedAt).toBeInstanceOf(Date);
    expect(activated.emailVerifiedAt).toBeInstanceOf(Date);
    expect(await bcrypt.compare(password, activated.password!)).toBe(true);
    await post('/auth/activate')
      .send({ token, newPassword: password })
      .expect(400);
    await login(user);
  });
  it('enforces expiry, replacement and durable cooldown for activation', async () => {
    const user = await provision();
    const old = mail.token(user.email, 'activation');
    const count = mail.messages.length;
    await post('/auth/resend-activation')
      .send({ email: user.email })
      .expect(201);
    expect(mail.messages).toHaveLength(count);
    await expireCooldown(user.id);
    await post('/auth/resend-activation')
      .send({ email: user.email })
      .expect(201);
    const replacement = mail.token(user.email, 'activation');
    expect(replacement).not.toBe(old);
    await post('/auth/activate')
      .send({ token: old, newPassword: password })
      .expect(400);
    await db.accountActionToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(0) },
    });
    await post('/auth/activate')
      .send({ token: replacement, newPassword: password })
      .expect(400);
  });
  it('returns identical public results for unknown, pending, inactive and eligible users; limits repeat emails', async () => {
    const active = await seed('SUPER_ADMIN');
    const inactive = await seed('EMPLOYEE');
    await db.user.update({
      where: { id: inactive.id },
      data: { status: 'INACTIVE' },
    });
    const pending = await provision();
    const before = mail.messages.length;
    const responses: unknown[] = [];
    for (const email of [
      active.email,
      inactive.email,
      pending.email,
      'unknown@example.test',
      active.email,
    ]) {
      responses.push(
        (await post('/auth/forgot-password').send({ email }).expect(201))
          .body as unknown,
      );
    }
    for (const response of responses) expect(response).toEqual(responses[0]);
    expect(mail.messages).toHaveLength(before + 1);
    expect(mail.messages.at(-1)?.email).toBe(active.email);
  });
  it('atomically resets credentials and invalidates every device without auto-login; sends notice', async () => {
    const user = await seed('EMPLOYEE');
    const devices = [await login(user), await login(user)];
    await post('/auth/forgot-password').send({ email: user.email }).expect(201);
    const token = mail.token(user.email, 'reset');
    const response = await post('/auth/reset-password')
      .send({ token, newPassword: nextPassword })
      .expect(201);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.body).not.toHaveProperty('accessToken');
    expect(mail.messages.at(-1)).toMatchObject({
      type: 'changed',
      email: user.email,
    });
    await post('/auth/reset-password')
      .send({ token, newPassword: password })
      .expect(400);
    await post('/auth/login').send({ email: user.email, password }).expect(401);
    for (const device of devices) {
      await post('/auth/refresh').set('Cookie', device.cookie).expect(401);
      await request(app.getHttpServer())
        .get('/users/profile')
        .set('Authorization', `Bearer ${device.token}`)
        .expect(401);
    }
    expect(
      await db.userSession.count({
        where: { userId: user.id, revokedAt: null },
      }),
    ).toBe(0);
    await login(user, nextPassword);
  });
  it('refuses common and personal passwords on reset and change', async () => {
    const user = await provision();
    await post('/auth/activate')
      .send({
        token: mail.token(user.email, 'activation'),
        newPassword: password,
      })
      .expect(201);
    await expireCooldown(user.id);
    await post('/auth/forgot-password').send({ email: user.email }).expect(201);
    const token = mail.token(user.email, 'reset');
    const local = user.email.split('@')[0];
    await post('/auth/reset-password')
      .send({ token, newPassword: `X${local.toUpperCase()}!` })
      .expect(400);
    await post('/auth/reset-password')
      .send({ token, newPassword: 'qwertyuiop' })
      .expect(400);
    for (const newPassword of ['password123!', 'Password2026', '1Welcome2026!'])
      await post('/auth/reset-password')
        .send({ token, newPassword })
        .expect(400);
    // Short name parts (under 4 letters) don't count.
    await db.user.update({
      where: { id: user.id },
      data: { displayName: 'Al Bo' },
    });
    await post('/auth/reset-password')
      .send({ token, newPassword: 'al-bo-River-Stone-8' })
      .expect(201);
    const session = await login(user, 'al-bo-River-Stone-8');
    const changed = await post('/auth/password', session.token)
      .send({
        currentPassword: 'al-bo-River-Stone-8',
        newPassword: 'iloveyou1',
      })
      .expect(400);
    expect((changed.body as { message: string }).message).toContain(
      'too common',
    );
  });
  it('rejects expired/revoked reset tokens and concurrent consumption has one winner', async () => {
    const user = await seed('EMPLOYEE');
    await post('/auth/forgot-password').send({ email: user.email }).expect(201);
    const old = mail.token(user.email, 'reset');
    await db.accountActionToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(0) },
    });
    await post('/auth/reset-password')
      .send({ token: old, newPassword: nextPassword })
      .expect(400);
    await expireCooldown(user.id);
    await post('/auth/forgot-password').send({ email: user.email }).expect(201);
    await post('/auth/reset-password')
      .send({ token: old, newPassword: nextPassword })
      .expect(400);
    const token = mail.token(user.email, 'reset');
    const results = await Promise.all(
      [1, 2].map(() =>
        post('/auth/reset-password').send({ token, newPassword: nextPassword }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [201, 400, 409].includes(r.status))).toBe(true);
  });
  it('keeps provisioned accounts and changed credentials when delivery fails, hides public failures', async () => {
    const admin = await seed('ADMIN');
    const actor = await login(admin);
    mail.fail = true;
    try {
      const email = `${randomUUID()}@example.test`;
      const created = await post('/auth/accounts', actor.token)
        .send({
          displayName: 'Test User',
          jobTitle: 'Employee',

          email,
          role: 'EMPLOYEE',
        })
        .expect(201);
      expect((created.body as { delivery: string }).delivery).toBe('FAILED');
      expect(await db.user.findUnique({ where: { email } })).toMatchObject({
        activatedAt: null,
      });
      await post('/auth/forgot-password')
        .send({ email: admin.email })
        .expect(201);
      await post('/auth/password', actor.token)
        .send({ currentPassword: password, newPassword: nextPassword })
        .expect(201);
      await login(admin, nextPassword);
    } finally {
      mail.fail = false;
    }
  });
  it('rejects administrator password fields and invalid phone values', async () => {
    const admin = await seed('ADMIN');
    const actor = await login(admin);
    for (const extra of [
      { password },
      { phoneNumber: '70123456' },
      { phoneNumber: '+00012345678' },
      { phoneVerifiedAt: new Date().toISOString() },
    ]) {
      await post('/auth/accounts', actor.token)
        .send({
          displayName: randomUUID(),
          email: `${randomUUID()}@example.test`,
          role: 'EMPLOYEE',
          ...extra,
        })
        .expect(400);
    }
  });
  it('keeps stable sessions through atomic rotation and scopes revocation to the owner', async () => {
    const owner = await seed('EMPLOYEE');
    const foreign = await login(await seed('EMPLOYEE'));
    const a = await login(owner),
      b = await login(owner);
    const get = (token: string) =>
      request(app.getHttpServer())
        .get('/auth/sessions')
        .set('Authorization', `Bearer ${token}`);
    const claims = JSON.parse(
      Buffer.from(a.token.split('.')[1], 'base64url').toString(),
    ) as { sid: string };
    expect(Object.keys(claims).sort()).toEqual([
      'exp',
      'iat',
      'sessionVersion',
      'sid',
      'sub',
    ]);
    const list = await get(a.token).expect(200);
    const rows = list.body as { id: string; current: boolean }[];
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.current).map((row) => row.id)).toEqual([
      claims.sid,
    ]);
    expect(Object.keys(rows[0]).sort()).toEqual([
      'createdAt',
      'current',
      'deviceLabel',
      'id',
      'lastUsedAt',
    ]);
    const rotated = await post('/auth/refresh')
      .set('Cookie', a.cookie)
      .expect(201);
    expect(
      (
        JSON.parse(
          Buffer.from(
            (rotated.body as Login).accessToken.split('.')[1],
            'base64url',
          ).toString(),
        ) as { sid: string }
      ).sid,
    ).toBe(claims.sid);
    expect(await db.userSession.count({ where: { userId: owner.id } })).toBe(2);
    await request(app.getHttpServer())
      .delete(`/auth/sessions/${claims.sid}`)
      .set('Authorization', `Bearer ${foreign.token}`)
      .expect(404);
    await get(a.token).expect(200);
    const otherId = rows.find((row) => !row.current)!.id;
    await request(app.getHttpServer())
      .delete(`/auth/sessions/${otherId}`)
      .set('Authorization', `Bearer ${a.token}`)
      .expect(200);
    await get(b.token).expect(401);
    await post('/auth/refresh').set('Cookie', b.cookie).expect(401);
    const c = await login(owner);
    await post('/auth/sessions/logout-others', a.token).expect(201);
    await get(c.token).expect(401);
    await post('/auth/refresh').set('Cookie', c.cookie).expect(401);
    await get(a.token).expect(200);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: owner.id } }))
        .sessionVersion,
    ).toBe(owner.sessionVersion);
    await post('/auth/logout')
      .set('Cookie', rotated.headers['set-cookie'] as unknown as string[])
      .expect(201);
    await get(a.token).expect(401);
    await post('/auth/refresh')
      .set('Cookie', rotated.headers['set-cookie'] as unknown as string[])
      .expect(401);
  });

  it('accepts concurrent rotations in one session and revokes current access immediately', async () => {
    const owner = await seed('EMPLOYEE');
    const a = await login(owner);
    const responses = await Promise.all([
      post('/auth/refresh').set('Cookie', a.cookie),
      post('/auth/refresh').set('Cookie', a.cookie),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const sid = (
      await db.userSession.findFirstOrThrow({ where: { userId: owner.id } })
    ).id;
    await request(app.getHttpServer())
      .delete(`/auth/sessions/${sid}`)
      .set('Authorization', `Bearer ${a.token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/auth/sessions')
      .set('Authorization', `Bearer ${a.token}`)
      .expect(401);
    await post('/auth/refresh')
      .set(
        'Cookie',
        responses.find((response) => response.status === 201)!.headers[
          'set-cookie'
        ] as unknown as string[],
      )
      .expect(401);
  });

  describe('a refresh token that was just replaced', () => {
    const cookieOf = (response: request.Response) =>
      response.headers['set-cookie'] as unknown as string[];
    const refresh = (cookie: string[]) =>
      post('/auth/refresh').set('Cookie', cookie);
    const accepted = async (cookie: string[]) =>
      cookieOf(await refresh(cookie).expect(201));
    const refused = (cookie: string[]) => refresh(cookie).expect(401);
    const signedIn = async (role: UserRole = 'EMPLOYEE') => {
      const owner = await seed(role);
      const session = await login(owner);
      const { id: sid } = await db.userSession.findFirstOrThrow({
        where: { userId: owner.id },
      });
      return { owner, sid, ...session };
    };
    const firstReplaced = (sid: string) =>
      db.refreshToken.findFirstOrThrow({
        where: { sessionId: sid, replacedAt: { not: null } },
        orderBy: { id: 'asc' },
      });
    const replacedAgo = async (sid: string, ms: number) => {
      const token = await firstReplaced(sid);
      const at = new Date(Date.now() - ms);
      await db.refreshToken.update({
        where: { id: token.id },
        data: { replacedAt: at, revokedAt: at },
      });
    };

    it('continues the same session after a lost answer, without a second sign-in entry', async () => {
      const { owner, sid, cookie } = await signedIn();
      await accepted(cookie);
      const second = await accepted(cookie);
      const third = await accepted(second);
      const response = await refresh(third).expect(201);
      const claims = JSON.parse(
        Buffer.from(
          (response.body as Login).accessToken.split('.')[1],
          'base64url',
        ).toString(),
      ) as { sid: string };
      expect(claims.sid).toBe(sid);
      expect(await db.userSession.count({ where: { userId: owner.id } })).toBe(
        1,
      );
      expect(
        await db.auditEvent.count({
          where: { action: 'auth.sign_in', entityId: String(owner.id) },
        }),
      ).toBe(1);
    });

    it('keeps the replacements side by side: a late answer still works, and the first one used cancels the others', async () => {
      const { sid, cookie } = await signedIn();
      const late = await accepted(cookie);
      const newer = await accepted(cookie);
      const newest = await accepted(cookie);
      const open = () =>
        db.refreshToken.count({ where: { sessionId: sid, revokedAt: null } });
      expect(await open()).toBe(3);
      const next = await accepted(late);
      expect(await open()).toBe(1);
      await refused(newer);
      await refused(newest);
      await refused(cookie);
      await accepted(next);
    });

    it('refuses the old token once a replacement was used', async () => {
      const { cookie } = await signedIn();
      const next = await accepted(cookie);
      const last = await accepted(next);
      await refused(cookie);
      await accepted(last);
    });

    it.each([2, 5])(
      'keeps the person signed in through %i fast reloads whose answers are lost',
      async (reloads) => {
        const { cookie } = await signedIn();
        for (let reload = 0; reload < reloads; reload++) await accepted(cookie);
        await accepted(await accepted(cookie));
      },
    );

    it.each([2, 5])('accepts %i parallel requests', async (amount) => {
      for (let round = 0; round < 5; round++) {
        const { cookie } = await signedIn();
        const answers = await Promise.all(
          Array.from({ length: amount }, () => refresh(cookie)),
        );
        expect(answers.map((answer) => answer.status)).toEqual(
          Array(amount).fill(201),
        );
        await accepted(cookieOf(answers[amount - 1]));
        await refused(cookieOf(answers[0]));
      }
    });

    it('lets only one of two replacements win when both are used at once', async () => {
      const { sid, cookie } = await signedIn();
      const replacements = [await accepted(cookie), await accepted(cookie)];
      const answers = await Promise.all(replacements.map((c) => refresh(c)));
      expect(answers.map((answer) => answer.status).sort()).toEqual([201, 401]);
      expect(
        await db.refreshToken.count({
          where: { sessionId: sid, revokedAt: null },
        }),
      ).toBe(1);
      await accepted(
        cookieOf(answers.find((answer) => answer.status === 201)!),
      );
    });

    it('accepts it just before 10 seconds and refuses it just after, counted from the first replacement', async () => {
      const { sid, cookie } = await signedIn();
      await accepted(cookie);
      const first = await firstReplaced(sid);
      await accepted(cookie);
      expect((await firstReplaced(sid)).replacedAt).toEqual(first.replacedAt);
      await replacedAgo(sid, 9_000);
      const last = await accepted(cookie);
      await replacedAgo(sid, 10_000);
      await refused(cookie);
      await accepted(last);
    });

    it('follows the same expiry rules', async () => {
      const { sid, cookie } = await signedIn();
      await accepted(cookie);
      const token = await firstReplaced(sid);
      await db.refreshToken.update({
        where: { id: token.id },
        data: { expiresAt: new Date(Date.now() - 1) },
      });
      await refused(cookie);
    });

    it('never revives a token that was cancelled without being replaced', async () => {
      const { sid, cookie } = await signedIn();
      await db.refreshToken.updateMany({
        where: { sessionId: sid },
        data: { revokedAt: new Date() },
      });
      await refused(cookie);
    });

    type Ending = (session: {
      owner: User;
      sid: string;
      token: string;
      cookie: string[];
      replacements: string[][];
    }) => Promise<unknown>;
    const api = (method: 'patch' | 'delete', path: string, token: string) =>
      request(app.getHttpServer())
        [method](path)
        .set('Origin', 'http://localhost:3000')
        .set('Authorization', `Bearer ${token}`);
    const endings: [string, Ending][] = [
      [
        'a sign-out with the old cookie',
        ({ cookie }) => post('/auth/logout').set('Cookie', cookie).expect(201),
      ],
      [
        'a sign-out with one of the replacements',
        ({ replacements }) =>
          post('/auth/logout').set('Cookie', replacements[0]).expect(201),
      ],
      [
        'a password change',
        ({ token }) =>
          post('/auth/password', token)
            .send({ currentPassword: password, newPassword: nextPassword })
            .expect(201),
      ],
      [
        'a password reset',
        async ({ owner }) => {
          await post('/auth/forgot-password')
            .send({ email: owner.email })
            .expect(201);
          await post('/auth/reset-password')
            .send({
              token: mail.token(owner.email, 'reset'),
              newPassword: nextPassword,
            })
            .expect(201);
        },
      ],
      [
        'a deactivation',
        async ({ owner }) =>
          api(
            'patch',
            `/users/${owner.id}/status`,
            (await login(await seed('ADMIN'))).token,
          )
            .send({ status: 'INACTIVE' })
            .expect(200),
      ],
      [
        'a role change',
        async ({ owner }) =>
          api(
            'patch',
            `/users/${owner.id}/role`,
            (await login(await seed('ADMIN'))).token,
          )
            .send({ role: 'AGENT' })
            .expect(200),
      ],
      [
        'ending the session from the sessions list',
        ({ sid, token }) =>
          api('delete', `/auth/sessions/${sid}`, token).expect(200),
      ],
      [
        'ending all other sessions',
        async ({ owner }) =>
          post(
            '/auth/sessions/logout-others',
            (await login(owner)).token,
          ).expect(201),
      ],
      [
        'setting up two-step sign-in on another device',
        async ({ owner }) => setUpMfa(post, (await login(owner)).token, mail),
      ],
      [
        'requiring two-step sign-in',
        async ({ owner }) =>
          api(
            'patch',
            `/users/${owner.id}/mfa-required`,
            (await login(await seed('ADMIN'))).token,
          )
            .send({ required: true })
            .expect(200),
      ],
    ];
    it.each(endings)('is refused at once after %s', async (_name, end) => {
      const session = await signedIn();
      const replacements = [
        await accepted(session.cookie),
        await accepted(session.cookie),
      ];
      await end({ ...session, replacements });
      for (const cookie of [session.cookie, ...replacements])
        await refused(cookie);
      expect(
        await db.refreshToken.count({
          where: { sessionId: session.sid, revokedAt: null },
        }),
      ).toBe(0);
    });
  });

  it('throttles normalized real and missing identities equally, resetting after successful login', async () => {
    const policies: LimitPolicies = app.get(LimitPolicies);
    const { freeAttempts } = policies.signInFromOnePlace;
    policies.signInFromOnePlace.freeAttempts = 5;
    const owner = await seed('EMPLOYEE');
    for (const email of [owner.email, `${randomUUID()}@example.test`]) {
      for (let attempt = 0; attempt < 5; attempt++)
        await post('/auth/login')
          .send({
            email: attempt % 2 ? email.toUpperCase() : email,
            password: 'Incorrect123!',
          })
          .expect(401);
      const blocked = await post('/auth/login')
        .send({ email, password })
        .expect(429);
      expect(blocked.headers['retry-after']).toBeDefined();
    }
    const fresh = await seed('EMPLOYEE');
    for (let attempt = 0; attempt < 4; attempt++)
      await post('/auth/login')
        .send({ email: fresh.email, password: 'Incorrect123!' })
        .expect(401);
    await login(fresh);
    await login(fresh);
    policies.signInFromOnePlace.freeAttempts = freeAttempts;
  });
  it('deactivation revokes every persistent session and reactivation requires fresh login', async () => {
    const admin = await login(await seed('ADMIN'));
    const owner = await seed('EMPLOYEE');
    const devices = [await login(owner), await login(owner)];
    for (const status of ['INACTIVE', 'ACTIVE']) {
      await request(app.getHttpServer())
        .patch(`/users/${owner.id}/status`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ status })
        .expect(200);
      for (const device of devices) {
        await request(app.getHttpServer())
          .get('/auth/sessions')
          .set('Authorization', `Bearer ${device.token}`)
          .expect(401);
        await post('/auth/refresh').set('Cookie', device.cookie).expect(401);
      }
    }
    expect(
      await db.userSession.count({
        where: { userId: owner.id, revokedAt: null },
      }),
    ).toBe(0);
    await login(owner);
  });

  it('bounds last-active writes and excludes expired or revoked sessions', async () => {
    const owner = await seed('EMPLOYEE');
    const a = await login(owner);
    const initial = await db.userSession.findFirstOrThrow({
      where: { userId: owner.id },
    });
    const rotation = await post('/auth/refresh')
      .set('Cookie', a.cookie)
      .expect(201);
    expect(
      (await db.userSession.findUniqueOrThrow({ where: { id: initial.id } }))
        .lastUsedAt,
    ).toEqual(initial.lastUsedAt);
    await db.userSession.update({
      where: { id: initial.id },
      data: { lastUsedAt: new Date(Date.now() - 120000) },
    });
    await post('/auth/refresh')
      .set('Cookie', rotation.headers['set-cookie'] as unknown as string[])
      .expect(201);
    expect(
      (
        await db.userSession.findUniqueOrThrow({ where: { id: initial.id } })
      ).lastUsedAt.getTime(),
    ).toBeGreaterThan(initial.lastUsedAt.getTime());
    await db.refreshToken.updateMany({
      where: { sessionId: initial.id },
      data: { expiresAt: new Date(0) },
    });
    const response = await request(app.getHttpServer())
      .get('/auth/sessions')
      .set('Authorization', `Bearer ${a.token}`)
      .expect(200);
    expect(response.body).toEqual([]);
  });
});
