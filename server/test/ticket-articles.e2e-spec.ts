import type { NestExpressApplication } from '@nestjs/platform-express';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module';
import { jwtConstants } from '../src/auth/auth.constants';
import { PrismaService } from '../src/prisma/prisma.service';
import { eraseUser } from '../src/privacy/erasure';
import {
  anonymizeTicket,
  deleteAnonymizedTicket,
  formerUserId,
} from '../src/privacy/anonymize';
import { personZip } from '../src/privacy/exports/data-export.builders';
import { AttachmentStorage } from '../src/tickets/attachment-storage';
import {
  NotificationType,
  TicketStatus,
  User,
  UserRole,
} from '../generated/prisma/client';
import { removeFixtures } from './fixture-cleanup';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';

type State = {
  canWrite: boolean;
  canAsk: boolean;
  canAssign: boolean;
  article: { id: number; title: string } | null;
  request: {
    id: number;
    stage: string;
    mine: boolean;
    note: string | null;
    reason: string | null;
    writer: { id: number; displayName: string } | null;
    article: { id: number; title: string } | null;
  } | null;
};
type Article = {
  id: number;
  status: string;
  live: boolean;
  sourceTicketId: number | null;
  reviewNote: string | null;
  current: { id: number; title: string; body: string };
  ticketRequest: {
    ticketId: number;
    stage: string;
    ticketStatus: string;
    rating?: number | null;
  } | null;
};
type Mine = { total: number; items: { ticketId: number; stage: string }[] };
type Refusal = { message: string };

const ROLES: Record<string, UserRole> = {
  employee: 'EMPLOYEE',
  agent: 'AGENT',
  colleague: 'AGENT',
  helper: 'AGENT',
  outsider: 'AGENT',
  manager: 'MANAGER',
  second: 'MANAGER',
  otherManager: 'MANAGER',
  admin: 'ADMIN',
  superAdmin: 'SUPER_ADMIN',
};

describe('Articles from tickets (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let teamId: number, otherTeamId: number, helpTeamId: number;
  let categoryId: number;
  let ticketId: number;
  let marker: string;
  let extraTickets: number[];
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (who: string) =>
    `Bearer ${jwt.sign({
      sub: users[who].id,
      sid: sessions[who],
      sessionVersion: users[who].sessionVersion,
    })}`;
  const http = () => request(app.getHttpServer());
  const get = (path: string, who: string) =>
    http().get(path).set('Authorization', auth(who));
  const post = (path: string, who: string, body: object = {}) =>
    http().post(path).set('Authorization', auth(who)).send(body);

  const ask = (
    writer = 'agent',
    who = 'manager',
    more: { ticketId?: number; note?: string } = {},
  ) =>
    post('/help/article-requests', who, {
      ticketId,
      writerId: users[writer].id,
      ...more,
    });
  const state = async (who = 'manager', id = ticketId) =>
    (await get(`/help/article-requests/tickets/${id}`, who).expect(200))
      .body as State;
  const mine = async (who: string) =>
    (await get('/help/article-requests/mine', who).expect(200)).body as Mine;
  const draft = (who = 'agent', id = ticketId) =>
    post('/help/articles', who, {
      title: `Printer offline ${marker}`,
      body: `## What was the problem?\n\nNothing prints ${marker}`,
      sourceTicketId: id,
    });
  const written = async (who = 'agent') =>
    (await draft(who).expect(201)).body as Article;
  const article = async (id: number, who = 'manager') =>
    (await get(`/help/articles/${id}`, who).expect(200)).body as Article;
  const published = async (title = `Fix the printer ${marker}`) => {
    const { body } = await post('/help/articles', 'outsider', {
      title,
      body: 'Turn it off and on.',
    }).expect(201);
    const { id } = body as Article;
    await post(`/help/articles/${id}/publish`, 'manager').expect(200);
    return article(id);
  };
  const told = async (type: NotificationType) => {
    const rows = await db.notification.findMany({
      where: { type, recipientUserId: { in: ids() } },
      select: { recipientUserId: true },
    });
    return rows
      .map((row) => nameOf(row.recipientUserId))
      .sort((a, b) => a.localeCompare(b));
  };
  const ids = () => Object.values(users).map(({ id }) => id);
  const nameOf = (id: number) =>
    Object.keys(users).find((name) => users[name].id === id) ?? String(id);
  const message = (response: { body: unknown }) =>
    (response.body as Refusal).message;
  const newTicket = async (
    status: TicketStatus,
    team: number | null = teamId,
  ) => {
    const ended = ['RESOLVED', 'CLOSED'].includes(status);
    const now = new Date();
    const { id } = await db.ticket.create({
      data: {
        title: `Printer offline ${marker}`,
        description: `Room 4 of ${marker}`,
        requesterId: users.employee.id,
        categoryId,
        status,
        assignedTeamId: team,
        assignedAgentId: users.agent.id,
        allRegions: true,
        allDepartments: true,
        resolvedAt: ended ? now : null,
        closedAt: status === 'CLOSED' ? now : null,
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: now,
            ...(ended
              ? {
                  outcome: 'RESOLVED',
                  endedAt: now,
                  endedById: users.colleague.id,
                  endingAgentId: users.colleague.id,
                  endingTeamId: teamId,
                  resolutionSummary: 'Restarted the spooler',
                  ownershipSnapshotBasis: 'END_OF_WORK',
                  ownershipCapturedAt: now,
                }
              : {}),
          },
        },
      },
    });
    extraTickets.push(id);
    return id;
  };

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
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    users = {};
    extraTickets = [];
    marker = randomUUID().slice(0, 8);
    for (const [name, role] of Object.entries(ROLES)) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: `${name}-${marker}`,
          email: `${name}-${randomUUID()}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role,
          status: 'ACTIVE',
        },
      });
    }
    const team = (
      name: string,
      members: string[],
      managers: string[],
    ): Promise<{ id: number }> =>
      db.team.create({
        data: {
          name: `${name} ${marker}`,
          scope: 'GLOBAL',
          members: {
            create: members.map((who) => ({ userId: users[who].id })),
          },
          managers: {
            create: managers.map((who) => ({ managerId: users[who].id })),
          },
        },
      });
    teamId = (
      await team('Printers', ['agent', 'colleague'], ['manager', 'second'])
    ).id;
    otherTeamId = (await team('Phones', ['outsider'], ['otherManager'])).id;
    helpTeamId = (await team('Helpers', ['helper'], [])).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Print ${marker}` } })
    ).id;
    ticketId = await newTicket('IN_PROGRESS');
  });
  afterEach(async () => {
    const articles = {
      OR: [
        { authorId: { in: ids() } },
        { versions: { some: { createdById: { in: ids() } } } },
      ],
    };
    await db.helpArticle.updateMany({
      where: articles,
      data: { currentVersionId: null, publishedVersionId: null },
    });
    await db.helpArticle.deleteMany({ where: articles });
    await removeFixtures(db, {
      users: ids(),
      teams: [teamId, otherTeamId, helpTeamId],
      categories: [categoryId],
      tickets: extraTickets,
    });
  });

  it('lets only managers of the ticket ask, in any status', async () => {
    for (const who of ['employee', 'agent', 'admin', 'superAdmin'])
      await ask('agent', who).expect(403);
    expect(message(await ask('agent', 'otherManager').expect(403))).toBe(
      "Only a manager of this ticket's teams can ask for an article",
    );
    for (const status of Object.values(TicketStatus)) {
      if (status === 'PENDING_APPROVAL') continue;
      const id = await newTicket(status);
      await ask('agent', 'manager', { ticketId: id }).expect(201);
    }
    const waiting = await newTicket('PENDING_APPROVAL');
    await ask('agent', 'manager', { ticketId: waiting }).expect(404);
  });

  it('lets any manager ask when no team has an active manager', async () => {
    await db.teamManager.deleteMany({ where: { teamId } });
    await ask('agent', 'otherManager').expect(201);
  });

  it('shows the state to support staff only', async () => {
    await ask('agent', 'manager', { note: 'Keep it short' }).expect(201);
    for (const who of ['agent', 'outsider', 'manager', 'otherManager'])
      expect((await state(who)).request).toMatchObject({
        stage: 'WRITING',
        writer: { id: users.agent.id },
        mine: who === 'agent',
      });
    for (const who of ['employee', 'admin', 'superAdmin']) {
      await get(`/help/article-requests/tickets/${ticketId}`, who).expect(403);
      await get('/help/article-requests/mine', who).expect(403);
      await draft(who).expect(403);
    }
  });

  it('suggests the resolver, then the agent, and only people of its teams', async () => {
    const people = async (id: number, who = 'manager') =>
      (
        (
          await get(`/help/article-requests/tickets/${id}/people`, who).expect(
            200,
          )
        ).body as { items: { id: number; suggested: string | null }[] }
      ).items.map((item) => [nameOf(item.id), item.suggested]);
    expect(await people(await newTicket('CLOSED'))).toEqual([
      ['colleague', 'RESOLVED_IT'],
      ['agent', null],
      ['manager', null],
      ['second', null],
    ]);
    expect((await people(ticketId))[0]).toEqual(['agent', 'HAS_THE_TICKET']);
    const cycle = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId },
    });
    await db.subtask.create({
      data: {
        ticketId,
        createdInCycleId: cycle.id,
        title: 'Check the cable',
        description: '',
        assignedTeamId: helpTeamId,
      },
    });
    expect((await people(ticketId)).map(([name]) => name)).toContain('helper');
    await get(
      `/help/article-requests/tickets/${ticketId}/people`,
      'outsider',
    ).expect(403);
    expect(message(await ask('outsider').expect(400))).toBe(
      "Choose someone from this ticket's teams",
    );
    await ask('employee').expect(400);
    await ask('helper').expect(201);
  });

  it('gives one of two managers a clear answer when both ask at once', async () => {
    const answers = await Promise.all([
      ask('agent', 'manager'),
      ask('colleague', 'second'),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(message(answers.find(({ status }) => status === 409)!)).toMatch(
      /already writing an article|just started an article/,
    );
    expect(await db.ticketArticleRequest.count({ where: { ticketId } })).toBe(
      1,
    );
    expect(await told('ARTICLE_REQUESTED')).toHaveLength(1);
  });

  it('gives one of two people a clear answer when both start a draft at once', async () => {
    const answers = await Promise.all([draft('agent'), draft('outsider')]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(
      await db.helpArticle.count({ where: { sourceTicketId: ticketId } }),
    ).toBe(1);
  });

  it('keeps one per ticket in the database too', async () => {
    const row = { ticketId, writerId: users.agent.id };
    await db.ticketArticleRequest.create({ data: row });
    await expect(
      db.ticketArticleRequest.create({ data: { ...row, state: 'PUBLISHED' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await db.ticketArticleRequest.create({
      data: { ...row, state: 'REJECTED' },
    });
  });

  it('lets anyone in support draft from a ticket in any status, once', async () => {
    expect(await state('outsider')).toMatchObject({
      canWrite: true,
      canAsk: false,
      request: null,
    });
    const first = await written('outsider');
    expect(first).toMatchObject({ status: 'DRAFT', sourceTicketId: ticketId });
    expect(message(await draft('agent').expect(409))).toBe(
      `outsider-${marker} is already writing an article from this ticket`,
    );
    await ask().expect(409);
    expect(await state('agent')).toMatchObject({
      canWrite: false,
      canAsk: false,
      request: { article: { id: first.id } },
    });
    const closed = await newTicket('CLOSED');
    await draft('manager', closed).expect(201);
    await draft('agent', await newTicket('PENDING_APPROVAL')).expect(404);
  });

  it('fulfils the request when the asked person starts the draft', async () => {
    await ask().expect(201);
    expect(await state('agent')).toMatchObject({ canWrite: true });
    expect(await state('colleague')).toMatchObject({ canWrite: false });
    await draft('colleague').expect(409);
    const { id } = await written();
    await draft('agent').expect(409);
    expect(await db.ticketArticleRequest.count({ where: { ticketId } })).toBe(
      1,
    );
    await post(`/help/articles/${id}/submit`, 'agent').expect(200);
    expect(await told('ARTICLE_READY')).toEqual(['manager', 'second']);
    expect((await mine('agent')).total).toBe(0);
    await get(`/help/articles/${id}`, 'employee').expect(404);
    await post(`/help/articles/${id}/publish`, 'agent').expect(403);
    await post(`/help/articles/${id}/publish`, 'otherManager').expect(200);
    expect(await state('agent')).toMatchObject({
      canWrite: false,
      request: { stage: 'PUBLISHED', article: { id } },
    });
    await get(`/help/articles/${id}`, 'employee').expect(200);
    expect(message(await ask().expect(409))).toBe(
      'There is already an article from this ticket',
    );
    expect(message(await draft('agent').expect(409))).toBe(
      'There is already an article from this ticket',
    );
  });

  it('never touches the article when the ticket is reopened or rated', async () => {
    const id = await newTicket('CLOSED');
    ticketId = id;
    const made = await written();
    await post(`/help/articles/${made.id}/submit`, 'agent').expect(200);
    const cycle = await db.ticketWorkCycle.findFirstOrThrow({
      where: { ticketId: id },
    });
    await db.ticketRating.create({
      data: { ticketId: id, cycleId: cycle.id, score: 1 },
    });
    expect((await article(made.id)).ticketRequest).toMatchObject({
      ticketStatus: 'CLOSED',
      rating: 1,
    });
    expect((await article(made.id, 'agent')).ticketRequest).not.toHaveProperty(
      'rating',
    );
    await post(`/tickets/${id}/reopen`, 'employee', {
      reason: 'It broke again',
    }).expect(201);
    expect(await article(made.id)).toMatchObject({
      status: 'IN_REVIEW',
      ticketRequest: { ticketStatus: 'IN_PROGRESS', rating: null },
    });
    await post(`/help/articles/${made.id}/publish`, 'manager').expect(200);
  });

  it('sends back, rejects and allows a new one', async () => {
    await ask().expect(201);
    const { id } = await written();
    await post(`/help/articles/${id}/reject`, 'manager', {
      reason: 'Not in review yet',
    }).expect(409);
    await post(`/help/articles/${id}/submit`, 'agent').expect(200);
    await post(`/help/articles/${id}/request-changes`, 'manager', {
      note: 'Explain the last step',
    }).expect(200);
    expect(await told('ARTICLE_SENT_BACK')).toEqual(['agent']);
    expect((await mine('agent')).total).toBe(1);
    await post(`/help/articles/${id}/submit`, 'agent').expect(200);
    await post(`/help/articles/${id}/reject`, 'agent', {
      reason: 'I may not do this',
    }).expect(403);
    await post(`/help/articles/${id}/reject`, 'manager', {
      reason: 'too short',
    }).expect(400);
    await post(`/help/articles/${id}/reject`, 'second', {
      reason: 'We already explain this elsewhere',
    }).expect(200);
    expect(await told('ARTICLE_REJECTED')).toEqual(['agent']);
    expect(await state()).toMatchObject({
      canWrite: true,
      canAsk: true,
      request: {
        stage: 'REJECTED',
        reason: 'We already explain this elsewhere',
      },
    });
    await ask('colleague').expect(201);
    expect(
      message(
        await post(`/help/articles/${id}/restore`, 'manager').expect(409),
      ),
    ).toBe(`There is already another article from ticket #${ticketId}`);
  });

  it('frees the ticket when its article is archived and takes it back on restore', async () => {
    const { id } = await written();
    await post(`/help/articles/${id}/publish`, 'manager').expect(200);
    await post(`/help/articles/${id}/archive`, 'manager').expect(200);
    expect(await state()).toMatchObject({
      canAsk: true,
      request: { stage: 'ARCHIVED' },
    });
    await post(`/help/articles/${id}/restore`, 'manager').expect(200);
    expect(await state()).toMatchObject({
      canAsk: false,
      request: { stage: 'PUBLISHED' },
    });
    await post(`/help/articles/${id}/archive`, 'manager').expect(200);
    await draft('agent').expect(201);
    await post(`/help/articles/${id}/restore`, 'manager').expect(409);
  });

  it('can be called not useful or passed on by the writer only', async () => {
    await ask().expect(201);
    const { id } = (await state()).request!;
    const path = `/help/article-requests/${id}`;
    await post(`${path}/pass-on`, 'manager', {
      writerId: users.colleague.id,
    }).expect(403);
    await post(`${path}/pass-on`, 'agent', {
      writerId: users.outsider.id,
    }).expect(400);
    await post(`${path}/pass-on`, 'agent', {
      writerId: users.colleague.id,
    }).expect(200);
    expect(await told('ARTICLE_REQUESTED')).toEqual(['agent', 'colleague']);
    expect((await mine('agent')).total).toBe(0);
    expect((await mine('colleague')).total).toBe(1);
    const made = await written('colleague');
    const reason = { reason: 'This only happened once' };
    await post(`${path}/not-useful`, 'agent', reason).expect(403);
    await post(`${path}/not-useful`, 'colleague', { reason: 'no' }).expect(400);
    await post(`${path}/not-useful`, 'colleague', reason).expect(200);
    expect(await told('ARTICLE_NOT_USEFUL')).toEqual(['manager']);
    expect((await article(made.id)).status).toBe('ARCHIVED');
    await post(`${path}/not-useful`, 'colleague', reason).expect(409);
    await ask().expect(201);
  });

  it('improves a published article instead of writing a second one', async () => {
    await ask().expect(201);
    const old = await published();
    const own = await written();
    const improve = (who: string, more: object = {}) =>
      post('/help/article-requests/improve', who, {
        ticketId,
        articleId: old.id,
        expectedVersionId: old.current.id,
        title: old.current.title,
        body: 'Turn it off, wait, turn it on.',
        ...more,
      });
    await improve('colleague').expect(409);
    await improve('agent', { expectedVersionId: own.current.id }).expect(409);
    const { body } = await improve('agent').expect(200);
    expect(body).toMatchObject({ id: old.id, status: 'DRAFT', live: true });
    expect((await article(own.id)).status).toBe('ARCHIVED');
    const second = await newTicket('NEW');
    expect(
      message(await improve('colleague', { ticketId: second }).expect(409)),
    ).toBe(
      'Someone is already changing this article. Wait until it is published, or write a new one.',
    );
    expect((await state('colleague', second)).request).toBeNull();
    await post(`/help/articles/${old.id}/submit`, 'agent').expect(200);
    await post(`/help/articles/${old.id}/reject`, 'manager', {
      reason: 'The old text is better',
    }).expect(200);
    expect(await article(old.id)).toMatchObject({
      status: 'PUBLISHED',
      live: true,
      current: { id: old.current.id },
    });
  });

  it('warns about contact details without stopping anyone', async () => {
    const { body } = await post('/help/articles', 'agent', {
      title: 'Call the desk',
      body: 'Write to sam@example.com or call +961 1 234 567',
      sourceTicketId: ticketId,
    }).expect(201);
    const { id } = body as Article;
    const found = await get(`/help/articles/${id}/contact-details`, 'agent');
    expect(found.body).toEqual({
      found: ['sam@example.com', '+961 1 234 567'],
    });
    await get(`/help/articles/${id}/contact-details`, 'employee').expect(403);
    await post(`/help/articles/${id}/submit`, 'agent').expect(200);
  });

  it('hands the article back when the writer leaves', async () => {
    const leave = async (how: 'team' | 'role' | 'status') => {
      ticketId = await newTicket('IN_PROGRESS');
      await ask('colleague').expect(201);
      const { id } = users.colleague;
      if (how === 'team')
        await http()
          .delete(`/organization/teams/${teamId}/members/${id}`)
          .set('Authorization', auth('superAdmin'))
          .expect(200);
      else
        await http()
          .patch(`/users/${id}/${how}`)
          .set('Authorization', auth('superAdmin'))
          .send(how === 'role' ? { role: 'EMPLOYEE' } : { status: 'INACTIVE' })
          .expect(200);
      const now = await state();
      expect(now).toMatchObject({
        canAssign: true,
        canAsk: false,
        canWrite: false,
        request: { stage: 'NEEDS_PERSON', writer: null },
      });
      expect((await mine('manager')).items).toContainEqual(
        expect.objectContaining({ ticketId, stage: 'NEEDS_PERSON' }),
      );
      expect((await mine('second')).total).toBe(0);
      await db.user.update({
        where: { id },
        data: { role: 'AGENT', status: 'ACTIVE' },
      });
      await db.teamMember.createMany({
        data: { teamId, userId: id },
        skipDuplicates: true,
      });
      return now.request!.id;
    };
    await leave('team');
    await leave('role');
    const id = await leave('status');
    expect(await told('ARTICLE_NEEDS_PERSON')).toEqual(
      Array(3).fill('manager'),
    );
    await draft('agent').expect(409);
    const path = `/help/article-requests/${id}/assign`;
    await post(path, 'otherManager', { writerId: users.agent.id }).expect(403);
    await post(path, 'second', { writerId: users.agent.id }).expect(200);
    await post(path, 'second', { writerId: users.colleague.id }).expect(409);
    expect((await mine('agent')).total).toBe(1);
  });

  it('tells the other managers when the manager who asked is gone too', async () => {
    await ask('colleague').expect(201);
    const off = (who: string) =>
      http()
        .patch(`/users/${users[who].id}/status`)
        .set('Authorization', auth('superAdmin'))
        .send({ status: 'INACTIVE' })
        .expect(200);
    await off('colleague');
    expect(await told('ARTICLE_NEEDS_PERSON')).toEqual(['manager']);
    await off('manager');
    expect(await told('ARTICLE_NEEDS_PERSON')).toEqual(['manager', 'second']);
    expect((await mine('second')).total).toBe(1);
  });

  it('keeps a writer who still belongs to another team of the ticket', async () => {
    await ask('manager').expect(201);
    await http()
      .delete(
        `/organization/teams/${otherTeamId}/managers/${users.otherManager.id}`,
      )
      .set('Authorization', auth('superAdmin'))
      .expect(200);
    expect((await state('second')).request?.stage).toBe('WRITING');
    await http()
      .delete(`/organization/teams/${teamId}/managers/${users.manager.id}`)
      .set('Authorization', auth('superAdmin'))
      .expect(200);
    expect((await state('second')).request?.stage).toBe('NEEDS_PERSON');
    expect(await told('ARTICLE_NEEDS_PERSON')).toEqual(['second']);
  });

  it('forgets the ticket texts when it is anonymized and keeps what is published', async () => {
    const closed = await newTicket('CLOSED');
    const live = await published();
    const anonymize = () =>
      db.$transaction(async (tx) =>
        anonymizeTicket(tx, closed, await formerUserId(tx), new Date()),
      );
    await ask('agent', 'manager', {
      ticketId: closed,
      note: 'Sam in room 4',
    }).expect(201);
    const own = (await draft('agent', closed).expect(201)).body as Article;
    await post('/help/article-requests/improve', 'agent', {
      ticketId: closed,
      articleId: live.id,
      expectedVersionId: live.current.id,
      title: live.current.title,
      body: `Sam in room 4 ${marker}`,
    }).expect(200);
    const hold = await db.legalHold.create({
      data: {
        ticketId: closed,
        reason: 'A court asked for it',
        placedById: users.superAdmin.id,
      },
    });
    expect(await anonymize()).toBe(false);
    expect((await state('agent', closed)).request?.note).toBe('Sam in room 4');
    await db.legalHold.delete({ where: { id: hold.id } });
    expect(await anonymize()).toBe(true);
    expect(
      await db.ticketArticleRequest.findFirstOrThrow({
        where: { ticketId: closed },
      }),
    ).toMatchObject({ state: 'ENDED', note: null, reason: null });
    expect(await db.helpArticle.count({ where: { id: own.id } })).toBe(0);
    expect(
      await db.helpArticleVersion.count({
        where: { body: { contains: `Sam in room 4 ${marker}` } },
      }),
    ).toBe(0);
    expect(await article(live.id)).toMatchObject({
      status: 'PUBLISHED',
      live: true,
      current: { id: live.current.id },
    });
    expect(await state('manager', closed)).toMatchObject({
      canAsk: false,
      canWrite: false,
    });
    await ask('agent', 'manager', { ticketId: closed }).expect(409);
    await draft('agent', closed).expect(409);
    expect(
      await db.$transaction((tx) => deleteAnonymizedTicket(tx, closed)),
    ).toBe(true);
    await article(live.id);
  });

  it('keeps a published article from an anonymized ticket', async () => {
    ticketId = await newTicket('CLOSED');
    const { id } = await written();
    await http()
      .put(`/help/articles/${id}`)
      .set('Authorization', auth('agent'))
      .send({
        title: 'Printer offline',
        body: 'Restart the spooler.',
        expectedVersionId: (await article(id)).current.id,
      })
      .expect(200);
    await post(`/help/articles/${id}/publish`, 'manager').expect(200);
    await db.$transaction(async (tx) =>
      anonymizeTicket(tx, ticketId, await formerUserId(tx), new Date()),
    );
    expect(await article(id)).toMatchObject({
      status: 'PUBLISHED',
      current: { body: 'Restart the spooler.' },
    });
    expect(
      await db.helpArticleVersion.count({ where: { articleId: id } }),
    ).toBe(1);
  });

  it('hands back on erasure and lists requests in the own data export', async () => {
    await ask('colleague', 'manager', { note: 'Mention the cable' }).expect(
      201,
    );
    const zip = async (who: string) =>
      (
        await personZip(db, app.get(AttachmentStorage), users[who].id, {
          notes: true,
          viewer: users[who],
          cap: 100,
          own: true,
        })
      ).bytes.toString('latin1');
    expect(await zip('manager')).toContain('article-requests.csv');
    await db.$transaction(
      async (tx) =>
        eraseUser(tx, users.colleague.id, await formerUserId(tx), new Date()),
      { timeout: 20_000 },
    );
    expect((await state()).request).toMatchObject({ stage: 'NEEDS_PERSON' });
    expect(await told('ARTICLE_NEEDS_PERSON')).toEqual(['manager']);
  });

  it('respects the email setting', async () => {
    await db.notificationPreference.create({
      data: {
        userId: users.agent.id,
        type: 'ARTICLE_REQUESTED',
        email: false,
      },
    });
    await ask().expect(201);
    await ask('colleague', 'manager', {
      ticketId: await newTicket('NEW'),
    }).expect(201);
    const emails = await db.notificationEmail.findMany({
      where: {
        notification: {
          type: 'ARTICLE_REQUESTED',
          recipientUserId: { in: ids() },
        },
      },
      select: { notification: { select: { recipientUserId: true } } },
    });
    expect(
      emails.map((row) => nameOf(row.notification.recipientUserId)),
    ).toEqual(['colleague']);
  });
});
