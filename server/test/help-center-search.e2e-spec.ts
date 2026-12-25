import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { HelpArticleStatus, User, UserRole } from '../generated/prisma/client';
import { AppModule } from '../src/app.module';
import { jwtConstants } from '../src/auth/auth.constants';
import { writeHelpSearchCursor } from '../src/help/help-search-cursor';
import { PrismaService } from '../src/prisma/prisma.service';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';

type Page = {
  items: { id: number; title: string; status?: string }[];
  hasMore: boolean;
  nextCursor: string | null;
  capped?: boolean;
};
type Text = [title: string, body: string];

describe('Help center search (PostgreSQL and HTTP)', () => {
  let app: INestApplication<import('node:http').Server>, db: PrismaService;
  const users: Record<string, User> = {};
  const sessions: Record<string, string> = {};
  const jwt = new JwtService({ secret: jwtConstants.secret });

  const call = (who: string, query: Record<string, string | number>) =>
    request(app.getHttpServer())
      .get('/help/articles')
      .query(query)
      .set(
        'Authorization',
        `Bearer ${jwt.sign({
          sub: users[who].id,
          sid: sessions[who],
          sessionVersion: users[who].sessionVersion,
        })}`,
      );
  const list = async (who: string, query: Record<string, string | number>) =>
    (await call(who, query).expect(200)).body as Page;
  const ids = async (
    who: string,
    search: string,
    more: Record<string, string | number> = {},
  ) => (await list(who, { search, ...more })).items.map(({ id }) => id);

  const version = async (articleId: number, number: number, text: Text) =>
    (
      await db.helpArticleVersion.create({
        data: {
          articleId,
          versionNumber: number,
          title: text[0],
          body: text[1],
          createdById: users.agent.id,
        },
      })
    ).id;
  const add = async (
    text: Text,
    status: HelpArticleStatus = 'PUBLISHED',
    categoryId?: number,
  ) => {
    const { id } = await db.helpArticle.create({
      data: { authorId: users.agent.id, categoryId },
    });
    const current = await version(id, 1, text);
    const live = status === 'PUBLISHED' || status === 'ARCHIVED';
    await db.helpArticle.update({
      where: { id },
      data: {
        status,
        currentVersionId: current,
        ...(live
          ? { publishedVersionId: current, publishedAt: new Date() }
          : {}),
      },
    });
    return id;
  };
  const edit = async (id: number, text: Text, publish = false) => {
    const current = await version(id, 2, text);
    await db.helpArticle.update({
      where: { id },
      data: {
        currentVersionId: current,
        ...(publish ? { publishedVersionId: current } : { status: 'DRAFT' }),
      },
    });
  };
  const clear = async () => {
    await db.helpArticle.updateMany({
      data: { currentVersionId: null, publishedVersionId: null },
    });
    await db.helpArticle.deleteMany();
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
    await clear();
    for (const [name, role] of Object.entries({
      employee: 'EMPLOYEE',
      agent: 'AGENT',
      manager: 'MANAGER',
      admin: 'ADMIN',
    })) {
      sessions[name] = randomUUID();
      users[name] = await db.user.create({
        data: {
          sessions: { create: { id: sessions[name] } },
          displayName: name,
          email: `${name}-${randomUUID()}@test.invalid`,
          password: 'unused',
          activatedAt: new Date(),
          role: role as UserRole,
          status: 'ACTIVE',
        },
      });
    }
  });
  afterEach(clear);
  afterAll(async () => {
    if (db)
      await db.user.deleteMany({
        where: { id: { in: Object.values(users).map(({ id }) => id) } },
      });
    await app?.close();
  });

  it('finds words in any order and place, for readers and staff', async () => {
    const offline = await add([
      'The office printer shows as offline',
      'Switch it off and on again.',
    ]);
    await add(['Book annual leave', 'Ask your manager first.']);
    for (const who of ['employee', 'admin', 'agent', 'manager'])
      expect(await ids(who, 'printer offline')).toEqual([offline]);
    expect(await ids('employee', 'offline printr')).toEqual([offline]);
    expect(await ids('employee', 'printer offl')).toEqual([offline]);
  });

  it('finds a word with or without its hyphen', async () => {
    const hyphen = await add(['Join the Wi-Fi', 'Pick the office network.']);
    const plain = await add(['WiFi is slow', 'Move closer to the desk.']);
    await add(['Book annual leave', 'Ask your manager first.']);
    for (const search of ['wifi', 'wi-fi', 'Wi-Fi'])
      expect((await ids('employee', search)).sort()).toEqual(
        [hyphen, plain].sort(),
      );
  });

  it('puts the best match first and keeps text typed exactly at the end', async () => {
    const title = await add(['Clear a scanner jam', 'Open the lid.']);
    const often = await add([
      'Office machines',
      'A scanner needs care. Clean the scanner glass. Restart the scanner.',
    ]);
    const inside = await add([
      'Warehouse stock',
      'Each microscanner has a label.',
    ]);
    expect(await ids('employee', 'scanner')).toEqual([title, often, inside]);
  });

  it('keeps an article that mentions a single word once', async () => {
    const once = await add([
      'Office machines',
      `Ask for a stapler. ${'Other things to read here. '.repeat(40)}`,
    ]);
    expect(await ids('employee', 'stapler')).toEqual([once]);
    expect(await ids('employee', 'STAPL')).toEqual([once]);
  });

  it('treats pattern characters as plain text', async () => {
    const percent = await add(['Battery care', 'Charge it to 80% at night.']);
    await add(['Battery size', 'Charge it to 80 units.']);
    expect(await ids('employee', '%')).toEqual([percent]);
    expect(await ids('employee', '_')).toEqual([]);
    expect(await ids('employee', '\\')).toEqual([]);
    expect(await ids('employee', '(')).toEqual([]);
  });

  it('searches each staff tab in its own articles and text', async () => {
    const live = await add(['Projector offline', 'Check the cable.']);
    const draft = await add(['Projector goes offline', 'Draft.'], 'DRAFT');
    const review = await add(['Offline projector', 'Review.'], 'IN_REVIEW');
    const archived = await add(['Old offline projector', 'Old.'], 'ARCHIVED');
    for (const [status, id] of Object.entries({
      PUBLISHED: live,
      DRAFT: draft,
      IN_REVIEW: review,
      ARCHIVED: archived,
    }))
      for (const who of ['agent', 'manager'])
        for (const search of ['projector offline', 'offline projectr'])
          expect(await ids(who, search, { status })).toEqual([id]);
    expect((await ids('agent', 'projector offline')).sort()).toEqual(
      [live, draft, review, archived].sort(),
    );
    await call('employee', { search: 'projector', status: 'DRAFT' }).expect(
      403,
    );
  });

  it('never shows readers unpublished text, also through a typo', async () => {
    const live = await add(['Travel rules', 'Book early.']);
    await edit(live, ['Travel rules zanzibar', 'Secret kilimanjaro plan.']);
    await add(['Drafted marrakesh trip', 'Not ready.'], 'DRAFT');
    await add(['Review of reykjavik trip', 'Not ready.'], 'IN_REVIEW');
    await add(['Closed ljubljana office', 'Gone.'], 'ARCHIVED');
    for (const search of [
      'zanzibar',
      'zanzibr',
      'kilimanjaro',
      'kilimanjro',
      'marrakesh',
      'marakesh',
      'reykjavik',
      'reykjavk',
      'ljubljana',
      'ljublana',
    ]) {
      expect(await ids('employee', search)).toEqual([]);
      expect(await ids('admin', search)).toEqual([]);
      expect(await ids('agent', search, { status: 'PUBLISHED' })).toEqual([]);
    }
    expect((await list('employee', { search: 'travel' })).items).toEqual([
      expect.objectContaining({ id: live, title: 'Travel rules' }),
    ]);
    expect(await ids('agent', 'zanzibr', { status: 'DRAFT' })).toEqual([live]);
  });

  it('ranks inside the chosen category', async () => {
    const category = await db.ticketCategory.create({
      data: { name: `Search ${randomUUID()}` },
    });
    try {
      const other = await add([
        'Monitor flicker monitor flicker',
        'Monitor flicker. Monitor flicker.',
      ]);
      const mine = await add(
        ['Desk setup', 'A monitor may flicker at first.'],
        'PUBLISHED',
        category.id,
      );
      expect(
        await ids('employee', 'monitor flicker', { categoryId: category.id }),
      ).toEqual([mine]);
      expect((await ids('employee', 'monitor flicker'))[0]).toBe(other);
    } finally {
      await clear();
      await db.ticketCategory.delete({ where: { id: category.id } });
    }
  });

  it('keeps the newest first without a search', async () => {
    const all: number[] = [];
    for (const name of ['one', 'two', 'three'])
      all.unshift(await add([`Guide ${name}`, 'Text.']));
    const first = await list('employee', { limit: 2, search: ' ' });
    expect(first.items.map(({ id }) => id)).toEqual(all.slice(0, 2));
    expect(first.capped).toBeUndefined();
    const second = await list('employee', {
      limit: 2,
      cursor: first.nextCursor!,
    });
    expect(second.items.map(({ id }) => id)).toEqual(all.slice(2));
    expect(second).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it('neither skips nor repeats while articles change between pages', async () => {
    const text: Text = ['Office machines', 'The toner may leak.'];
    const start: number[] = [];
    for (let index = 0; index < 7; index += 1) start.push(await add(text));
    const query = { search: 'toner', limit: 2 };
    const seen: number[] = [];
    let page = await list('employee', query);
    seen.push(...page.items.map(({ id }) => id));
    const waiting = start.filter((id) => !seen.includes(id));

    const published = await add(['Toner toner', 'Toner.']);
    await edit(seen[0], ['Toner first', 'Toner toner toner.'], true);
    await edit(waiting[4], ['Toner now in the title', 'Toner.'], true);
    await db.helpArticle.update({
      where: { id: waiting[0] },
      data: { status: 'ARCHIVED' },
    });
    page = await list('employee', { ...query, cursor: page.nextCursor! });
    const next = page.items.map(({ id }) => id);
    expect(next.sort()).toEqual([published, waiting[4]].sort());
    seen.push(...next);
    while (page.hasMore) {
      page = await list('employee', { ...query, cursor: page.nextCursor! });
      seen.push(...page.items.map(({ id }) => id));
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect([...seen].sort()).toEqual(
      [...start.filter((id) => id !== waiting[0]), published].sort(),
    );
    expect(page).toMatchObject({ nextCursor: null, capped: false });
  });

  it('refuses a next page code made for something else', async () => {
    for (let index = 0; index < 3; index += 1)
      await add(['Kettle care', 'Descale the kettle.']);
    const { nextCursor } = await list('agent', {
      search: 'kettle',
      status: 'PUBLISHED',
      limit: 1,
    });
    const cursor = nextCursor!;
    const good = { search: 'kettle', status: 'PUBLISHED', cursor };
    await call('agent', good).expect(200);
    await call('agent', { ...good, search: 'kettles' }).expect(400);
    await call('agent', { ...good, status: 'DRAFT' }).expect(400);
    await call('agent', { search: 'kettle', cursor }).expect(400);
    await call('agent', { ...good, categoryId: 1 }).expect(400);
    await call('agent', { status: 'PUBLISHED', cursor }).expect(400);
    const plain = await list('agent', { status: 'PUBLISHED', limit: 1 });
    await call('agent', { ...good, cursor: plain.nextCursor! }).expect(400);
    const scope = { search: 'kettle', tab: 'PUBLISHED' };
    for (const bad of [
      writeHelpSearchCursor(
        scope,
        Array.from({ length: 200 }, (_, index) => index + 1),
      ),
      writeHelpSearchCursor(scope, [0]),
      writeHelpSearchCursor(scope, [2147483648]),
      writeHelpSearchCursor(scope, []),
      'nonsense',
      'A'.repeat(1201),
    ])
      await call('agent', { ...good, cursor: bad }).expect(400);
  });

  it('accepts the longest possible next page code', async () => {
    const live = await add(['Kettle care', 'Descale the kettle.']);
    const search = 'kettle '.repeat(17).trim();
    let id = 1_000_000;
    const seen = Array.from(
      { length: 199 },
      (_, index) => (id += index < 6 ? 2 ** 28 : 2 ** 21),
    );
    const cursor = writeHelpSearchCursor({ search, tab: 'PUBLISHED' }, seen);
    expect(cursor.length).toBeGreaterThan(1000);
    const page = await list('agent', {
      search,
      status: 'PUBLISHED',
      limit: 100,
      cursor,
    });
    expect(page.items.map((item) => item.id)).toEqual([live]);
  });

  it('stops at 200 results and says so', async () => {
    const created = await db.helpArticle.createManyAndReturn({
      data: Array.from({ length: 201 }, () => ({
        authorId: users.agent.id,
      })),
      select: { id: true },
    });
    await db.helpArticleVersion.createMany({
      data: created.map(({ id }) => ({
        articleId: id,
        versionNumber: 1,
        title: 'Lanyard rules',
        body: 'Wear it.',
        createdById: users.agent.id,
      })),
    });
    await db.$executeRaw`
      UPDATE "HelpArticle" article
      SET "status" = 'PUBLISHED', "publishedAt" = now(),
          "currentVersionId" = version."id", "publishedVersionId" = version."id"
      FROM "HelpArticleVersion" version
      WHERE version."articleId" = article."id"
    `;
    const seen: number[] = [];
    let cursor: string | null = null;
    let pages = 0;
    let page: Page;
    do {
      page = await list('employee', {
        search: 'lanyard',
        limit: 60,
        ...(cursor ? { cursor } : {}),
      });
      pages += 1;
      seen.push(...page.items.map(({ id }) => id));
      cursor = page.nextCursor;
      expect(page.capped).toBe(pages === 4);
    } while (cursor);
    expect(seen).toHaveLength(200);
    expect(new Set(seen).size).toBe(200);
    expect(page.hasMore).toBe(false);

    const [first] = created;
    await db.helpArticle.update({
      where: { id: first.id },
      data: { status: 'ARCHIVED' },
    });
    const most = await list('employee', { search: 'lanyard', limit: 100 });
    const rest = await list('employee', {
      search: 'lanyard',
      limit: 100,
      cursor: most.nextCursor!,
    });
    expect(rest).toMatchObject({ hasMore: false, capped: false });
    expect(rest.items).toHaveLength(100);
  });
});
