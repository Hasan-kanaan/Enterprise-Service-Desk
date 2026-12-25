import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import * as bcrypt from 'bcryptjs';
import { Redis } from 'iovalkey';
import { AiRateLimiter } from '../src/ai/ai-rate-limiter';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import {
  HelpSearchLimiter,
  helpSearchUserHourlyLimit,
} from '../src/help/help-search.service';
import { LimitPolicies } from '../src/limits/limit-policies';
import { LimitsService } from '../src/limits/limits.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { configureHttpSecurity } from '../src/security/http-security';
import { FakeMailProvider } from './fake-mail.provider';
import request from './http-test';

const PASSWORD = 'Correct-Horse-9182!';
const shared = process.env.TEST_VALKEY_URL ? describe : describe.skip;

type App = NestExpressApplication<Server>;

describe('Limits (PostgreSQL, HTTP and Valkey)', () => {
  const open: App[] = [];
  let passwordHash: string;
  let lastPrefix = '';

  async function start({
    fresh = true,
    change = () => undefined,
    mail = new FakeMailProvider(),
  }: {
    fresh?: boolean;
    change?: (policies: LimitPolicies) => void;
    mail?: FakeMailProvider;
  } = {}) {
    if (fresh) lastPrefix = `test-${randomUUID()}`;
    process.env.VALKEY_KEY_PREFIX = lastPrefix;
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(mail)
      .compile();
    const app = module.createNestApplication<App>({ bodyParser: false });
    change(app.get(LimitPolicies));
    configureHttpSecurity(app, { NODE_ENV: 'test', TRUST_PROXY: '1' });
    await app.listen(0, '127.0.0.1');
    open.push(app);
    return { app, mail, db: app.get(PrismaService) };
  }

  const post = (app: App, path: string, ip = '203.0.113.1') =>
    request(app.getHttpServer())
      .post(path)
      .set('X-Requested-With', 'service-desk')
      .set('X-Forwarded-For', ip);
  const signIn = (
    app: App,
    email: string,
    password: string,
    { ip, cookie }: { ip?: string; cookie?: string } = {},
  ) =>
    post(app, '/auth/login', ip)
      .set('Cookie', cookie ?? '')
      .send({ email, password });

  async function person(db: PrismaService, name = 'person') {
    const email = `${name}-${randomUUID().slice(0, 8)}@test.invalid`;
    return db.user.create({
      data: {
        displayName: name,
        email,
        password: passwordHash,
        activatedAt: new Date(),
        role: 'EMPLOYEE',
      },
    });
  }
  const deviceCookie = (response: { headers: Record<string, unknown> }) =>
    (response.headers['set-cookie'] as string[])
      .find((cookie) => cookie.startsWith('known_device='))!
      .split(';')[0];

  beforeAll(async () => {
    passwordHash = await bcrypt.hash(PASSWORD, 4);
  });
  afterEach(async () => {
    for (const app of open.splice(0)) await app.close();
  });

  it('signs in 500 people of one office at the same time, some with typos', async () => {
    const { app, db } = await start();
    const people = await Promise.all(
      Array.from({ length: 500 }, (_, i) => person(db, `office-${i}`)),
    );
    const statuses: number[] = [];
    for (let from = 0; from < people.length; from += 50)
      await Promise.all(
        people.slice(from, from + 50).map(async ({ email }, index) => {
          if (index % 10 === 0) {
            const typo = await signIn(app, email, 'typo');
            expect(typo.status).toBe(401);
          }
          statuses.push((await signIn(app, email, PASSWORD)).status);
        }),
      );
    expect(statuses.filter((status) => status !== 201)).toEqual([]);
  });

  it('answers a real and an unknown address the same way, waits included', async () => {
    const { app, db } = await start();
    const { email } = await person(db);
    const answers: [number, unknown, unknown][][] = [];
    for (const address of [email, `nobody-${randomUUID()}@test.invalid`]) {
      const seen: [number, unknown, unknown][] = [];
      for (let i = 0; i < 7; i++) {
        const answer = await signIn(app, address, 'wrong');
        seen.push([
          answer.status,
          answer.body,
          (answer.headers as Record<string, unknown>)['retry-after'],
        ]);
      }
      answers.push(seen);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0].map(([status]) => status)).toEqual([
      401, 401, 401, 401, 401, 429, 429,
    ]);
    expect(answers[0][5][1]).toEqual({
      statusCode: 429,
      message: 'Too many sign-in attempts. Try again in 30 seconds.',
      retryAfter: 30,
    });
  });

  it('lets no more than five wrong passwords through at once', async () => {
    const { app, db } = await start();
    const { email } = await person(db);
    const answers = await Promise.all(
      Array.from({ length: 30 }, () => signIn(app, email, 'wrong')),
    );
    expect(answers.filter(({ status }) => status === 401)).toHaveLength(5);
    expect(answers.filter(({ status }) => status === 429)).toHaveLength(25);
  });

  it('slows an attacker who keeps changing address, but never the owner on their own browser', async () => {
    const { app, db, mail } = await start();
    const owner = await person(db);
    const known = deviceCookie(
      await signIn(app, owner.email, PASSWORD, { ip: '198.51.100.7' }),
    );
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++)
      statuses.push(
        (await signIn(app, owner.email, 'guess', { ip: `203.0.113.${i}` }))
          .status,
      );
    expect(statuses.filter((status) => status === 401)).toHaveLength(20);
    expect(statuses.slice(20)).toEqual([429, 429, 429, 429, 429]);
    await signIn(app, owner.email, PASSWORD, { ip: '198.51.100.9' }).expect(
      429,
    );
    await signIn(app, owner.email, PASSWORD, {
      ip: '198.51.100.9',
      cookie: known,
    }).expect(201);
    const other = await person(db);
    for (let i = 0; i < 5; i++)
      await signIn(app, other.email, 'guess', { cookie: known }).expect(401);
    await signIn(app, other.email, 'guess', { cookie: known }).expect(429);

    await new Promise((resolve) => setTimeout(resolve, 200));
    const warnings = mail.messages.filter(
      ({ type, email }) => type === 'sign-in-warning' && email === owner.email,
    );
    expect(warnings).toHaveLength(1);
    expect(
      await db.auditEvent.count({
        where: {
          action: 'auth.sign_in_warning_sent',
          entityId: String(owner.id),
          scope: 'SECURITY',
        },
      }),
    ).toBe(1);
  });

  it('stops one address that tries a password on many accounts', async () => {
    const { app } = await start({
      change: (policies) => {
        policies.failingAccountsPerIp.limit = 10;
      },
    });
    for (let i = 0; i < 10; i++)
      await signIn(app, `victim-${i}@test.invalid`, 'Winter2026!').expect(401);
    await signIn(app, 'victim-11@test.invalid', 'Winter2026!').expect(429);
    await signIn(app, 'victim-11@test.invalid', 'Winter2026!', {
      ip: '198.51.100.1',
    }).expect(401);
  });

  const noWaits = (policies: LimitPolicies) => {
    policies.signInFromOnePlace = {
      ...policies.signInFromOnePlace,
      firstWaitMs: 0,
      longestWaitMs: 0,
    };
    policies.signInFromAnywhere = {
      ...policies.signInFromAnywhere,
      firstWaitMs: 0,
      longestWaitMs: 0,
    };
  };
  const LOCKED = {
    statusCode: 403,
    message:
      'Too many wrong passwords, so this account is locked. Choose "Forgot password?" to unlock it, or ask an administrator.',
  };

  it('locks after the wrong password that follows the longest wait, the same way for an unknown address', async () => {
    const { app, db, mail } = await start({ change: noWaits });
    const user = await person(db);
    const unknown = `nobody-${randomUUID()}@test.invalid`;
    for (const email of [user.email, unknown]) {
      for (let i = 0; i < 10; i++)
        await signIn(app, email, 'wrong').expect(401);
      for (const [password, ip] of [
        ['wrong', '203.0.113.1'],
        [PASSWORD, '203.0.113.1'],
        [PASSWORD, '198.51.100.2'],
      ]) {
        const answer = await signIn(app, email, password, { ip }).expect(403);
        expect(answer.body).toMatchObject(LOCKED);
      }
    }
    const { lockedAt } = await db.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(lockedAt).not.toBeNull();
    expect(
      mail.messages.filter(
        ({ type, email }) => type === 'locked' && email === user.email,
      ),
    ).toHaveLength(1);
    expect(
      await db.auditEvent.count({
        where: {
          action: 'account.locked',
          entityId: String(user.id),
          scope: 'SECURITY',
        },
      }),
    ).toBe(1);
  });

  it('needs the full series of waits before it locks', async () => {
    const { app } = await start();
    const { signInFromOnePlace: one, signInFromAnywhere: all } =
      app.get(LimitPolicies);
    const lastWait = (rule: typeof one, lockAfter: number) =>
      rule.firstWaitMs * 2 ** (lockAfter - 1 - rule.freeAttempts);
    const policies = app.get(LimitPolicies);
    expect(
      lastWait(one, policies.lockAfterFromOnePlace),
    ).toBeGreaterThanOrEqual(one.longestWaitMs);
    expect(
      lastWait(all, policies.lockAfterFromAnywhere),
    ).toBeGreaterThanOrEqual(all.longestWaitMs);
  });

  it('locks when the wrong passwords come from many addresses', async () => {
    const { app, db } = await start({ change: noWaits });
    const { email } = await person(db);
    for (let i = 0; i < 24; i++)
      await signIn(app, email, 'guess', { ip: `203.0.113.${i}` }).expect(401);
    await signIn(app, email, 'guess', { ip: '203.0.113.99' }).expect(403);
    await signIn(app, email, PASSWORD, { ip: '198.51.100.3' }).expect(403);
  });

  it('keeps the owner in on a known browser, unless that browser caused the lock', async () => {
    const { app, db } = await start({ change: noWaits });
    const { id, email } = await person(db);
    const cookie = deviceCookie(await signIn(app, email, PASSWORD));
    for (let i = 0; i < 10; i++)
      await signIn(app, email, 'guess', { ip: '203.0.113.9' }).expect(401);
    await signIn(app, email, 'guess', { ip: '203.0.113.9' }).expect(403);
    await signIn(app, email, PASSWORD, { cookie }).expect(201);
    await signIn(app, email, PASSWORD).expect(403);

    for (let i = 0; i < 10; i++)
      await signIn(app, email, 'guess', { cookie }).expect(401);
    await signIn(app, email, 'guess', { cookie }).expect(403);
    await signIn(app, email, PASSWORD, { cookie }).expect(403);
    await db.user.update({ where: { id }, data: { lockedAt: null } });
    await signIn(app, email, PASSWORD, { cookie }).expect(201);
  });

  it('unlocks with a password reset or by an administrator with authority', async () => {
    const { app, db, mail } = await start({ change: noWaits });
    const jwt = app.get(JwtService, { strict: false });
    const actor = async (role: 'ADMIN' | 'SUPER_ADMIN' | 'MANAGER') => {
      const user = await person(db);
      await db.user.update({ where: { id: user.id }, data: { role } });
      await db.userMfa.create({
        data: {
          userId: user.id,
          keyId: 'test',
          secret: Buffer.from('x'),
          confirmedAt: new Date(),
        },
      });
      const session = await db.userSession.create({
        data: { userId: user.id, mfaVerifiedAt: new Date() },
      });
      return jwt.sign({
        sub: user.id,
        sid: session.id,
        sessionVersion: user.sessionVersion,
      });
    };
    const unlock = (id: number, token: string) =>
      post(app, `/auth/accounts/${id}/unlock`)
        .set('Authorization', `Bearer ${token}`)
        .send({});
    const lock = async (role: 'EMPLOYEE' | 'ADMIN') => {
      const user = await person(db);
      await db.user.update({
        where: { id: user.id },
        data: { role, lockedAt: new Date() },
      });
      return user;
    };
    const admin = await actor('ADMIN');
    const employee = await lock('EMPLOYEE');
    await signIn(app, employee.email, PASSWORD).expect(403);
    await unlock(employee.id, await actor('MANAGER')).expect(403);
    expect((await unlock(employee.id, admin).expect(201)).body).toEqual({
      unlocked: true,
    });
    expect((await unlock(employee.id, admin).expect(201)).body).toEqual({
      unlocked: false,
    });
    await signIn(app, employee.email, PASSWORD).expect(201);
    expect(
      await db.auditEvent.count({
        where: {
          action: 'account.unlocked',
          entityId: String(employee.id),
          scope: 'SECURITY',
        },
      }),
    ).toBe(1);

    const colleague = await lock('ADMIN');
    await unlock(colleague.id, admin).expect(403);

    const owner = await lock('EMPLOYEE');
    await post(app, '/auth/forgot-password')
      .send({ email: owner.email })
      .expect(201);
    const newPassword = 'Another-Horse-5561!';
    await post(app, '/auth/reset-password')
      .send({ token: mail.token(owner.email, 'reset'), newPassword })
      .expect(201);
    await signIn(app, owner.email, newPassword).expect(201);
  });

  it('starts from zero after a successful sign-in', async () => {
    const { app, db } = await start();
    const { email } = await person(db);
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 4; i++) await signIn(app, email, 'typo').expect(401);
      await signIn(app, email, PASSWORD).expect(201);
    }
  });

  it('keeps activation, reset, codes and emails out of the sign-in limits', async () => {
    const { app, db } = await start();
    const { email } = await person(db);
    for (const path of ['/auth/activate', '/auth/reset-password'])
      for (let i = 0; i < 30; i++)
        await post(app, path)
          .send({ token: 'x'.repeat(43), newPassword: PASSWORD })
          .expect(400);
    await signIn(app, email, PASSWORD).expect(201);
    const answers: number[][] = [];
    for (const address of [email, `nobody-${randomUUID()}@test.invalid`]) {
      const requests = await Promise.all(
        Array.from({ length: 6 }, () =>
          post(app, '/auth/forgot-password').send({ email: address }),
        ),
      );
      answers.push(requests.map(({ status }) => status).sort());
    }
    expect(answers[0]).toEqual([201, 201, 201, 201, 201, 429]);
    expect(answers[1]).toEqual(answers[0]);
  });

  it('gives each signed-in person their own request limit', async () => {
    const { app, db } = await start({
      change: (policies) => {
        policies.person.limit = 3;
      },
    });
    const jwt = app.get(JwtService, { strict: false });
    for (let i = 0; i < 2; i++) {
      const user = await person(db);
      const session = await db.userSession.create({
        data: { userId: user.id },
      });
      const token = jwt.sign({
        sub: user.id,
        sid: session.id,
        sessionVersion: user.sessionVersion,
      });
      const read = () =>
        request(app.getHttpServer())
          .get('/users/profile')
          .set('Authorization', `Bearer ${token}`)
          .set('X-Forwarded-For', '203.0.113.1');
      for (let n = 0; n < 3; n++) await read().expect(200);
      const refused = await read().expect(429);
      expect((refused.body as { message: string }).message).toMatch(
        /^Too many requests\. Try again in \d+ (second|minute)s?\.$/,
      );
    }
  });

  shared('shared through Valkey', () => {
    it('counts together on two servers and keeps the count after a restart', async () => {
      const first = await start();
      const second = await start({ fresh: false });
      const { email } = await person(first.db);
      const statuses: number[] = [];
      for (let i = 0; i < 8; i++)
        statuses.push(
          (await signIn(i % 2 ? second.app : first.app, email, 'wrong')).status,
        );
      expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
      for (const app of open.splice(0)) await app.close();
      const restarted = await start({ fresh: false });
      await signIn(restarted.app, email, PASSWORD).expect(429);
    });

    it('counts AI use together on two servers and gives unused tokens back to both', async () => {
      const first = (await start()).app.get(AiRateLimiter);
      const second = (await start({ fresh: false })).app.get(AiRateLimiter);
      for (let i = 0; i < 12; i++) {
        const limiter = i % 2 ? first : second;
        const reservation = await limiter.consumeKnowledge(7, 1000);
        await reservation.settle(100, true);
      }
      await expect(first.consumeKnowledge(7)).rejects.toMatchObject({
        status: 429,
      });
      await expect(second.consumeKnowledge(7)).rejects.toMatchObject({
        status: 429,
      });
      expect(await first.tokensUsedThisMinute()).toBe(1200);
      expect(await second.tokensUsedThisMinute()).toBe(1200);
      const search = [
        (await start()).app.get(HelpSearchLimiter),
        (await start({ fresh: false })).app.get(HelpSearchLimiter),
      ];
      const hourly = helpSearchUserHourlyLimit();
      for (let i = 0; i < hourly; i++)
        expect(await search[i % 2].tryUse(7)).toBe(true);
      expect(await search[0].tryUse(7)).toBe(false);
      expect(await search[1].tryUse(7)).toBe(false);
      expect(await search[1].tryUse(8)).toBe(true);
    });

    it('never saves addresses, names or IPs in readable form', async () => {
      const { app, db } = await start();
      const { email } = await person(db);
      await signIn(app, email, 'wrong').expect(401);
      const client = new Redis(process.env.TEST_VALKEY_URL!);
      const keys = await client.keys(`${lastPrefix}*`);
      client.disconnect();
      expect(keys.length).toBeGreaterThan(3);
      for (const key of keys)
        expect(key).toMatch(/^test-[\w-]+:limits:[a-z-]+:[\w-]{24}$/);
      expect(keys.join()).not.toContain(email);
      expect(keys.join()).not.toContain('203.0.113.1');
    });
  });

  shared('when Valkey stops', () => {
    const port = 6399;
    let valkey: ChildProcess | undefined;
    const run = () =>
      new Promise<void>((resolve, reject) => {
        valkey = spawn(
          process.env.VALKEY_SERVER_BIN ?? 'valkey-server',
          ['--port', String(port), '--save', '', '--appendonly', 'no'],
          { stdio: ['ignore', 'pipe', 'ignore'] },
        );
        valkey.once('error', reject);
        valkey.stdout!.on('data', (data: Buffer) => {
          if (data.toString().includes('Ready to accept')) resolve();
        });
      });
    const stop = () =>
      new Promise<void>((resolve) => {
        if (!valkey || valkey.exitCode !== null) return resolve();
        valkey.once('exit', () => resolve());
        valkey.kill('SIGKILL');
      });
    const original = process.env.VALKEY_URL;
    afterEach(async () => {
      process.env.VALKEY_URL = original;
      await stop();
    });

    it('keeps working with limits in memory, says so, and shares them again once it is back', async () => {
      await run();
      process.env.VALKEY_URL = `redis://127.0.0.1:${port}`;
      const { app, db } = await start();
      const limits = app.get(LimitsService);
      expect(await limits.check()).toMatchObject({ reachable: true });
      const { email } = await person(db);
      await signIn(app, email, PASSWORD).expect(201);

      await stop();
      const started = Date.now();
      await signIn(app, email, PASSWORD).expect(201);
      expect(Date.now() - started).toBeLessThan(2000);
      expect(await limits.check()).toMatchObject({
        configured: true,
        reachable: false,
      });
      for (let i = 0; i < 5; i++) await signIn(app, email, 'x').expect(401);
      await signIn(app, email, 'x').expect(429);

      await run();
      const until = Date.now() + 12_000;
      while (Date.now() < until && !(await limits.check()).reachable)
        await new Promise((resolve) => setTimeout(resolve, 200));
      expect(await limits.check()).toMatchObject({ reachable: true });
      await new Promise((resolve) => setTimeout(resolve, 5100));
      const next = await person(db);
      for (let i = 0; i < 5; i++)
        await signIn(app, next.email, 'x').expect(401);
      await signIn(app, next.email, 'x').expect(429);
      await signIn(app, email, PASSWORD).expect(201);
    }, 40_000);
  });
});
