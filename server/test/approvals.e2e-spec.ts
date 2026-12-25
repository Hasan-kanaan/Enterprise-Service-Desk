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
import { ApprovalRemindersService } from '../src/approvals/approval-reminders.service';
import { SlaBackfillService } from '../src/tickets/sla-backfill.service';
import {
  runtimeSettings,
  setRuntimeSettings,
} from '../src/settings/runtime-settings';
import { removeFixtures } from './fixture-cleanup';
import {
  OWN_APPROVAL_MESSAGE,
  OWN_REQUEST_MESSAGE,
} from '../src/approvals/approvals.service';
import {
  ApprovalRule,
  NotificationType,
  User,
  UserRole,
} from '../generated/prisma/client';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const REASON = 'This purchase is not in this quarter budget.';

describe('Line manager approval (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let sweep: ApprovalRemindersService;
  let users: Record<string, User>;
  let categoryId: number, plainCategoryId: number, departmentId: number;
  const original = runtimeSettings();
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const server = () => request(app.getHttpServer());
  /** The fields this suite reads from the routes it calls. */
  type Body = {
    id: number;
    status: string;
    message: string;
    updatedAt: string;
    canDecide: boolean;
    canAsk: boolean;
    ticket: Record<string, unknown> & { status: string };
    approval: {
      state: string;
      rule: string;
      approvers: {
        user: { id: number };
        slot: string;
        decision: string | null;
      }[];
    };
    approvals: {
      state: string;
      skipReason: string | null;
      skipNote?: string | null;
      recordedBy?: { id: number } | null;
      approvers: Record<string, unknown>[];
    }[];
    items: {
      ticketId: number;
      myDecision: string | null;
      blocked?: string | null;
      approvers?: { id: number; user: { id: number } }[];
    }[];
    decided: boolean;
    count: number;
    currentCycle: { id: number };
    period: { declined: number; approverDeclined: number };
  };
  const json = (response: { body: unknown }) => response.body as Body;
  const get = (path: string, who: string) =>
    server().get(path).set('Authorization', auth(who));
  const post = (path: string, who: string, body: object = {}) =>
    server().post(path).set('Authorization', auth(who)).send(body);
  const put = (path: string, who: string, body: object) =>
    server().put(path).set('Authorization', auth(who)).send(body);
  const patch = (path: string, who: string, body: object) =>
    server().patch(path).set('Authorization', auth(who)).send(body);
  const submit = (who = 'employee', category = categoryId) =>
    post('/tickets', who, {
      clientRequestId: randomUUID(),
      title: 'New laptop',
      description: 'My laptop is five years old',
      categoryId: category,
      allRegions: true,
      allDepartments: true,
      affectedRegionIds: [],
      affectedDepartmentIds: [],
    }).expect(201);
  const notified = (who: string, type: NotificationType, ticketId: number) =>
    db.notification.count({
      where: { recipientUserId: users[who].id, type, ticketId },
    });
  const setRule = (rule: ApprovalRule | null) =>
    db.ticketCategory.update({
      where: { id: categoryId },
      data: { approvalRule: rule },
    });
  const lineManager = (
    who: string,
    manager: string,
    type: 'PRIMARY' | 'SECONDARY',
  ) =>
    db.userLineManager.create({
      data: { userId: users[who].id, managerId: users[manager].id, type },
    });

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
    sweep = app.get(ApprovalRemindersService);
  });
  afterAll(async () => {
    setRuntimeSettings(original);
    await app?.close();
  });
  beforeEach(async () => {
    setRuntimeSettings({
      ...original,
      approvalReminderHours: 48,
      approvalReminderMax: 2,
      approvalEscalationDays: 5,
    });
    users = {};
    const prefix = randomUUID();
    departmentId = (
      await db.department.create({ data: { name: `approvals-${prefix}` } })
    ).id;
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      boss: 'EMPLOYEE',
      second: 'EMPLOYEE',
      grandBoss: 'EMPLOYEE',
      head: 'EMPLOYEE',
      stranger: 'EMPLOYEE',
      manager: 'MANAGER',
      agent: 'AGENT',
      admin: 'ADMIN',
      otherAdmin: 'ADMIN',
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
          departmentId: name === 'employee' ? departmentId : null,
        },
      });
    }
    categoryId = (
      await db.ticketCategory.create({
        data: { name: `approve-${prefix}`, approvalRule: 'PRIMARY' },
      })
    ).id;
    plainCategoryId = (
      await db.ticketCategory.create({ data: { name: `plain-${prefix}` } })
    ).id;
    await lineManager('employee', 'boss', 'PRIMARY');
  });
  afterEach(async () => {
    await db.department.updateMany({
      where: { id: departmentId },
      data: { headUserId: null },
    });
    await db.userLineManager.deleteMany({
      where: { userId: { in: Object.values(users).map((u) => u.id) } },
    });
    await removeFixtures(db, {
      users: Object.values(users).map((u) => u.id),
      categories: [categoryId, plainCategoryId],
    });
    await db.department.delete({ where: { id: departmentId } });
  });

  it('holds a new ticket for approval: no routing and no deadlines yet', async () => {
    const id = json(await submit()).id;
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect(ticket).toMatchObject({
      status: 'PENDING_APPROVAL',
      firstResponseDueAt: null,
      resolutionDueAt: null,
      approvedAt: null,
    });
    expect(await notified('boss', 'APPROVAL_REQUESTED', id)).toBe(1);
    // The start-up backfill of old tickets' due times leaves it alone.
    await app.get(SlaBackfillService).run();
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id } })).firstResponseDueAt,
    ).toBeNull();
    const detail = json(await get(`/tickets/${id}`, 'employee').expect(200));
    expect(detail.status).toBe('PENDING_APPROVAL');
    expect(detail.approvals).toEqual([
      expect.objectContaining({ state: 'PENDING', skipReason: null }),
    ]);
    // Support doesn't see it until it is approved.
    await get(`/tickets/${id}`, 'manager').expect(404);
    await get(`/tickets/${id}`, 'agent').expect(404);
  });

  it('lets only approvers read the request, without the conversation or notes', async () => {
    await db.userLineManager.deleteMany({
      where: { userId: users.employee.id },
    });
    await lineManager('employee', 'admin', 'PRIMARY');
    const id = json(await submit()).id;
    // An admin account approves through the approver row, not its role.
    const view = json(await get(`/approvals/${id}`, 'admin').expect(200));
    expect(view.canDecide).toBe(true);
    expect(view.ticket.title).toBe('New laptop');
    expect(Object.keys(view.ticket).sort()).toEqual(
      [
        'attachments',
        'category',
        'departments',
        'description',
        'form',
        'id',
        'regions',
        'requester',
        'status',
        'submittedAt',
        'title',
      ].sort(),
    );
    expect((await get('/approvals/summary', 'admin')).body).toEqual({
      pending: 1,
      asked: true,
    });
    expect((await get('/approvals/summary', 'stranger')).body).toEqual({
      pending: 0,
      asked: false,
    });
    expect(json(await get('/approvals', 'admin')).items).toEqual([
      expect.objectContaining({ ticketId: id, myDecision: null }),
    ]);
    for (const who of ['employee', 'boss', 'stranger', 'manager', 'agent'])
      await get(`/approvals/${id}`, who).expect(404);
    await post(`/approvals/${id}/approve`, 'stranger').expect(404);
    await post(`/approvals/${id}/approve`, 'employee').expect(404);
    // Being an approver gives no general ticket access.
    await get(`/tickets/${id}`, 'admin').expect(404);
    await get(`/tickets/${id}/messages`, 'admin').expect(404);
  });

  it('lets approvers download the files attached at submission', async () => {
    const created = await server()
      .post('/tickets')
      .set('Authorization', auth('employee'))
      .field(
        'payload',
        JSON.stringify({
          clientRequestId: randomUUID(),
          title: 'New laptop',
          description: 'Quote attached',
          categoryId,
          allRegions: true,
          allDepartments: true,
          affectedRegionIds: [],
          affectedDepartmentIds: [],
        }),
      )
      .attach('files', Buffer.from('quote'), 'quote.txt')
      .expect(201);
    const id = json(created).id;
    const files = json(await get(`/approvals/${id}`, 'boss')).ticket
      .attachments as { id: number }[];
    expect(files).toHaveLength(1);
    const download = `/tickets/attachments/${files[0].id}/download`;
    await get(download, 'boss').expect(200);
    await get(download, 'stranger').expect(404);
  });

  it('starts routing and the response clock on approval', async () => {
    const id = json(await submit()).id;
    const before = Date.now();
    const result = json(
      await post(`/approvals/${id}/approve`, 'boss', {
        comment: 'Fine',
      }).expect(201),
    );
    expect(result.approval.state).toBe('APPROVED');
    expect(result.canDecide).toBe(false);
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id } });
    expect(ticket.status).toBe('NEW');
    expect(ticket.approvedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(ticket.firstResponseDueAt).not.toBeNull();
    expect(ticket.firstResponseDueAt!.getTime()).toBeGreaterThan(
      ticket.approvedAt!.getTime(),
    );
    expect(ticket.resolutionClockStartedAt).toEqual(ticket.approvedAt);
    expect(await notified('employee', 'APPROVAL_GRANTED', id)).toBe(1);
    const again = await post(`/approvals/${id}/approve`, 'boss').expect(409);
    expect(json(again).message).toMatch(/already been decided/);
  });

  it('ends the ticket when an approver declines, counted apart from support declines', async () => {
    const id = json(await submit()).id;
    await post(`/approvals/${id}/decline`, 'boss', {
      reason: 'short',
    }).expect(400);
    await post(`/approvals/${id}/decline`, 'boss', {
      reason: 'x'.repeat(2001),
    }).expect(400);
    await post(`/approvals/${id}/decline`, 'boss', { reason: REASON }).expect(
      201,
    );
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id },
      include: { workCycles: true },
    });
    expect(ticket.status).toBe('DECLINED');
    expect(ticket.workCycles[0]).toMatchObject({
      outcome: 'DECLINED',
      declineSource: 'APPROVER',
      declineCategory: null,
      declineReason: REASON,
    });
    expect(await notified('employee', 'TICKET_DECLINED', id)).toBe(1);
    const reopen = await post(`/tickets/${id}/reopen`, 'employee', {
      reason: 'Please look at this again',
    }).expect(409);
    expect(json(reopen).message).toMatch(/declined ticket cannot be reopened/);
    const analytics = json(
      await get('/analytics?days=7', 'manager').expect(200),
    );
    expect(analytics.period.approverDeclined).toBeGreaterThanOrEqual(1);
  });

  it('ALL waits for everyone; ANY takes the first and tells the rest', async () => {
    await lineManager('employee', 'second', 'SECONDARY');
    await setRule('ALL');
    const all = json(await submit()).id;
    const first = json(
      await post(`/approvals/${all}/approve`, 'boss').expect(201),
    );
    expect(first.approval.state).toBe('PENDING');
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: all } })).status,
    ).toBe('PENDING_APPROVAL');
    await post(`/approvals/${all}/approve`, 'second').expect(201);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: all } })).status,
    ).toBe('NEW');

    await setRule('ANY');
    const any = json(await submit()).id;
    await post(`/approvals/${any}/approve`, 'second').expect(201);
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: any } })).status,
    ).toBe('NEW');
    expect(await notified('boss', 'APPROVAL_DECIDED', any)).toBe(1);
    await post(`/approvals/${any}/approve`, 'boss').expect(409);
  });

  it('takes simultaneous decisions one at a time', async () => {
    await lineManager('employee', 'second', 'SECONDARY');
    await setRule('ANY');
    const id = json(await submit()).id;
    const results = await Promise.all([
      post(`/approvals/${id}/approve`, 'boss'),
      post(`/approvals/${id}/decline`, 'second', { reason: REASON }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const approval = await db.ticketApproval.findFirstOrThrow({
      where: { ticketId: id },
      include: { approvers: true },
    });
    expect(approval.approvers.filter((a) => a.decision)).toHaveLength(1);
  });

  it('falls back to the department head, else skips approval and says why', async () => {
    await db.userLineManager.deleteMany({
      where: { userId: users.employee.id },
    });
    await db.department.update({
      where: { id: departmentId },
      data: { headUserId: users.head.id },
    });
    const viaHead = json(await submit()).id;
    expect(await notified('head', 'APPROVAL_REQUESTED', viaHead)).toBe(1);
    expect(
      json(await get(`/approvals/${viaHead}`, 'head')).approval.approvers,
    ).toEqual([expect.objectContaining({ slot: 'DEPARTMENT_HEAD' })]);

    // The requester never approves their own request.
    await db.department.update({
      where: { id: departmentId },
      data: { headUserId: users.employee.id },
    });
    const skipped = json(await submit()).id;
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: skipped },
      include: { approvals: true },
    });
    expect(ticket.status).toBe('NEW');
    expect(ticket.firstResponseDueAt).not.toBeNull();
    expect(ticket.approvals).toEqual([
      expect.objectContaining({ state: 'SKIPPED', skipReason: 'NO_APPROVER' }),
    ]);
  });

  it('keeps a pending request read-only; cancelling withdraws it and tells approvers', async () => {
    const created = json(await submit());
    const id = created.id;
    const edit = await patch(`/tickets/${id}`, 'employee', {
      title: 'Changed',
      expectedUpdatedAt: created.updatedAt,
    }).expect(409);
    expect(json(edit).message).toMatch(/waiting for approval/);
    const cycleId = json(await get(`/tickets/${id}`, 'employee')).currentCycle
      .id;
    const message = await post(`/tickets/${id}/messages`, 'employee', {
      clientRequestId: randomUUID(),
      content: 'Any news?',
      expectedCycleId: cycleId,
    }).expect(409);
    expect(json(message).message).toMatch(/once the request is approved/);
    await post(`/tickets/${id}/cancel`, 'employee').expect(201);
    expect(
      (await db.ticketApproval.findFirstOrThrow({ where: { ticketId: id } }))
        .state,
    ).toBe('WITHDRAWN');
    expect(await notified('boss', 'APPROVAL_WITHDRAWN', id)).toBe(1);
    await post(`/approvals/${id}/approve`, 'boss').expect(409);
  });

  it('tells approvers when support declines a ticket they approved', async () => {
    const id = json(await submit()).id;
    await post(`/approvals/${id}/approve`, 'boss').expect(201);
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id } });
    await post(`/tickets/${id}/decline`, 'manager', {
      category: 'OUT_OF_SCOPE',
      reason: 'Laptops are ordered through purchasing instead.',
      expectedUpdatedAt: ticket.updatedAt.toISOString(),
    }).expect(201);
    expect(await notified('boss', 'APPROVED_TICKET_DECLINED', id)).toBe(1);
    const analytics = json(
      await get('/analytics?days=7', 'manager').expect(200),
    );
    expect(analytics.period.declined).toBeGreaterThanOrEqual(1);
  });

  it('reminds every 48 hours at most twice, then escalates up the chain', async () => {
    await lineManager('boss', 'grandBoss', 'PRIMARY');
    const id = json(await submit()).id;
    const asked = (
      await db.ticketApprover.findFirstOrThrow({
        where: { approval: { ticketId: id } },
      })
    ).askedAt.getTime();
    const at = (ms: number) => sweep.runSweep(new Date(asked + ms));
    await at(47 * HOUR);
    expect(await notified('boss', 'APPROVAL_REMINDER', id)).toBe(0);
    await at(49 * HOUR);
    await at(50 * HOUR);
    expect(await notified('boss', 'APPROVAL_REMINDER', id)).toBe(1);
    await at(98 * HOUR);
    await at(4 * DAY + 23 * HOUR);
    expect(await notified('boss', 'APPROVAL_REMINDER', id)).toBe(2);
    expect(await notified('grandBoss', 'APPROVAL_ESCALATED', id)).toBe(0);

    await at(5 * DAY + HOUR);
    expect(await notified('grandBoss', 'APPROVAL_ESCALATED', id)).toBe(1);
    const view = json(await get(`/approvals/${id}`, 'grandBoss').expect(200));
    expect(view.approval.approvers.map((a) => a.slot)).toEqual([
      'PRIMARY',
      'ESCALATION',
    ]);
    // Nobody above the grand boss: after their own 5 days, tell the requester once.
    await at(10 * DAY + 2 * HOUR);
    await at(16 * DAY);
    expect(await notified('employee', 'APPROVAL_STILL_WAITING', id)).toBe(1);
    // The original approver can still decide.
    await post(`/approvals/${id}/approve`, 'boss').expect(201);
  });

  it('escalates a deactivated approver straight away', async () => {
    await lineManager('boss', 'grandBoss', 'PRIMARY');
    const id = json(await submit()).id;
    await db.user.update({
      where: { id: users.boss.id },
      data: { status: 'INACTIVE' },
    });
    await sweep.runSweep(new Date(Date.now() + HOUR));
    expect(await notified('grandBoss', 'APPROVAL_ESCALATED', id)).toBe(1);
    await post(`/approvals/${id}/approve`, 'grandBoss').expect(201);
    expect((await db.ticket.findUniqueOrThrow({ where: { id } })).status).toBe(
      'NEW',
    );
  });

  it('refuses a requester switching into an approval category', async () => {
    const created = json(await submit('employee', plainCategoryId));
    const refused = await patch(`/tickets/${created.id}`, 'employee', {
      categoryId,
      expectedUpdatedAt: created.updatedAt,
    }).expect(409);
    expect(json(refused).message).toBe(
      'This category needs approval. Please submit a new request.',
    );
    expect(
      (await db.ticket.findUniqueOrThrow({ where: { id: created.id } }))
        .categoryId,
    ).toBe(plainCategoryId);
  });

  it('lets support move a ticket into an approval category and records approval not requested', async () => {
    const created = json(await submit('employee', plainCategoryId));
    const ticket = await db.ticket.findUniqueOrThrow({
      where: { id: created.id },
    });
    await patch(`/tickets/${created.id}`, 'manager', {
      categoryId,
      expectedUpdatedAt: ticket.updatedAt.toISOString(),
    }).expect(200);
    const after = await db.ticket.findUniqueOrThrow({
      where: { id: created.id },
      include: { approvals: true },
    });
    expect(after.categoryId).toBe(categoryId);
    expect(after.status).toBe('NEW');
    expect(after.approvals).toEqual([
      expect.objectContaining({
        state: 'SKIPPED',
        skipReason: 'MOVED_BY_SUPPORT',
        recordedById: users.manager.id,
      }),
    ]);
    expect(
      json(await get(`/tickets/${created.id}`, 'employee')).approvals,
    ).toEqual([expect.objectContaining({ skipReason: 'MOVED_BY_SUPPORT' })]);
  });

  it('lets admins set the category rule and department head, audited', async () => {
    await put(
      `/ticket-configuration/categories/${categoryId}/approval`,
      'manager',
      {
        approvalRule: 'ALL',
      },
    ).expect(403);
    await put(
      `/ticket-configuration/categories/${categoryId}/approval`,
      'admin',
      {
        approvalRule: 'SOMETIMES',
      },
    ).expect(400);
    await put(
      `/ticket-configuration/categories/${categoryId}/approval`,
      'admin',
      {
        approvalRule: 'ALL',
      },
    ).expect(200);
    expect(
      (await db.ticketCategory.findUniqueOrThrow({ where: { id: categoryId } }))
        .approvalRule,
    ).toBe('ALL');
    await put(`/organization/departments/${departmentId}/head`, 'manager', {
      userId: users.head.id,
    }).expect(403);
    const department = await put(
      `/organization/departments/${departmentId}/head`,
      'admin',
      { userId: users.head.id },
    ).expect(200);
    expect(department.body).toMatchObject({ head: { id: users.head.id } });
    expect(
      await db.auditEvent.findMany({
        where: {
          OR: [
            {
              action: 'category.approval_changed',
              entityId: String(categoryId),
            },
            {
              action: 'department.head_changed',
              entityId: String(departmentId),
            },
          ],
        },
        select: { action: true },
      }),
    ).toHaveLength(2);
  });

  describe('administrators moving a stuck approval along', () => {
    const ADMIN_REASON = 'Approver is on leave until next month.';
    /** The admin list entry for a ticket, and its approver rows. */
    const listed = async (who: string, ticketId: number) =>
      json(await get('/admin/approvals', who).expect(200)).items.find(
        (item) => item.ticketId === ticketId,
      );
    const approverRow = async (ticketId: number, who: string) =>
      (
        await db.ticketApprover.findFirstOrThrow({
          where: { userId: users[who].id, approval: { ticketId } },
        })
      ).id;
    const audits = (action: string, ticketId: number) =>
      db.auditEvent.findMany({
        where: { action, entityType: 'Ticket', entityId: String(ticketId) },
      });

    it('approves on behalf of an approver: audited, notified, shown in the history', async () => {
      const id = json(await submit()).id;
      for (const who of ['employee', 'boss', 'manager', 'agent'])
        await get('/admin/approvals', who).expect(403);
      expect(await listed('admin', id)).toMatchObject({
        blocked: null,
        approvers: [
          expect.objectContaining({
            user: expect.objectContaining({ id: users.boss.id }) as unknown,
          }),
        ],
      });
      const approverId = await approverRow(id, 'boss');
      await post(`/admin/approvals/${id}/approve-on-behalf`, 'boss', {
        approverId,
        reason: ADMIN_REASON,
      }).expect(403);
      await post(`/admin/approvals/${id}/approve-on-behalf`, 'admin', {
        approverId,
        reason: 'short',
      }).expect(400);
      await post(`/admin/approvals/${id}/approve-on-behalf`, 'admin', {
        approverId: approverId + 100000,
        reason: ADMIN_REASON,
      }).expect(404);
      expect(
        json(
          await post(`/admin/approvals/${id}/approve-on-behalf`, 'admin', {
            approverId,
            reason: ADMIN_REASON,
          }).expect(201),
        ).decided,
      ).toBe(true);
      const ticket = await db.ticket.findUniqueOrThrow({ where: { id } });
      expect(ticket.status).toBe('NEW');
      expect(ticket.approvedAt).not.toBeNull();
      expect(ticket.firstResponseDueAt).not.toBeNull();
      expect(
        await db.ticketApprover.findUniqueOrThrow({
          where: { id: approverId },
        }),
      ).toMatchObject({
        decision: 'APPROVED',
        actedById: users.admin.id,
        actedReason: ADMIN_REASON,
      });
      expect(await notified('employee', 'APPROVAL_ADMIN_APPROVED', id)).toBe(1);
      expect(await notified('employee', 'APPROVAL_GRANTED', id)).toBe(0);
      expect(await notified('boss', 'APPROVAL_ADMIN_ACTED', id)).toBe(1);
      const [entry] = await audits('approval.approved_on_behalf', id);
      expect(entry).toMatchObject({
        actorId: users.admin.id,
        scope: 'BUSINESS',
        details: expect.objectContaining({
          reason: ADMIN_REASON,
          onBehalfOfId: users.boss.id,
        }) as unknown,
      });
      // The requester sees who approved for whom, but not the reason.
      const history = json(await get(`/tickets/${id}`, 'employee').expect(200));
      expect(history.approvals[0].approvers[0]).toMatchObject({
        decision: 'APPROVED',
        actedBy: { id: users.admin.id, displayName: users.admin.displayName },
      });
      expect(history.approvals[0].approvers[0]).not.toHaveProperty(
        'actedReason',
      );
      // The approver sees the reason on their approval page.
      const view = json(await get(`/approvals/${id}`, 'boss').expect(200));
      expect(view.canDecide).toBe(false);
      expect(view.approval.approvers[0]).toMatchObject({
        actedReason: ADMIN_REASON,
      });
      expect(await listed('admin', id)).toBeUndefined();
      await post(`/admin/approvals/${id}/approve-on-behalf`, 'admin', {
        approverId,
        reason: ADMIN_REASON,
      }).expect(409);
      await post(`/admin/approvals/${id}/skip`, 'admin', {
        reason: ADMIN_REASON,
      }).expect(409);
    });

    it('under ALL, approving for one approver leaves the others needed', async () => {
      await lineManager('employee', 'second', 'SECONDARY');
      await setRule('ALL');
      const id = json(await submit()).id;
      const result = json(
        await post(`/admin/approvals/${id}/approve-on-behalf`, 'admin', {
          approverId: await approverRow(id, 'boss'),
          reason: ADMIN_REASON,
        }).expect(201),
      );
      expect(result.decided).toBe(false);
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id } })).status,
      ).toBe('PENDING_APPROVAL');
      expect(await notified('boss', 'APPROVAL_ADMIN_ACTED', id)).toBe(1);
      expect(await notified('second', 'APPROVAL_ADMIN_ACTED', id)).toBe(0);
      expect(await notified('employee', 'APPROVAL_ADMIN_APPROVED', id)).toBe(0);
      await post(`/approvals/${id}/approve`, 'boss').expect(409);
      await post(`/approvals/${id}/approve`, 'second').expect(201);
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id } })).status,
      ).toBe('NEW');
    });

    it('skips approval with a reason the requester sees in the history', async () => {
      const id = json(await submit()).id;
      await post(`/admin/approvals/${id}/skip`, 'admin', {}).expect(400);
      expect(
        json(
          await post(`/admin/approvals/${id}/skip`, 'otherAdmin', {
            reason: ADMIN_REASON,
          }).expect(201),
        ).decided,
      ).toBe(true);
      expect(
        await db.ticketApproval.findFirstOrThrow({ where: { ticketId: id } }),
      ).toMatchObject({
        state: 'SKIPPED',
        skipReason: 'ADMIN_SKIPPED',
        skipNote: ADMIN_REASON,
        recordedById: users.otherAdmin.id,
        source: 'LINE_MANAGERS',
      });
      const ticket = await db.ticket.findUniqueOrThrow({ where: { id } });
      expect(ticket.status).toBe('NEW');
      expect(ticket.approvedAt).not.toBeNull();
      expect(await notified('employee', 'APPROVAL_ADMIN_SKIPPED', id)).toBe(1);
      expect(await notified('boss', 'APPROVAL_ADMIN_ACTED', id)).toBe(1);
      const history = json(await get(`/tickets/${id}`, 'employee').expect(200));
      expect(history.approvals[0]).toMatchObject({
        state: 'SKIPPED',
        skipReason: 'ADMIN_SKIPPED',
        skipNote: ADMIN_REASON,
        recordedBy: { id: users.otherAdmin.id },
      });
      expect(
        (await get(`/approvals/${id}`, 'boss').expect(200)).body,
      ).toMatchObject({
        canDecide: false,
        approval: {
          skippedBy: { id: users.otherAdmin.id },
          skipNote: ADMIN_REASON,
        },
      });
      await post(`/approvals/${id}/approve`, 'boss').expect(409);
      expect(await audits('approval.skipped', id)).toEqual([
        expect.objectContaining({
          actorId: users.otherAdmin.id,
          details: { reason: ADMIN_REASON },
        }),
      ]);
    });

    it('never lets an admin approve or skip their own request', async () => {
      await lineManager('admin', 'boss', 'PRIMARY');
      const id = json(await submit('admin')).id;
      const approverId = await approverRow(id, 'boss');
      expect((await listed('admin', id))?.blocked).toBe('OWN_REQUEST');
      const onBehalf = await post(
        `/admin/approvals/${id}/approve-on-behalf`,
        'admin',
        { approverId, reason: ADMIN_REASON },
      ).expect(403);
      expect(json(onBehalf).message).toBe(OWN_REQUEST_MESSAGE);
      const skip = await post(`/admin/approvals/${id}/skip`, 'admin', {
        reason: ADMIN_REASON,
      }).expect(403);
      expect(json(skip).message).toBe(OWN_REQUEST_MESSAGE);
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id } })).status,
      ).toBe('PENDING_APPROVAL');
      expect(await audits('approval.approved_on_behalf', id)).toHaveLength(0);
      expect(await audits('approval.skipped', id)).toHaveLength(0);
      // Another administrator may still move it along.
      expect((await listed('otherAdmin', id))?.blocked).toBeNull();
      await post(`/admin/approvals/${id}/approve-on-behalf`, 'otherAdmin', {
        approverId,
        reason: ADMIN_REASON,
      }).expect(201);
    });

    it('sends an admin who is an approver to their own decision instead', async () => {
      await db.userLineManager.deleteMany({
        where: { userId: users.employee.id },
      });
      await lineManager('employee', 'admin', 'PRIMARY');
      await lineManager('employee', 'boss', 'SECONDARY');
      await setRule('ALL');
      const id = json(await submit()).id;
      expect((await listed('admin', id))?.blocked).toBe('APPROVER');
      for (const who of ['admin', 'boss'] as const) {
        const onBehalf = await post(
          `/admin/approvals/${id}/approve-on-behalf`,
          'admin',
          { approverId: await approverRow(id, who), reason: ADMIN_REASON },
        ).expect(403);
        expect(json(onBehalf).message).toBe(OWN_APPROVAL_MESSAGE);
      }
      const skip = await post(`/admin/approvals/${id}/skip`, 'admin', {
        reason: ADMIN_REASON,
      }).expect(403);
      expect(json(skip).message).toBe(OWN_APPROVAL_MESSAGE);
      // Still allowed: their own approver decision.
      await post(`/approvals/${id}/approve`, 'admin').expect(201);
      expect(
        await db.ticketApprover.findFirstOrThrow({
          where: { userId: users.admin.id, approval: { ticketId: id } },
        }),
      ).toMatchObject({ decision: 'APPROVED', actedById: null });
    });
  });

  describe('approvers asking the requester a question', () => {
    const QUESTION = 'Which model do you need, and is it for travel?';
    const ANSWER = 'The 14-inch one; I travel to clients every week.';
    type Question = {
      id: number;
      question: string;
      answer: string | null;
      answeredAt: string | null;
      closedAt: string | null;
      askedBy: { id: number };
    };
    const questionsOn = async (ticketId: number) =>
      (
        (await get(`/tickets/${ticketId}`, 'employee').expect(200)).body as {
          approvals: { questions: Question[] }[];
        }
      ).approvals[0].questions;
    const ask = (ticketId: number, who = 'boss', text = QUESTION) =>
      post(`/approvals/${ticketId}/questions`, who, { text });
    const answer = (ticketId: number, questionId: number, who = 'employee') =>
      post(`/approvals/${ticketId}/questions/${questionId}/answer`, who, {
        text: ANSWER,
      });
    beforeEach(() =>
      setRuntimeSettings({
        ...runtimeSettings(),
        waitingReminderAfterHours: 48,
        waitingReminderMax: 2,
      }),
    );

    it('pauses the approver while the requester answers, then restarts their clock', async () => {
      await lineManager('boss', 'grandBoss', 'PRIMARY');
      const id = json(await submit()).id;
      await ask(id, 'boss', 'Why?').expect(400);
      await ask(id, 'stranger').expect(404);
      await ask(id, 'employee').expect(404);
      const view = json(await ask(id).expect(201));
      expect(view.canAsk).toBe(false);
      expect(view.canDecide).toBe(true);
      expect(json(await ask(id).expect(409)).message).toMatch(
        /already asked a question/,
      );
      expect(await notified('employee', 'APPROVAL_QUESTION', id)).toBe(1);
      const waiting = async () => {
        const summary = json(
          await get('/tickets/summary?queue=requests', 'employee').expect(200),
        ) as unknown as { counts: number[] };
        const list = json(
          await get(
            '/tickets?queue=requests&needsReply=true&page=1',
            'employee',
          ).expect(200),
        ) as unknown as { items: { id: number }[] };
        return [summary.counts[1], list.items.map((item) => item.id)];
      };
      expect(await waiting()).toEqual([1, [id]]);
      const [open] = await questionsOn(id);
      expect(open).toMatchObject({
        question: QUESTION,
        answer: null,
        closedAt: null,
        askedBy: { id: users.boss.id },
      });
      expect(
        json(await get('/approvals', 'boss')).items.find(
          (i) => i.ticketId === id,
        ),
      ).toMatchObject({ waitingForAnswer: true });
      expect(
        json(await get('/admin/approvals', 'admin')).items.find(
          (i) => i.ticketId === id,
        ),
      ).toMatchObject({ waitingForRequester: true });

      // While the question is open the approver is neither reminded nor
      // escalated; the requester is reminded twice, 48 hours apart.
      const askedAt = Date.now();
      const at = (ms: number) => sweep.runSweep(new Date(askedAt + ms));
      await at(49 * HOUR);
      await at(97 * HOUR);
      await at(6 * DAY);
      expect(await notified('boss', 'APPROVAL_REMINDER', id)).toBe(0);
      expect(await notified('grandBoss', 'APPROVAL_ESCALATED', id)).toBe(0);
      expect(await notified('employee', 'APPROVAL_QUESTION_REMINDER', id)).toBe(
        2,
      );

      // Only the requester answers, once.
      await answer(id, open.id, 'boss').expect(404);
      await answer(id, open.id, 'stranger').expect(404);
      await answer(id, open.id).expect(201);
      await answer(id, open.id).expect(409);
      expect(await notified('boss', 'APPROVAL_ANSWERED', id)).toBe(1);
      expect((await questionsOn(id))[0]).toMatchObject({ answer: ANSWER });
      expect(await waiting()).toEqual([0, []]);
      const row = await db.ticketApprover.findFirstOrThrow({
        where: { userId: users.boss.id, approval: { ticketId: id } },
      });
      expect(row.clockStartedAt).not.toBeNull();
      // The 5 days start again from the answer.
      const answeredAt = row.clockStartedAt!.getTime();
      await sweep.runSweep(new Date(answeredAt + 4 * DAY));
      expect(await notified('grandBoss', 'APPROVAL_ESCALATED', id)).toBe(0);
      await sweep.runSweep(new Date(answeredAt + 5 * DAY + HOUR));
      expect(await notified('grandBoss', 'APPROVAL_ESCALATED', id)).toBe(1);

      // A follow-up question is allowed once the first was answered.
      expect(json(await get(`/approvals/${id}`, 'boss')).canAsk).toBe(true);
      await ask(id, 'boss', 'And which keyboard layout, please?').expect(201);
      await post(`/approvals/${id}/approve`, 'boss').expect(201);
      const closed = await questionsOn(id);
      expect(closed).toHaveLength(2);
      expect(closed[1].closedAt).not.toBeNull();
      expect(closed[1].answer).toBeNull();
    });

    it('closes an open question when the request no longer needs it', async () => {
      await lineManager('employee', 'second', 'SECONDARY');
      await setRule('ANY');
      /** A pending request with boss's question open. */
      const withQuestion = async () => {
        const id = json(await submit()).id;
        await ask(id).expect(201);
        const [question] = await questionsOn(id);
        return { id, questionId: question.id };
      };
      const expectClosed = async (id: number, questionId: number) => {
        const [question] = await questionsOn(id);
        expect(question.closedAt).not.toBeNull();
        expect(question.answer).toBeNull();
        const refused = await answer(id, questionId).expect(409);
        expect(json(refused).message).toBe('No answer is needed anymore.');
        await sweep.runSweep(new Date(Date.now() + 10 * DAY));
        expect(
          await notified('employee', 'APPROVAL_QUESTION_REMINDER', id),
        ).toBe(0);
      };

      // Another approver approves under ANY.
      const approved = await withQuestion();
      await post(`/approvals/${approved.id}/approve`, 'second').expect(201);
      await expectClosed(approved.id, approved.questionId);

      // Another approver declines.
      const declined = await withQuestion();
      await post(`/approvals/${declined.id}/decline`, 'second', {
        reason: REASON,
      }).expect(201);
      await expectClosed(declined.id, declined.questionId);

      // An administrator approves on the asking approver's behalf.
      const onBehalf = await withQuestion();
      const bossRow = await db.ticketApprover.findFirstOrThrow({
        where: { userId: users.boss.id, approval: { ticketId: onBehalf.id } },
      });
      await post(`/admin/approvals/${onBehalf.id}/approve-on-behalf`, 'admin', {
        approverId: bossRow.id,
        reason: 'Approver is on leave until next month.',
      }).expect(201);
      await expectClosed(onBehalf.id, onBehalf.questionId);

      // An administrator skips approval.
      const skipped = await withQuestion();
      await post(`/admin/approvals/${skipped.id}/skip`, 'admin', {
        reason: 'Approver is on leave until next month.',
      }).expect(201);
      await expectClosed(skipped.id, skipped.questionId);

      // The requester cancels.
      const cancelled = await withQuestion();
      await post(`/tickets/${cancelled.id}/cancel`, 'employee').expect(201);
      await expectClosed(cancelled.id, cancelled.questionId);
    });
  });
});
