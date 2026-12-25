import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  runtimeSettings,
  setRuntimeSettings,
} from '../src/settings/runtime-settings';
import { SlaEscalationService } from '../src/tickets/sla-escalation.service';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';
import type { UserRole } from '../generated/prisma/client';

const HOUR = 60 * 60 * 1000;
const SHIELD = new Date('9999-01-01T00:00:00Z');

describe('SLA escalation (PostgreSQL)', () => {
  let app: INestApplication, db: PrismaService;
  let escalations: SlaEscalationService;
  let users: Record<string, number>;
  let teams: number[], categoryId: number;
  const original = { ...runtimeSettings() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(PrismaService);
    escalations = app.get(SlaEscalationService);
  });
  afterAll(async () => {
    setRuntimeSettings(original);
    await db?.ticketSlaEscalation.deleteMany({ where: { createdAt: SHIELD } });
    await app?.close();
  });

  beforeEach(async () => {
    setRuntimeSettings(original);
    // The sweep is global and the test database keeps other suites' tickets:
    // mark them as escalated far ahead, so only this suite's tickets escalate
    // (and other suites' email outboxes stay clear).
    await db.$executeRaw`
      INSERT INTO "TicketSlaEscalation" ("ticketId", "dueAt", "createdAt")
      SELECT t.id, t."currentDueAt", ${SHIELD}
      FROM "Ticket" t
      WHERE t."currentDueAt" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "TicketSlaEscalation" e
          WHERE e."ticketId" = t.id AND e."createdAt" = ${SHIELD})`;
    const prefix = randomUUID();
    users = {};
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      manager: 'MANAGER',
      secondManager: 'MANAGER',
      helpingManager: 'MANAGER',
      agent: 'AGENT',
    })) {
      users[name] = (
        await db.user.create({
          data: {
            displayName: `${name}-${prefix}`.slice(0, 50),
            email: `${name}-${prefix}@test.invalid`,
            password: 'unused',
            activatedAt: new Date(),
            role: role as UserRole,
          },
        })
      ).id;
    }
    const team = async (name: string, managers: number[]) =>
      (
        await db.team.create({
          data: {
            name: `${name}-${prefix}`,
            scope: 'GLOBAL',
            managers: {
              create: managers.map((managerId) => ({ managerId })),
            },
          },
        })
      ).id;
    teams = [
      await team('own', [users.manager, users.secondManager]),
      await team('helping', [users.helpingManager]),
    ];
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
  });
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users),
      teams,
      categories: [categoryId],
    });
  });

  /** An in-progress ticket whose first response was due at `dueAt`. */
  const ticket = async (
    dueAt: Date,
    extra: { teamId?: number | null; status?: string } = {},
  ) =>
    (
      await db.ticket.create({
        data: {
          title: 'Overdue',
          description: 'Overdue',
          requesterId: users.employee,
          categoryId,
          status: (extra.status ?? 'IN_PROGRESS') as 'IN_PROGRESS',
          assignedTeamId: extra.teamId === undefined ? teams[0] : extra.teamId,
          assignedAgentId: extra.teamId === null ? null : users.agent,
          workCycles: {
            create: {
              sequenceNumber: 1,
              type: 'ORIGINAL',
              startedAt: new Date(),
            },
          },
          firstResponseDueAt: dueAt,
          resolutionDueAt: new Date(dueAt.getTime() + 8 * HOUR),
        },
      })
    ).id;
  const sent = (ticketId: number) =>
    db.notification
      .findMany({
        where: { ticketId, type: 'SLA_BREACHED' },
        orderBy: { id: 'asc' },
        select: { recipientUserId: true },
      })
      .then((rows) =>
        rows
          .map((row) =>
            Object.keys(users).find(
              (name) => users[name] === row.recipientUserId,
            ),
          )
          .sort(),
      );

  it("tells all of the team's managers once, without a second step", async () => {
    const now = new Date();
    const id = await ticket(new Date(now.getTime() - HOUR));

    await escalations.runSweep(now);
    await escalations.runSweep(now);
    await escalations.runSweep(new Date(now.getTime() + 5 * HOUR));
    expect(await sent(id)).toEqual(['manager', 'secondManager']);
  });

  it('also tells the managers of a team that helps with a subtask', async () => {
    const now = new Date();
    const id = await ticket(new Date(now.getTime() - HOUR));
    const cycle = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId: id },
    });
    await db.subtask.create({
      data: {
        ticketId: id,
        createdInCycleId: cycle.id,
        title: 'Check the firewall',
        description: '',
        assignedTeamId: teams[1],
      },
    });
    await escalations.runSweep(now);
    expect(await sent(id)).toEqual([
      'helpingManager',
      'manager',
      'secondManager',
    ]);
  });

  it('tells nobody about a late ticket without a team', async () => {
    const now = new Date();
    const id = await ticket(new Date(now.getTime() - HOUR), {
      teamId: null,
      status: 'NEW',
    });
    await escalations.runSweep(now);
    expect(await sent(id)).toEqual([]);
    expect(
      await db.ticketSlaEscalation.count({ where: { ticketId: id } }),
    ).toBe(1);
  });

  it('ignores tickets on time, waiting on the requester or finished', async () => {
    const now = new Date();
    const onTime = await ticket(new Date(now.getTime() + HOUR));
    const waiting = await ticket(new Date(now.getTime() - HOUR), {
      status: 'WAITING_FOR_EMPLOYEE',
    });
    const resolved = await ticket(new Date(now.getTime() - HOUR), {
      status: 'RESOLVED',
    });
    await escalations.runSweep(now);
    for (const id of [onTime, waiting, resolved])
      expect(await sent(id)).toEqual([]);
  });

  it('tells them again when the next deadline is missed', async () => {
    const now = new Date();
    const id = await ticket(new Date(now.getTime() - HOUR));
    await escalations.runSweep(now);

    // The first reply moves the current deadline to resolution, still ahead.
    await db.ticket.update({
      where: { id },
      data: {
        firstRespondedAt: now,
        resolutionDueAt: new Date(now.getTime() + 6 * HOUR),
      },
    });
    await escalations.runSweep(new Date(now.getTime() + 5 * HOUR));
    expect(await sent(id)).toEqual(['manager', 'secondManager']);

    await escalations.runSweep(new Date(now.getTime() + 7 * HOUR));
    expect(await sent(id)).toEqual([
      'manager',
      'manager',
      'secondManager',
      'secondManager',
    ]);
  });
});
