import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureTestSecurity } from './security-test-app';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import request from './http-test';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { AppModule } from '../src/app.module';
import { HelpSearchService } from '../src/help/help-search.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { CompanyKnowledgeEmbeddingProvider } from '../src/company-knowledge/company-knowledge-embedding.provider';
import { HelpEmbeddingWorker } from '../src/help/help-embedding.worker';
import { HelpSearchLimiter } from '../src/help/help-search.service';
import { SystemSettings, User, UserRole } from '../generated/prisma/client';

type Suggestions = {
  mode: 'HYBRID' | 'KEYWORD';
  keywordOnlyReason: string | null;
  articles: { id: number; title: string; excerpt: string; matchedBy: string }[];
};

/** Topic vectors: texts about the same topic point the same way. */
const TOPICS: [RegExp, number][] = [
  [/vpn|remote|network|house|home/, 0],
  [/printer|paper|print/, 1],
  [/password|locked|sign in/, 2],
  [/screen|monitor/, 3],
];
const vectorFor = (text: string) => {
  const vector: number[] = Array.from({ length: 768 }, () => 0);
  for (const [pattern, dimension] of TOPICS)
    if (pattern.test(text.toLowerCase())) vector[dimension] = 1;
  if (!vector.some(Boolean)) vector[767] = 1;
  return vector;
};

describe('Help article suggestions (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  let users: Record<string, User>;
  let original: SystemSettings | null;
  const sessionIds: Record<string, string> = {};
  const marker = randomUUID().slice(0, 8);
  const ids: Record<string, number> = {};
  const fake = {
    enabled: true,
    model: `fake-embed-${marker}`,
    embedDocuments: jest.fn((docs: { title: string; text: string }[]) =>
      Promise.resolve(docs.map((d) => vectorFor(`${d.title} ${d.text}`))),
    ),
    embedQuery: jest.fn((text: string) => Promise.resolve(vectorFor(text))),
  };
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
  const suggest = async (text: string, who = 'employee') => {
    const body = (await post('/help/suggestions', who, { text }).expect(200))
      .body as Suggestions;
    // Other suites may leave published articles behind; look at ours only.
    const mine = Object.values(ids);
    return {
      ...body,
      articles: body.articles.filter((a) => mine.includes(a.id)),
    };
  };
  const mode = (helpSearchMode: 'HYBRID' | 'KEYWORD') =>
    db.systemSettings.upsert({
      where: { id: 1 },
      create: { id: 1, helpSearchMode },
      update: { helpSearchMode },
    });
  const publish = async (name: string, title: string, body: string) => {
    const created = (
      await post('/help/articles', 'agent', { title, body }).expect(201)
    ).body as { id: number };
    await post(`/help/articles/${created.id}/submit`, 'agent').expect(200);
    await post(`/help/articles/${created.id}/publish`, 'manager').expect(200);
    ids[name] = created.id;
  };
  const worker = () => app.get(HelpEmbeddingWorker);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CompanyKnowledgeEmbeddingProvider)
      .useValue(fake)
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app as NestExpressApplication);
    await app.init();
    db = app.get(PrismaService);
    original = await db.systemSettings.findUnique({ where: { id: 1 } });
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
    await publish(
      'vpn',
      `Connect to the VPN`,
      'Open the VPN client and approve the MFA prompt.',
    );
    await publish(
      'printerTitle',
      `Printer jams`,
      'Open the tray and remove stuck sheets.',
    );
    await publish(
      'printerBody',
      `Office equipment basics`,
      'For a printer, check the tray. For screens, check the cable.',
    );
    await publish(
      'password',
      `Reset your password`,
      'Use the self-service page if you are locked out.',
    );
  });
  beforeEach(() => {
    fake.embedQuery.mockClear();
    fake.embedDocuments.mockClear();
  });
  afterAll(async () => {
    await db.systemSettings.deleteMany({ where: { id: 1 } });
    if (original) await db.systemSettings.create({ data: original });
    await db.$executeRaw`DELETE FROM "HelpQueryEmbedding" WHERE "model" = ${fake.model}`;
    const articleIds = Object.values(ids);
    await db.helpArticle.updateMany({
      where: { id: { in: articleIds } },
      data: { currentVersionId: null, publishedVersionId: null },
    });
    await db.helpArticle.deleteMany({ where: { id: { in: articleIds } } });
    await db.user.deleteMany({
      where: { id: { in: Object.values(users).map((u) => u.id) } },
    });
    await app?.close();
  });

  it('leaves embedding to the server that already holds the lock', async () => {
    const other = new Client({ connectionString: process.env.DATABASE_URL });
    await other.connect();
    try {
      await other.query(
        `SELECT pg_advisory_lock(hashtext('service-desk.help-embeddings'))`,
      );
      fake.embedDocuments.mockClear();
      expect(await worker().runOnce()).toBe(0);
      expect(fake.embedDocuments).not.toHaveBeenCalled();
    } finally {
      await other.end();
    }
  });

  it('embeds each published article once', async () => {
    while ((await worker().runOnce()) > 0);
    const stored = await db.helpArticleEmbedding.findMany({
      where: { articleId: { in: Object.values(ids) } },
    });
    expect(stored).toHaveLength(4);
    fake.embedDocuments.mockClear();
    expect(await worker().runOnce()).toBe(0);
    expect(fake.embedDocuments).not.toHaveBeenCalled();
  });

  it('keyword mode ranks title matches first and makes no AI call', async () => {
    await mode('KEYWORD');
    const result = await suggest('my printer keeps showing an error light');
    expect(result.mode).toBe('KEYWORD');
    expect(result.articles.map((a) => a.id)).toEqual([
      ids.printerTitle,
      ids.printerBody,
    ]);
    expect(result.articles[0]).toMatchObject({
      matchedBy: 'keyword',
      excerpt: 'Open the tray and remove stuck sheets.',
    });
    expect(fake.embedQuery).not.toHaveBeenCalled();
  });

  it('hybrid mode finds articles by meaning, and caches the search text', async () => {
    await mode('HYBRID');
    const text = `I cannot reach work systems from my house`;
    const result = await suggest(text);
    expect(result.mode).toBe('HYBRID');
    expect(result.articles[0]).toMatchObject({
      id: ids.vpn,
      matchedBy: 'meaning',
    });
    expect(fake.embedQuery).toHaveBeenCalledTimes(1);
    // Same text with different case and spacing: answered from the cache.
    const again = await suggest(`  ${text.toUpperCase()}   `, 'other');
    expect(again.articles[0].id).toBe(ids.vpn);
    expect(fake.embedQuery).toHaveBeenCalledTimes(1);
  });

  it('ranks articles that match both ways first', async () => {
    await mode('HYBRID');
    const result = await suggest(`printer paper is stuck again`);
    expect(result.articles[0]).toMatchObject({
      id: ids.printerTitle,
      matchedBy: 'both',
    });
  });

  it('gives agents AI only meaning matches in hybrid mode, keyword matches otherwise', async () => {
    const search = app.get(HelpSearchService);
    const mine = (rows: { id: number }[]) =>
      rows.map((r) => r.id).filter((id) => Object.values(ids).includes(id));
    await mode('HYBRID');
    const text = 'I cannot reach work systems from my house';
    const hybrid = await search.articlesForTicket(users.agent.id, text, 2);
    expect(mine(hybrid)[0]).toBe(ids.vpn);
    expect(hybrid[0].body.length).toBeGreaterThan(0);
    await mode('KEYWORD');
    const keyword = await search.articlesForTicket(
      users.agent.id,
      'my printer keeps showing an error light',
      2,
    );
    expect(mine(keyword)).toEqual([ids.printerTitle, ids.printerBody]);
  });

  it('tolerates typos in keyword mode', async () => {
    await mode('KEYWORD');
    const result = await suggest('my pasword stoped working this morning');
    expect(result.articles[0]).toMatchObject({
      id: ids.password,
      matchedBy: 'keyword',
    });
    expect(
      (await suggest('the printr jamed with paper again')).articles[0].id,
    ).toBe(ids.printerTitle);
  });

  it('keeps the typo word list current as articles change', async () => {
    const word = `quokka${randomUUID()
      .replace(/[^a-f]/g, '')
      .slice(0, 8)}`;
    const inVocabulary = async () =>
      (
        await db.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM "HelpVocabularyWord" WHERE word = ${word}`
      )[0].n;
    expect(await inVocabulary()).toBe(0);
    await publish(
      'vocabulary',
      `Reset the ${word} badge`,
      'Ask the front desk.',
    );
    expect(await inVocabulary()).toBe(1);
    await post(`/help/articles/${ids.vocabulary}/archive`, 'manager').expect(
      200,
    );
    expect(await inVocabulary()).toBe(0);
    await post(`/help/articles/${ids.vocabulary}/restore`, 'manager').expect(
      200,
    );
    expect(await inVocabulary()).toBe(1);
  });

  it('ignores short text', async () => {
    const result = await suggest('printer');
    expect(result.articles).toEqual([]);
    expect(fake.embedQuery).not.toHaveBeenCalled();
  });

  it('falls back to keywords at the hourly, daily or provider limit', async () => {
    await mode('HYBRID');
    const limits = (
      helpSearchHourlyLimit: number,
      helpSearchDailyLimit: number,
    ) =>
      db.systemSettings.update({
        where: { id: 1 },
        data: { helpSearchHourlyLimit, helpSearchDailyLimit },
      });
    try {
      await limits(0, 1000);
      expect(await suggest(`my password is locked, attempt one`)).toMatchObject(
        {
          mode: 'KEYWORD',
          keywordOnlyReason: 'LIMIT_REACHED',
        },
      );
      await limits(20, 0);
      expect(await suggest(`my password is locked, attempt two`)).toMatchObject(
        {
          mode: 'KEYWORD',
          keywordOnlyReason: 'LIMIT_REACHED',
        },
      );
      await limits(20, 1000);
      fake.embedQuery.mockRejectedValueOnce(new Error('quota'));
      const failed = await suggest(`my password is locked, attempt three`);
      expect(failed).toMatchObject({
        mode: 'KEYWORD',
        keywordOnlyReason: 'UNAVAILABLE',
      });
      expect(failed.articles[0].id).toBe(ids.password);
    } finally {
      await limits(20, 1000);
    }
    expect(app.get(HelpSearchLimiter)).toBeDefined();
  });

  it('says why it uses keywords only when the setting turns AI search off', async () => {
    await mode('KEYWORD');
    expect(await suggest('my printer has a paper problem')).toMatchObject({
      mode: 'KEYWORD',
      keywordOnlyReason: 'TURNED_OFF',
    });
    await mode('HYBRID');
    expect(
      (await suggest('printer paper is stuck again')).keywordOnlyReason,
    ).toBeNull();
  });

  it('finds the article in a long description', async () => {
    await mode('KEYWORD');
    const result = await suggest(
      'Hi, I came back from holiday today and tried to sign in to my computer like I always do. It says my password is wrong. I have a meeting with a customer at eleven and all my files are on this computer, so I would be grateful if somebody could look at it quickly.',
    );
    expect(result.articles[0].id).toBe(ids.password);
  });

  it('shows nothing when no important word matches', async () => {
    await mode('KEYWORD');
    expect(
      (await suggest('is there a swimming pool near the canteen')).articles,
    ).toEqual([]);
  });

  describe('article picker', () => {
    const pick = async (q: string, who = 'agent') =>
      (
        (
          await server()
            .get('/help/articles/search')
            .query({ q })
            .set('Authorization', auth(who))
            .expect(200)
        ).body as { items: { id: number; title: string }[] }
      ).items
        .map((item) => item.id)
        .filter((id) => Object.values(ids).includes(id));

    it('puts title matches first, also for a half-typed word', async () => {
      expect((await pick('printer'))[0]).toBe(ids.printerTitle);
      expect((await pick('print'))[0]).toBe(ids.printerTitle);
      expect((await pick('reset pass'))[0]).toBe(ids.password);
    });

    it('keeps a half-typed title whose text has the typed word once', async () => {
      await publish(
        'paylocity',
        'Paylocity sign-in',
        'Your pay is shown there.',
      );
      expect(await pick('pay')).toContain(ids.paylocity);
    });

    it('ignores a single word found once in the text or inside another word', async () => {
      expect(await pick('screens')).toEqual([]);
      expect(await pick('ray')).toEqual([]);
    });

    it('corrects typos and accepts any characters', async () => {
      expect((await pick('passwrd'))[0]).toBe(ids.password);
      expect(await pick("%' (*)\\")).toEqual([]);
    });

    it('handles a search made only of ignored words', async () => {
      for (const words of ['over', 'the', 'what is the', 'please help'])
        await pick(words);
      expect(await pick('yours')).toEqual([]);
    });

    it('requires sign-in and a search text', async () => {
      await server().get('/help/articles/search?q=vpn').expect(401);
      await server()
        .get('/help/articles/search')
        .set('Authorization', auth('agent'))
        .expect(400);
    });
  });

  it('drops archived articles and re-embeds a newly published version', async () => {
    await mode('HYBRID');
    await post(`/help/articles/${ids.password}/archive`, 'manager').expect(200);
    expect((await suggest(`password locked out again`)).articles).toEqual([]);
    await post(`/help/articles/${ids.password}/restore`, 'manager').expect(200);
    await post(`/help/articles/${ids.vpn}/submit`, 'agent');
    const vpn = await db.helpArticle.findUniqueOrThrow({
      where: { id: ids.vpn },
    });
    expect(vpn.publishedVersionId).not.toBeNull();
    fake.embedDocuments.mockClear();
    await db.helpArticleEmbedding.update({
      where: { articleId: ids.vpn },
      data: { versionId: -1 },
    });
    await worker().runOnce();
    expect(fake.embedDocuments).toHaveBeenCalledTimes(1);
  });

  it('deletes cached search text unused for 30 days', async () => {
    await db.$executeRaw`
      UPDATE "HelpQueryEmbedding" SET "lastUsedAt" = now() - interval '31 days'
      WHERE "model" = ${fake.model}`;
    await worker().runOnce();
    const [{ left }] = await db.$queryRaw<{ left: number }[]>`
      SELECT count(*)::int AS "left" FROM "HelpQueryEmbedding" WHERE "model" = ${fake.model}`;
    expect(left).toBe(0);
  });

  it('validates input and requires sign-in', async () => {
    await post('/help/suggestions', 'employee', { text: 5 }).expect(400);
    await post('/help/suggestions', 'employee', {
      text: 'x'.repeat(4001),
    }).expect(400);
    await server()
      .post('/help/suggestions')
      .send({ text: 'hello' })
      .expect(401);
  });
});
