import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  parseRecoverArgs,
  recoverSuperAdmin,
} from '../src/auth/superadmin-recover-cli';
import { User, UserRole } from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';
import { codeFor, nextCode, setUpMfa } from './mfa-helpers';

type Tokens = {
  accessToken?: string;
  mfaRequired?: true;
  challenge?: string;
  user?: { mfaSetupRequired: boolean; role: UserRole };
};

describe('Super admin ownership: transfer and server recovery', () => {
  let app: NestExpressApplication<Server>;
  let db: PrismaService;
  const mail = new FakeMailProvider();
  const password = 'Ownership-Password-123!';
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
  const seed = async (
    role: UserRole,
    status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE',
  ) => {
    const user = await db.user.create({
      data: {
        displayName: `Owner ${role} ${randomUUID().slice(0, 8)}`,
        email: `owner-${randomUUID()}@example.test`,
        role,
        status,
        password: await bcrypt.hash(password, 4),
        activatedAt: new Date(),
      },
    });
    created.push(user.id);
    return user;
  };
  const login = async (user: User) =>
    (
      await post('/auth/login')
        .send({ email: user.email, password })
        .expect(201)
    ).body as Tokens;
  /** Signed in with an authenticator set up through the API. */
  const signedInWithMfa = async (role: UserRole) => {
    const user = await seed(role);
    const token = (await login(user)).accessToken!;
    const mfa = await setUpMfa(post, token, mail);
    return { user, token, ...mfa };
  };
  /** Another session for someone who already has an authenticator. */
  const secondSession = async (user: User, secret: string) => {
    const { challenge } = await login(user);
    const done = await post('/auth/login/mfa')
      .send({ challenge, code: await nextCode(db, user.id, secret) })
      .expect(201);
    return (done.body as Tokens).accessToken!;
  };
  const roleOf = async (user: User) =>
    (await db.user.findUniqueOrThrow({ where: { id: user.id } })).role;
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

  it('transfers ownership to an admin with two-step sign-in, in one step', async () => {
    const owner = await signedInWithMfa('SUPER_ADMIN');
    const ownerElsewhere = await secondSession(owner.user, owner.secret);
    const target = await signedInWithMfa('ADMIN');
    const path = `/users/${target.user.id}/transfer-ownership`;
    const transfer = (body: object, token = owner.token) =>
      post(path, token).send(body);

    // Only the super admin may transfer.
    const otherAdmin = await signedInWithMfa('ADMIN');
    await transfer({ password, code: '123456' }, otherAdmin.token).expect(403);
    // Only to an active admin who has set up two-step sign-in.
    const noMfa = await seed('ADMIN');
    const refused = await post(
      `/users/${noMfa.id}/transfer-ownership`,
      owner.token,
    )
      .send({ password, code: await nextCode(db, owner.user.id, owner.secret) })
      .expect(409);
    expect((refused.body as { message: string }).message).toBe(
      `${noMfa.displayName} must set up two-step sign-in first`,
    );
    const employee = await seed('EMPLOYEE');
    await post(`/users/${employee.id}/transfer-ownership`, owner.token)
      .send({ password, code: await nextCode(db, owner.user.id, owner.secret) })
      .expect(409);
    await post(`/users/${owner.user.id}/transfer-ownership`, owner.token)
      .send({ password, code: '123456' })
      .expect(400);
    // Password and a fresh code are both checked.
    const wrongPassword = await transfer({
      password: 'not-the-password',
      code: await nextCode(db, owner.user.id, owner.secret),
    });
    expect(wrongPassword.status).toBe(400);
    expect((wrongPassword.body as { message: string }).message).toBe(
      'Your password is not correct',
    );
    await transfer({ password, code: '000000' }).expect(400);
    await transfer({ password }).expect(400);
    expect(await roleOf(owner.user)).toBe('SUPER_ADMIN');
    expect(await roleOf(target.user)).toBe('ADMIN');

    const done = await transfer({
      password,
      code: await nextCode(db, owner.user.id, owner.secret),
    });
    expect(done.status).toBe(200);
    expect(await roleOf(owner.user)).toBe('ADMIN');
    expect(await roleOf(target.user)).toBe('SUPER_ADMIN');

    // The session that transferred carries on as an admin; every other
    // session of both accounts is signed out.
    const profile = await get('/users/profile', owner.token).expect(200);
    expect((profile.body as { user: { role: string } }).user.role).toBe(
      'ADMIN',
    );
    await get('/users/profile', ownerElsewhere).expect(401);
    await get('/users/profile', target.token).expect(401);
    await get('/system-health', owner.token).expect(403);
    await transfer({
      password,
      code: await nextCode(db, owner.user.id, owner.secret),
    }).expect(403);

    expect(mailTo(target.user, 'You are now the super admin')).toHaveLength(1);
    expect(mailTo(owner.user, 'You transferred ownership')).toHaveLength(1);
    expect(
      await db.auditEvent.findMany({
        where: {
          action: 'account.ownership_transferred',
          entityId: String(target.user.id),
        },
      }),
    ).toEqual([
      expect.objectContaining({
        actorId: owner.user.id,
        details: expect.objectContaining({
          fromId: owner.user.id,
          toId: target.user.id,
        }) as unknown,
      }),
    ]);

    // The new super admin signs in again with their own authenticator.
    const back = await secondSession(target.user, target.secret);
    await get('/system-health', back).expect(200);
  });

  it('recovers the super admin from the server after the email is typed again', async () => {
    const owner = await signedInWithMfa('SUPER_ADMIN');
    const target = await signedInWithMfa('ADMIN');
    const lines: string[] = [];
    const recover = (email: string, typed: string) =>
      recoverSuperAdmin({
        prisma: db,
        email,
        confirm: () => Promise.resolve(typed),
        out: (line) => lines.push(line),
        mail,
        superAdminScope: [owner.user.id],
      });

    expect(parseRecoverArgs(['--email', target.user.email])).toEqual({
      email: target.user.email,
    });
    expect(() => parseRecoverArgs([])).toThrow(/Usage/);
    expect(() => parseRecoverArgs(['--email', 'nobody'])).toThrow(/Usage/);

    await expect(
      recover(`missing-${randomUUID()}@example.test`, ''),
    ).rejects.toThrow(/No account has the email/);
    const manager = await seed('MANAGER');
    await expect(recover(manager.email, manager.email)).rejects.toThrow(
      /is a manager/,
    );
    const inactive = await seed('ADMIN', 'INACTIVE');
    await expect(recover(inactive.email, inactive.email)).rejects.toThrow(
      /not an active account/,
    );
    expect(await recover(owner.user.email, 'someone@else.test')).toEqual({
      changed: false,
    });

    // A mistyped confirmation changes nothing.
    expect(await recover(target.user.email, 'someone@else.test')).toEqual({
      changed: false,
    });
    expect(await roleOf(owner.user)).toBe('SUPER_ADMIN');
    expect(lines.join('\n')).toContain(
      `Current super admin: ${owner.user.displayName}`,
    );
    expect(lines.join('\n')).toContain(
      `New super admin:     ${target.user.displayName}`,
    );

    const result = await recover(
      target.user.email.toUpperCase(),
      ` ${target.user.email.toUpperCase()} `,
    );
    expect(result).toMatchObject({ changed: true, fromId: owner.user.id });
    expect(await roleOf(owner.user)).toBe('ADMIN');
    expect(await roleOf(target.user)).toBe('SUPER_ADMIN');
    // Both signed out everywhere; the new super admin's MFA was reset.
    await get('/users/profile', owner.token).expect(401);
    await get('/users/profile', target.token).expect(401);
    expect(
      await db.userMfa.findUnique({ where: { userId: target.user.id } }),
    ).toBeNull();
    expect(
      await db.mfaRecoveryCode.count({ where: { userId: target.user.id } }),
    ).toBe(0);
    const signIn = await login(target.user);
    expect(signIn.user?.mfaSetupRequired).toBe(true);
    expect(signIn.user?.role).toBe('SUPER_ADMIN');

    expect(
      await db.auditEvent.findMany({
        where: {
          action: 'account.ownership_recovered',
          entityId: String(target.user.id),
        },
      }),
    ).toEqual([
      expect.objectContaining({
        actorId: null,
        details: expect.objectContaining({
          source: 'server recovery',
          fromId: owner.user.id,
          toId: target.user.id,
          mfaReset: true,
        }) as unknown,
      }),
    ]);
    expect(mailTo(target.user, 'You are now the super admin')).toHaveLength(1);
    expect(
      mailTo(owner.user, 'You are no longer the super admin'),
    ).toHaveLength(1);

    const printedCode = () =>
      lines
        .map((line) => /: ([A-Z0-9]{4}(?:-[A-Z0-9]{4}){3})$/.exec(line)?.[1])
        .filter((code): code is string => !!code)
        .at(-1)!;
    const firstCode = printedCode();
    expect(firstCode).toEqual(expect.any(String));
    const stored = await db.mfaSetupCode.findUniqueOrThrow({
      where: { userId_kind: { userId: target.user.id, kind: 'RECOVERY' } },
    });
    expect(stored.codeHash).not.toContain(firstCode.replace(/-/g, ''));
    expect(stored.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 59 * 60_000,
    );

    const startSetup = async () => {
      const token = (await login(target.user)).accessToken!;
      const started = await post('/auth/mfa/setup', token).send({}).expect(200);
      return { token, secret: (started.body as { secret: string }).secret };
    };
    const confirm = (
      setup: { token: string; secret: string },
      setupCode?: string,
    ) =>
      post('/auth/mfa/setup/confirm', setup.token).send({
        code: codeFor(setup.secret),
        ...(setupCode === undefined ? {} : { setupCode }),
      });

    expect(await recover(target.user.email, target.user.email)).toMatchObject({
      changed: true,
    });
    const secondCode = printedCode();
    expect(secondCode).not.toBe(firstCode);
    await get('/users/profile', signIn.accessToken!).expect(401);

    let setup = await startSetup();
    await confirm(setup).expect(400);
    await confirm(setup, firstCode).expect(400);
    await confirm(setup, secondCode).expect(200);
    expect(
      await db.mfaSetupCode.count({ where: { userId: target.user.id } }),
    ).toBe(0);
    expect((await login(target.user)).mfaRequired).toBe(true);

    await db.mfaRecoveryCode.deleteMany({ where: { userId: target.user.id } });
    await db.userMfa.deleteMany({ where: { userId: target.user.id } });
    setup = await startSetup();
    await confirm(setup, secondCode).expect(400);

    await recover(target.user.email, target.user.email);
    const thirdCode = printedCode();
    await db.mfaSetupCode.updateMany({
      where: { userId: target.user.id, kind: 'RECOVERY' },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    setup = await startSetup();
    await confirm(setup, thirdCode).expect(400);
    expect(
      await db.auditEvent.count({
        where: {
          action: 'mfa.server_setup_code_issued',
          entityId: String(target.user.id),
        },
      }),
    ).toBe(2);
    const notices = mailTo(target.user, 'The recovery command was run');
    expect(notices).toHaveLength(3);
    expect(notices[0].content?.text).toContain(
      "If this wasn't you, check who has server access.",
    );
    expect(
      await db.auditEvent.count({
        where: {
          action: 'mfa.recovery_notice_sent',
          entityId: String(target.user.id),
        },
      }),
    ).toBe(3);
  });
});
