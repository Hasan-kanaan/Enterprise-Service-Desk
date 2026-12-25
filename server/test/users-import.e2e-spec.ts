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
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';
import { removeFixtures } from './fixture-cleanup';
import { xlsx } from './fixtures/xlsx';
import { AccountInvitationEmailService } from '../src/notifications/account-invitation-email.service';
import { AccountSecurityService } from '../src/auth/account-security.service';
import type { ImportPreview } from '../src/users/import/users-import.service';

const HEADERS = [
  'Email',
  'Full name',
  'Job title',
  'Role',
  'Department',
  'Manager email',
  'Additional managers',
];
const MAPPING = {
  email: 0,
  displayName: 1,
  jobTitle: 2,
  role: 3,
  department: 4,
  primaryLineManager: 5,
  additionalLineManagers: 6,
};

describe('User import (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let mail: FakeMailProvider;
  let users: Record<string, User>;
  let prefix: string;
  let regionId: number;
  let departmentId: number;
  let departmentName: string;
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({ sub: users[name].id, sid: sessions[name], sessionVersion: users[name].sessionVersion })}`;
  const server = () => request(app.getHttpServer());
  // Accounts store emails lowercased.
  const email = (name: string) =>
    `${name}-${prefix}@test.invalid`.toLowerCase();
  const file = (rows: (string | null)[][]) =>
    xlsx({ People: [HEADERS, ...rows] }, { deflate: true });
  const preview = (who: string, bytes: Buffer, mapping = MAPPING) =>
    server()
      .post('/users/import/preview')
      .set('Authorization', auth(who))
      .field('sheet', 'People')
      .field('mapping', JSON.stringify(mapping))
      .attach('file', bytes, 'people.xlsx');
  const commit = (who: string, bytes: Buffer, fingerprint: string) =>
    server()
      .post('/users/import')
      .set('Authorization', auth(who))
      .field('sheet', 'People')
      .field('mapping', JSON.stringify(MAPPING))
      .field('fingerprint', fingerprint)
      .attach('file', bytes, 'people.xlsx');
  const imported = async () =>
    db.user.findMany({
      where: { email: { endsWith: `-${prefix}@test.invalid` } },
      select: { id: true },
    });

  /** Runs the worker on these tests' invitations only. */
  const sendInvitations = async (at = new Date()) => {
    const mine = (await imported()).map((u) => u.id);
    await db.accountInvitationEmail.updateMany({
      where: { userId: { notIn: mine }, status: 'PENDING' },
      data: { nextAttemptAt: new Date(Date.now() + 3_600_000) },
    });
    return app.get(AccountInvitationEmailService).runBatch(at);
  };

  beforeAll(async () => {
    mail = new FakeMailProvider();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(mail)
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
    prefix = randomUUID().slice(0, 8);
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    departmentName = `Finance ${prefix}`;
    departmentId = (
      await db.department.create({ data: { name: departmentName } })
    ).id;
    users = {};
    for (const [name, role] of Object.entries({
      superAdmin: UserRole.SUPER_ADMIN,
      admin: UserRole.ADMIN,
      otherAdmin: UserRole.ADMIN,
      employee: UserRole.EMPLOYEE,
      boss: UserRole.EMPLOYEE,
      supportManager: UserRole.MANAGER,
      agent: UserRole.AGENT,
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `${name}-${prefix}`,
          email: email(name),
          jobTitle: 'Tester',
          password: 'unused-test-hash',
          activatedAt: new Date(),
          role,
          regionId,
        },
      });
    }
  });
  afterEach(async () => {
    const all = await imported();
    await db.accountInvitationEmail.deleteMany({
      where: { userId: { in: all.map((u) => u.id) } },
    });
    await db.accountActionToken.deleteMany({
      where: { userId: { in: all.map((u) => u.id) } },
    });
    await removeFixtures(db, {
      users: all.map((u) => u.id),
      regions: [regionId],
    });
    await db.department.deleteMany({ where: { id: departmentId } });
  });

  it('inspects a workbook: sheets, headers and suggested columns', async () => {
    const bytes = xlsx({
      Notes: [['hello']],
      People: [HEADERS, [email('new'), 'New', 'Clerk', '', '', '', '']],
    });
    const body = (
      await server()
        .post('/users/import/inspect')
        .set('Authorization', auth('admin'))
        .attach('file', bytes, 'people.xlsx')
        .expect(200)
    ).body as {
      sheets: {
        name: string;
        headers: string[];
        dataRows: number;
        suggested: object;
      }[];
    };
    expect(body.sheets.map((s) => s.name)).toEqual(['Notes', 'People']);
    expect(body.sheets[1]).toMatchObject({
      headers: HEADERS,
      dataRows: 1,
      suggested: MAPPING,
    });
  });

  it('previews, then imports everything in one go: new people, updates, line managers across the file, invitations after commit', async () => {
    const bytes = file([
      // A manager who's only in this file, listed after their report.
      [
        email('newHire'),
        'New Hire',
        'Analyst',
        '',
        departmentName,
        email('newLead'),
        '',
      ],
      [
        email('newLead'),
        'New Lead',
        'Team lead',
        'Agent',
        departmentName,
        email('boss'),
        '',
      ],
      // Existing: name changes, role in the file differs (a note only), additional managers replaced.
      [
        email('employee'),
        'Employee Renamed',
        'Tester',
        'Manager',
        '',
        '',
        `${email('agent')}; ${email('newLead')}`,
      ],
      // Existing, nothing to change.
      [email('boss'), '', 'Tester', '', '', '', ''],
    ]);
    await db.userLineManager.create({
      data: {
        userId: users.employee.id,
        managerId: users.supportManager.id,
        type: 'SECONDARY',
      },
    });

    const shown = (await preview('admin', bytes).expect(200))
      .body as ImportPreview;
    expect(shown.counts).toEqual({
      create: 2,
      update: 1,
      unchanged: 1,
      problem: 0,
    });
    const employeeRow = shown.rows.find((r) => r.email === email('employee'))!;
    expect(employeeRow.notes[0]).toMatch(
      /Role stays Employee; the file says Manager/,
    );
    expect(employeeRow.changes).toEqual([
      {
        field: 'Display name',
        from: `employee-${prefix}`,
        to: 'Employee Renamed',
      },
      {
        field: 'Additional line managers',
        from: email('supportManager'),
        to: `${email('agent')}; ${email('newLead')}`,
      },
    ]);
    // Previewing writes nothing.
    expect(await db.user.count({ where: { email: email('newHire') } })).toBe(0);

    const result = (await commit('admin', bytes, shown.fingerprint).expect(201))
      .body as { created: number; updated: number; invitationsQueued: number };
    expect(result).toMatchObject({
      created: 2,
      updated: 1,
      unchanged: 1,
      invitationsQueued: 2,
    });

    const newHire = await db.user.findUniqueOrThrow({
      where: { email: email('newHire') },
      include: { lineManagers: true, invitationEmails: true },
    });
    const newLead = await db.user.findUniqueOrThrow({
      where: { email: email('newLead') },
      include: { lineManagers: true },
    });
    expect(newHire).toMatchObject({
      role: 'EMPLOYEE',
      jobTitle: 'Analyst',
      departmentId,
      password: null,
      activatedAt: null,
    });
    expect(newLead.role).toBe('AGENT');
    expect(newHire.lineManagers).toEqual([
      expect.objectContaining({
        managerId: newLead.id,
        type: 'PRIMARY',
        createdById: users.admin.id,
      }),
    ]);
    expect(newLead.lineManagers).toEqual([
      expect.objectContaining({ managerId: users.boss.id, type: 'PRIMARY' }),
    ]);
    expect(newHire.invitationEmails).toEqual([
      expect.objectContaining({
        status: 'PENDING',
        createdById: users.admin.id,
      }),
    ]);

    const employee = await db.user.findUniqueOrThrow({
      where: { id: users.employee.id },
      include: { lineManagers: { orderBy: { managerId: 'asc' } } },
    });
    expect(employee.displayName).toBe('Employee Renamed');
    expect(employee.role).toBe('EMPLOYEE');
    expect(employee.lineManagers.map((l) => [l.managerId, l.type])).toEqual(
      [
        [users.agent.id, 'SECONDARY'],
        [newLead.id, 'SECONDARY'],
      ].sort((a, b) => (a[0] as number) - (b[0] as number)),
    );
    // Existing people whose line managers changed are told in the app; new ones aren't.
    expect(
      await db.notification.count({
        where: {
          recipientUserId: users.employee.id,
          type: 'LINE_MANAGERS_CHANGED',
        },
      }),
    ).toBe(1);
    expect(
      await db.notification.count({ where: { recipientUserId: newHire.id } }),
    ).toBe(0);
    const audit = await db.auditEvent.findMany({
      where: {
        actorId: users.admin.id,
        createdAt: { gte: new Date(Date.now() - 60_000) },
      },
      select: { action: true, entityId: true },
    });
    // Bulk-written rows look exactly like single ones.
    const created = await db.auditEvent.findFirstOrThrow({
      where: { action: 'account.created', entityId: String(newHire.id) },
    });
    expect(created).toMatchObject({
      scope: 'BUSINESS',
      entityType: 'User',
      entityLabel: 'New Hire',
      actorId: users.admin.id,
      actorRole: 'ADMIN',
      details: { source: 'user import', row: 2 },
    });
    expect((created.changes as Record<string, unknown>).jobTitle).toEqual({
      from: null,
      to: 'Analyst',
    });
    expect(created.sessionId).toBe(sessions.admin);
    const summary = await db.auditEvent.findFirstOrThrow({
      where: { action: 'account.import', actorId: users.admin.id },
      orderBy: { id: 'desc' },
    });
    expect(summary.changes).toBeNull();
    expect(audit).toEqual(
      expect.arrayContaining([
        { action: 'account.import', entityId: null },
        { action: 'account.created', entityId: String(newHire.id) },
        { action: 'account.updated', entityId: String(users.employee.id) },
        {
          action: 'account.line_managers_changed',
          entityId: String(users.employee.id),
        },
      ]),
    );

    // The worker sends the activation emails; the import set no password.
    mail.messages.length = 0;
    await sendInvitations();
    expect(
      mail.messages.filter((m) => m.type === 'activation').map((m) => m.email),
    ).toEqual(expect.arrayContaining([email('newHire'), email('newLead')]));
    expect(
      await db.accountInvitationEmail.findFirstOrThrow({
        where: { userId: newHire.id },
      }),
    ).toMatchObject({ status: 'SENT', attempts: 1 });
    const sentAudit = await db.auditEvent.findFirstOrThrow({
      where: {
        action: 'account.activation_sent',
        entityId: String(newHire.id),
      },
    });
    expect(sentAudit.actorId).toBeNull();
    expect(sentAudit.details).toEqual({ requestedBy: 'user import' });
  });

  it('reports problems with row numbers and saves nothing while any remain', async () => {
    await db.user.update({
      where: { id: users.boss.id },
      data: { status: 'INACTIVE' },
    });
    const bytes = file([
      [email('ok'), 'Okay', 'Clerk', '', '', '', ''],
      ['not-an-email', 'Bad', 'Clerk', '', '', '', ''],
      [email('noTitle'), 'No title', '', '', '', '', ''],
      [email('ok'), 'Twice', 'Clerk', '', '', '', ''],
      [email('dept'), 'Dept', 'Clerk', '', 'Nowhere', '', ''],
      [email('mgr'), 'Mgr', 'Clerk', '', '', 'Boss Name', ''],
      [email('ghost'), 'Ghost', 'Clerk', '', '', email('nobody'), ''],
      [email('boss'), '', 'Tester', '', '', '', ''],
      [email('inactiveMgr'), 'X', 'Clerk', '', '', email('boss'), ''],
      [email('role'), 'Role', 'Clerk', 'Owner', '', '', ''],
    ]);
    const shown = (await preview('admin', bytes).expect(200))
      .body as ImportPreview;
    const problem = (row: number) =>
      shown.rows
        .find((r) => r.row === row)!
        .problems.map((p) => p.message)
        .join(' ');
    expect(shown.counts.problem).toBe(8);
    expect(problem(3)).toMatch('not a valid email');
    expect(shown.rows.find((r) => r.row === 4)).toMatchObject({
      problems: [],
      notes: ['No job title in the file.'],
    });
    expect(problem(5)).toMatch('same email is on row 2');
    expect(problem(6)).toMatch('Unknown department "Nowhere"');
    expect(problem(7)).toMatch('matched by email');
    expect(problem(8)).toMatch(
      `No account or row in this file has the email ${email('nobody')}`,
    );
    expect(problem(9)).toMatch('This account is inactive');
    expect(problem(10)).toMatch("inactive and can't be a line manager");
    expect(problem(11)).toMatch('Unknown role "Owner"');

    await commit('admin', bytes, shown.fingerprint).expect(400);
    expect(await db.user.count({ where: { email: email('ok') } })).toBe(0);
  });

  it('refuses the import when accounts changed after the preview', async () => {
    const bytes = file([
      [email('employee'), 'Changed Name', 'Tester', '', '', '', ''],
    ]);
    const shown = (await preview('admin', bytes).expect(200))
      .body as ImportPreview;
    await db.user.update({
      where: { id: users.employee.id },
      data: { jobTitle: 'Other' },
    });
    const refused = await commit('admin', bytes, shown.fingerprint).expect(409);
    expect((refused.body as { message: string }).message).toMatch(
      'changed since the preview',
    );
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: users.employee.id } }))
        .displayName,
    ).toBe(`employee-${prefix}`);
  });

  it('finds line manager loops across the file and what is stored', async () => {
    await db.userLineManager.create({
      data: {
        userId: users.boss.id,
        managerId: users.employee.id,
        type: 'PRIMARY',
      },
    });
    const shown = (
      await preview(
        'admin',
        file([
          [email('employee'), '', 'Tester', '', '', email('a'), ''],
          [email('a'), 'A', 'Clerk', '', '', email('boss'), ''],
        ]),
      ).expect(200)
    ).body as ImportPreview;
    expect(shown.counts.problem).toBe(2);
    expect(shown.rows[0].problems[0].message).toBe(
      `This would create a line manager loop: employee-${prefix} → A → boss-${prefix} → employee-${prefix}.`,
    );
  });

  it('keeps admins from importing or changing administrator accounts; the super admin can', async () => {
    const bytes = file([
      [email('newAdmin'), 'New Admin', 'IT', 'Admin', '', '', ''],
      [email('otherAdmin'), 'Renamed', 'Tester', '', '', '', ''],
      [email('superAdmin'), 'Renamed', 'Tester', '', '', '', ''],
      [email('sa2'), 'Second', 'IT', 'Super admin', '', '', ''],
    ]);
    const byAdmin = (await preview('admin', bytes).expect(200))
      .body as ImportPreview;
    expect(byAdmin.rows.map((r) => r.problems[0]?.message)).toEqual([
      "You can't create administrator accounts.",
      "You can't change administrator accounts.",
      "The super admin account can't be changed by an import.",
      "Super admin accounts can't be imported.",
    ]);
    const bySuper = (await preview('superAdmin', bytes).expect(200))
      .body as ImportPreview;
    expect(bySuper.rows.map((r) => r.action)).toEqual([
      'create',
      'update',
      'problem',
      'problem',
    ]);
  });

  it('is for administrators only', async () => {
    const bytes = file([[email('x'), 'X', 'Clerk', '', '', '', '']]);
    for (const who of ['employee', 'agent', 'supportManager'])
      await server()
        .post('/users/import/inspect')
        .set('Authorization', auth(who))
        .attach('file', bytes, 'people.xlsx')
        .expect(403);
    await server()
      .post('/users/import/inspect')
      .attach('file', bytes, 'p.xlsx')
      .expect(401);
    await commit('employee', bytes, 'a'.repeat(64)).expect(403);
  });

  it('refuses files over 5 MB and unreadable files', async () => {
    await server()
      .post('/users/import/inspect')
      .set('Authorization', auth('admin'))
      .attach('file', Buffer.alloc(5 * 1024 * 1024 + 10, 0x61), 'big.csv')
      .expect(413);
    const bad = await server()
      .post('/users/import/inspect')
      .set('Authorization', auth('admin'))
      .attach('file', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), 'old.xls')
      .expect(400);
    expect((bad.body as { message: string }).message).toMatch('.xls');
  });

  it('reads CSV files the same way', async () => {
    const csv = Buffer.from(
      `${String.fromCharCode(0xfeff)}${HEADERS.join(';')}\r\n${email('csv')};"Csv, Person";Clerk;;;;\r\n`,
    );
    const shown = (
      await server()
        .post('/users/import/preview')
        .set('Authorization', auth('admin'))
        .field('sheet', 'CSV')
        .field('mapping', JSON.stringify(MAPPING))
        .attach('file', csv, 'people.csv')
        .expect(200)
    ).body as ImportPreview;
    expect(shown.rows[0]).toMatchObject({
      action: 'create',
      name: 'Csv, Person',
    });
  });

  it('the invitation worker waits out the one-minute throttle, retries failures and drops accounts that no longer need one', async () => {
    const make = async (name: string, data: object = {}) => {
      const user = await db.user.create({
        data: {
          email: email(name),
          displayName: name,
          jobTitle: 'Clerk',
          ...data,
        },
      });
      return db.accountInvitationEmail.create({
        data: { userId: user.id, nextAttemptAt: new Date() },
      });
    };
    const throttled = await make('throttled');
    const failing = await make('failing');
    const activated = await make('activated', {
      password: 'set-elsewhere',
      activatedAt: new Date(),
    });
    // An administrator just resent the activation email by hand.
    await app
      .get(AccountSecurityService)
      .issue(throttled.userId, 'ACCOUNT_ACTIVATION');
    mail.fail = false;
    // Only the "failing" row reaches the mail provider in this batch: the
    // throttled and the already-activated ones stop before sending.
    const failOnce = jest
      .spyOn(mail, 'sendAccountActivation')
      .mockRejectedValueOnce(new Error('Simulated delivery failure'));
    const now = new Date();
    await sendInvitations(now);
    failOnce.mockRestore();
    const row = (id: number) =>
      db.accountInvitationEmail.findUniqueOrThrow({ where: { id } });

    // Throttled: not sent, not counted as an attempt, back after the minute.
    const waiting = await row(throttled.id);
    expect(waiting).toMatchObject({
      status: 'PENDING',
      attempts: 0,
      sentAt: null,
    });
    expect(waiting.nextAttemptAt.getTime()).toBe(now.getTime() + 61_000);
    // Failed delivery: retried later, with the attempt counted.
    const retry = await row(failing.id);
    expect(retry).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      lastError: 'Delivery failed',
    });
    expect(retry.nextAttemptAt.getTime()).toBeGreaterThan(now.getTime());
    // Already activated another way: dropped.
    expect(await row(activated.id)).toMatchObject({ status: 'SKIPPED' });

    // After the throttle, the waiting one goes out (with a fresh link).
    await db.accountActionToken.updateMany({
      where: { userId: throttled.userId },
      data: { createdAt: new Date(Date.now() - 120_000) },
    });
    await sendInvitations(new Date(now.getTime() + 62_000));
    expect(await row(throttled.id)).toMatchObject({
      status: 'SENT',
      attempts: 1,
    });
  });
});
