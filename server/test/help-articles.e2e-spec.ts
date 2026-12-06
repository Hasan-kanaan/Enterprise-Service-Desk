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
import { User, UserRole } from '../generated/prisma/client';

type Article = {
  id: number;
  title?: string;
  body?: string;
  status?: string;
  sourceTicketId?: number | null;
  live?: boolean;
  reviewNote?: string | null;
  current?: { id: number; versionNumber: number; title: string; body: string };
  published?: { id: number; title: string; body: string } | null;
  myFeedback?: boolean | null;
  feedback?: { helpful: number; notHelpful: number };
};
type Page = { items: Article[] };
type Version = {
  id: number;
  versionNumber: number;
  current: boolean;
  published: boolean;
};

describe('Help articles (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let marker: string;
  const sessionIds: Record<string, string> = {};
  const ticketIds: number[] = [];
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const auth = (who: string) =>
    `Bearer ${jwt.sign({
      sub: users[who].id,
      sid: sessionIds[who],
      sessionVersion: users[who].sessionVersion,
    })}`;
  const server = () => request(app.getHttpServer());
  const get = (path: string, who: string) =>
    server().get(path).set('Authorization', auth(who));
  const post = (path: string, who: string, body: object = {}) =>
    server().post(path).set('Authorization', auth(who)).send(body);
  const put = (path: string, who: string, body: object) =>
    server().put(path).set('Authorization', auth(who)).send(body);
  const create = async (who = 'agent', title = `VPN setup ${marker}`) =>
    (
      await post('/help/articles', who, {
        title,
        body: `Install the client. ${marker}`,
      }).expect(201)
    ).body as Article;
  const article = async (id: number, who = 'agent') =>
    (await get(`/help/articles/${id}`, who).expect(200)).body as Article;
  const publish = async (id: number) => {
    await post(`/help/articles/${id}/submit`, 'agent').expect(200);
    await post(`/help/articles/${id}/publish`, 'manager').expect(200);
  };
  const listIds = async (who: string, query = '') =>
    (
      (await get(`/help/articles?limit=100${query}`, who).expect(200))
        .body as Page
    ).items.map((a) => a.id);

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
    marker = randomUUID().slice(0, 8);
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      agent: 'AGENT',
      manager: 'MANAGER',
      admin: 'ADMIN',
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
  });
  afterEach(async () => {
    const ids = Object.values(users).map((u) => u.id);
    const articles = await db.helpArticle.findMany({
      where: { authorId: { in: ids } },
      select: { id: true },
    });
    const articleIds = articles.map((a) => a.id);
    await db.helpArticle.updateMany({
      where: { id: { in: articleIds } },
      data: { currentVersionId: null, publishedVersionId: null },
    });
    await db.helpArticle.deleteMany({ where: { id: { in: articleIds } } });
    await db.ticket.deleteMany({ where: { id: { in: ticketIds } } });
    ticketIds.length = 0;
    await db.ticketCategory.deleteMany({
      where: { name: { startsWith: 'Printers ' + marker } },
    });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  });

  it('keeps drafts away from readers and lets only support staff write', async () => {
    const draft = await create();
    expect(draft).toMatchObject({ status: 'DRAFT', live: false });
    expect(draft.current).toMatchObject({ versionNumber: 1 });
    await get(`/help/articles/${draft.id}`, 'employee').expect(404);
    expect(await listIds('employee')).not.toContain(draft.id);
    expect(await listIds('agent', '&status=DRAFT')).toContain(draft.id);
    await get('/help/articles?status=DRAFT', 'employee').expect(403);
    for (const who of ['employee', 'admin'])
      await post('/help/articles', who, { title: 'Nope', body: 'x' }).expect(
        403,
      );
  });

  it('runs draft, review, changes requested, and publish', async () => {
    const draft = await create();
    await post(`/help/articles/${draft.id}/submit`, 'agent').expect(200);
    expect((await article(draft.id)).status).toBe('IN_REVIEW');
    await put(`/help/articles/${draft.id}`, 'agent', {
      title: 'Changed',
      body: 'x',
      expectedVersionId: draft.current!.id,
    }).expect(409);
    await post(`/help/articles/${draft.id}/publish`, 'agent').expect(403);
    const sentBack = (
      await post(`/help/articles/${draft.id}/request-changes`, 'manager', {
        note: 'Add the MFA step',
      }).expect(200)
    ).body as Article;
    expect(sentBack).toMatchObject({
      status: 'DRAFT',
      reviewNote: 'Add the MFA step',
    });
    const edited = (
      await put(`/help/articles/${draft.id}`, 'agent', {
        title: `VPN setup with MFA ${marker}`,
        body: 'Install the client, then approve the MFA prompt.',
        expectedVersionId: draft.current!.id,
      }).expect(200)
    ).body as Article;
    expect(edited.current).toMatchObject({ versionNumber: 2 });
    await publish(draft.id);
    const live = await article(draft.id);
    expect(live).toMatchObject({
      status: 'PUBLISHED',
      live: true,
      reviewNote: null,
    });
    const reader = await article(draft.id, 'employee');
    expect(reader).toEqual({
      id: draft.id,
      title: `VPN setup with MFA ${marker}`,
      body: 'Install the client, then approve the MFA prompt.',
      categoryId: null,
      publishedAt: expect.any(String) as string,
      updatedAt: expect.any(String) as string,
      myFeedback: null,
    });
    expect(await listIds('employee')).toContain(draft.id);
  });

  it('keeps the published text live while edits wait for review, and never loses versions', async () => {
    const draft = await create();
    await publish(draft.id);
    const v1 = (await article(draft.id)).current!;
    const edited = (
      await put(`/help/articles/${draft.id}`, 'agent', {
        title: 'New title',
        body: 'New body',
        expectedVersionId: v1.id,
      }).expect(200)
    ).body as Article;
    expect(edited).toMatchObject({ status: 'DRAFT', live: true });
    expect((await article(draft.id, 'employee')).body).toBe(
      `Install the client. ${marker}`,
    );
    await put(`/help/articles/${draft.id}`, 'agent', {
      title: 'Stale',
      body: 'Stale',
      expectedVersionId: v1.id,
    }).expect(409);
    const versions = (
      await get(`/help/articles/${draft.id}/versions`, 'agent').expect(200)
    ).body as Version[];
    expect(
      versions.map((v) => [v.versionNumber, v.current, v.published]),
    ).toEqual([
      [2, true, false],
      [1, false, true],
    ]);
    await get(`/help/articles/${draft.id}/versions`, 'employee').expect(403);
    const old = (
      await get(`/help/articles/${draft.id}/versions/${v1.id}`, 'agent').expect(
        200,
      )
    ).body as { body: string };
    expect(old.body).toBe(`Install the client. ${marker}`);
    const restored = (
      await post(
        `/help/articles/${draft.id}/versions/${v1.id}/restore`,
        'agent',
      ).expect(200)
    ).body as Article;
    expect(restored.current).toMatchObject({
      versionNumber: 3,
      body: `Install the client. ${marker}`,
    });
    expect(
      await db.helpArticleVersion.count({ where: { articleId: draft.id } }),
    ).toBe(3);
    await post(`/help/articles/${draft.id}/publish`, 'manager').expect(200);
    expect((await article(draft.id)).published?.id).toBe(restored.current!.id);
  });

  it('lets managers archive and restore; archived articles disappear for readers', async () => {
    const draft = await create();
    await publish(draft.id);
    await post(`/help/articles/${draft.id}/archive`, 'agent').expect(403);
    await post(`/help/articles/${draft.id}/archive`, 'manager').expect(200);
    await get(`/help/articles/${draft.id}`, 'employee').expect(404);
    expect(await listIds('employee')).not.toContain(draft.id);
    await put(`/help/articles/${draft.id}`, 'agent', {
      title: 'Edited while archived',
      body: 'x',
      expectedVersionId: (await article(draft.id)).current!.id,
    }).expect(409);
    const restored = (
      await post(`/help/articles/${draft.id}/restore`, 'manager').expect(200)
    ).body as Article;
    expect(restored).toMatchObject({ status: 'PUBLISHED', live: true });
    await get(`/help/articles/${draft.id}`, 'employee').expect(200);
  });

  it('searches published text for readers', async () => {
    const live = await create('agent', `Printer jam ${marker}`);
    await publish(live.id);
    const draft = await create('agent', `Printer draft ${marker}`);
    expect(await listIds('employee', `&search=${marker}`)).toEqual([live.id]);
    expect(await listIds('agent', `&status=DRAFT&search=${marker}`)).toEqual([
      draft.id,
    ]);
  });

  it('records one changeable "Was this helpful?" answer per person', async () => {
    const draft = await create();
    const vote = (who: string, helpful: unknown) =>
      put(`/help/articles/${draft.id}/feedback`, who, { helpful });
    await vote('employee', true).expect(404);
    await publish(draft.id);
    await vote('employee', 'yes').expect(400);
    await vote('employee', true).expect(200, { helpful: true });
    await vote('admin', false).expect(200);
    await vote('employee', false).expect(200);
    await vote('agent', true).expect(200);
    expect((await article(draft.id, 'employee')).myFeedback).toBe(false);
    const managed = await article(draft.id, 'manager');
    expect(managed.feedback).toEqual({ helpful: 1, notHelpful: 2 });
    expect(managed.myFeedback).toBeNull();
    const row = (
      (await get('/help/articles?limit=100', 'agent').expect(200)).body as {
        items: { id: number; feedback?: unknown }[];
      }
    ).items.find((a) => a.id === draft.id);
    expect(row?.feedback).toEqual({ helpful: 1, notHelpful: 2 });
    const reader = (
      (await get('/help/articles?limit=100', 'employee').expect(200)).body as {
        items: { id: number; feedback?: unknown }[];
      }
    ).items.find((a) => a.id === draft.id);
    expect(reader).not.toHaveProperty('feedback');
    await post(`/help/articles/${draft.id}/archive`, 'manager').expect(200);
    await vote('employee', true).expect(404);
  });

  it('drafts from a resolved ticket only for someone who worked on it', async () => {
    const categoryId = (
      await db.ticketCategory.create({ data: { name: `Printers ${marker}` } })
    ).id;
    const ticket = (status: 'RESOLVED' | 'IN_PROGRESS') =>
      db.ticket
        .create({
          data: {
            title: 'Printer offline',
            description: 'Nothing prints',
            requesterId: users.employee.id,
            categoryId,
            status,
            resolvedAt: status === 'RESOLVED' ? new Date() : null,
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
        .then(({ id }) => (ticketIds.push(id), id));
    const resolved = await ticket('RESOLVED');
    const open = await ticket('IN_PROGRESS');
    const body = (sourceTicketId: number) => ({
      title: `Fix the printer ${marker}`,
      body: 'Turn it off and on.',
      sourceTicketId,
    });
    const { body: draft } = await post(
      '/help/articles',
      'agent',
      body(resolved),
    ).expect(201);
    expect((await article((draft as { id: number }).id)).sourceTicketId).toBe(
      resolved,
    );
    // Not resolved yet, or a ticket this manager never worked on.
    await post('/help/articles', 'agent', body(open)).expect(400);
    await post('/help/articles', 'manager', body(resolved)).expect(400);
  });

  it('validates input', async () => {
    for (const body of [
      { title: '', body: 'x' },
      { title: 'ok title', body: '' },
      { title: 'x'.repeat(201), body: 'x' },
      { title: 'ok title', body: 'x', extra: 1 },
      { title: 'ok title', body: 'x', categoryId: 2147483647 },
    ])
      await post('/help/articles', 'agent', body).expect(400);
    await get('/help/articles/2147483647', 'agent').expect(404);
  });
});
