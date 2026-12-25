import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from './http-test';
import { removeFixtures } from './fixture-cleanup';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { AttachmentStorage } from '../src/tickets/attachment-storage';
import { AutoCloseService } from '../src/tickets/auto-close.service';
import { waitingAutoCloseAfterMs } from '../src/tickets/auto-close.config';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  TICKET_BUSY_RETRY_AFTER_SECONDS,
  TICKET_LOCK_WAIT_MS,
} from '../src/prisma/transactions';
import { TICKET_BUSY_MESSAGE } from '../src/prisma/database-busy.exception';
import { jwtConstants } from '../src/auth/auth.constants';
import { Prisma, User, UserRole } from '../generated/prisma/client';

const GENERIC = 'Data changed concurrently; reload before retrying';
const CYCLE_CHANGED =
  'This ticket was closed or reopened while you were writing, so nothing was sent. Load the latest version, then check your text.';

describe('Concurrent writes on tickets (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let storageDir: string;
  const previousStorage = process.env.ATTACHMENT_STORAGE_DIR;
  let users: Record<string, User>;
  let teamId: number, categoryId: number;
  let ticketId: number, cycleId: number;
  let otherTicketId: number, otherCycleId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const post = (path: string, who: string, body: object) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const patch = (path: string, who: string, body: object) =>
    request(app.getHttpServer())
      .patch(path)
      .set('Authorization', `Bearer ${token(who)}`)
      .send(body);
  const write = (
    who: string,
    kind: 'messages' | 'internal-notes' = 'messages',
    key = randomUUID(),
    target = ticketId,
    cycle = cycleId,
  ) =>
    post(`/tickets/${target}/${kind}`, who, {
      content: `Concurrent ${kind} from ${who}`,
      expectedCycleId: cycle,
      clientRequestId: key,
    });
  const resolve = () =>
    patch(`/tickets/${ticketId}/status`, 'manager', {
      status: 'RESOLVED',
      resolutionSummary: 'Issue addressed and verified',
    });
  const reopen = () =>
    post(`/tickets/${ticketId}/reopen`, 'employee', {
      reason: 'The problem came back again',
    });
  const sleep = (ms: number) =>
    new Promise<void>((done) => setTimeout(done, ms));
  const holdTicketLock = (
    id: number,
    whileLocked: (tx: Prisma.TransactionClient) => Promise<void>,
  ) => {
    let release!: () => void;
    let ready!: () => void;
    const locked = new Promise<void>((done) => {
      ready = done;
    });
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const finished = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Ticket" WHERE id = ${id} FOR UPDATE`;
      ready();
      await gate;
      await whileLocked(tx);
    });
    return { locked, release, finished };
  };
  const makeTicket = async (title: string) => {
    const ticket = await db.ticket.create({
      data: {
        title,
        description: 'Concurrency fixture',
        requesterId: users.employee.id,
        categoryId,
        status: 'IN_PROGRESS',
        assignedTeamId: teamId,
        assignedAgentId: users.agent.id,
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
    return { id: ticket.id, cycle: ticket.workCycles[0].id };
  };

  let rushTeams: number[] = [];
  let rushSpecialties: number[] = [];

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'eds-concurrency-test-'));
    process.env.ATTACHMENT_STORAGE_DIR = storageDir;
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
    await rm(storageDir, { recursive: true, force: true });
    if (previousStorage === undefined)
      delete process.env.ATTACHMENT_STORAGE_DIR;
    else process.env.ATTACHMENT_STORAGE_DIR = previousStorage;
  });
  beforeEach(async () => {
    users = {};
    rushTeams = [];
    rushSpecialties = [];
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      manager: 'MANAGER',
      agent: 'AGENT',
      second: 'AGENT',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${prefix}`.slice(0, 50),
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
    teamId = (
      await db.team.create({
        data: { name: `team-${prefix}`, scope: 'GLOBAL' },
      })
    ).id;
    await db.teamMember.createMany({
      data: ['agent', 'second'].map((name) => ({
        teamId,
        userId: users[name].id,
      })),
    });
    await db.teamManager.create({
      data: { teamId, managerId: users.manager.id },
    });
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
    ({ id: ticketId, cycle: cycleId } = await makeTicket('First ticket'));
    ({ id: otherTicketId, cycle: otherCycleId } =
      await makeTicket('Second ticket'));
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await db.attachment.deleteMany({
      where: { uploaderId: { in: Object.values(users).map((u) => u.id) } },
    });
    await removeFixtures(db, {
      users: Object.values(users).map((u) => u.id),
      teams: [teamId, ...rushTeams],
      categories: [categoryId],
    });
    await db.specialty.deleteMany({ where: { id: { in: rushSpecialties } } });
  });

  it('accepts every request sent at the same moment and shares them between the teams', async () => {
    const before = await db.ticketRoutingConfiguration.findUnique({
      where: { id: 1 },
    });
    const specialty = await db.specialty.create({
      data: {
        name: `rush-${randomUUID()}`,
        categories: { create: { categoryId } },
        teams: { create: { teamId } },
      },
    });
    const otherTeam = await db.team.create({
      data: {
        name: `rush-${randomUUID()}`,
        scope: 'GLOBAL',
        specialties: { create: { specialtyId: specialty.id } },
      },
    });
    rushTeams = [otherTeam.id];
    rushSpecialties = [specialty.id];
    const routing = { enabled: true, strategy: 'EQUAL_ROUND_ROBIN' as const };
    await db.ticketRoutingConfiguration.upsert({
      where: { id: 1 },
      create: { id: 1, ...routing },
      update: routing,
    });
    try {
      const people = ['employee', 'manager', 'agent', 'second'];
      const answers = await Promise.all(
        Array.from({ length: 24 }, (_, index) =>
          post('/tickets', people[index % people.length], {
            clientRequestId: randomUUID(),
            title: 'The network is down',
            description: 'Nobody on this floor can work.',
            categoryId,
            allRegions: true,
            allDepartments: true,
            affectedRegionIds: [],
            affectedDepartmentIds: [],
          }),
        ),
      );
      expect(answers.map(({ status }) => status)).toEqual(
        Array.from({ length: 24 }, () => 201),
      );
      const created = await db.ticket.groupBy({
        by: ['assignedTeamId'],
        where: { categoryId, title: 'The network is down' },
        _count: { _all: true },
      });
      expect(
        Object.fromEntries(
          created.map((row) => [row.assignedTeamId, row._count._all]),
        ),
      ).toEqual({ [teamId]: 12, [otherTeam.id]: 12 });
    } finally {
      await db.ticketRoutingConfiguration.update({
        where: { id: 1 },
        data: {
          enabled: before?.enabled ?? false,
          strategy: before?.strategy ?? 'EQUAL_ROUND_ROBIN',
          lastAssignedTeamId: before?.lastAssignedTeamId ?? null,
        },
      });
    }
  });

  it('saves every message and note sent to one ticket at the same moment', async () => {
    for (let round = 0; round < 3; round++) {
      const responses = await Promise.all([
        write('agent'),
        write('employee'),
        write('agent', 'internal-notes'),
        write('manager', 'internal-notes'),
        write('employee'),
        write('employee'),
      ]);
      expect(responses.map((r) => r.status)).toEqual([
        201, 201, 201, 201, 201, 201,
      ]);
    }
    expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(12);
    expect(await db.ticketInternalNote.count({ where: { ticketId } })).toBe(6);
  });

  it('saves posts on two tickets that notify each other at the same moment', async () => {
    for (let round = 0; round < 5; round++) {
      const responses = await Promise.all([
        write('agent', 'messages', randomUUID(), ticketId, cycleId),
        write(
          'employee',
          'messages',
          randomUUID(),
          otherTicketId,
          otherCycleId,
        ),
        write('employee', 'messages', randomUUID(), ticketId, cycleId),
        write('agent', 'messages', randomUUID(), otherTicketId, otherCycleId),
      ]);
      expect(responses.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    }
    expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(10);
    expect(
      await db.ticketMessage.count({ where: { ticketId: otherTicketId } }),
    ).toBe(10);
  });

  it('creates one message for a request key sent twice at once and returns it to both', async () => {
    for (const kind of ['messages', 'internal-notes'] as const) {
      const who = kind === 'messages' ? 'employee' : 'agent';
      const key = randomUUID();
      const responses = await Promise.all([
        write(who, kind, key),
        write(who, kind, key),
        write(who, kind, key),
      ]);
      expect(responses.map((r) => r.status)).toEqual([201, 201, 201]);
      const ids = new Set(responses.map((r) => (r.body as { id: number }).id));
      expect(ids.size).toBe(1);
      const count =
        kind === 'messages'
          ? await db.ticketMessage.count({ where: { ticketId } })
          : await db.ticketInternalNote.count({ where: { ticketId } });
      expect(count).toBe(1);
    }
  });

  it('answers a message that waited behind a resolution with the cycle-ended conflict', async () => {
    const blocker = holdTicketLock(ticketId, async (tx) => {
      const now = new Date();
      await tx.ticketWorkCycle.update({
        where: { id: cycleId },
        data: { outcome: 'RESOLVED', endedAt: now },
      });
      await tx.ticket.update({
        where: { id: ticketId },
        data: { status: 'RESOLVED', resolvedAt: now },
      });
    });
    await blocker.locked;
    const pending = write('agent');
    const settled = pending.then((response) => response);
    await sleep(300);
    blocker.release();
    await blocker.finished;
    const response = await settled;
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.body)).toContain(CYCLE_CHANGED);
    expect(JSON.stringify(response.body)).not.toContain(GENERIC);
    expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(0);
  });

  it('keeps a message and a real resolve exclusive', async () => {
    const [message, resolved] = await Promise.all([write('agent'), resolve()]);
    expect(resolved.status).toBe(200);
    if (message.status === 201)
      expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(1);
    else {
      expect(message.status).toBe(409);
      expect(JSON.stringify(message.body)).toContain(CYCLE_CHANGED);
    }
  });

  it('lets one of five parallel resolutions win and gives the others the normal answer', async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () => resolve()),
    );
    expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
    const losers = responses.filter((r) => r.status !== 200);
    expect(losers).toHaveLength(4);
    for (const loser of losers) {
      expect(loser.status).toBe(409);
      expect(JSON.stringify(loser.body)).not.toContain(GENERIC);
    }
    expect(
      await db.ticketWorkCycle.count({
        where: { ticketId, outcome: 'RESOLVED' },
      }),
    ).toBe(1);
  });

  it('lets one of three parallel reopenings win', async () => {
    await resolve().expect(200);
    const responses = await Promise.all([reopen(), reopen(), reopen()]);
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    for (const loser of responses.filter((r) => r.status !== 201))
      expect(JSON.stringify(loser.body)).not.toContain(GENERIC);
    expect(await db.ticketWorkCycle.count({ where: { ticketId } })).toBe(2);
  });

  it(
    'answers a writer that waits too long for the ticket with 503 busy, and the resend succeeds',
    async () => {
      const blocker = holdTicketLock(ticketId, () => Promise.resolve());
      await blocker.locked;
      const key = randomUUID();
      const busy = await write('employee', 'messages', key)
        .then((response) => response)
        .finally(async () => {
          blocker.release();
          await blocker.finished;
        });
      expect(busy.status).toBe(503);
      expect(busy.headers['retry-after']).toBe(
        String(TICKET_BUSY_RETRY_AFTER_SECONDS),
      );
      expect(busy.body).toMatchObject({ message: TICKET_BUSY_MESSAGE });
      expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(0);
      const resent = await write('employee', 'messages', key).expect(201);
      const again = await write('employee', 'messages', key).expect(201);
      expect((again.body as { id: number }).id).toBe(
        (resent.body as { id: number }).id,
      );
      expect(await db.ticketMessage.count({ where: { ticketId } })).toBe(1);
    },
    4 * TICKET_LOCK_WAIT_MS + 20_000,
  );

  it('skips a waiting ticket in the auto-close sweep while a message holds its lock', async () => {
    await db.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'WAITING_FOR_EMPLOYEE',
        waitingSince: new Date(Date.now() - waitingAutoCloseAfterMs() - 60_000),
      },
    });
    const blocker = holdTicketLock(ticketId, () => Promise.resolve());
    await blocker.locked;
    await app.get(AutoCloseService).runWaitingSweep(new Date());
    blocker.release();
    await blocker.finished;
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status,
    ).toBe('WAITING_FOR_EMPLOYEE');
    await write('employee').expect(201);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status,
    ).toBe('IN_PROGRESS');
  });

  it('retries a forced serialization failure and removes a deleted file once', async () => {
    const created = await request(app.getHttpServer())
      .post(`/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${token('employee')}`)
      .field(
        'payload',
        JSON.stringify({
          content: 'With a file',
          expectedCycleId: cycleId,
          clientRequestId: randomUUID(),
        }),
      )
      .attach('files', Buffer.from('service desk report'), 'report.txt')
      .expect(201);
    const record = created.body as {
      id: number;
      attachments: { id: number }[];
    };
    const fileId = record.attachments[0].id;
    const stored = await db.attachment.findUniqueOrThrow({
      where: { id: fileId },
    });
    const remove = jest.spyOn(app.get(AttachmentStorage), 'remove');
    const original = db.$transaction.bind(db) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    let attempts = 0;
    jest
      .spyOn(db, '$transaction')
      .mockImplementation((action: unknown, options: unknown) => {
        const level = (options as { isolationLevel?: string } | undefined)
          ?.isolationLevel;
        if (
          typeof action !== 'function' ||
          level !== Prisma.TransactionIsolationLevel.ReadCommitted
        )
          return original(action, options);
        attempts++;
        if (attempts > 1) return original(action, options);
        return original(async (tx: unknown) => {
          await (action as (tx: unknown) => Promise<unknown>)(tx);
          throw new Prisma.PrismaClientKnownRequestError('forced', {
            code: 'P2034',
            clientVersion: 'test',
          });
        }, options);
      });
    const response = await request(app.getHttpServer())
      .delete(
        `/tickets/${ticketId}/messages/${record.id}/attachments/${fileId}`,
      )
      .set('Authorization', `Bearer ${token('employee')}`)
      .send({ expectedCycleId: cycleId });
    expect(response.status).toBe(200);
    expect(attempts).toBe(2);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(stored.storageKey);
    const after = await db.attachment.findUniqueOrThrow({
      where: { id: fileId },
    });
    expect(after.deletedAt).not.toBeNull();
    expect(after.purgedAt).not.toBeNull();
  });
});
