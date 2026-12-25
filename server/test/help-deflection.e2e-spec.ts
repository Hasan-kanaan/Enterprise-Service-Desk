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
import { HelpStatsService } from '../src/help/help-stats.service';
import { User, UserRole } from '../generated/prisma/client';

type Help = {
  suggestionOpens: number;
  otherOpens: number;
  ticketsAvoided: number;
  pendingSolved: number;
  suggestionHelpful: number;
  suggestionAnswers: number;
  articles: { id: number; ticketsAvoided: number; suggestionOpens: number }[];
};

describe('Help article self-service tracking (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let articleId: number, categoryId: number;
  const sessionIds: Record<string, string> = {};
  const marker = randomUUID().slice(0, 8);
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (who: string) =>
    `Bearer ${jwt.sign({
      sub: users[who].id,
      sid: sessionIds[who],
      sessionVersion: users[who].sessionVersion,
    })}`;
  const server = () => request(app.getHttpServer());
  const post = (path: string, who: string, body: object = {}) =>
    server().post(path).set('Authorization', auth(who)).send(body);
  const stats = () =>
    db.helpArticleDailyStats.findMany({ where: { articleId } });
  const sum = async (key: 'suggestionOpens' | 'otherOpens' | 'solved') =>
    (await stats()).reduce((total, row) => total + row[key], 0);
  const ago = (hours: number) => new Date(Date.now() - hours * 3600000);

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
    users = {};
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      other: 'EMPLOYEE',
      agent: 'AGENT',
      manager: 'MANAGER',
    })) {
      sessionIds[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessionIds[name] } },
          displayName: `${name}-${marker}`,
          email: `${name}-${randomUUID()}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Help ${marker}` } })
    ).id;
    const created = (
      await post('/help/articles', 'agent', {
        title: `Reset your password ${marker}`,
        body: 'Use the self-service page.',
      }).expect(201)
    ).body as { id: number };
    articleId = created.id;
    await post(`/help/articles/${articleId}/submit`, 'agent').expect(200);
    await post(`/help/articles/${articleId}/publish`, 'manager').expect(200);
  });
  afterAll(async () => {
    const ids = Object.values(users).map((u) => u.id);
    await db.ticket.deleteMany({ where: { requesterId: { in: ids } } });
    await db.helpArticle.updateMany({
      where: { id: articleId },
      data: { currentVersionId: null, publishedVersionId: null },
    });
    await db.helpArticle.deleteMany({ where: { id: articleId } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.ticketCategory.delete({ where: { id: categoryId } });
    await app?.close();
  });

  it('counts opens per day by source, in one row, and not for support staff', async () => {
    await post(`/help/articles/${articleId}/opened`, 'employee', {
      source: 'suggestion',
    }).expect(204);
    await post(`/help/articles/${articleId}/opened`, 'other', {
      source: 'suggestion',
    }).expect(204);
    await post(`/help/articles/${articleId}/opened`, 'employee', {
      source: 'other',
    }).expect(204);
    await post(`/help/articles/${articleId}/opened`, 'agent', {
      source: 'other',
    }).expect(204);
    expect(await stats()).toHaveLength(1);
    expect(await sum('suggestionOpens')).toBe(2);
    expect(await sum('otherOpens')).toBe(1);
    await post(`/help/articles/${articleId}/opened`, 'employee', {
      source: 'email',
    }).expect(400);
    await post(`/help/articles/2147483647/opened`, 'employee', {
      source: 'other',
    }).expect(404);
  });

  it('counts "solved" only after 24 hours without a ticket from that person, then deletes the click', async () => {
    await post(`/help/articles/${articleId}/solved`, 'employee').expect(204);
    await post(`/help/articles/${articleId}/solved`, 'other').expect(204);
    // Clicking again just restarts the window: still one row per person.
    await post(`/help/articles/${articleId}/solved`, 'employee').expect(204);
    expect(await db.helpSolvedClick.count({ where: { articleId } })).toBe(2);
    // Still inside the window: nothing counted, nothing deleted.
    expect(await app.get(HelpStatsService).fold()).toBe(0);
    expect(await db.helpSolvedClick.count({ where: { articleId } })).toBe(2);
    await db.helpSolvedClick.updateMany({
      where: { articleId },
      data: { createdAt: ago(25) },
    });
    // "other" submitted a ticket an hour after clicking: not avoided.
    await db.ticket.create({
      data: {
        title: 'Still locked out',
        description: 'The page did not help',
        requesterId: users.other.id,
        categoryId,
        allRegions: true,
        allDepartments: true,
        createdAt: ago(24),
      },
    });
    await app.get(HelpStatsService).fold();
    expect(await sum('solved')).toBe(1);
    expect(await db.helpSolvedClick.count({ where: { articleId } })).toBe(0);
  });

  it('remembers that a helpful answer came from a suggestion', async () => {
    await server()
      .put(`/help/articles/${articleId}/feedback`)
      .set('Authorization', auth('employee'))
      .send({ helpful: true, fromSuggestion: true })
      .expect(200);
    // Answering again from the help center keeps the suggestion origin.
    await server()
      .put(`/help/articles/${articleId}/feedback`)
      .set('Authorization', auth('employee'))
      .send({ helpful: true })
      .expect(200);
    const row = await db.helpArticleFeedback.findUniqueOrThrow({
      where: { articleId_userId: { articleId, userId: users.employee.id } },
    });
    expect(row.fromSuggestion).toBe(true);
  });

  it('shows the numbers in manager analytics', async () => {
    const { body } = await server()
      .get('/analytics?days=7')
      .set('Authorization', auth('manager'))
      .expect(200);
    const help = (body as { help: Help }).help;
    const article = help.articles.find((a) => a.id === articleId);
    expect(article).toMatchObject({ suggestionOpens: 2, ticketsAvoided: 1 });
    expect(help.ticketsAvoided).toBeGreaterThanOrEqual(1);
    expect(help.suggestionHelpful).toBeGreaterThanOrEqual(1);
  });
});
