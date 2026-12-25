import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { Client } from 'pg';
import { PrismaClient, UserRole, Prisma } from '../generated/prisma/client';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import request from 'supertest';

type Page = {
  items: {
    id: number;
    title?: string;
    displayName?: string;
    status?: string;
  }[];
  /** Cursor lists (subtasks, organization lookups). */
  nextCursor: string | null;
  hasMore: boolean;
  /** Numbered lists (tickets, accounts). */
  total: number;
  page: number;
  pageSize: number;
};

describe('Bounded lists and scoped lookups (PostgreSQL)', () => {
  const prefix = `scale-${randomUUID().slice(0, 8)}`;
  const size = Math.max(
    57,
    Math.min(5000, Number(process.env.LIST_SCALE_SIZE) || 57),
  );
  const queries: Prisma.QueryEvent[] = [];
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.TEST_DATABASE_URL }),
    log: [{ emit: 'event', level: 'query' }],
  });
  let app: INestApplication<import('node:http').Server>;
  const users: Record<
    string,
    { id: number; role: UserRole; displayName: string; sessionVersion: number }
  > = {};
  const groups: Record<string, number[]> = {};
  let teamId: number,
    otherTeamId: number,
    globalTeamId: number,
    categoryId: number;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const get = (path: string, who = 'employee') =>
    request(app.getHttpServer())
      .get(path)
      .set(
        'Authorization',
        `Bearer ${jwt.sign({ sub: users[who].id, sid: sessionIds[who], sessionVersion: users[who].sessionVersion })}`,
      );
  const page = async (path: string, who = 'employee') => {
    const response = await get(path, who).expect(200);
    return response.body as Page;
  };
  const ticketPath = (
    id: number,
    purpose: string,
    selectedTeam = teamId,
    search = prefix,
  ) =>
    `/ticket-workspace/tickets/${id}/people?purpose=${purpose}&teamId=${selectedTeam}&search=${encodeURIComponent(search)}`;

  beforeAll(async () => {
    db.$on('query', (event) => {
      if (process.env.LIST_SCALE_PLANS === 'true') queries.push(event);
    });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      other: 'EMPLOYEE',
      manager: 'MANAGER',
      otherManager: 'MANAGER',
      agent: 'AGENT',
      collaborator: 'AGENT',
      lead: 'AGENT',
      member: 'AGENT',
      inactive: 'AGENT',
      admin: 'ADMIN',
      superAdmin: 'SUPER_ADMIN',
    } as const)) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${prefix}-${name}`,
          email: `${prefix}-${name}@test.invalid`,
          password: 'test-only',
          activatedAt: new Date(),
          role,
          status: name === 'inactive' ? 'INACTIVE' : 'ACTIVE',
        },
      });
    }
    const region = await db.region.create({ data: { name: prefix } });
    const team = await db.team.create({
      data: {
        name: prefix,
        scope: 'REGION',
        regionId: region.id,
        managers: { create: { managerId: users.manager.id } },
      },
    });
    teamId = team.id;
    otherTeamId = (
      await db.team.create({
        data: {
          name: `${prefix}-other`,
          scope: 'REGION',
          regionId: region.id,
          managers: { create: { managerId: users.otherManager.id } },
        },
      })
    ).id;
    globalTeamId = (
      await db.team.create({
        data: { name: `${prefix}-global`, scope: 'GLOBAL' },
      })
    ).id;
    const agents = await db.user.createManyAndReturn({
      data: Array.from({ length: size + 60 }, (_, i) => ({
        displayName: `${prefix}-agent-${i}`,
        email: `${prefix}-${i}@test.invalid`,
        password: 'test-only',
        activatedAt: new Date(),
        role: UserRole.AGENT,
      })),
    });
    await db.teamMember.createMany({
      data: [
        ...agents,
        users.agent,
        users.lead,
        users.member,
        users.inactive,
      ].map((user) => ({ teamId, userId: user.id })),
    });
    await db.teamMember.createMany({
      data: [
        { teamId: otherTeamId, userId: users.collaborator.id },
        { teamId: globalTeamId, userId: users.collaborator.id },
      ],
    });
    categoryId = (await db.ticketCategory.create({ data: { name: prefix } }))
      .id;
    for (const kind of [
      'primary',
      'collaboration',
      'team',
      'unassigned',
      'forbidden',
      'finished',
    ]) {
      const rows = await db.ticket.createManyAndReturn({
        data: Array.from({ length: size }, (_, i) => ({
          title: `${prefix} ${kind} ${i % 2 ? 'needle' : 'hay'} ${i}`,
          description: 'Synthetic list fixture',
          categoryId,
          requesterId:
            kind === 'forbidden' ? users.other.id : users.employee.id,
          status:
            kind === 'unassigned'
              ? 'NEW'
              : kind === 'finished'
                ? 'RESOLVED'
                : 'IN_PROGRESS',
          assignedTeamId:
            kind === 'unassigned'
              ? null
              : kind === 'forbidden'
                ? otherTeamId
                : teamId,
          assignedAgentId: kind === 'primary' ? users.agent.id : null,
          createdAt: new Date('2026-01-01T12:00:00.000Z'),
        })),
      });
      groups[kind] = rows.map((row) => row.id).sort((a, b) => b - a);
      const cycles = await db.ticketWorkCycle.createManyAndReturn({
        data: rows.map((row) => ({
          ticketId: row.id,
          sequenceNumber: 1,
          type: 'ORIGINAL',
          startedAt: row.createdAt,
          outcome: kind === 'finished' ? 'RESOLVED' : null,
        })),
      });
      if (kind === 'collaboration')
        await db.subtask.createMany({
          data: cycles.map((cycle) => ({
            ticketId: cycle.ticketId,
            createdInCycleId: cycle.id,
            title: `${prefix} subtask`,
            description: 'No parent disclosure',
            assignedAgentId: users.collaborator.id,
            assignedTeamId: otherTeamId,
          })),
        });
    }
    await db.ticket.create({
      data: {
        title: `${prefix} literal %_\\`,
        description: 'literal search',
        requesterId: users.employee.id,
        categoryId,
      },
    });
  }, 120000);

  afterAll(async () => {
    const ticketWhere = { category: { name: prefix } };
    const teamWhere = { name: { startsWith: prefix } };
    try {
      await db.subtask.deleteMany({ where: { ticket: ticketWhere } });
      await db.ticketWorkCycle.deleteMany({ where: { ticket: ticketWhere } });
      await db.ticket.deleteMany({ where: ticketWhere });
      await db.ticketCategory.deleteMany({ where: { name: prefix } });
      await db.teamMember.deleteMany({ where: { team: teamWhere } });
      await db.teamManager.deleteMany({ where: { team: teamWhere } });
      await db.team.deleteMany({ where: teamWhere });
      await db.region.deleteMany({ where: { name: prefix } });
      await db.user.deleteMany({
        where: { displayName: { startsWith: prefix } },
      });
    } finally {
      await app?.close();
      await db.$disconnect();
    }
  });

  it.each([
    ['employee', '', 'primary'],
    ['manager', 'unassigned', 'unassigned'],
    ['agent', 'unassigned', 'unassigned'],
    ['manager', 'team', 'primary'],
    ['otherManager', 'team', 'collaboration'],
    ['agent', 'assigned', 'primary'],
    ['collaborator', 'assigned', 'collaboration'],
    ['collaborator', 'team', 'collaboration'],
    ['member', 'team', 'team'],
  ])(
    '%s %s queue traverses tied timestamps without duplicates',
    async (who, queue, group) => {
      const path = `/tickets?queue=${queue || 'requests'}&search=${prefix}%20${group}&pageSize=17`;
      const result = await page(path, who);
      expect(result.items).toHaveLength(17);
      expect(result).toMatchObject({
        total: groups[group].length,
        page: 1,
        pageSize: 17,
      });
      const ids = result.items.map((item) => item.id);
      for (let number = 2; (number - 1) * 17 < result.total; number++) {
        const next = await page(`${path}&page=${number}`, who);
        expect(next.total).toBe(result.total);
        ids.push(...next.items.map((item) => item.id));
      }
      expect(
        (await page(`${path}&page=${Math.ceil(result.total / 17) + 1}`, who))
          .items,
      ).toEqual([]);
      expect(ids).toEqual(groups[group]);
      expect(new Set(ids).size).toBe(ids.length);
    },
  );

  it('enforces default and maximum page sizes', async () => {
    expect(await page(`/tickets?search=${prefix}`)).toMatchObject({
      page: 1,
      pageSize: 20,
    });
    expect((await page(`/tickets?search=${prefix}`)).items).toHaveLength(20);
    expect(
      (await page(`/tickets?search=${prefix}&pageSize=100`)).items,
    ).toHaveLength(100);
    await get('/tickets?pageSize=101').expect(400);
    await get('/tickets?pageSize=0').expect(400);
  });

  it.each([
    'page=0',
    'page=-1',
    'page=1.5',
    'page=abc',
    'pageSize=abc',
    'cursor=e30',
    'limit=25',
  ])('rejects malformed paging %s', async (query) => {
    await get(`/tickets?${query}`).expect(400);
    await get(`/users?${query}`, 'admin').expect(400);
  });

  it('combines literal search, category, status, active state and continuation', async () => {
    const result = await page(
      `/tickets?search=${prefix}%20primary%20needle&statuses=IN_PROGRESS&active=true&categoryId=${categoryId}&pageSize=7`,
    );
    expect(result.items).toHaveLength(7);
    const next = await page(
      `/tickets?search=${prefix}%20primary%20needle&statuses=IN_PROGRESS&active=true&categoryId=${categoryId}&pageSize=7&page=2`,
    );
    // The total counts the same filtered set on every page.
    expect(next.total).toBe(result.total);
    expect(
      next.items.every(
        (item) =>
          item.title?.includes('needle') &&
          !result.items.some((old) => old.id === item.id),
      ),
    ).toBe(true);
    expect(
      (
        await page(`/tickets?search=${prefix}&active=false&pageSize=100`)
      ).items.map((item) => item.id),
    ).toEqual(groups.finished.slice(0, 100));
    expect(
      (await page(`/tickets?search=${encodeURIComponent('%_\\')}`)).items,
    ).toHaveLength(1);
    expect(
      (await page(`/tickets?search=%23${groups.primary[0]}`)).items[0].id,
    ).toBe(groups.primary[0]);
    expect((await page('/tickets?search=%20%20')).items).toEqual(
      (await page('/tickets')).items,
    );
    await get(`/tickets?search=${'x'.repeat(121)}`).expect(400);
    expect((await page('/tickets?search=%27%20OR%201%3D1')).items).toHaveLength(
      0,
    );
  });

  it('pages over what exists now when a record disappears between pages', async () => {
    const path = `/tickets?search=${prefix}%20primary&pageSize=7`;
    const first = await page(path);
    const boundary = first.items.at(-1)!.id;
    await db.ticketWorkCycle.deleteMany({ where: { ticketId: boundary } });
    await db.ticket.delete({ where: { id: boundary } });
    groups.primary = groups.primary.filter((id) => id !== boundary);
    const next = await page(`${path}&page=2`);
    expect(next.total).toBe(first.total - 1);
    expect(next.items.map((item) => item.id)).toEqual(
      groups.primary.slice(7, 14),
    );
  });

  it.each(['employee', 'manager', 'agent', 'lead', 'member'])(
    '%s cannot find unauthorized tickets by reference or text',
    async (who) => {
      expect(
        (await page(`/tickets?search=${prefix}%20forbidden`, who)).items,
      ).toEqual([]);
      expect(
        (await page(`/tickets?search=${groups.forbidden[0]}`, who)).items,
      ).toEqual([]);
    },
  );

  it.each(['admin', 'superAdmin'])(
    '%s directory is bounded and grants read-only ticket access',
    async (who) => {
      const path = `/users?search=${prefix}&role=AGENT&status=ACTIVE&pageSize=19`;
      const result = await page(path, who);
      expect(result.items).toHaveLength(19);
      expect(result.total).toBe(size + 64);
      const ids = result.items.map((item) => item.id);
      for (let number = 2; (number - 1) * 19 < result.total; number++)
        ids.push(
          ...(await page(`${path}&page=${number}`, who)).items.map(
            (item) => item.id,
          ),
        );
      expect(ids.length).toBe(size + 64);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).not.toContain(users.inactive.id);
      expect(
        (
          await page(
            `/users?search=${users.inactive.displayName}&status=INACTIVE`,
            who,
          )
        ).items.map((item) => item.id),
      ).toEqual([users.inactive.id]);
      expect(
        (await page(`/users?search=${prefix}-agent%40test.invalid`, who))
          .items[0].id,
      ).toBe(users.agent.id);
      const own = await db.ticket.create({
        data: {
          title: `${prefix} ${who} own request`,
          description: 'Requester authority only',
          categoryId,
          requesterId: users[who].id,
        },
      });
      for (const path of ['/tickets', '/tickets?queue=requests'])
        expect((await page(path, who)).items.map((item) => item.id)).toEqual([
          own.id,
        ]);
      await get(`/tickets/${own.id}`, who).expect(200);
      expect(
        (await page(`/tickets?search=${groups.primary[0]}`, who)).items,
      ).toEqual([]);
      // Their default list is their own requests; any ticket reads, read-only.
      await get(`/tickets/${groups.primary[0]}`, who).expect(200);
      await request(app.getHttpServer())
        .patch(`/tickets/${groups.primary[0]}`)
        .set(
          'Authorization',
          `Bearer ${jwt.sign({ sub: users[who].id, sid: sessionIds[who], sessionVersion: users[who].sessionVersion })}`,
        )
        .send({ title: 'Unauthorized change' })
        .expect(403);
      expect(
        (
          await db.ticket.findUniqueOrThrow({
            where: { id: groups.primary[0] },
          })
        ).title,
      ).not.toBe('Unauthorized change');
      await get(ticketPath(own.id, 'primary'), who).expect(403);
      await get(ticketPath(groups.primary[0], 'primary'), who).expect(403);
    },
  );

  it('paginates authorized subtasks and membership display', async () => {
    const first = await page(
      `/tickets/subtasks?currentWork=true&search=${prefix}&limit=13`,
      'collaborator',
    );
    expect(first.items).toHaveLength(13);
    expect(first.items[0]).not.toHaveProperty('ticket');
    expect(
      (
        await page(
          `/tickets/subtasks?currentWork=true&search=${prefix}&cursor=${first.nextCursor}`,
          'collaborator',
        )
      ).items,
    ).toHaveLength(25);
    const members = await page(
      `/organization/teams/${teamId}/members?search=${prefix}&limit=20`,
      'admin',
    );
    expect(members.items).toHaveLength(20);
    expect(members.hasMore).toBe(true);
    const next = await page(
      `/organization/teams/${teamId}/members?search=${prefix}&limit=20&cursor=${members.nextCursor}`,
      'admin',
    );
    expect(
      next.items.every(
        (item) => !members.items.some((old) => old.id === item.id),
      ),
    ).toBe(true);
    await get(`/organization/teams/${teamId}/members`, 'manager').expect(403);
  });

  it('bounds the people lookup and excludes inactive people and other teams', async () => {
    const result = await get(
      ticketPath(groups.primary[0], 'primary'),
      'manager',
    ).expect(200);
    expect(result.body as unknown[]).toHaveLength(20);
    const people = result.body as {
      id: number;
      displayName: string;
    }[];
    for (const person of people) {
      expect(Object.keys(person).sort()).toEqual([
        'department',
        'displayName',
        'id',
        'region',
      ]);
      const stored = await db.user.findUniqueOrThrow({
        where: { id: person.id },
        select: {
          id: true,
          displayName: true,
          department: { select: { name: true } },
          region: { select: { name: true } },
        },
      });
      expect(person).toEqual({
        ...stored,
        department: stored.department?.name ?? null,
        region: stored.region?.name ?? null,
      });
    }
    expect(people.every((person) => person.displayName.trim().length > 0)).toBe(
      true,
    );
    expect(
      people.some((person) => typeof person.displayName === 'string'),
    ).toBe(true);
    expect(
      (
        await get(
          ticketPath(
            groups.primary[0],
            'primary',
            teamId,
            users.inactive.displayName,
          ),
          'manager',
        )
      ).body,
    ).toEqual([]);
    expect(
      (
        await get(
          ticketPath(
            groups.primary[0],
            'primary',
            teamId,
            users.collaborator.displayName,
          ),
          'manager',
        )
      ).body,
    ).toEqual([]);
    const others = await get(
      ticketPath(groups.primary[0], 'primary', otherTeamId),
      'manager',
    ).expect(200);
    expect((others.body as { id: number }[]).map(({ id }) => id)).toEqual([
      users.collaborator.id,
      users.otherManager.id,
    ]);
    expect(
      (
        await get(
          ticketPath(groups.primary[0], 'primary', globalTeamId),
          'manager',
        )
      ).body,
    ).toEqual([
      {
        id: users.collaborator.id,
        displayName: users.collaborator.displayName,
        department: null,
        region: null,
      },
    ]);
    for (const who of ['otherManager', 'member', 'collaborator'])
      await get(ticketPath(groups.primary[0], 'primary'), who).expect(200);
    await get(ticketPath(groups.primary[0], 'primary'), 'employee').expect(403);
    await get(ticketPath(groups.finished[0], 'primary'), 'manager').expect(409);
    await get(
      ticketPath(groups.primary[0], 'primary', 2147483647),
      'manager',
    ).expect(403);
    expect(
      (
        await get(
          ticketPath(groups.primary[0], 'primary', teamId, ''),
          'manager',
        )
      ).body,
    ).toEqual([]);
  });

  it('offers the people of any team for a subtask, to agents and managers', async () => {
    for (const who of ['manager', 'lead', 'collaborator'])
      await get(
        ticketPath(groups.primary[0], 'subtask', otherTeamId),
        who,
      ).expect(200);
    await get(ticketPath(groups.primary[0], 'manager'), 'agent').expect(400);
    const task = await db.subtask.findFirstOrThrow({
      where: { ticketId: groups.collaboration[0] },
    });
    for (const who of ['manager', 'collaborator', 'member'])
      await get(
        `/ticket-workspace/subtasks/${task.id}/people?purpose=subtask&teamId=${teamId}&search=${prefix}`,
        who,
      ).expect(200);
    await get(
      `/ticket-workspace/subtasks/${task.id}/people?purpose=subtask&teamId=${teamId}&search=${prefix}`,
      'employee',
    ).expect(403);
  });

  it('organization selectors leave out people who already have the role in the team', async () => {
    for (const purpose of ['member', 'manager']) {
      const response = await get(
        `/organization/teams/${teamId}/people?purpose=${purpose}&search=${prefix}`,
        'admin',
      ).expect(200);
      expect(
        (response.body as { items: unknown[] }).items.length,
      ).toBeLessThanOrEqual(20);
      await get(
        `/organization/teams/${teamId}/people?purpose=${purpose}&search=${prefix}`,
        'agent',
      ).expect(403);
    }
    await get(
      `/organization/teams/${teamId}/people?purpose=lead`,
      'admin',
    ).expect(400);
    const managers = async (team: number) =>
      (
        await page(
          `/organization/teams/${team}/people?purpose=manager&search=${prefix}`,
          'admin',
        )
      ).items.map((item) => item.id);
    expect(await managers(teamId)).toEqual([users.otherManager.id]);
    expect(await managers(otherTeamId)).toEqual([users.manager.id]);
    expect(await managers(globalTeamId)).toEqual([
      users.otherManager.id,
      users.manager.id,
    ]);
    expect(
      (
        await get(
          `/organization/teams/${teamId}/people?purpose=member&search=${users.agent.displayName}`,
          'admin',
        )
      ).body,
    ).toEqual({
      items: [],
      hasMore: false,
      nextCursor: null,
      pendingActivation: 0,
    });
  });

  it('initial organization people pages are bounded, private and eligible through every continuation', async () => {
    for (const purpose of ['member', 'manager']) {
      let cursor: string | null = null;
      const seen = new Set<number>();
      do {
        const result: Page = await page(
          `/organization/teams/${teamId}/people?purpose=${purpose}&limit=100${cursor ? `&cursor=${cursor}` : ''}`,
          'admin',
        );
        expect(result.items.length).toBeLessThanOrEqual(20);
        for (const row of result.items) {
          // Admin picker: department and specialties help choose people.
          expect(Object.keys(row).sort()).toEqual([
            'department',
            'displayName',
            'id',
            'region',
            'specialties',
          ]);
          expect(seen.has(row.id)).toBe(false);
          seen.add(row.id);
          const candidate = await db.user.findUniqueOrThrow({
            where: { id: row.id },
            include: { teamMemberships: true, managedTeams: true },
          });
          expect(candidate.status).toBe('ACTIVE');
          expect(candidate.activatedAt).not.toBeNull();
          expect(candidate.role).toBe(
            purpose === 'manager' ? 'MANAGER' : 'AGENT',
          );
          expect(
            [...candidate.teamMemberships, ...candidate.managedTeams].some(
              (link) => link.teamId === teamId,
            ),
          ).toBe(false);
        }
        cursor = result.nextCursor;
        expect(result.hasMore).toBe(!!cursor);
      } while (cursor);
      expect(seen.size).toBeGreaterThan(0);
      await get(
        `/organization/teams/${teamId}/people?purpose=${purpose}`,
        'manager',
      ).expect(403);
    }
    await get(
      `/organization/teams/${teamId}/people?purpose=member&cursor=broken`,
      'admin',
    ).expect(400);
    await get(
      `/organization/teams/${teamId}/people?purpose=member&limit=101`,
      'admin',
    ).expect(400);
  });

  it('organization people carry their region, or null when they have none', async () => {
    type Person = { id: number; region: { id: number; name: string } | null };
    const region = await db.region.findFirstOrThrow({
      select: { id: true, name: true },
    });
    for (const purpose of ['member', 'manager']) {
      const path = `/organization/teams/${teamId}/people?purpose=${purpose}`;
      const people = async () =>
        (await page(path, 'admin')).items as unknown as Person[];
      const [{ id }] = await people();
      const { regionId } = await db.user.findUniqueOrThrow({ where: { id } });
      try {
        for (const expected of [region, null]) {
          await db.user.update({
            where: { id },
            data: { regionId: expected?.id ?? null },
          });
          const found = (await people()).find((person) => person.id === id);
          expect(found?.region).toEqual(expected);
        }
      } finally {
        await db.user.update({ where: { id }, data: { regionId } });
      }
      for (const who of ['agent', 'manager']) await get(path, who).expect(403);
    }
  });

  it('validates directory filters, blank search and lookup input limits', async () => {
    expect((await page('/users?search=%20%20', 'admin')).items).toEqual(
      (await page('/users', 'admin')).items,
    );
    await get('/users?role=ROOT', 'admin').expect(400);
    await get('/users?status=DELETED', 'admin').expect(400);
    await get('/users?pageSize=101', 'admin').expect(400);
    await get(`/users?search=${'x'.repeat(121)}`, 'admin').expect(400);
    await get(
      ticketPath(groups.primary[0], 'primary', teamId, 'x'.repeat(121)),
      'manager',
    ).expect(400);
    expect(
      (
        await get(
          ticketPath(groups.primary[0], 'primary', teamId, '%_'),
          'manager',
        )
      ).body,
    ).toEqual([]);
    await get('/users', 'employee').expect(403);
  });

  it('directory pages are independent of mutable display names', async () => {
    const first = await page(
      `/users?role=AGENT&status=ACTIVE&pageSize=7`,
      'admin',
    );
    const boundary = first.items.at(-1)!;
    await db.user.update({
      where: { id: boundary.id },
      data: { displayName: `${prefix}-renamed` },
    });
    const next = await page(
      `/users?role=AGENT&status=ACTIVE&pageSize=7&page=2`,
      'admin',
    );
    expect(next.items.every((item) => item.id < boundary.id)).toBe(true);
    expect(next.total).toBe(first.total);
  });

  it('optionally records plans for actual ORM-generated list SQL', async () => {
    if (process.env.LIST_SCALE_PLANS !== 'true') return;
    await db.$executeRaw`ANALYZE "Ticket"`;
    await db.$executeRaw`ANALYZE "User"`;
    await db.$executeRaw`ANALYZE "Subtask"`;
    await db.$executeRaw`ANALYZE "TicketWorkCycle"`;
    queries.length = 0;
    await page(`/tickets?queue=requests&pageSize=25`, 'employee');
    await page('/tickets?queue=assigned&pageSize=25', 'agent');
    await page('/tickets?queue=unassigned&pageSize=25', 'manager');
    await page('/tickets?queue=team&pageSize=25', 'manager');
    await page('/tickets?queue=team&noAgent=true&pageSize=25', 'agent');
    await page('/users?role=AGENT&status=ACTIVE', 'admin');
    await page('/tickets?queue=assigned&pageSize=25', 'collaborator');
    // The all-tickets list: a team filter, and a requester plus date range.
    await page(`/tickets?queue=all&teamId=${teamId}&pageSize=25`, 'agent');
    await page(
      `/tickets?queue=all&requesterId=${users.employee.id}&createdFrom=2026-01-01&createdTo=2026-12-31&pageSize=25`,
      'manager',
    );
    await page(`/users?role=AGENT&status=ACTIVE&search=${prefix}`, 'admin');
    const captured = queries.filter(
      (event) =>
        event.query.startsWith('SELECT') &&
        (event.query.includes('"Ticket"') || event.query.includes('"User"')),
    );
    const client = new Client({
      connectionString: process.env.TEST_DATABASE_URL,
    });
    await client.connect();
    try {
      for (const event of captured) {
        const result = await client.query<{ 'QUERY PLAN': string }>(
          'EXPLAIN (ANALYZE, BUFFERS) ' + event.query,
          JSON.parse(event.params) as unknown[],
        );
        console.log(result.rows.map((row) => row['QUERY PLAN']).join('\n'));
      }
    } finally {
      await client.end();
    }
  });
});
