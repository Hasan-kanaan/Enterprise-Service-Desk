import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { User, UserRole } from '../generated/prisma/client';
import { AppModule } from '../src/app.module';
import { jwtConstants } from '../src/auth/auth.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { removeFixtures } from './fixture-cleanup';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';

type Numbered = {
  items: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  capped?: boolean;
};
type Cursored = {
  items: { id: number }[];
  hasMore: boolean;
  nextCursor: string | null;
};

describe('Numbered pages and totals (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const prefix = randomUUID().slice(0, 8);
  let categoryId: number, regionId: number, departmentId: number;
  let teamId: number, ticketId: number, cycleId: number;
  const articles: number[] = [];

  const get = (path: string, who: string) =>
    request(app.getHttpServer())
      .get(path)
      .set(
        'Authorization',
        `Bearer ${jwt.sign({ sub: users[who].id, sid: sessions[who], sessionVersion: users[who].sessionVersion })}`,
      );
  const read = async <T>(path: string, who: string) =>
    (await get(path, who).expect(200)).body as T;
  const join = (path: string, query: string) =>
    `${path}${path.includes('?') ? '&' : '?'}${query}`;

  async function pagesOf(path: string, who: string, total: number) {
    const all = await read<Numbered>(join(path, 'page=1&pageSize=100'), who);
    expect(all).toMatchObject({ total, page: 1, pageSize: 100 });
    expect(all.items).toHaveLength(total);
    const middle = await read<Numbered>(join(path, 'page=2&pageSize=2'), who);
    expect(middle).toMatchObject({ total, page: 2, pageSize: 2 });
    expect(middle.items).toEqual(all.items.slice(2, 4));
    const past = await read<Numbered>(join(path, 'page=99&pageSize=2'), who);
    expect(past).toMatchObject({ items: [], total, page: 99, pageSize: 2 });
    for (const wrong of ['page=0', 'page=1&pageSize=101', 'page=x'])
      await get(join(path, wrong), who).expect(400);
    return all;
  }

  async function sameWithoutPage(path: string, who: string, all: Numbered) {
    const old = await read<Cursored>(path, who);
    expect(old).not.toHaveProperty('total');
    expect(old).not.toHaveProperty('page');
    expect(old).toMatchObject({ hasMore: false, nextCursor: null });
    expect(old.items).toEqual(all.items);
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    regionId = (await db.region.create({ data: { name: `R ${prefix}` } })).id;
    departmentId = (
      await db.department.create({ data: { name: `D ${prefix}` } })
    ).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `C ${prefix}` } })
    ).id;
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      other: UserRole.EMPLOYEE,
      agent: UserRole.AGENT,
      twin: UserRole.AGENT,
      member3: UserRole.AGENT,
      member4: UserRole.AGENT,
      member5: UserRole.AGENT,
      outsider: UserRole.AGENT,
      manager: UserRole.MANAGER,
      nextManager: UserRole.MANAGER,
      admin: UserRole.ADMIN,
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: {
            create: { id: sessions[name], mfaVerifiedAt: new Date() },
          },
          displayName: ['agent', 'twin'].includes(name)
            ? `Same Name ${prefix}`
            : `${name} ${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role,
          ...(name === 'twin' ? {} : { regionId, departmentId }),
        },
      });
    }
    const members = ['agent', 'twin', 'member3', 'member4', 'member5'];
    teamId = (
      await db.team.create({
        data: {
          name: `T ${prefix}`,
          scope: 'GLOBAL',
          members: {
            create: members.map((name) => ({ userId: users[name].id })),
          },
          managers: { create: [{ managerId: users.manager.id }] },
        },
      })
    ).id;
    const ticket = await db.ticket.create({
      data: {
        title: `Printer ${prefix}`,
        description: 'It jams.',
        categoryId,
        requesterId: users.employee.id,
        allRegions: true,
        allDepartments: true,
        status: 'IN_PROGRESS',
        assignedTeamId: teamId,
        assignedAgentId: users.agent.id,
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
    try {
      if (db) {
        await db.helpArticle.updateMany({
          where: { id: { in: articles } },
          data: { currentVersionId: null, publishedVersionId: null },
        });
        await db.helpArticle.deleteMany({ where: { id: { in: articles } } });
        await removeFixtures(db, {
          users: Object.values(users).map((user) => user.id),
          teams: [teamId],
          categories: [categoryId],
          regions: [regionId],
        });
        await db.department.deleteMany({ where: { id: departmentId } });
      }
    } finally {
      await app?.close();
    }
  });

  it('notifications: counts only your own, with the same filters', async () => {
    const mine = (type: 'SUPPORT_MESSAGE' | 'RESOLVED', read = false) => ({
      ticketId,
      recipientUserId: users.employee.id,
      actorUserId: users.agent.id,
      type,
      readAt: read ? new Date() : null,
    });
    await db.notification.createMany({
      data: [
        ...Array.from({ length: 4 }, () => mine('SUPPORT_MESSAGE')),
        mine('SUPPORT_MESSAGE', true),
        mine('RESOLVED', true),
        { ...mine('RESOLVED'), recipientUserId: users.other.id },
      ],
    });
    const all = await pagesOf('/notifications', 'employee', 6);
    await sameWithoutPage('/notifications', 'employee', all);
    await pagesOf('/notifications?status=unread', 'employee', 4);
    await pagesOf('/notifications?type=SUPPORT_MESSAGE', 'employee', 5);
    expect(
      await read<Numbered>('/notifications?page=1&status=read', 'employee'),
    ).toMatchObject({ total: 2, pageSize: 20 });
  });

  it('approvals: yours for the approver, all waiting ones for administrators', async () => {
    const before = (
      await read<Numbered>('/admin/approvals?page=1&pageSize=1', 'admin')
    ).total;
    const tickets: number[] = [];
    for (let index = 0; index < 5; index++) {
      const { id } = await db.ticket.create({
        data: {
          title: `Access ${index} ${prefix}`,
          description: 'Please.',
          categoryId,
          requesterId: users.employee.id,
          allRegions: true,
          allDepartments: true,
          status: index < 4 ? ('PENDING_APPROVAL' as const) : ('NEW' as const),
          approvals: {
            create: {
              state: index < 4 ? ('PENDING' as const) : ('APPROVED' as const),
              rule: 'ANY',
              source: 'LINE_MANAGERS',
              requestedAt: new Date(),
              ...(index < 4 ? {} : { decidedAt: new Date() }),
              approvers: {
                create: {
                  userId: users.manager.id,
                  slot: 'PRIMARY',
                  askedAt: new Date(),
                  clockStartedAt: new Date(),
                  ...(index < 4
                    ? {}
                    : { decision: 'APPROVED' as const, decidedAt: new Date() }),
                },
              },
            },
          },
        },
      });
      tickets.push(id);
    }
    const waiting = await pagesOf('/approvals', 'manager', 4);
    await sameWithoutPage('/approvals', 'manager', waiting);
    await pagesOf('/approvals?show=all', 'manager', 5);
    expect(await read<Numbered>('/approvals?page=1', 'other')).toMatchObject({
      items: [],
      total: 0,
    });
    const admin = await read<Numbered>(
      '/admin/approvals?page=1&pageSize=100',
      'admin',
    );
    expect(admin.total).toBe(before + 4);
    expect(admin.items.map((item) => item.ticketId)).toEqual(
      expect.arrayContaining(tickets.slice(0, 4)),
    );
    expect(admin.items.map((item) => Number(item.id))).toEqual(
      admin.items.map((item) => Number(item.id)).sort((a, b) => a - b),
    );
    expect(
      await read<Numbered>('/admin/approvals?page=500', 'admin'),
    ).toMatchObject({ items: [], total: before + 4 });
    expect(await read<Cursored>('/admin/approvals', 'admin')).toHaveProperty(
      'hasMore',
    );
    await get('/admin/approvals?page=1', 'manager').expect(403);
  });

  it('help center: published ones for readers, every tab for staff, and searches', async () => {
    const add = async (title: string, status: 'PUBLISHED' | 'DRAFT') => {
      const { id } = await db.helpArticle.create({
        data: { authorId: users.agent.id, categoryId },
      });
      articles.push(id);
      const version = await db.helpArticleVersion.create({
        data: {
          articleId: id,
          versionNumber: 1,
          title,
          body: 'Restart the scanner.',
          createdById: users.agent.id,
        },
      });
      await db.helpArticle.update({
        where: { id },
        data: {
          status,
          currentVersionId: version.id,
          ...(status === 'PUBLISHED'
            ? { publishedVersionId: version.id, publishedAt: new Date() }
            : {}),
        },
      });
    };
    for (let index = 0; index < 5; index++)
      await add(`Zebrascan guide ${index}`, 'PUBLISHED');
    await add('Zebrascan draft', 'DRAFT');
    const path = `/help/articles?categoryId=${categoryId}`;
    const readers = await pagesOf(path, 'employee', 5);
    await sameWithoutPage(path, 'employee', readers);
    await pagesOf(path, 'agent', 6);
    expect(
      await read<Numbered>(`${path}&status=DRAFT&page=1`, 'agent'),
    ).toMatchObject({ total: 1 });
    await get(`${path}&status=DRAFT&page=1`, 'employee').expect(403);
    const found = await pagesOf(`${path}&search=zebrascan`, 'employee', 5);
    expect(found.capped).toBe(false);
    const old = await read<Cursored>(`${path}&search=zebrascan`, 'employee');
    expect(old.items).toEqual(found.items);
    expect(old).not.toHaveProperty('total');
  });

  it('team members: follows the search and filters', async () => {
    const path = `/organization/teams/${teamId}/members`;
    const all = await pagesOf(path, 'admin', 5);
    await sameWithoutPage(path, 'admin', all);
    await pagesOf(`${path}?departmentIds=${departmentId}`, 'admin', 4);
    expect(
      await read<Numbered>(`${path}?page=1&search=member3`, 'admin'),
    ).toMatchObject({ total: 1 });
    await get(`${path}?page=1`, 'manager').expect(403);
  });

  it('subtasks: only the ones you may see', async () => {
    await db.subtask.createMany({
      data: Array.from({ length: 6 }, (_, index) => ({
        ticketId,
        createdInCycleId: cycleId,
        title: `Step ${index} ${prefix}`,
        description: 'Do it',
        assignedTeamId: teamId,
        assignedAgentId: index < 5 ? users.member3.id : users.member4.id,
        status: index === 0 ? ('COMPLETED' as const) : ('TODO' as const),
        ...(index === 0
          ? { completedAt: new Date(), completedById: users.member3.id }
          : {}),
      })),
    });
    const all = await pagesOf('/tickets/subtasks', 'member3', 5);
    await sameWithoutPage('/tickets/subtasks', 'member3', all);
    await pagesOf('/tickets/subtasks?currentWork=true', 'member3', 4);
    expect(
      await read<Numbered>('/tickets/subtasks?page=1', 'member4'),
    ).toMatchObject({ total: 1 });
    expect(
      await read<Numbered>('/tickets/subtasks?page=1', 'agent'),
    ).toMatchObject({ total: 0 });
    expect(
      await read<Numbered>(
        '/tickets/subtasks?page=1&search=Step%201',
        'manager',
      ),
    ).toMatchObject({ total: 1 });
    expect(
      await read<Numbered>(`/tickets/${ticketId}/subtasks?page=1`, 'agent'),
    ).toMatchObject({ total: 6 });
    await db.subtask.updateMany({
      where: { ticketId, title: `Step 1 ${prefix}` },
      data: { assignedAgentId: null },
    });
    expect(
      await read<Numbered>('/tickets/subtasks?page=1', 'agent'),
    ).toMatchObject({ total: 1 });
    await get('/tickets/subtasks?page=1', 'employee').expect(403);
  });

  it('work history: the total stays right on every page', async () => {
    type History = Numbered & { hasMore: boolean };
    const first = await read<History>('/my-work-history', 'member3');
    expect(first).toMatchObject({ total: 1, hasMore: false, page: 1 });
    expect(
      await read<History>('/my-work-history?page=9', 'member3'),
    ).toMatchObject({ items: [], total: 1, hasMore: false });
    expect(
      await read<History>(
        '/my-work-history?contribution=PRIMARY_AGENT',
        'member3',
      ),
    ).toMatchObject({ total: 0 });
    expect(await read<History>('/my-work-history', 'member5')).toMatchObject({
      total: 0,
    });
  });

  it('counts the conversation and the internal notes apart, without deleted ones', async () => {
    const record = (index: number) => ({
      ticketId,
      createdInCycleId: cycleId,
      authorId: users.agent.id,
      content: `Text ${index}`,
      clientRequestId: randomUUID(),
      creationHash: 'a'.repeat(64),
      ...(index === 0 ? { deletedAt: new Date() } : {}),
    });
    await db.ticketMessage.createMany({
      data: Array.from({ length: 4 }, (_, index) => record(index)),
    });
    await db.ticketInternalNote.createMany({
      data: Array.from({ length: 3 }, (_, index) => record(index)),
    });
    const messages = await read<{ total: number; records: unknown[] }>(
      `/tickets/${ticketId}/messages?limit=2`,
      'employee',
    );
    expect(messages.total).toBe(3);
    expect(messages.records).toHaveLength(2);
    expect(
      (
        await read<{ total: number }>(
          `/tickets/${ticketId}/internal-notes`,
          'agent',
        )
      ).total,
    ).toBe(2);
    await get(`/tickets/${ticketId}/internal-notes`, 'employee').expect(403);
    await get(`/tickets/${ticketId}/messages`, 'other').expect(404);
  });

  it('tells two people with the same name apart in every people search', async () => {
    const subtask = await db.subtask.findFirstOrThrow({
      where: { ticketId, assignedAgentId: users.member4.id },
    });
    const name = encodeURIComponent(`Same Name ${prefix}`);
    const both = [
      {
        id: users.agent.id,
        displayName: `Same Name ${prefix}`,
        department: `D ${prefix}`,
        region: `R ${prefix}`,
      },
      {
        id: users.twin.id,
        displayName: `Same Name ${prefix}`,
        department: null,
        region: null,
      },
    ];
    for (const path of [
      `/ticket-options/people?kind=agent&search=${name}`,
      `/ticket-workspace/tickets/${ticketId}/people?purpose=primary&teamId=${teamId}&search=${name}`,
      `/ticket-workspace/subtasks/${subtask.id}/people?purpose=subtask&teamId=${teamId}&search=${name}`,
      `/tickets/bulk/people?teamId=${teamId}&search=${name}`,
    ]) {
      expect(await read(path, 'manager')).toEqual(both);
      await get(path, 'employee').expect(403);
    }
    expect(
      await read(
        `/ticket-options/people?kind=agent&id=${users.twin.id}`,
        'manager',
      ),
    ).toEqual([both[1]]);
  });
});
