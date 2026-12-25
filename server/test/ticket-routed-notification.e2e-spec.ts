import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import request from './http-test';
import { AppModule } from '../src/app.module';
import { MailProvider } from '../src/auth/mail.provider';
import { jwtConstants } from '../src/auth/auth.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  TicketRoutingConfiguration,
  User,
  UserRole,
} from '../generated/prisma/client';
import { configureTestSecurity } from './security-test-app';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';

/**
 * The managers of the team automatic routing picks for a new ticket are told,
 * in the app and by email unless they turned that email off.
 */
describe('Ticket routed to a team (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>;
  let db: PrismaService;
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const prefix = randomUUID().slice(0, 8);
  let saved: TicketRoutingConfiguration | null = null;
  let categoryId = 0;
  let regionId = 0;
  let departmentId = 0;
  let specialtyId = 0;
  let teamId = 0;
  const auth = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessions[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const seed = async (name: string, role: UserRole) => {
    sessions[name] = randomUUID();
    users[name] = await db.user.create({
      data: {
        sessions: { create: { id: sessions[name] } },
        displayName: `routed-${name}-${prefix}`,
        email: `routed-${name}-${prefix}@test.invalid`,
        password: 'unused',
        role,
        status: 'ACTIVE',
        activatedAt: new Date(),
      },
    });
  };
  const raise = (who: string) =>
    request(app.getHttpServer())
      .post('/tickets')
      .set('Authorization', auth(who))
      .send({
        clientRequestId: randomUUID(),
        title: 'Printer on the third floor jams',
        description:
          'The printer on the third floor jams on every second page since this morning.',
        categoryId,
        affectedRegionIds: [regionId],
        affectedDepartmentIds: [departmentId],
      })
      .expect(201);
  const routed = (ticketId: number) =>
    db.notification.findMany({
      where: { ticketId, type: 'TICKET_REACHED_TEAM' },
      include: { email: true },
    });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .compile();
    app = module.createNestApplication({ bodyParser: false });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    saved = await db.ticketRoutingConfiguration.findUnique({
      where: { id: 1 },
    });
    await seed('employee', 'EMPLOYEE');
    await seed('manager', 'MANAGER');
    regionId = (await db.region.create({ data: { name: `routed-${prefix}` } }))
      .id;
    departmentId = (
      await db.department.create({ data: { name: `routed-${prefix}` } })
    ).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `routed-${prefix}` } })
    ).id;
    specialtyId = (
      await db.specialty.create({
        data: {
          name: `routed-${prefix}`,
          categories: { create: { categoryId } },
        },
      })
    ).id;
    teamId = (
      await db.team.create({
        data: {
          name: `routed-${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager.id } },
          specialties: { create: { specialtyId } },
        },
      })
    ).id;
    await db.ticketRoutingConfiguration.upsert({
      where: { id: 1 },
      create: { id: 1, enabled: true, strategy: 'EQUAL_ROUND_ROBIN' },
      update: { enabled: true, lastAssignedTeamId: null },
    });
  });
  afterAll(async () => {
    try {
      if (db) {
        const values = {
          enabled: saved?.enabled ?? false,
          strategy: saved?.strategy ?? 'EQUAL_ROUND_ROBIN',
          lastAssignedTeamId: saved?.lastAssignedTeamId ?? null,
        };
        await db.ticketRoutingConfiguration.upsert({
          where: { id: 1 },
          create: { id: 1, ...values },
          update: values,
        });
        await removeFixtures(db, {
          users: Object.values(users).map(({ id }) => id),
          teams: [teamId],
          categories: [categoryId],
          regions: [regionId],
        });
        await db.specialty.deleteMany({ where: { id: specialtyId } });
        await db.department.deleteMany({ where: { id: departmentId } });
      }
    } finally {
      await app?.close();
    }
  });

  it("tells the team's manager in the app and queues an email", async () => {
    const ticket = (await raise('employee')).body as {
      id: number;
      assignedTeamId: number;
    };
    expect(ticket.assignedTeamId).toBe(teamId);
    const [notice, ...more] = await routed(ticket.id);
    expect(more).toHaveLength(0);
    expect(notice).toMatchObject({
      recipientUserId: users.manager.id,
      actorUserId: users.employee.id,
    });
    expect(notice.email).not.toBeNull();
  });

  it('follows the email preference, and only managers can set it', async () => {
    await request(app.getHttpServer())
      .put('/notifications/preferences')
      .set('Authorization', auth('manager'))
      .send({ items: [{ type: 'TICKET_REACHED_TEAM', email: false }] })
      .expect(200);
    await request(app.getHttpServer())
      .put('/notifications/preferences')
      .set('Authorization', auth('employee'))
      .send({ items: [{ type: 'TICKET_REACHED_TEAM', email: false }] })
      .expect(400);
    const ticket = (await raise('employee')).body as { id: number };
    const [notice] = await routed(ticket.id);
    expect(notice.recipientUserId).toBe(users.manager.id);
    expect(notice.email).toBeNull();
  });

  it('tells every manager of the team once a line manager approves the request', async () => {
    await seed('boss', 'EMPLOYEE');
    await seed('second', 'MANAGER');
    await db.teamManager.create({
      data: { teamId, managerId: users.second.id },
    });
    await db.userLineManager.create({
      data: {
        userId: users.employee.id,
        managerId: users.boss.id,
        type: 'PRIMARY',
      },
    });
    await db.ticketCategory.update({
      where: { id: categoryId },
      data: { approvalRule: 'PRIMARY' },
    });
    try {
      const ticket = (await raise('employee')).body as {
        id: number;
        status: string;
      };
      expect(ticket.status).toBe('PENDING_APPROVAL');
      expect(await routed(ticket.id)).toHaveLength(0);
      await request(app.getHttpServer())
        .post(`/approvals/${ticket.id}/approve`)
        .set('Authorization', auth('boss'))
        .send({ comment: 'Fine' })
        .expect(201);
      const notices = await routed(ticket.id);
      expect(notices.map((notice) => notice.recipientUserId).sort()).toEqual(
        [users.manager.id, users.second.id].sort(),
      );
      expect(
        notices.every((notice) => notice.actorUserId === users.boss.id),
      ).toBe(true);
    } finally {
      await db.teamManager.deleteMany({
        where: { managerId: users.second.id },
      });
      await db.ticketCategory.update({
        where: { id: categoryId },
        data: { approvalRule: null },
      });
      await db.userLineManager.deleteMany({
        where: { userId: users.employee.id },
      });
    }
  });

  it('does not notify a manager who raises a ticket routed to their own team', async () => {
    const ticket = (await raise('manager')).body as {
      id: number;
      assignedTeamId: number;
    };
    expect(ticket.assignedTeamId).toBe(teamId);
    expect(await routed(ticket.id)).toHaveLength(0);
  });
});
