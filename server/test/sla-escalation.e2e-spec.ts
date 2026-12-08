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
    setRuntimeSettings({ ...original, slaManagerEscalationHours: 4 });
    // The sweep is global and the test database keeps other suites' tickets:
    // mark them as escalated far ahead, so only this suite's tickets escalate
    // (and other suites' email outboxes stay clear).
    await db.$executeRaw`
      INSERT INTO "TicketSlaEscalation" ("ticketId", level, "dueAt", "createdAt")
      SELECT t.id, l.level::"SlaEscalationLevel", t."currentDueAt", ${SHIELD}
      FROM "Ticket" t
      CROSS JOIN (VALUES ('TEAM_LEAD'), ('MANAGER')) AS l(level)
      WHERE t."currentDueAt" IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM "TicketSlaEscalation" e
          WHERE e."ticketId" = t.id AND e."createdAt" = ${SHIELD})`;
    const prefix = randomUUID();
    users = {};
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      manager: 'MANAGER',
      teamManager: 'MANAGER',
      lead: 'AGENT',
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
    const led = await db.team.create({
      data: {
        name: `led-${prefix}`,
        scope: 'GLOBAL',
        teamLeadId: users.lead,
        managers: { create: { managerId: users.teamManager } },
      },
    });
    const leaderless = await db.team.create({
      data: {
        name: `leaderless-${prefix}`,
        scope: 'GLOBAL',
        managers: { create: { managerId: users.teamManager } },
      },
    });
    teams = [led.id, leaderless.id];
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
    extra: { teamId?: number; managerId?: number | null; status?: string } = {},
  ) =>
    (
      await db.ticket.create({
        data: {
          title: 'Overdue',
          description: 'Overdue',
          requesterId: users.employee,
          categoryId,
          status: (extra.status ?? 'IN_PROGRESS') as 'IN_PROGRESS',
          assignedTeamId: extra.teamId ?? teams[0],
          assignedManagerId:
            extra.managerId === undefined ? users.manager : extra.managerId,
          assignedAgentId: users.agent,
          firstResponseDueAt: dueAt,
          resolutionDueAt: new Date(dueAt.getTime() + 8 * HOUR),
        },
      })
    ).id;
  const sent = (ticketId: number) =>
    db.notification
      .findMany({
        where: { ticketId, type: { in: ['SLA_BREACHED', 'SLA_ESCALATED'] } },
        orderBy: { id: 'asc' },
        select: { type: true, recipientUserId: true },
      })
      .then((rows) =>
        rows.map((row) => [
          row.type,
          Object.keys(users).find(
            (name) => users[name] === row.recipientUserId,
          ),
        ]),
      );

  it('tells the team lead first, then the responsible manager, each once', async () => {
    const now = new Date();
    const id = await ticket(new Date(now.getTime() - HOUR));

    await escalations.runSweep(now);
    await escalations.runSweep(now);
    expect(await sent(id)).toEqual([['SLA_BREACHED', 'lead']]);

    await escalations.runSweep(new Date(now.getTime() + 3 * HOUR));
    expect(await sent(id)).toHaveLength(1);

    const later = new Date(now.getTime() + 4 * HOUR + 1000);
    await escalations.runSweep(later);
    await escalations.runSweep(later);
    expect(await sent(id)).toEqual([
      ['SLA_BREACHED', 'lead'],
      ['SLA_ESCALATED', 'manager'],
    ]);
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

  it('stops before the manager once support replies, and escalates the next missed deadline again', async () => {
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
    expect(await sent(id)).toEqual([['SLA_BREACHED', 'lead']]);

    await escalations.runSweep(new Date(now.getTime() + 7 * HOUR));
    expect(await sent(id)).toEqual([
      ['SLA_BREACHED', 'lead'],
      ['SLA_BREACHED', 'lead'],
    ]);
  });

  it("goes straight to the team's manager when there is no lead or responsible manager", async () => {
    const now = new Date();
    const id = await ticket(new Date(now.getTime() - HOUR), {
      teamId: teams[1],
      managerId: null,
    });
    await escalations.runSweep(now);
    await escalations.runSweep(new Date(now.getTime() + 5 * HOUR));
    expect(await sent(id)).toEqual([['SLA_ESCALATED', 'teamManager']]);
  });

  it('tells both at once when the manager delay is 0', async () => {
    setRuntimeSettings({ ...runtimeSettings(), slaManagerEscalationHours: 0 });
    const now = new Date();
    const id = await ticket(new Date(now.getTime() - HOUR));
    await escalations.runSweep(now);
    expect(await sent(id)).toEqual([
      ['SLA_BREACHED', 'lead'],
      ['SLA_ESCALATED', 'manager'],
    ]);
  });
});
