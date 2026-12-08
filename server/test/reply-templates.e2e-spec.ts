import { MailProvider } from '../src/auth/mail.provider';
import { FakeMailProvider } from './fake-mail.provider';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { removeFixtures } from './fixture-cleanup';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { User, UserRole } from '../generated/prisma/client';

type Template = {
  id: number;
  title: string;
  body: string;
  setStatus: string | null;
};

describe('Reply templates (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let teamId: number, otherTeamId: number, ticketId: number;
  let categoryName: string;
  let teamName: string;
  const sessionIds: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const bearer = (name: string) =>
    `Bearer ${jwt.sign({
      sub: users[name].id,
      sid: sessionIds[name],
      sessionVersion: users[name].sessionVersion,
    })}`;
  const http = () => request(app.getHttpServer());
  const create = (who: string, body: object) =>
    http()
      .post('/reply-templates')
      .set('Authorization', bearer(who))
      .send(body);
  type Rendered = {
    body: string;
    setStatus: string | null;
    statusAllowed: boolean;
  };
  const render = (who: string, id: number, ticket = ticketId) =>
    http()
      .post(`/tickets/${ticket}/reply-templates/${id}/render`)
      .set('Authorization', bearer(who));
  const rendered = async (who: string, id: number) =>
    (await render(who, id).expect(200)).body as unknown as Rendered;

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
  });
  afterAll(async () => {
    await app?.close();
  });
  afterEach(async () => {
    await removeFixtures(db, {
      users: Object.values(users ?? {}).map((user) => user.id),
      teams: [teamId, otherTeamId],
    });
  });
  beforeEach(async () => {
    users = {};
    const prefix = randomUUID();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      manager: 'MANAGER',
      otherManager: 'MANAGER',
      lead: 'AGENT',
      agent: 'AGENT',
      outsider: 'AGENT',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName:
            name === 'employee'
              ? `Sara Haddad ${prefix.slice(0, 8)}`
              : `${name} ${prefix.slice(0, 8)}`,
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
        data: {
          name: (teamName = `templates-${prefix}`),
          scope: 'GLOBAL',
          teamLeadId: users.lead.id,
          managers: { create: { managerId: users.manager.id } },
          members: {
            create: [{ userId: users.lead.id }, { userId: users.agent.id }],
          },
        },
      })
    ).id;
    otherTeamId = (
      await db.team.create({
        data: {
          name: `other-${prefix}`,
          scope: 'GLOBAL',
          members: { create: { userId: users.outsider.id } },
        },
      })
    ).id;
    categoryName = `Network ${prefix}`;
    const category = await db.ticketCategory.create({
      data: { name: `Network ${prefix}` },
    });
    ticketId = (
      await db.ticket.create({
        data: {
          title: 'VPN drops',
          description: 'It drops',
          requesterId: users.employee.id,
          categoryId: category.id,
          status: 'IN_PROGRESS',
          assignedManagerId: users.manager.id,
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
      })
    ).id;
  });

  it('fills placeholders for the ticket and checks the follow-up status', async () => {
    const template = (
      await create('agent', {
        scope: 'personal',
        title: 'Ask for details',
        body: 'Hi {{requester.firstName}}, about {{ticket.number}} ({{ ticket.title }}, {{ticket.category}}): which network are you on?\n{{agent.name}}',
        setStatus: 'WAITING_FOR_EMPLOYEE',
      }).expect(201)
    ).body as Template;
    expect(await rendered('agent', template.id)).toEqual({
      body: `Hi Sara, about #${ticketId} (VPN drops, ${categoryName}): which network are you on?\n${users.agent.displayName}`,
      setStatus: 'WAITING_FOR_EMPLOYEE',
      statusAllowed: true,
    });
    // From BLOCKED, WAITING is not a valid next status: the template says so.
    await db.ticket.update({
      where: { id: ticketId },
      data: { status: 'BLOCKED' },
    });
    expect((await rendered('agent', template.id)).statusAllowed).toBe(false);
  });

  it('rejects unknown placeholders and statuses that need more than a reply', async () => {
    const response = await create('agent', {
      scope: 'personal',
      title: 'Bad',
      body: 'Hello {{requester.email}}',
    }).expect(400);
    expect((response.body as { message: string }).message).toContain(
      '{{requester.email}}',
    );
    await create('agent', {
      scope: 'personal',
      title: 'Resolve',
      body: 'Done',
      setStatus: 'RESOLVED',
    }).expect(400);
    await create('agent', { scope: 'personal', title: '  ', body: 'x' }).expect(
      400,
    );
    await create('employee', {
      scope: 'personal',
      title: 'x',
      body: 'x',
    }).expect(403);
  });

  it('lets only the team lead and manager edit team templates; members use them', async () => {
    const byLead = (
      await create('lead', {
        scope: 'team',
        teamId,
        title: 'Restart',
        body: 'Please restart.',
      }).expect(201)
    ).body as Template;
    await create('manager', {
      scope: 'team',
      teamId,
      title: 'Ack',
      body: 'Got it.',
    }).expect(201);
    await create('agent', {
      scope: 'team',
      teamId,
      title: 'Mine',
      body: 'x',
    }).expect(403);
    await create('outsider', {
      scope: 'team',
      teamId,
      title: 'x',
      body: 'x',
    }).expect(403);
    await create('lead', {
      scope: 'team',
      teamId: otherTeamId,
      title: 'x',
      body: 'x',
    }).expect(403);

    const listed = (
      await http()
        .get('/reply-templates')
        .set('Authorization', bearer('agent'))
        .expect(200)
    ).body as { teams: unknown[] };
    expect(listed.teams).toEqual([
      expect.objectContaining({
        team: { id: teamId, name: teamName },
        canManage: false,
        templates: [
          expect.objectContaining({ title: 'Ack' }),
          expect.objectContaining({ title: 'Restart' }),
        ],
      }),
    ]);
    await http()
      .patch(`/reply-templates/${byLead.id}`)
      .set('Authorization', bearer('agent'))
      .send({ title: 'Changed' })
      .expect(403);
    await http()
      .patch(`/reply-templates/${byLead.id}`)
      .set('Authorization', bearer('outsider'))
      .send({ title: 'Changed' })
      .expect(404);
    await http()
      .patch(`/reply-templates/${byLead.id}`)
      .set('Authorization', bearer('manager'))
      .send({ title: 'Restart the client', setStatus: 'IN_PROGRESS' })
      .expect(200);
    expect((await rendered('agent', byLead.id)).body).toBe('Please restart.');
    await http()
      .delete(`/reply-templates/${byLead.id}`)
      .set('Authorization', bearer('agent'))
      .expect(403);
    await http()
      .delete(`/reply-templates/${byLead.id}`)
      .set('Authorization', bearer('lead'))
      .expect(200);
  });

  it('needs support access to the ticket and use rights on the template', async () => {
    const personal = (
      await create('agent', {
        scope: 'personal',
        title: 'Mine',
        body: 'Hello',
      }).expect(201)
    ).body as Template;
    // Someone else's personal template does not exist for them.
    await render('lead', personal.id).expect(404);
    await http()
      .patch(`/reply-templates/${personal.id}`)
      .set('Authorization', bearer('lead'))
      .send({ title: 'x' })
      .expect(404);
    const outsiders = (
      await create('outsider', {
        scope: 'personal',
        title: 'Out',
        body: 'Hello',
      }).expect(201)
    ).body as Template;
    // A usable template on a ticket they do not work is refused.
    await render('outsider', outsiders.id).expect(404);
    await render('otherManager', personal.id).expect(404);
    await render('employee', personal.id).expect(403);
  });
});
