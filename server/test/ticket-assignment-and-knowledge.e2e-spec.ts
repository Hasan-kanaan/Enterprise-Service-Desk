import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { CompanyKnowledgeSearchService } from '../src/company-knowledge/company-knowledge-search.service';
import * as gemini from '../src/ai/gemini.provider';
import {
  TicketStatus,
  UserRole,
  type Team,
  type Ticket,
  type User,
} from '../generated/prisma/client';

describe('Ticket assignment board and knowledge suggestions (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  let users: Record<string, User>;
  let teams: Record<'a' | 'global' | 'other', Team>;
  let target: Ticket;
  let assigned: Ticket;
  let categoryId: number, regionId: number, departmentId: number;
  let specialtyIds: number[];
  const search = jest.fn();
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (name: string) =>
    jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    });
  const get = <P extends string>(path: P, name: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token(name)}`);
  const post = <P extends string>(path: P, name: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token(name)}`)
      .send({});

  async function ticket(
    data: Partial<Ticket> & { title: string },
  ): Promise<Ticket> {
    return db.ticket.create({
      data: {
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: new Date(),
          },
        },
        description: 'Fixture description',
        requesterId: users.employee.id,
        categoryId,
        status: TicketStatus.IN_PROGRESS,
        assignedTeamId: teams.a.id,
        allRegions: true,
        allDepartments: true,
        ...data,
      },
    });
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .overrideProvider(CompanyKnowledgeSearchService)
      .useValue({ search })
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
    const prefix = randomUUID().slice(0, 8);
    users = {};
    regionId = (await db.region.create({ data: { name: `region-${prefix}` } }))
      .id;
    departmentId = (
      await db.department.create({ data: { name: `department-${prefix}` } })
    ).id;
    for (const [name, role] of Object.entries({
      employee: UserRole.EMPLOYEE,
      manager: UserRole.MANAGER,
      otherManager: UserRole.MANAGER,
      agentA: UserRole.AGENT,
      agentB: UserRole.AGENT,
      busy: UserRole.AGENT,
      lead: UserRole.AGENT,
      outsider: UserRole.AGENT,
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${prefix}`,
          email: `${name}-${prefix}@test.invalid`,
          password: 'unused-test-hash',
          activatedAt: new Date(),
          role,
          regionId,
          departmentId,
        },
      });
    }
    const vpn = await db.specialty.create({ data: { name: `VPN-${prefix}` } });
    const printers = await db.specialty.create({
      data: { name: `Printers-${prefix}` },
    });
    specialtyIds = [vpn.id, printers.id];
    categoryId = (
      await db.ticketCategory.create({
        data: {
          name: `network-${prefix}`,
          specialties: { create: { specialtyId: vpn.id } },
        },
      })
    ).id;
    teams = {
      a: await db.team.create({
        data: {
          name: `A-${prefix}`,
          scope: 'REGION',
          regionId,
          specialties: { create: { specialtyId: vpn.id } },
        },
      }),
      global: await db.team.create({
        data: { name: `Global-${prefix}`, scope: 'GLOBAL' },
      }),
      other: await db.team.create({
        data: { name: `Other-${prefix}`, scope: 'REGION', regionId },
      }),
    };
    await db.teamMember.createMany({
      data: [
        ...['agentA', 'agentB', 'busy', 'lead'].map((name) => ({
          teamId: teams.a.id,
          userId: users[name].id,
        })),
        { teamId: teams.other.id, userId: users.outsider.id },
      ],
    });
    await db.teamManager.createMany({
      data: [
        { teamId: teams.a.id, managerId: users.manager.id },
        { teamId: teams.other.id, managerId: users.otherManager.id },
      ],
    });
    await db.userSpecialty.createMany({
      data: [
        { userId: users.agentA.id, specialtyId: vpn.id },
        { userId: users.agentA.id, specialtyId: printers.id },
        { userId: users.busy.id, specialtyId: vpn.id },
        { userId: users.agentB.id, specialtyId: printers.id },
      ],
    });

    target = await ticket({ title: 'VPN drops every hour' });
    assigned = await ticket({
      title: 'VPN client will not install',
      description: 'GlobalProtect fails to install on Windows.',
      assignedAgentId: users.agentA.id,
    });
    await ticket({ title: 'Busy 1', assignedAgentId: users.busy.id });
    await ticket({ title: 'Busy 2', assignedAgentId: users.busy.id });
    await ticket({
      title: 'Old',
      assignedAgentId: users.agentB.id,
      status: TicketStatus.RESOLVED,
      resolvedAt: new Date(),
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    search.mockReset();
    if (!db || !users) return;
    const ids = Object.values(users).map((user) => user.id);
    await db.notification.deleteMany({
      where: {
        OR: [{ recipientUserId: { in: ids } }, { actorUserId: { in: ids } }],
      },
    });
    await db.ticket.deleteMany({ where: { requesterId: { in: ids } } });
    await db.team.deleteMany({
      where: { id: { in: Object.values(teams).map((team) => team.id) } },
    });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.ticketCategory.delete({ where: { id: categoryId } });
    await db.specialty.deleteMany({ where: { id: { in: specialtyIds } } });
    await db.region.delete({ where: { id: regionId } });
    await db.department.delete({ where: { id: departmentId } });
  });

  describe('assignment board', () => {
    const board = (name: string, id = target.id) =>
      get(`/ticket-workspace/tickets/${id}/assignment-board`, name);

    it('lists every active team and its people with specialties and workload', async () => {
      const response = await board('manager').expect(200);
      const body = response.body as unknown as {
        ticket: { categorySpecialties: string[] };
        teams: Array<{
          id: number;
          openTickets: number;
          matchCount: number;
          agents: Array<{
            id: number;
            isManager: boolean;
            matchCount: number;
            openTickets: number;
            inProgressTickets: number;
            specialties: Array<{ name: string; matches: boolean }>;
          }>;
        }>;
      };
      expect(body.ticket.categorySpecialties).toEqual([
        expect.stringMatching(/^VPN-/),
      ]);
      const teamIds = body.teams.map((team) => team.id);
      expect(teamIds.indexOf(teams.a.id)).toBe(0);
      expect(teamIds).toContain(teams.global.id);
      expect(teamIds).toContain(teams.other.id);

      const teamA = body.teams[0];
      expect(teamA).toMatchObject({ matchCount: 1, openTickets: 4 });
      expect(teamA.agents.map((agent) => agent.id)).toEqual([
        users.agentA.id, // VPN match, 1 open ticket
        users.busy.id, // VPN match, 2 open tickets
        users.agentB.id, // no match, resolved work does not count
        users.lead.id,
        users.manager.id,
      ]);
      expect(teamA.agents.map((agent) => agent.isManager)).toEqual([
        false,
        false,
        false,
        false,
        true,
      ]);
      expect(teamA.agents[0]).toMatchObject({
        matchCount: 1,
        openTickets: 1,
        inProgressTickets: 1,
      });
      expect(teamA.agents[0].specialties[0]).toMatchObject({ matches: true });
      expect(teamA.agents[2]).toMatchObject({ openTickets: 0 });
    });

    it('ranks teams before cutting the list, says so, and finds the rest by name', async () => {
      const tag = randomUUID().slice(0, 8);
      // 30 company-wide teams that sort before everything by name, and one
      // late-alphabet team that matches the ticket's specialty.
      await db.team.createMany({
        data: Array.from({ length: 30 }, (_, index) => ({
          name: `0-${tag}-${String(index).padStart(2, '0')}`,
          scope: 'GLOBAL' as const,
        })),
      });
      const match = await db.team.create({
        data: {
          name: `zz-${tag}`,
          scope: 'GLOBAL',
          specialties: { create: { specialtyId: specialtyIds[0] } },
        },
      });
      type Board = { teams: Array<{ id: number }>; teamsTruncated: boolean };
      try {
        const full = (await board('manager').expect(200))
          .body as unknown as Board;
        expect(full.teams).toHaveLength(30);
        expect(full.teamsTruncated).toBe(true);
        // Own team first, then the best specialty match, then by name.
        expect(full.teams.slice(0, 2).map((team) => team.id)).toEqual([
          teams.a.id,
          match.id,
        ]);
        expect(full.teams.map((team) => team.id)).not.toContain(
          teams.global.id,
        );

        const found = (
          await get(
            `/ticket-workspace/tickets/${target.id}/assignment-board?team=${encodeURIComponent(teams.global.name.toLowerCase())}`,
            'manager',
          ).expect(200)
        ).body as unknown as Board;
        expect(found).toMatchObject({ teamsTruncated: false });
        expect(found.teams.map((team) => team.id)).toEqual([teams.global.id]);
      } finally {
        await db.team.deleteMany({
          where: {
            OR: [{ name: { startsWith: `0-${tag}-` } }, { id: match.id }],
          },
        });
      }
    });

    it("puts the caller's own teams right after the current team, for agents too", async () => {
      const response = await board('outsider').expect(200);
      expect(
        (response.body as { teams: Array<{ id: number }> }).teams
          .slice(0, 2)
          .map((team) => team.id),
      ).toEqual([teams.a.id, teams.other.id]);
    });

    it('refuses people outside support and finished tickets', async () => {
      await board('agentA').expect(200);
      await board('otherManager').expect(200);
      await board('employee').expect(403);
      await db.ticket.update({
        where: { id: target.id },
        data: { status: 'RESOLVED' },
      });
      await board('manager').expect(409);
    });
  });

  describe('knowledge suggestions', () => {
    const path = (id = assigned.id) =>
      `/tickets/${id}/knowledge-suggestions` as const;

    beforeEach(() => {
      search.mockResolvedValue({
        query: 'q',
        mode: 'hybrid',
        reranked: true,
        results: [
          {
            chunkId: 1,
            documentId: 2,
            documentTitle: 'VPN Policy',
            versionId: 3,
            versionNumber: 1,
            revisionId: 4,
            sectionPath: ['Installing'],
            text: 'Install GlobalProtect from the Software Center.',
            pageStart: 2,
            pageEnd: 2,
            figureKeys: [],
            score: 0.03,
            keywordRank: 1,
            semanticRank: 1,
            similarity: 0.9,
            relevance: 3,
          },
        ],
      });
    });

    it('lets the assigned agent generate a saved, cited answer that the manager can read', async () => {
      jest.spyOn(gemini, 'requestGeminiJson').mockResolvedValue({
        summary: 'Reinstall the VPN client from the Software Center.',
        points: [
          {
            text: 'Open Software Center and install GlobalProtect.',
            sources: [1],
          },
          { text: 'Restart the laptop afterwards.', sources: [] },
        ],
      });
      const empty = await get(`${path()}/latest`, 'agentA').expect(200);
      expect(empty.body).toEqual({ suggestion: null });

      const created = await post(path(), 'agentA').expect(200);
      expect(created.body).toMatchObject({
        suggestion: {
          ticketId: assigned.id,
          basis: 'MIXED',
          citations: [
            {
              number: 1,
              documentTitle: 'VPN Policy',
              sectionPath: ['Installing'],
              pageStart: 2,
            },
          ],
          requestedBy: { id: users.agentA.id },
        },
      });

      const latest = await get(`${path()}/latest`, 'manager').expect(200);
      expect(latest.body).toEqual(created.body);
    });

    it('is open to every agent and manager, not to employees', async () => {
      for (const who of ['agentB', 'otherManager'])
        await get(`${path()}/latest`, who).expect(200);
      await get(`${path()}/latest`, 'employee').expect(403);
      await post(path(), 'employee').expect(403);
      expect(search).not.toHaveBeenCalled();
    });
  });
});
