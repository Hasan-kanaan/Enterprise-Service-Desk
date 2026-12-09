import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { User, UserRole } from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';
import { codeFor, nextCode, setUpMfa } from './mfa-helpers';

type Tokens = {
  accessToken?: string;
  mfaRequired?: true;
  challenge?: string;
  recoveryCodesLeft?: number;
  user?: { mfaSetupRequired: boolean; role: UserRole };
};

describe('Two-step sign-in (PostgreSQL and HTTP)', () => {
  let app: NestExpressApplication<Server>;
  let db: PrismaService;
  const mail = new FakeMailProvider();
  const password = 'Two-step-Password-123!';
  const created: number[] = [];
  const post = (path: string, token?: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Origin', 'http://localhost:3000')
      .set('Authorization', token ? `Bearer ${token}` : '');
  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);
  const seed = async (role: UserRole) => {
    const user = await db.user.create({
      data: {
        displayName: `MFA ${role} ${randomUUID().slice(0, 8)}`,
        email: `mfa-${randomUUID()}@example.test`,
        role,
        password: await bcrypt.hash(password, 4),
        activatedAt: new Date(),
      },
    });
    created.push(user.id);
    return user;
  };
  const login = async (user: User) => {
    const response = await post('/auth/login')
      .send({ email: user.email, password })
      .expect(201);
    return {
      body: response.body as Tokens,
      cookie: response.headers['set-cookie'] as unknown as string[] | undefined,
    };
  };
  /** A signed-in admin or super admin with an authenticator. */
  const signedInWithMfa = async (role: UserRole) => {
    const user = await seed(role);
    const token = (await login(user)).body.accessToken!;
    const mfa = await setUpMfa(post, token);
    return { user, token, ...mfa };
  };
  const signInWithCode = async (user: User, code: string) => {
    const { body } = await login(user);
    expect(body.mfaRequired).toBe(true);
    return post('/auth/login/mfa').send({ challenge: body.challenge, code });
  };
  const mailTo = (user: User, subject: string) =>
    mail.messages.filter(
      (m) => m.email === user.email && m.subject === subject,
    );

  beforeAll(async () => {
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
  });
  afterAll(async () => {
    try {
      if (db) {
        await db.accountActionToken.deleteMany({
          where: { userId: { in: created } },
        });
        await removeFixtures(db, { users: created });
      }
    } finally {
      await app?.close();
    }
  });

  it('makes an admin set up an authenticator before anything else', async () => {
    const admin = await seed('ADMIN');
    const first = await login(admin);
    expect(first.body.user?.mfaSetupRequired).toBe(true);
    const token = first.body.accessToken!;
    const second = (await login(admin)).body.accessToken!;

    const blocked = await get('/users', token).expect(403);
    expect((blocked.body as { message: string }).message).toBe(
      'Set up two-step sign-in before continuing',
    );
    await get('/system-health', token).expect(403);
    await post('/auth/mfa/disable', token).send({ code: '123456' }).expect(403);
    const profile = await get('/users/profile', token).expect(200);
    expect(
      (profile.body as { user: { mfaSetupRequired: boolean } }).user
        .mfaSetupRequired,
    ).toBe(true);
    expect((await get('/auth/mfa', token).expect(200)).body).toMatchObject({
      required: true,
      enabled: false,
    });

    const started = await post('/auth/mfa/setup', token).send({}).expect(200);
    const { secret, uri } = started.body as { secret: string; uri: string };
    expect(uri).toContain(`secret=${secret}`);
    const stored = await db.userMfa.findUniqueOrThrow({
      where: { userId: admin.id },
    });
    expect(stored.secret).toBeNull();
    expect(Buffer.from(stored.pendingSecret!).toString()).not.toContain(secret);

    await post('/auth/mfa/setup/confirm', token)
      .send({ code: codeFor(secret, 3) })
      .expect(400);
    const confirmed = await post('/auth/mfa/setup/confirm', token)
      .send({ code: codeFor(secret) })
      .expect(200);
    const { recoveryCodes } = confirmed.body as { recoveryCodes: string[] };
    expect(recoveryCodes).toHaveLength(10);
    const hashes = await db.mfaRecoveryCode.findMany({
      where: { userId: admin.id },
    });
    expect(hashes).toHaveLength(10);
    expect(hashes.map((h) => h.codeHash)).not.toContain(recoveryCodes[0]);

    // The same token now works; the other session waiting for setup is gone.
    await get('/users?limit=5', token).expect(200);
    await get('/users/profile', second).expect(401);
    const session = await db.userSession.findFirstOrThrow({
      where: { userId: admin.id, revokedAt: null },
    });
    expect(session).toMatchObject({ mfaSetupRequired: false });
    expect(session.mfaVerifiedAt).toBeInstanceOf(Date);
    expect(mailTo(admin, 'Two-step sign-in turned on')).toHaveLength(1);
    expect(
      await db.auditEvent.count({
        where: { action: 'mfa.enabled', entityId: String(admin.id) },
      }),
    ).toBe(1);
  });

  it('signs in with a code only after the password, through a hashed single-use challenge', async () => {
    const { user, secret } = await signedInWithMfa('SUPER_ADMIN');
    const first = await login(user);
    expect(first.body).toMatchObject({ mfaRequired: true });
    expect(first.body.accessToken).toBeUndefined();
    expect(first.cookie).toBeUndefined();
    const challenge = first.body.challenge!;
    const row = await db.mfaLoginChallenge.findFirstOrThrow({
      where: { userId: user.id, consumedAt: null },
      orderBy: { id: 'desc' },
    });
    expect(row.tokenHash).not.toBe(challenge);
    expect(row.tokenHash).toBe(
      createHash('sha256').update(challenge).digest('hex'),
    );

    const wrong = await post('/auth/login/mfa')
      .send({
        challenge,
        code: '000000' === codeFor(secret) ? '111111' : '000000',
      })
      .expect(401);
    expect((wrong.body as { message: string }).message).toBe(
      'The code is not valid',
    );
    const code = await nextCode(db, user.id, secret);
    const signedIn = await post('/auth/login/mfa')
      .send({ challenge, code })
      .expect(201);
    const body = signedIn.body as Tokens;
    expect(body.accessToken).toEqual(expect.any(String));
    expect(signedIn.headers['set-cookie']).toBeDefined();
    await get('/users?limit=5', body.accessToken!).expect(200);

    // The challenge is spent, and the code can't be used again.
    await post('/auth/login/mfa').send({ challenge, code }).expect(401);
    const again = await signInWithCode(user, code);
    expect(again.status).toBe(401);
    expect((again.body as { message: string }).message).toBe(
      'This code was already used. Wait for the next one.',
    );

    // Five tries per challenge.
    const { body: next } = await login(user);
    for (let i = 0; i < 4; i++)
      await post('/auth/login/mfa')
        .send({ challenge: next.challenge, code: 'ABCDE-FGHJK' })
        .expect(401);
    const fifth = await post('/auth/login/mfa')
      .send({ challenge: next.challenge, code: 'ABCDE-FGHJK' })
      .expect(401);
    expect((fifth.body as { message: string }).message).toBe(
      'This sign-in step has expired. Sign in again.',
    );
    await post('/auth/login/mfa')
      .send({
        challenge: next.challenge,
        code: await nextCode(db, user.id, secret),
      })
      .expect(401);
  });

  it('accepts each recovery code once', async () => {
    const { user, recoveryCodes } = await signedInWithMfa('ADMIN');
    const used = await signInWithCode(user, recoveryCodes[0].toLowerCase());
    expect(used.status).toBe(201);
    expect((used.body as Tokens).recoveryCodesLeft).toBe(9);
    expect(mailTo(user, 'A recovery code was used')).toHaveLength(1);
    expect((await signInWithCode(user, recoveryCodes[0])).status).toBe(401);
    expect(
      await db.auditEvent.count({
        where: { action: 'mfa.recovery_code_used', entityId: String(user.id) },
      }),
    ).toBe(1);
  });

  it('locks codes for 15 minutes after 10 wrong ones in a row', async () => {
    const { user, secret } = await signedInWithMfa('ADMIN');
    for (let round = 0; round < 2; round++) {
      const { body } = await login(user);
      for (let i = 0; i < 4; i++) {
        const response = await post('/auth/login/mfa').send({
          challenge: body.challenge,
          code: 'ZZZZZ-ZZZZZ',
        });
        expect(response.status).toBe(401);
      }
    }
    const { body } = await login(user);
    await post('/auth/login/mfa')
      .send({ challenge: body.challenge, code: 'ZZZZZ-ZZZZZ' })
      .expect(401);
    const locked = await post('/auth/login/mfa')
      .send({ challenge: body.challenge, code: 'ZZZZZ-ZZZZZ' })
      .expect(429);
    expect((locked.body as { retryAfter: number }).retryAfter).toBeGreaterThan(
      800,
    );
    const right = await post('/auth/login/mfa').send({
      challenge: body.challenge,
      code: await nextCode(db, user.id, secret),
    });
    expect(right.status).toBe(429);
    expect(mailTo(user, 'Two-step sign-in locked')).toHaveLength(1);
    const mfa = await db.userMfa.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(mfa.lockedUntil!.getTime()).toBeGreaterThan(
      Date.now() + 14 * 60_000,
    );
    expect(
      await db.auditEvent.count({
        where: { action: 'mfa.locked', entityId: String(user.id) },
      }),
    ).toBe(1);
  });

  it('keeps the old authenticator until a new one is confirmed', async () => {
    const { user, token, secret } = await signedInWithMfa('ADMIN');
    await post('/auth/mfa/setup', token).send({}).expect(400);
    await post('/auth/mfa/setup', token).send({ code: '000001' }).expect(400);
    const started = await post('/auth/mfa/setup', token)
      .send({ code: await nextCode(db, user.id, secret) })
      .expect(200);
    const replacement = (started.body as { secret: string }).secret;
    expect(replacement).not.toBe(secret);

    // Not confirmed yet: the old app still signs in, the new one doesn't.
    expect(
      (await signInWithCode(user, await nextCode(db, user.id, replacement)))
        .status,
    ).toBe(401);
    expect(
      (await signInWithCode(user, await nextCode(db, user.id, secret))).status,
    ).toBe(201);

    const confirmed = await post('/auth/mfa/setup/confirm', token)
      .send({ code: codeFor(replacement) })
      .expect(200);
    expect(confirmed.body).toEqual({ enabled: true });
    expect(
      (await signInWithCode(user, await nextCode(db, user.id, secret))).status,
    ).toBe(401);
    expect(
      (await signInWithCode(user, await nextCode(db, user.id, replacement)))
        .status,
    ).toBe(201);
    expect(mailTo(user, 'Authenticator app replaced')).toHaveLength(1);
  });

  it('lets optional roles turn it off with a code, never admins', async () => {
    const admin = await signedInWithMfa('ADMIN');
    await post('/auth/mfa/disable', admin.token)
      .send({ code: await nextCode(db, admin.user.id, admin.secret) })
      .expect(403);

    const employee = await seed('EMPLOYEE');
    const plain = await login(employee);
    expect(plain.body.user?.mfaSetupRequired).toBe(false);
    const token = plain.body.accessToken!;
    expect((await get('/auth/mfa', token).expect(200)).body).toMatchObject({
      required: false,
      enabled: false,
    });
    const { secret, recoveryCodes } = await setUpMfa(post, token);
    expect((await login(employee)).body.mfaRequired).toBe(true);
    const codes = await post('/auth/mfa/recovery-codes', token)
      .send({ code: await nextCode(db, employee.id, secret) })
      .expect(200);
    const fresh = (codes.body as { recoveryCodes: string[] }).recoveryCodes;
    expect(fresh).toHaveLength(10);
    expect(fresh).not.toContain(recoveryCodes[0]);
    await post('/auth/mfa/disable', token)
      .send({ code: recoveryCodes[0] })
      .expect(400);
    await post('/auth/mfa/disable', token).send({ code: '12345' }).expect(400);
    await post('/auth/mfa/disable', token).send({ code: fresh[0] }).expect(200);
    expect(await db.userMfa.count({ where: { userId: employee.id } })).toBe(0);
    expect((await login(employee)).body.accessToken).toEqual(
      expect.any(String),
    );
    expect(mailTo(employee, 'Two-step sign-in turned off')).toHaveLength(1);
  });

  it('lets the super admin reset an admin and an admin reset the roles they manage', async () => {
    const superAdmin = await signedInWithMfa('SUPER_ADMIN');
    const admin = await signedInWithMfa('ADMIN');
    const otherAdmin = await signedInWithMfa('ADMIN');
    const agent = await seed('AGENT');
    const agentToken = (await login(agent)).body.accessToken!;
    await setUpMfa(post, agentToken);
    const manager = await seed('MANAGER');
    const managerToken = (await login(manager)).body.accessToken!;

    const reset = (actor: { token: string }, target: User, body: object) =>
      post(`/users/${target.id}/mfa/reset`, actor.token).send(body);
    const adminCode = () => nextCode(db, admin.user.id, admin.secret);

    await post(`/users/${agent.id}/mfa/reset`, managerToken)
      .send({ reason: 'Lost phone', code: '123456' })
      .expect(403);
    await reset(admin, otherAdmin.user, {
      reason: 'Lost phone',
      code: await adminCode(),
    }).expect(403);
    await reset(admin, admin.user, {
      reason: 'Lost phone',
      code: await adminCode(),
    }).expect(400);
    await reset(admin, agent, { code: await adminCode() }).expect(400);
    await reset(admin, agent, { reason: 'Lost phone', code: '000002' }).expect(
      400,
    );
    await reset(admin, agent, { reason: 'Lost phone' }).expect(400);
    await reset(admin, manager, {
      reason: 'Lost phone',
      code: await adminCode(),
    }).expect(400);

    await reset(admin, agent, {
      reason: 'Lost phone',
      code: await adminCode(),
    }).expect(200);
    await get('/users/profile', agentToken).expect(401);
    expect(await db.userMfa.count({ where: { userId: agent.id } })).toBe(0);
    expect(
      await db.mfaRecoveryCode.count({ where: { userId: agent.id } }),
    ).toBe(0);
    expect((await login(agent)).body.accessToken).toEqual(expect.any(String));

    await reset(superAdmin, admin.user, {
      reason: 'New phone, no backup',
      code: await nextCode(db, superAdmin.user.id, superAdmin.secret),
    }).expect(200);
    await get('/users/profile', admin.token).expect(401);
    const again = await login(admin.user);
    expect(again.body.user?.mfaSetupRequired).toBe(true);
    await get('/users', again.body.accessToken!).expect(403);

    const audit = await db.auditEvent.findFirstOrThrow({
      where: { action: 'mfa.reset', entityId: String(admin.user.id) },
    });
    expect(audit).toMatchObject({
      scope: 'SECURITY',
      actorId: superAdmin.user.id,
    });
    expect(audit.details).toMatchObject({ reason: 'New phone, no backup' });
    const notice = mailTo(admin.user, 'Two-step sign-in was reset');
    expect(notice).toHaveLength(1);
    expect(notice[0].content?.text).toContain('New phone, no backup');
    expect(mailTo(agent, 'Two-step sign-in was reset')).toHaveLength(1);

    const list = await get(
      `/users?search=${encodeURIComponent(otherAdmin.user.email)}`,
      superAdmin.token,
    ).expect(200);
    expect(
      (list.body as { items: { id: number; mfaEnabled: boolean }[] }).items,
    ).toEqual([
      expect.objectContaining({ id: otherAdmin.user.id, mfaEnabled: true }),
    ]);
  });

  it('lets admins require it for one person, applied to open sessions at once', async () => {
    const admin = await signedInWithMfa('ADMIN');
    const otherAdmin = await seed('ADMIN');
    const employee = await seed('EMPLOYEE');
    const token = (await login(employee)).body.accessToken!;
    const manager = await seed('MANAGER');
    const managerToken = (await login(manager)).body.accessToken!;
    const patch = (target: User, required: boolean, as = admin.token) =>
      request(app.getHttpServer())
        .patch(`/users/${target.id}/mfa-required`)
        .set('Authorization', `Bearer ${as}`)
        .send({ required });

    await patch(otherAdmin, true).expect(403);
    await patch(employee, true, managerToken).expect(403);
    await patch(employee, true).expect(200);
    const blocked = await get('/tickets', token).expect(403);
    expect((blocked.body as { message: string }).message).toBe(
      'Set up two-step sign-in before continuing',
    );
    expect((await get('/auth/mfa', token).expect(200)).body).toMatchObject({
      required: true,
    });
    expect(mailTo(employee, 'Two-step sign-in is now required')).toHaveLength(
      1,
    );
    const audit = await db.auditEvent.findFirstOrThrow({
      where: {
        action: 'mfa.requirement_changed',
        entityId: String(employee.id),
      },
    });
    expect(audit).toMatchObject({ scope: 'SECURITY', actorId: admin.user.id });

    const list = async () =>
      (
        (
          await get(
            `/users?search=${encodeURIComponent(employee.email)}`,
            admin.token,
          ).expect(200)
        ).body as {
          items: {
            mfaEnabled: boolean;
            mfaRequired: boolean;
            mfaRequiredForPerson: boolean;
          }[];
        }
      ).items[0];
    expect(await list()).toMatchObject({
      mfaEnabled: false,
      mfaRequired: true,
      mfaRequiredForPerson: true,
    });

    const { secret } = await setUpMfa(post, token);
    await get('/tickets', token).expect(200);
    await post('/auth/mfa/disable', token)
      .send({ code: await nextCode(db, employee.id, secret) })
      .expect(403);

    // No longer required: the setup stays, and the person may turn it off.
    await patch(employee, false).expect(200);
    expect(await list()).toMatchObject({
      mfaEnabled: true,
      mfaRequired: false,
      mfaRequiredForPerson: false,
    });
    expect(
      mailTo(employee, 'Two-step sign-in is no longer required'),
    ).toHaveLength(1);
    expect((await login(employee)).body.mfaRequired).toBe(true);
    await post('/auth/mfa/disable', token)
      .send({ code: await nextCode(db, employee.id, secret) })
      .expect(200);
  });

  it('requires it for a whole role from the settings page, at once and reversibly', async () => {
    const admin = await signedInWithMfa('ADMIN');
    const agent = await seed('AGENT');
    const token = (await login(agent)).body.accessToken!;
    const employee = await seed('EMPLOYEE');
    const employeeToken = (await login(employee)).body.accessToken!;
    const put = (body: object) =>
      request(app.getHttpServer())
        .put('/settings')
        .set('Authorization', `Bearer ${admin.token}`)
        .send(body);
    try {
      await put({ mfaRequiredAgents: true }).expect(200);
      await get('/tickets', token).expect(403);
      await get('/tickets', employeeToken).expect(200);
      const fresh = await login(agent);
      expect(fresh.body.user?.mfaSetupRequired).toBe(true);
      await put({ mfaRequiredAgents: false }).expect(200);
      await get('/tickets', token).expect(200);
      await get('/tickets', fresh.body.accessToken!).expect(200);
    } finally {
      await db.systemSettings.updateMany({
        data: { mfaRequiredAgents: false },
      });
    }
  });

  it('never creates a session from account activation', async () => {
    const superAdmin = await signedInWithMfa('SUPER_ADMIN');
    const email = `mfa-new-admin-${randomUUID()}@example.test`;
    await post('/auth/accounts', superAdmin.token)
      .send({
        displayName: 'New Admin',
        jobTitle: 'IT',
        email,
        role: 'ADMIN',
      })
      .expect(201);
    const user = await db.user.findUniqueOrThrow({ where: { email } });
    created.push(user.id);
    const activated = await post('/auth/activate')
      .send({ token: mail.token(email, 'activation'), newPassword: password })
      .expect(201);
    expect(activated.body).not.toHaveProperty('accessToken');
    expect(activated.headers['set-cookie']).toBeUndefined();
    expect(await db.userSession.count({ where: { userId: user.id } })).toBe(0);

    const first = await login(user);
    expect(first.body.user?.mfaSetupRequired).toBe(true);
    await get('/users', first.body.accessToken!).expect(403);
  });

  it('never creates a session from a password reset', async () => {
    const { user, secret } = await signedInWithMfa('ADMIN');
    await post('/auth/forgot-password').send({ email: user.email }).expect(201);
    const before = await db.userSession.count({
      where: { userId: user.id, revokedAt: null },
    });
    expect(before).toBe(1);
    const reset = await post('/auth/reset-password')
      .send({
        token: mail.token(user.email, 'reset'),
        newPassword: 'After-reset-Password-456!',
      })
      .expect(201);
    expect(reset.body).not.toHaveProperty('accessToken');
    expect(reset.headers['set-cookie']).toBeUndefined();
    expect(
      await db.userSession.count({
        where: { userId: user.id, revokedAt: null },
      }),
    ).toBe(0);

    const response = await post('/auth/login')
      .send({ email: user.email, password: 'After-reset-Password-456!' })
      .expect(201);
    expect(response.body).toMatchObject({ mfaRequired: true });
    expect(response.headers['set-cookie']).toBeUndefined();
    await post('/auth/login/mfa')
      .send({
        challenge: (response.body as Tokens).challenge,
        code: await nextCode(db, user.id, secret),
      })
      .expect(201);
  });
});
