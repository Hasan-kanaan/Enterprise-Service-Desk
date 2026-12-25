import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { MailProvider } from '../src/auth/mail.provider';
import { OrganizationService } from '../src/organization/organization.service';
import { FakeMailProvider } from './fake-mail.provider';
import { configureTestSecurity } from './security-test-app';
import { removeFixtures } from './fixture-cleanup';
import { runInputAudit } from '../src/common/input/input-audit-cli';
import type { User } from '../generated/prisma/client';

type Body = { message?: string | string[]; name?: string };

describe('Input validation (PostgreSQL/HTTP)', () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let storageDir: string;
  const previousStorage = process.env.ATTACHMENT_STORAGE_DIR;
  const prefix = `iv-${randomUUID().slice(0, 8)}-`;
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const people: Record<'admin' | 'employee', { user: User; sid: string }> =
    {} as never;
  let categoryId: number;
  let ticketId: number;
  let cycleId: number;
  const createdUserIds: number[] = [];

  const auth = (who: 'admin' | 'employee') =>
    `Bearer ${jwt.sign({
      sub: people[who].user.id,
      sid: people[who].sid,
      sessionVersion: people[who].user.sessionVersion,
    })}`;
  const send = (
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    who: 'admin' | 'employee' = 'admin',
    body?: object,
  ) => {
    const call = request(app.getHttpServer())
      [method](path)
      .set('Authorization', auth(who));
    return body ? call.send(body) : call;
  };
  const messages = (body: Body) =>
    ([] as string[]).concat(body.message ?? []).join(' | ');

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'eds-input-validation-'));
    process.env.ATTACHMENT_STORAGE_DIR = storageDir;
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app);
    await app.init();
    db = app.get(PrismaService);
    for (const [who, role] of [
      ['admin', 'ADMIN'],
      ['employee', 'EMPLOYEE'],
    ] as const) {
      const sid = randomUUID();
      const user = await db.user.create({
        data: {
          email: `${prefix}${who}@test.invalid`,
          displayName: `${prefix}${who}`,
          role,
          activatedAt: new Date(),
          password: 'unused-test-hash',
          sessions: { create: { id: sid } },
        },
      });
      people[who] = { user, sid };
      createdUserIds.push(user.id);
    }
    categoryId = (
      await db.ticketCategory.create({ data: { name: `${prefix}category` } })
    ).id;
    const ticket = await db.ticket.create({
      data: {
        title: `${prefix}ticket`,
        description: 'Input validation ticket',
        requesterId: people.employee.user.id,
        categoryId,
        status: 'NEW',
        allRegions: true,
        allDepartments: true,
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: new Date(),
          },
        },
      },
      include: { workCycles: true },
    });
    ticketId = ticket.id;
    cycleId = ticket.workCycles[0].id;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    try {
      if (db) {
        const regions = await db.region.findMany({
          where: { name: { startsWith: prefix } },
          select: { id: true },
        });
        const departments = await db.department.findMany({
          where: { name: { startsWith: prefix } },
          select: { id: true },
        });
        const tags = await db.ticketTag.findMany({
          where: { name: { startsWith: prefix } },
          select: { id: true },
        });
        await db.attachment.deleteMany({
          where: { uploaderId: { in: createdUserIds } },
        });
        await db.accountActionToken.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await removeFixtures(db, {
          users: createdUserIds,
          categories: [categoryId],
          regions: regions.map((r) => r.id),
          departments: departments.map((d) => d.id),
        });
        await db.ticketTag.deleteMany({
          where: { id: { in: tags.map((t) => t.id) } },
        });
      }
    } finally {
      await app?.close();
      await rm(storageDir, { recursive: true, force: true });
      if (previousStorage === undefined)
        delete process.env.ATTACHMENT_STORAGE_DIR;
      else process.env.ATTACHMENT_STORAGE_DIR = previousStorage;
    }
  });

  it('refuses NUL in a name, a message, a query and a multipart field with 400', async () => {
    for (const path of ['/organization/regions', '/organization/departments']) {
      const response = await send('post', path, 'admin', {
        name: 'Nul\u0000byte',
      }).expect(400);
      expect(messages(response.body as Body)).toMatch(/control characters/);
    }
    await send('post', `/tickets/${ticketId}/messages`, 'employee', {
      content: 'Before\u0000after',
      expectedCycleId: cycleId,
      clientRequestId: randomUUID(),
    }).expect(400);
    await send('get', '/users?search=a%00b').expect(400);
    await request(app.getHttpServer())
      .post(`/tickets/${ticketId}/messages`)
      .set('Authorization', auth('employee'))
      .field(
        'payload',
        JSON.stringify({
          content: 'Multipart\u0000field',
          expectedCycleId: cycleId,
          clientRequestId: randomUUID(),
        }),
      )
      .attach('files', Buffer.from('report'), 'report.txt')
      .expect(400);
  });

  it('refuses control and direction override characters in uploaded file names, and keeps Arabic ones', async () => {
    const upload = (filename: string) =>
      request(app.getHttpServer())
        .post(`/tickets/${ticketId}/messages`)
        .set('Authorization', auth('employee'))
        .field(
          'payload',
          JSON.stringify({
            content: 'With a file',
            expectedCycleId: cycleId,
            clientRequestId: randomUUID(),
          }),
        )
        .attach('files', Buffer.from('report'), filename);
    const override = await upload('invoice\u202Etxt.exe.txt').expect(400);
    expect(messages(override.body as Body)).toBe(
      "File name can't contain text direction override characters",
    );
    await upload('تقرير الشهر.txt').expect(201);
    const stored = await db.attachment.findFirstOrThrow({
      where: { message: { ticketId } },
      orderBy: { id: 'desc' },
    });
    expect(stored.filename).toBe('تقرير الشهر.txt');
  });

  it('answers ids that are too large with 404 in the path and 400 in a query, a body field, a body array and a filter list', async () => {
    const huge = '99999999999999999999';
    await send('patch', `/organization/regions/${huge}`, 'admin', {
      name: 'Valid',
    }).expect(404);
    await send('patch', '/organization/regions/2147483648', 'admin', {
      name: 'Valid',
    }).expect(404);
    await send('patch', '/organization/regions/0', 'admin', {
      name: 'Valid',
    }).expect(404);
    await send('patch', '/organization/regions/abc', 'admin', {
      name: 'Valid',
    }).expect(400);
    await send('get', `/tickets?teamId=${huge}`).expect(400);
    await send('get', '/tickets?teamId=3000000000').expect(400);
    const field = await send(
      'patch',
      `/users/${people.employee.user.id}`,
      'admin',
      { regionId: 3000000000 },
    ).expect(400);
    expect(messages(field.body as Body)).toMatch(/2147483647/);
    const array = await send(
      'patch',
      `/ticket-configuration/routing/categories/${categoryId}/specialties`,
      'admin',
      { specialtyIds: [3000000000] },
    ).expect(400);
    expect(messages(array.body as Body)).toMatch(/2147483647/);
    await send(
      'get',
      '/organization/teams/1/members?specialtyIds=1,3000000000',
    ).expect(400);
    await send('get', `/ticket-options/people?kind=agent&id=${huge}`).expect(
      400,
    );
  });

  it('refuses names that are invisible, use direction overrides or span lines', async () => {
    const blank = await send('post', '/organization/regions', 'admin', {
      name: '\u200B',
    }).expect(400);
    expect(messages(blank.body as Body)).toBe(
      'name needs at least one letter or digit',
    );
    const override = await send('post', '/organization/regions', 'admin', {
      name: `${prefix}\u202Eevil`,
    }).expect(400);
    expect(messages(override.body as Body)).toBe(
      "name can't contain text direction override characters",
    );
    const lines = await send(
      'patch',
      `/users/${people.employee.user.id}`,
      'admin',
      { displayName: 'Inj\r\nBcc: x@evil.test' },
    ).expect(400);
    expect(messages(lines.body as Body)).toBe(
      'displayName must be one line without tabs or control characters',
    );
  });

  it('cleans names before saving and counts "Te\\u200Bst" as a duplicate of "Test", including old uncleaned rows', async () => {
    const created = await send('post', '/organization/regions', 'admin', {
      name: `  ${prefix}Te\u200Bst \u00A0  Region  `,
    }).expect(201);
    expect((created.body as Body).name).toBe(`${prefix}Test Region`);
    const duplicate = await send('post', '/organization/regions', 'admin', {
      name: `${prefix}test region`,
    }).expect(409);
    expect(messages(duplicate.body as Body)).toBe(
      'A region with this name already exists',
    );
    await db.$executeRawUnsafe(
      `INSERT INTO "Department" (name, "updatedAt") VALUES ($1, NOW())`,
      `${prefix}Old\u200BName`,
    );
    await send('post', '/organization/departments', 'admin', {
      name: `${prefix}OldName`,
    }).expect(409);
    await send('post', '/ticket-configuration/tags', 'admin', {
      name: `${prefix}Tag`,
    }).expect(201);
    await send('post', '/ticket-configuration/tags', 'admin', {
      name: `${prefix}T\u200Bag`,
    }).expect(409);
  });

  it('keeps a message with newlines, tabs and emoji exactly, turning CRLF into LF', async () => {
    const content =
      'Line one\nLine two\twith a tab 👋🏽 👨‍👩‍👧\n\nمرحبا بكم  —  two  spaces';
    const created = await send(
      'post',
      `/tickets/${ticketId}/messages`,
      'employee',
      {
        content: content.replace(/\n/g, '\r\n'),
        expectedCycleId: cycleId,
        clientRequestId: randomUUID(),
      },
    ).expect(201);
    const stored = await db.ticketMessage.findUniqueOrThrow({
      where: { id: (created.body as { id: number }).id },
    });
    expect(stored.content).toBe(content);
  });

  it('accepts Arabic, Persian, apostrophes and hyphens in names', async () => {
    for (const name of [
      `${prefix}منطقة الرياض`,
      `${prefix}می‌خواهم`,
      `${prefix}O'Brien-Smith`,
      `${prefix}Saint-Étienne`,
    ]) {
      const response = await send(
        'post',
        '/organization/departments',
        'admin',
        {
          name,
        },
      ).expect(201);
      expect((response.body as Body).name).toBe(name.normalize('NFC'));
    }
    for (const displayName of [
      'محمد عبد الله',
      "Seán O'Brien-Ní Dhomhnaill",
      'زهرا احمدی‌نژاد',
    ]) {
      const response = await send('post', '/auth/accounts', 'admin', {
        displayName,
        jobTitle: 'Analyst',
        email: `${prefix}${randomUUID().slice(0, 8)}@test.invalid`,
        role: 'EMPLOYEE',
      }).expect(201);
      const user = (
        response.body as { user: { id: number; displayName: string } }
      ).user;
      createdUserIds.push(user.id);
      expect(user.displayName).toBe(displayName);
    }
  });

  it('trims and lowercases emails: " Alice@Kino.test " is stored lowercased and signs in', async () => {
    const local = `${prefix}Alice`;
    const response = await send('post', '/auth/accounts', 'admin', {
      displayName: 'Alice Example',
      jobTitle: 'Analyst',
      email: `  ${local}@Kino.test `,
      role: 'EMPLOYEE',
    }).expect(201);
    const user = (response.body as { user: { id: number; email: string } })
      .user;
    createdUserIds.push(user.id);
    expect(user.email).toBe(`${local.toLowerCase()}@kino.test`);
    const password = 'InputRules-Password-123!';
    await db.user.update({
      where: { id: user.id },
      data: {
        password: await bcrypt.hash(password, 4),
        activatedAt: new Date(),
        status: 'ACTIVE',
      },
    });
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Requested-With', 'service-desk')
      .send({ email: ` ${local.toUpperCase()}@KINO.test `, password })
      .expect(201);
    expect(login.body).toHaveProperty('accessToken');
  });

  it('turns a database input error into 400 without hiding real server errors', async () => {
    const organization = app.get(OrganizationService);
    const spy = jest.spyOn(organization, 'listRegions');
    spy.mockImplementationOnce(
      () => db.$queryRaw`SELECT ${'a\u0000b'}::text` as never,
    );
    const nul = await send('get', '/organization/regions').expect(400);
    expect(nul.body).toEqual({
      statusCode: 400,
      message: 'Invalid input',
      error: 'Bad Request',
    });
    spy.mockImplementationOnce(
      () => db.$queryRaw`SELECT ${3000000000}::int` as never,
    );
    await send('get', '/organization/regions').expect(400);
    spy.mockImplementationOnce(
      () => db.region.create({ data: { name: 'x'.repeat(300) } }) as never,
    );
    await send('get', '/organization/regions').expect(400);
    spy.mockImplementationOnce(() => {
      throw new Error('real failure');
    });
    const real = await send('get', '/organization/regions').expect(500);
    expect(real.body).toEqual({
      statusCode: 500,
      message: 'Internal server error',
    });
    spy.mockImplementationOnce(
      () => db.$queryRaw`SELECT * FROM "MissingTable"` as never,
    );
    await send('get', '/organization/regions').expect(500);
  });
  it('input:audit reports stored names that break the rules and fixes only what it is told to, with an audit entry', async () => {
    const zeroWidth = await db.region.create({
      data: { name: `${prefix}Zero\u200BWidth` },
    });
    const spaced = await db.region.create({
      data: { name: `${prefix}Spaced   Region` },
    });
    const person = await db.user.create({
      data: {
        email: `${prefix}crlf@test.invalid`,
        displayName: 'Inj\r\nBcc: x@evil.test',
        role: 'EMPLOYEE',
      },
    });
    createdUserIds.push(person.id);
    const lines: string[] = [];
    const report = await runInputAudit({
      prisma: db,
      fix: false,
      only: new Set(),
      out: (line) => lines.push(line),
    });
    const mine = report.findings.filter(
      (f) =>
        (f.source === 'Region' && [zeroWidth.id, spaced.id].includes(f.id)) ||
        (f.source === 'User' && f.id === person.id),
    );
    expect(mine.map((f) => [f.source, f.id, f.proposed, f.blocker])).toEqual([
      ['Region', zeroWidth.id, `${prefix}ZeroWidth`, null],
      ['Region', spaced.id, `${prefix}Spaced Region`, null],
      ['User', person.id, 'Inj Bcc: x@evil.test', null],
    ]);
    expect(lines.at(-1)).toBe(
      'Report only: nothing was changed. Run with --fix to apply.',
    );
    expect(
      (await db.region.findUniqueOrThrow({ where: { id: zeroWidth.id } })).name,
    ).toBe(`${prefix}Zero\u200BWidth`);
    const fixed = await runInputAudit({
      prisma: db,
      fix: true,
      only: new Set([`Region:${zeroWidth.id}`, `User:${person.id}`]),
      out: () => undefined,
    });
    expect(fixed.fixed.map((f) => `${f.source}:${f.id}`)).toEqual([
      `Region:${zeroWidth.id}`,
      `User:${person.id}`,
    ]);
    expect(
      (await db.region.findUniqueOrThrow({ where: { id: zeroWidth.id } })).name,
    ).toBe(`${prefix}ZeroWidth`);
    expect(
      (await db.region.findUniqueOrThrow({ where: { id: spaced.id } })).name,
    ).toBe(`${prefix}Spaced   Region`);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: person.id } }))
        .displayName,
    ).toBe('Inj Bcc: x@evil.test');
    const audits = await db.auditEvent.findMany({
      where: {
        action: 'input.cleaned',
        entityId: { in: [String(zeroWidth.id), String(person.id)] },
      },
      orderBy: { id: 'asc' },
    });
    expect(audits.map((a) => [a.entityType, a.entityId, a.changes])).toEqual([
      [
        'Region',
        String(zeroWidth.id),
        {
          name: { from: `${prefix}Zero\u200BWidth`, to: `${prefix}ZeroWidth` },
        },
      ],
      [
        'User',
        String(person.id),
        {
          displayName: {
            from: 'Inj\r\nBcc: x@evil.test',
            to: 'Inj Bcc: x@evil.test',
          },
        },
      ],
    ]);
  });
});
