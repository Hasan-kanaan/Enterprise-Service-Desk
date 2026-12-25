import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { AiAnalyticsResponse, AiVotes } from '../src/analytics/analytics.dto';
import { AppModule } from '../src/app.module';
import {
  AssistantModel,
  ChatRequest,
  ModelTurn,
} from '../src/ai/assistant/assistant-model';
import { AssistantFeedbackService } from '../src/ai/assistant/assistant-feedback.service';
import { AiRateLimiter } from '../src/ai/ai-rate-limiter';
import { jwtConstants } from '../src/auth/auth.constants';
import { MailProvider } from '../src/auth/mail.provider';
import { localLimits } from '../src/limits/local-limits';
import { PrismaService } from '../src/prisma/prisma.service';
import { anonymizeTicket, formerUserId } from '../src/privacy/anonymize';
import { eraseUser } from '../src/privacy/erasure';
import { DataExportService } from '../src/privacy/exports/data-export.service';
import { RetentionService } from '../src/privacy/retention.service';
import { SystemSettingsService } from '../src/settings/system-settings.service';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';
import request from './http-test';
import { configureTestSecurity } from './security-test-app';

type Rating = { helpful: boolean; reason: string | null };
type Message = {
  id: string;
  role: string;
  content: string;
  canRate: boolean;
  feedback: Rating | null;
};
type Chat = { id: string; messages: Message[] };
type Missing = {
  id: number;
  question: string;
  people: number;
  lastAskedAt: string;
  answeredBy: { id: number; title: string } | null;
};

type Unsourced = {
  ticketId: number;
  title: string;
  category: string;
  at: string;
  noSource: boolean;
};

const DAY = 86_400_000;
const call = (name: string, args: object): ModelTurn => ({
  parts: [{ functionCall: { name, args } }],
  text: '',
  calls: [{ name, args }],
});
const reply = (text: string): ModelTurn => ({
  parts: [{ text }],
  text,
  calls: [],
});

function zipEntry(zip: Buffer, name: string) {
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
    const method = zip.readUInt16LE(at + 8);
    const size = zip.readUInt32LE(at + 18);
    const nameLength = zip.readUInt16LE(at + 26);
    const start = at + 30 + nameLength + zip.readUInt16LE(at + 28);
    const data = zip.subarray(start, start + size);
    if (zip.toString('utf8', at + 30, at + 30 + nameLength) === name)
      return (method ? inflateRawSync(data) : data).toString('utf8');
    at = start + size;
  }
  throw new Error(`${name} is not in the zip`);
}

describe('Votes on AI answers and unanswered questions (PostgreSQL and HTTP)', () => {
  let app: NestExpressApplication, db: PrismaService;
  let limiter: AiRateLimiter;
  let script: ModelTurn[] = [];
  let requests: ChatRequest[] = [];
  let aiAgent = false;
  let word: string;
  let categoryId: number;
  let teamId: number;
  const users: Record<string, number> = {};
  const sessions: Record<string, string> = {};
  const articles: number[] = [];
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const model = {
    enabled: false,
    summarize: jest.fn(() => Promise.resolve('')),
    chat: jest.fn((chat: ChatRequest) => {
      requests.push(JSON.parse(JSON.stringify(chat)) as ChatRequest);
      const step = script.shift();
      return step
        ? Promise.resolve(step)
        : Promise.reject(new Error('No scripted model turn'));
    }),
  };

  const token = (who: string) =>
    `Bearer ${jwt.sign({ sub: users[who], sid: sessions[who], sessionVersion: 0 })}`;
  const http = () => request(app.getHttpServer());
  const get = (who: string, path: string) =>
    http().get(path).set('Authorization', token(who));
  const post = (who: string, path: string, body: object = {}) =>
    http().post(path).set('Authorization', token(who)).send(body);
  const put = (who: string, path: string, body: object) =>
    http().put(path).set('Authorization', token(who)).send(body);
  const remove = (who: string, path: string) =>
    http().delete(path).set('Authorization', token(who));
  const vote = (who: string, id: string, body: object) =>
    put(who, `/assistant/messages/${id}/feedback`, body);
  const open = async (who: string) =>
    (
      (await post(who, '/assistant/conversations').expect(201)).body as {
        id: string;
      }
    ).id;
  const say = async (
    who: string,
    turns: ModelTurn[],
    chatId?: string,
    text = 'Private words of the person',
  ) => {
    const id = chatId ?? (await open(who));
    script = turns;
    const { body } = await post(
      who,
      `/assistant/conversations/${id}/messages`,
      {
        text,
        clientMessageId: randomUUID(),
      },
    ).expect(200);
    const chat = body as Chat;
    return {
      id,
      chat,
      answer: chat.messages.findLast(({ role }) => role === 'ASSISTANT')!,
    };
  };
  const ask = (who: string, query: string, chatId?: string) =>
    say(
      who,
      [call('search_help_articles', { query }), reply('I found nothing.')],
      chatId,
    );
  const missing = async (who = 'manager') =>
    (
      (await get(who, '/help/missing-articles?pageSize=100').expect(200))
        .body as { items: Missing[] }
    ).items.filter(({ question }) => question.includes(word));
  const publish = async (title: string, body: string) => {
    const article = await db.helpArticle.create({
      data: { authorId: users.agent },
    });
    articles.push(article.id);
    const version = await db.helpArticleVersion.create({
      data: {
        articleId: article.id,
        versionNumber: 1,
        title,
        body,
        createdById: users.agent,
      },
    });
    await db.helpArticle.update({
      where: { id: article.id },
      data: {
        status: 'PUBLISHED',
        currentVersionId: version.id,
        publishedVersionId: version.id,
        publishedAt: new Date(),
        publishedById: users.manager,
      },
    });
    return article.id;
  };
  const source = { number: 1, helpArticleId: 1, documentTitle: 'Guide' };
  const suggest = async (ticketId: number, citations: object[] = []) =>
    (
      await db.ticketKnowledgeSuggestion.create({
        data: {
          ticketId,
          requestedById: users.agent,
          basis: citations.length ? 'KNOWLEDGE' : 'GENERAL',
          summary: 'Private summary',
          points: [{ text: 'Open the tray.', sources: [] }],
          citations,
          model: 'test',
          promptVersion: 'test',
        },
      })
    ).id;
  const unsourced = async (who = 'manager', query = '') =>
    (
      (
        await get(who, `/help/unsourced-tickets?pageSize=100${query}`).expect(
          200,
        )
      ).body as { items: Unsourced[] }
    ).items.filter(({ title }) => title.includes(word));
  const ticketWithSuggestion = async () => {
    const ticket = await db.ticket.create({
      data: {
        title: `Printer ${word}`,
        description: 'It jams.',
        requesterId: users.employee,
        categoryId,
        status: 'NEW',
        assignedTeamId: teamId,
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
    });
    const suggestion = await db.ticketKnowledgeSuggestion.create({
      data: {
        ticketId: ticket.id,
        requestedById: users.agent,
        basis: 'GENERAL',
        summary: 'Clean the rollers.',
        points: [{ text: 'Open the tray.', sources: [] }],
        citations: [],
        model: 'test',
        promptVersion: 'test',
      },
    });
    return {
      ticketId: ticket.id,
      suggestionId: suggestion.id,
      path: `/tickets/${ticket.id}/knowledge-suggestions`,
    };
  };
  const age = async (chatId: string, days: number) => {
    const at = new Date(Date.now() - days * DAY);
    await db.assistantConversation.update({
      where: { id: chatId },
      data: { createdAt: at, lastMessageAt: at },
    });
    await db.assistantMessage.updateMany({
      where: { conversationId: chatId },
      data: { createdAt: at },
    });
  };
  const traces = async (chatId: string) => ({
    votes: await db.assistantMessageFeedback.count({
      where: { message: { conversationId: chatId } },
    }),
    questions: await db.missingArticleQuestion.count({
      where: { message: { conversationId: chatId } },
    }),
  });

  beforeAll(async () => {
    limiter = new AiRateLimiter(localLimits());
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .overrideProvider(AssistantModel)
      .useValue(model)
      .overrideProvider(AiRateLimiter)
      .useValue(limiter)
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app);
    await app.init();
    db = app.get(PrismaService);
    aiAgent =
      (await db.systemSettings.findUnique({ where: { id: 1 } }))?.aiAgent ??
      false;
    await db.systemSettings.upsert({
      where: { id: 1 },
      create: { id: 1, aiAgent: true },
      update: { aiAgent: true },
    });
    await app.get(SystemSettingsService).get();
  });

  beforeEach(async () => {
    jest
      .spyOn(limiter, 'consumeAssistant')
      .mockResolvedValue({ settle: () => Promise.resolve() } as never);
    word = `zeb${randomUUID().replace(/[^a-z]/g, '')}`.slice(0, 12);
    requests = [];
    for (const [name, role] of [
      ['employee', 'EMPLOYEE'],
      ['other', 'EMPLOYEE'],
      ['agent', 'AGENT'],
      ['manager', 'MANAGER'],
      ['admin', 'ADMIN'],
      ['root', 'SUPER_ADMIN'],
    ] as const) {
      sessions[name] = randomUUID();
      users[name] = (
        await db.user.create({
          data: {
            displayName: `${name} ${word}`,
            email: `${name}-${randomUUID()}@example.test`,
            role,
            status: 'ACTIVE',
            activatedAt: new Date(),
            sessions: { create: { id: sessions[name] } },
          },
        })
      ).id;
    }
    categoryId = (await db.ticketCategory.create({ data: { name: word } })).id;
    teamId = (
      await db.team.create({
        data: {
          name: word,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager } },
          members: { create: { userId: users.agent } },
        },
      })
    ).id;
  });

  afterEach(async () => {
    await db.helpArticle.updateMany({
      where: { id: { in: articles } },
      data: { currentVersionId: null, publishedVersionId: null },
    });
    await db.helpArticle.deleteMany({
      where: { id: { in: articles.splice(0) } },
    });
    await removeFixtures(db, {
      users: Object.values(users),
      teams: [teamId],
      categories: [categoryId],
    });
    await db.missingArticle.deleteMany({ where: { questions: { none: {} } } });
  });

  afterAll(async () => {
    await db?.systemSettings.update({ where: { id: 1 }, data: { aiAgent } });
    await app?.close();
  });

  describe('assistant answers', () => {
    it('keeps one vote that can be changed and taken back, and never shows it to the model', async () => {
      const { id, answer } = await say('employee', [reply('Restart it.')]);
      expect(answer).toMatchObject({ canRate: true, feedback: null });
      const rated = async () =>
        (
          (await get('employee', `/assistant/conversations/${id}`)).body as Chat
        ).messages.at(-1)!.feedback;
      const up = await vote('employee', answer.id, { helpful: true });
      expect(up.status).toBe(200);
      expect(up.body).toEqual({ helpful: true, reason: null });
      await vote('employee', answer.id, {
        helpful: false,
        reason: 'WRONG',
      }).expect(200);
      expect(await rated()).toEqual({ helpful: false, reason: 'WRONG' });
      await vote('employee', answer.id, { helpful: false }).expect(200);
      expect(await rated()).toEqual({ helpful: false, reason: null });
      await say('employee', [reply('Sure.')], id);
      expect(JSON.stringify(requests)).not.toMatch(/helpful|feedback|WRONG/);
      const path = `/assistant/messages/${answer.id}/feedback`;
      await remove('employee', path).expect(204);
      await remove('employee', path).expect(204);
      expect(await traces(id)).toEqual({ votes: 0, questions: 0 });
    });

    it('lets only the owner of the chat vote', async () => {
      const { id, answer } = await say('employee', [reply('Restart it.')]);
      for (const who of ['other', 'agent', 'manager', 'admin']) {
        await vote(who, answer.id, { helpful: false }).expect(404);
        await remove(who, `/assistant/messages/${answer.id}/feedback`).expect(
          404,
        );
      }
      await http()
        .put(`/assistant/messages/${answer.id}/feedback`)
        .send({ helpful: true })
        .expect(401);
      expect(await traces(id)).toEqual({ votes: 0, questions: 0 });
      await remove('employee', `/assistant/conversations/${id}`).expect(204);
      await vote('employee', answer.id, { helpful: true }).expect(404);
    });

    it('refuses votes on errors, prepared drafts, own messages and wrong input', async () => {
      const failed = await say('employee', []);
      expect(failed.answer.canRate).toBe(false);
      await vote('employee', failed.answer.id, { helpful: true }).expect(409);
      const drafted = await say('employee', [
        call('create_ticket', {
          title: 'Laptop will not start',
          description: 'My laptop shows a black screen.',
          categoryId,
        }),
      ]);
      expect(drafted.answer.canRate).toBe(false);
      await vote('employee', drafted.answer.id, { helpful: true }).expect(409);
      const next = await say('employee', [reply('Gladly.')], drafted.id);
      expect(next.answer.canRate).toBe(true);
      const mine = next.chat.messages.findLast(({ role }) => role === 'USER')!;
      expect(mine.canRate).toBe(false);
      await vote('employee', mine.id, { helpful: true }).expect(404);
      await vote('employee', 'abc', { helpful: true }).expect(404);
      for (const body of [
        {},
        { helpful: 'yes' },
        { helpful: false, reason: 'BORING' },
        { helpful: true, reason: 'WRONG' },
        { helpful: false, comment: 'free text' },
      ])
        await vote('employee', next.answer.id, body).expect(400);
    });

    it('keeps one vote when two arrive at once', async () => {
      const { id, answer } = await ask(
        'employee',
        `how to repair the ${word} machine at home`,
      );
      const results = await Promise.all(
        [true, false, true, false, false, true].map((helpful) =>
          vote('employee', answer.id, {
            helpful,
            ...(helpful ? {} : { reason: 'NOT_ANSWERED' }),
          }),
        ),
      );
      expect(results.map(({ status }) => status)).toEqual(Array(6).fill(200));
      const row = await db.assistantMessageFeedback.findUniqueOrThrow({
        where: { messageId: answer.id },
      });
      expect(
        await db.missingArticleQuestion.count({
          where: { messageId: answer.id },
        }),
      ).toBe(row.helpful ? 0 : 1);
      expect((await traces(id)).votes).toBe(1);
    });
  });

  describe('suggested solutions', () => {
    it('takes one vote per agent or manager and shows each only their own', async () => {
      const { path, suggestionId } = await ticketWithSuggestion();
      const feedback = `${path}/${suggestionId}/feedback`;
      await Promise.all([
        put('agent', feedback, { helpful: true }).expect(200),
        put('agent', feedback, { helpful: true }).expect(200),
        put('manager', feedback, {
          helpful: false,
          reason: 'OUT_OF_DATE',
        }).expect(200),
      ]);
      const mine = async (who: string) =>
        (
          (await get(who, `${path}/latest`).expect(200)).body as {
            suggestion: { myFeedback: Rating | null; feedback?: unknown };
          }
        ).suggestion;
      expect((await mine('agent')).myFeedback).toEqual({
        helpful: true,
        reason: null,
      });
      expect(await mine('manager')).toMatchObject({
        myFeedback: { helpful: false, reason: 'OUT_OF_DATE' },
      });
      expect(await mine('manager')).not.toHaveProperty('feedback');
      await remove('agent', feedback).expect(204);
      expect((await mine('agent')).myFeedback).toBeNull();
      expect(
        await db.ticketKnowledgeSuggestionFeedback.count({
          where: { suggestionId },
        }),
      ).toBe(1);
    });

    it('refuses employees, admins and a suggestion of another ticket', async () => {
      const first = await ticketWithSuggestion();
      const second = await ticketWithSuggestion();
      for (const who of ['employee', 'admin'])
        await put(who, `${first.path}/${first.suggestionId}/feedback`, {
          helpful: true,
        }).expect(403);
      await put('agent', `${first.path}/${second.suggestionId}/feedback`, {
        helpful: true,
      }).expect(404);
      await put('agent', `${first.path}/${first.suggestionId}/feedback`, {
        helpful: true,
        reason: 'WRONG',
      }).expect(400);
    });
  });

  describe('unanswered questions', () => {
    it('groups the same question, counts people and returns nothing about them', async () => {
      await ask('employee', `How do I connect to the ${word} network?`);
      await ask('employee', `how do i connect to the  ${word} network`);
      await ask('other', `connecting to ${word} network at the office`);
      await ask('other', `replace a broken ${word} keyboard`);
      const { body } = await get('agent', '/help/missing-articles').expect(200);
      const items = (body as { items: Missing[] }).items.filter(
        ({ question }) => question.includes(word),
      );
      expect(items).toEqual([
        {
          id: expect.any(Number) as number,
          question: `How do I connect to the ${word} network?`,
          people: 2,
          lastAskedAt: expect.any(String) as string,
          answeredBy: null,
        },
        {
          id: expect.any(Number) as number,
          question: `replace a broken ${word} keyboard`,
          people: 1,
          lastAskedAt: expect.any(String) as string,
          answeredBy: null,
        },
      ]);
      const text = JSON.stringify(body);
      expect(text).not.toContain('Private words of the person');
      expect(text).not.toMatch(/user|messageId|conversation|email/i);
    });

    it('makes one group when the same question arrives twice at once', async () => {
      await Promise.all(
        ['employee', 'other'].map(async (who) => {
          const id = await open(who);
          await db.assistantMessage.createMany({
            data: [
              {
                conversationId: id,
                role: 'TOOL',
                content: '',
                toolName: 'search_help_articles',
                toolArgs: { query: `where is the ${word} manual stored` },
                toolResult: { kind: 'articles', articles: [] },
              },
              {
                conversationId: id,
                role: 'ASSISTANT',
                content: 'I found nothing.',
                createdAt: new Date(Date.now() + 1000),
              },
            ],
          });
          await app.get(AssistantFeedbackService).recordUnanswered(id);
        }),
      );
      expect((await missing()).map(({ people }) => people)).toEqual([2]);
    });

    it('is for agents, managers and the super admin, and agents cannot dismiss', async () => {
      await ask('employee', `where can i find the ${word} handbook`);
      for (const who of ['employee', 'admin'])
        await get(who, '/help/missing-articles').expect(403);
      const [{ id }] = await missing('agent');
      for (const who of ['employee', 'agent', 'admin'])
        for (const action of ['dismiss', 'restore'])
          await post(who, `/help/missing-articles/${id}/${action}`).expect(403);
      for (const who of ['manager', 'root']) {
        expect(await missing(who)).toHaveLength(1);
        await post(who, `/help/missing-articles/${id}/dismiss`).expect(204);
        expect(await missing(who)).toEqual([]);
        await post(who, `/help/missing-articles/${id}/restore`).expect(204);
        expect(await missing(who)).toHaveLength(1);
      }
      await post('manager', '/help/missing-articles/2147483647/dismiss').expect(
        404,
      );
    });

    it('counts only the chosen period and keeps the question as first asked', async () => {
      const first = await ask('employee', `reset the ${word} door code`);
      await ask('other', `how to reset the ${word} door code`);
      await db.missingArticleQuestion.updateMany({
        where: { message: { conversationId: first.id } },
        data: { askedAt: new Date(Date.now() - 20 * DAY) },
      });
      const old = await ask('employee', `where is the ${word} fax machine`);
      await db.missingArticleQuestion.updateMany({
        where: { message: { conversationId: old.id } },
        data: { askedAt: new Date(Date.now() - 20 * DAY) },
      });
      const listed = async (days: string) => {
        const { body } = await get(
          'root',
          `/help/missing-articles?pageSize=100${days}`,
        ).expect(200);
        const { items, total } = body as { items: Missing[]; total: number };
        return {
          total,
          rows: items
            .filter(({ question }) => question.includes(word))
            .map(({ question, people }) => [question, people]),
        };
      };
      const week = await listed('&days=7');
      expect(week.rows).toEqual([[`reset the ${word} door code`, 1]]);
      const month = await listed('&days=30');
      expect(month.rows).toEqual([
        [`reset the ${word} door code`, 2],
        [`where is the ${word} fax machine`, 1],
      ]);
      expect((await listed('')).rows).toEqual(month.rows);
      expect(month.total).toBeGreaterThan(week.total);
      await get('root', '/help/missing-articles?days=8').expect(400);
    });

    it('follows the vote: a missing or outdated answer is listed until the vote changes', async () => {
      await publish(`Set up the ${word} scanner`, `Plug in the ${word}.`);
      const { answer } = await ask(
        'employee',
        `set up the ${word} scanner, mail me at eve@example.test`,
      );
      expect(await missing()).toEqual([]);
      await vote('employee', answer.id, {
        helpful: false,
        reason: 'OUT_OF_DATE',
      }).expect(200);
      expect(await missing()).toMatchObject([
        {
          question: `set up the ${word} scanner, mail me at [email]`,
          people: 1,
          answeredBy: null,
        },
      ]);
      for (const body of [
        { helpful: false, reason: 'WRONG' },
        { helpful: false },
        { helpful: true },
      ]) {
        await vote('employee', answer.id, {
          helpful: false,
          reason: 'NOT_ANSWERED',
        }).expect(200);
        expect(await missing()).toHaveLength(1);
        await vote('employee', answer.id, body).expect(200);
        expect(await missing()).toEqual([]);
      }
      const plain = await say('employee', [reply('No idea.')]);
      await vote('employee', plain.answer.id, {
        helpful: false,
        reason: 'NOT_ANSWERED',
      }).expect(200);
      expect((await traces(plain.id)).questions).toBe(0);
    });

    it('records nothing when a later search in the turn finds an article, or the text was too short to search', async () => {
      await publish(`Fix the ${word} projector`, `Restart the ${word}.`);
      await say('employee', [
        call('search_help_articles', {
          query: 'purple elephants dancing quietly tonight',
        }),
        call('search_help_articles', {
          query: `how to fix the ${word} projector`,
        }),
        reply('Found it.'),
      ]);
      await ask('employee', word);
      expect(await missing()).toEqual([]);
      expect(
        await db.missingArticleQuestion.count({
          where: { message: { conversation: { userId: users.employee } } },
        }),
      ).toBe(0);
    });

    it('records nothing after an agent used the work tools in the chat', async () => {
      const { id } = await say('agent', [
        call('my_work', {}),
        reply('You have no tickets.'),
      ]);
      const { answer } = await ask(
        'agent',
        `why does the ${word} server restart`,
        id,
      );
      await vote('agent', answer.id, {
        helpful: false,
        reason: 'NOT_ANSWERED',
      }).expect(200);
      expect(await traces(id)).toEqual({ votes: 1, questions: 0 });
      await ask('agent', `why does the ${word} server restart`);
      expect(await missing()).toHaveLength(1);
    });

    it('names a newer published article that answers it, until someone asks again in vain', async () => {
      await ask('employee', `how to renew a ${word} parking badge`);
      await publish('Order lunch', 'Use the kitchen form.');
      expect((await missing())[0].answeredBy).toBeNull();
      const id = await publish(
        `Renew your ${word} parking badge`,
        'Go to the front desk.',
      );
      expect((await missing())[0].answeredBy).toEqual({
        id,
        title: `Renew your ${word} parking badge`,
      });
      await db.missingArticleQuestion.updateMany({
        where: { phrase: { contains: word } },
        data: { askedAt: new Date(Date.now() + 1000) },
      });
      expect((await missing())[0].answeredBy).toBeNull();
    });
  });

  describe('tickets where the suggested solution had no source', () => {
    it('lists the ticket and its category, nothing about people, until a sourced suggestion', async () => {
      const { ticketId } = await ticketWithSuggestion();
      const { body } = await get('agent', '/help/unsourced-tickets').expect(
        200,
      );
      expect(await unsourced('agent')).toEqual([
        {
          ticketId,
          title: `Printer ${word}`,
          category: word,
          at: expect.any(String) as string,
          noSource: true,
        },
      ]);
      expect(JSON.stringify(body)).not.toMatch(
        /user|agent |employee |requester|requestedBy|Private summary|Clean the/i,
      );
      await suggest(ticketId, [source]);
      expect(await unsourced()).toEqual([]);
      await suggest(ticketId);
      expect(await unsourced()).toHaveLength(1);
    });

    it('lists a sourced suggestion that did not answer or was out of date, while the vote stands', async () => {
      const { ticketId, path } = await ticketWithSuggestion();
      const id = await suggest(ticketId, [source]);
      const rate = (body: object) =>
        put('agent', `${path}/${id}/feedback`, body).expect(200);
      for (const reason of ['NOT_ANSWERED', 'OUT_OF_DATE']) {
        await rate({ helpful: false, reason });
        expect(await unsourced()).toMatchObject([
          { ticketId, noSource: false },
        ]);
        for (const other of [
          { helpful: true },
          { helpful: false },
          { helpful: false, reason: 'WRONG' },
        ]) {
          await rate(other);
          expect(await unsourced()).toEqual([]);
        }
      }
      await rate({ helpful: false, reason: 'NOT_ANSWERED' });
      await suggest(ticketId, [source]);
      expect(await unsourced()).toEqual([]);
    });

    it('is for agents, managers and the super admin, and agents cannot dismiss', async () => {
      const { ticketId } = await ticketWithSuggestion();
      const path = '/help/unsourced-tickets';
      await http().get(path).expect(401);
      for (const who of ['employee', 'admin']) await get(who, path).expect(403);
      for (const who of ['employee', 'agent', 'admin'])
        for (const action of ['dismiss', 'restore'])
          await post(who, `${path}/${ticketId}/${action}`).expect(403);
      expect(await unsourced('agent')).toHaveLength(1);
      for (const who of ['manager', 'root']) {
        await post(who, `${path}/${ticketId}/dismiss`).expect(204);
        expect(await unsourced(who)).toEqual([]);
        await post(who, `${path}/${ticketId}/restore`).expect(204);
        expect(await unsourced(who)).toHaveLength(1);
      }
      await post('root', `${path}/${ticketId}/dismiss`).expect(204);
      await suggest(ticketId);
      expect(await unsourced()).toEqual([]);
      await post('manager', `${path}/2147483647/dismiss`).expect(404);
      await get('root', `${path}?days=8`).expect(400);
    });

    it('hides tickets waiting for approval, anonymized tickets and suggestions from admin documents', async () => {
      const { ticketId, path } = await ticketWithSuggestion();
      const set = (data: object) =>
        db.ticket.update({ where: { id: ticketId }, data });
      await set({ status: 'PENDING_APPROVAL' });
      for (const who of ['agent', 'manager', 'root'])
        expect(await unsourced(who)).toEqual([]);
      await post(
        'manager',
        `/help/unsourced-tickets/${ticketId}/dismiss`,
      ).expect(404);
      await set({ status: 'NEW', anonymizedAt: new Date() });
      expect(await unsourced()).toEqual([]);
      await set({ anonymizedAt: null });
      expect(await unsourced()).toHaveLength(1);
      const document = await db.companyKnowledgeDocument.create({
        data: { title: word, audience: 'SUPPORT' },
      });
      const id = await suggest(ticketId, [
        { number: 1, documentId: document.id, documentTitle: word },
      ]);
      await put('agent', `${path}/${id}/feedback`, {
        helpful: false,
        reason: 'OUT_OF_DATE',
      }).expect(200);
      expect(await unsourced('root')).toHaveLength(1);
      await db.companyKnowledgeDocument.update({
        where: { id: document.id },
        data: { audience: 'ADMINS' },
      });
      for (const who of ['agent', 'manager', 'root'])
        expect(await unsourced(who)).toEqual([]);
      await db.companyKnowledgeDocument.delete({ where: { id: document.id } });
    });

    it('lists merged tickets once, as the main ticket', async () => {
      const main = await ticketWithSuggestion();
      const other = await ticketWithSuggestion();
      expect(await unsourced()).toHaveLength(2);
      await db.ticket.update({
        where: { id: other.ticketId },
        data: { mergedIntoId: main.ticketId, mergedAt: new Date() },
      });
      expect((await unsourced()).map(({ ticketId }) => ticketId)).toEqual([
        main.ticketId,
      ]);
      await suggest(main.ticketId, [source]);
      expect(await unsourced()).toEqual([]);
      await db.ticketKnowledgeSuggestion.deleteMany({
        where: { ticketId: main.ticketId },
      });
      expect((await unsourced()).map(({ ticketId }) => ticketId)).toEqual([
        main.ticketId,
      ]);
      await post(
        'manager',
        `/help/unsourced-tickets/${main.ticketId}/dismiss`,
      ).expect(204);
      expect(await unsourced()).toEqual([]);
      await db.ticket.update({
        where: { id: other.ticketId },
        data: { mergedIntoId: null, mergedAt: null },
      });
    });

    it('counts only the chosen period', async () => {
      const { suggestionId } = await ticketWithSuggestion();
      await db.ticketKnowledgeSuggestion.update({
        where: { id: suggestionId },
        data: { createdAt: new Date(Date.now() - 20 * DAY) },
      });
      expect(await unsourced('root', '&days=7')).toEqual([]);
      expect(await unsourced('root', '&days=30')).toHaveLength(1);
      expect(await unsourced('root')).toHaveLength(1);
    });
  });

  describe('AI numbers', () => {
    const numbers = async (who = 'manager', days = 7) =>
      (await get(who, `/analytics/ai?days=${days}`).expect(200))
        .body as AiAnalyticsResponse;
    const reasons = ({ reasons: rows }: AiVotes) =>
      Object.fromEntries(
        rows.map(({ reason, count }) => [reason, count]),
      ) as Record<string, number>;

    it('is for managers and the super admin, and tickets stay with managers', async () => {
      for (const who of ['employee', 'agent', 'admin'])
        await get(who, '/analytics/ai').expect(403);
      await http().get('/analytics/ai').expect(401);
      for (const who of ['manager', 'root'])
        await get(who, '/analytics/ai').expect(200);
      for (const who of ['employee', 'agent', 'admin', 'root'])
        await get(who, '/analytics').expect(403);
      await get('root', '/analytics/ai?days=8').expect(400);
      await get('root', '/analytics/ai?userId=1').expect(400);
    });

    it('holds only totals: no person, question or ticket number', async () => {
      const { answer } = await ask('employee', `where is the ${word} manual`);
      await vote('employee', answer.id, { helpful: false }).expect(200);
      const response = await get('root', '/analytics/ai').expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      const votes = {
        helpful: expect.any(Number) as number,
        notHelpful: expect.any(Number) as number,
        reasons: ['WRONG', 'NOT_ANSWERED', 'OUT_OF_DATE', 'OTHER', null].map(
          (reason) => ({ reason, count: expect.any(Number) as number }),
        ),
      };
      expect(response.body).toEqual({
        assistant: {
          ...votes,
          answers: expect.any(Number) as number,
          searched: expect.any(Number) as number,
          unmatched: expect.any(Number) as number,
        },
        suggestions: {
          ...votes,
          given: expect.any(Number) as number,
          unsourced: expect.any(Number) as number,
        },
        chatsKeptDays: expect.any(Number) as number,
        range: {
          days: 30,
          from: expect.any(String) as string,
          to: expect.any(String) as string,
          timezone: expect.any(String) as string,
        },
      });
      expect(JSON.stringify(response.body)).not.toContain(word);
    });

    it('counts votes and reasons of answers and suggested solutions', async () => {
      const before = await numbers();
      const first = await say('employee', [reply('Restart it.')]);
      await vote('employee', first.answer.id, { helpful: true }).expect(200);
      const second = await say('other', [reply('Restart it.')]);
      await vote('other', second.answer.id, {
        helpful: false,
        reason: 'WRONG',
      }).expect(200);
      const { ticketId, path, suggestionId } = await ticketWithSuggestion();
      await put('agent', `${path}/${suggestionId}/feedback`, {
        helpful: false,
        reason: 'OUT_OF_DATE',
      }).expect(200);
      await put('manager', `${path}/${suggestionId}/feedback`, {
        helpful: false,
      }).expect(200);
      const after = await numbers('root');
      expect(after.assistant.helpful).toBe(before.assistant.helpful + 1);
      expect(after.assistant.notHelpful).toBe(before.assistant.notHelpful + 1);
      expect(after.suggestions.helpful).toBe(before.suggestions.helpful);
      expect(after.suggestions.notHelpful).toBe(
        before.suggestions.notHelpful + 2,
      );
      expect(reasons(after.assistant)).toEqual({
        ...reasons(before.assistant),
        WRONG: reasons(before.assistant).WRONG + 1,
      });
      expect(after.suggestions.given).toBe(before.suggestions.given + 1);
      expect(after.suggestions.unsourced).toBe(
        before.suggestions.unsourced + 1,
      );
      await suggest(ticketId, [source]);
      const later = (await numbers('root')).suggestions;
      expect(later.given).toBe(before.suggestions.given + 2);
      expect(later.unsourced).toBe(before.suggestions.unsourced + 1);
      expect(reasons(after.suggestions)).toEqual({
        ...reasons(before.suggestions),
        OUT_OF_DATE: reasons(before.suggestions).OUT_OF_DATE + 1,
        null: reasons(before.suggestions).null + 1,
      });
    });

    it('counts answers, and those whose searches found nothing, in the period', async () => {
      const before = (await numbers()).assistant;
      const grown = async (days = 7) => {
        const { answers, searched, unmatched } = (await numbers('root', days))
          .assistant;
        return [
          answers - before.answers,
          searched - before.searched,
          unmatched - before.unmatched,
        ];
      };
      await publish(`Fix the ${word} projector`, `Restart the ${word}.`);
      const { id } = await say('employee', [reply('Hello.')]);
      expect(await grown()).toEqual([1, 0, 0]);
      await ask('employee', 'purple elephants dancing quietly tonight', id);
      expect(await grown()).toEqual([2, 1, 1]);
      await say(
        'employee',
        [
          call('search_help_articles', {
            query: 'purple elephants dancing quietly tonight',
          }),
          call('search_help_articles', {
            query: `how to fix the ${word} projector`,
          }),
          reply('Found it.'),
        ],
        id,
      );
      expect(await grown()).toEqual([3, 2, 1]);
      await say('employee', []);
      await say('employee', [
        call('create_ticket', {
          title: 'Laptop will not start',
          description: 'My laptop shows a black screen.',
          categoryId,
        }),
      ]);
      expect(await grown()).toEqual([3, 2, 1]);
      const old = await ask(
        'other',
        'purple elephants dancing quietly tonight',
      );
      expect(await grown()).toEqual([4, 3, 2]);
      await db.assistantMessage.updateMany({
        where: { conversationId: old.id },
        data: { createdAt: new Date(Date.now() - 20 * DAY) },
      });
      expect(await grown()).toEqual([3, 2, 1]);
      await remove('employee', `/assistant/conversations/${id}`).expect(204);
      expect(await grown()).toEqual([0, 0, 0]);
    });
  });

  describe('privacy', () => {
    const rated = async (who: string, query: string) => {
      const { id, answer } = await ask(who, query);
      await vote(who, answer.id, {
        helpful: false,
        reason: 'NOT_ANSWERED',
      }).expect(200);
      expect(await traces(id)).toEqual({ votes: 1, questions: 2 });
      return id;
    };

    it('hides the questions of a deleted chat at once', async () => {
      const id = await rated(
        'employee',
        `how to order a ${word} standing desk`,
      );
      expect(await missing()).toHaveLength(1);
      await remove('employee', `/assistant/conversations/${id}`).expect(204);
      expect(await missing()).toEqual([]);
    });

    it('erases the votes and questions of a person and keeps those of others', async () => {
      const mine = await rated('agent', `how to order a ${word} monitor arm`);
      const theirs = await rated('other', `how to order a ${word} monitor arm`);
      const { path, suggestionId } = await ticketWithSuggestion();
      for (const who of ['agent', 'manager'])
        await put(who, `${path}/${suggestionId}/feedback`, {
          helpful: true,
        }).expect(200);
      await db.$transaction(async (tx) =>
        eraseUser(tx, users.agent, await formerUserId(tx), new Date()),
      );
      expect(await traces(mine)).toEqual({ votes: 0, questions: 0 });
      expect(await traces(theirs)).toEqual({ votes: 1, questions: 2 });
      expect(
        await db.ticketKnowledgeSuggestionFeedback.findMany({
          where: { suggestionId },
          select: { userId: true },
        }),
      ).toEqual([{ userId: users.manager }]);
      expect(await missing()).toMatchObject([{ people: 1 }]);
    });

    it('deletes votes and questions with the assistant period, except under a legal hold', async () => {
      const gone = await rated('employee', `how to order a ${word} footrest`);
      const held = await rated('other', `why is the ${word} elevator slow`);
      const { path, suggestionId } = await ticketWithSuggestion();
      for (const who of ['agent', 'manager'])
        await put(who, `${path}/${suggestionId}/feedback`, {
          helpful: true,
        }).expect(200);
      await age(gone, 400);
      await age(held, 400);
      await db.ticketKnowledgeSuggestionFeedback.updateMany({
        where: { suggestionId },
        data: { updatedAt: new Date(Date.now() - 400 * DAY) },
      });
      const groups = (await missing()).map(({ id }) => id);
      expect(groups).toHaveLength(2);
      await db.legalHold.createMany({
        data: [users.other, users.manager].map((userId) => ({
          userId,
          reason: 'Dispute',
          placedById: users.admin,
        })),
      });
      await app.get(RetentionService).run();
      expect(await traces(gone)).toEqual({ votes: 0, questions: 0 });
      expect(await traces(held)).toEqual({ votes: 1, questions: 2 });
      expect(
        await db.ticketKnowledgeSuggestionFeedback.findMany({
          where: { suggestionId },
          select: { userId: true },
        }),
      ).toEqual([{ userId: users.manager }]);
      expect(
        await db.missingArticle.count({ where: { id: { in: groups } } }),
      ).toBe(1);
    });

    it('forgets the questions of chats about an anonymized ticket', async () => {
      const { ticketId, path, suggestionId } = await ticketWithSuggestion();
      await put('agent', `${path}/${suggestionId}/feedback`, {
        helpful: true,
      }).expect(200);
      const about = await say('employee', [
        call('get_my_ticket', { ticketId }),
        reply('It is new.'),
      ]);
      await ask('employee', `how to clean the ${word} rollers`, about.id);
      const other = await rated('employee', `how to order ${word} toner today`);
      expect((await traces(about.id)).questions).toBe(1);
      await db.$transaction(async (tx) =>
        anonymizeTicket(tx, ticketId, await formerUserId(tx), new Date(), {
          evenIfOpen: true,
        }),
      );
      expect((await traces(about.id)).questions).toBe(0);
      expect((await traces(other)).questions).toBe(2);
      expect(
        await db.ticketKnowledgeSuggestionFeedback.count({
          where: { userId: users.agent },
        }),
      ).toBe(0);
      await db.ticket.update({
        where: { id: ticketId },
        data: { requesterId: users.employee },
      });
    });

    it('puts the votes and questions in the person’s own export', async () => {
      await rated('agent', `how to order a ${word} headset`);
      await rated('other', `how to order a ${word} lamp`);
      const { ticketId, path, suggestionId } = await ticketWithSuggestion();
      await put('agent', `${path}/${suggestionId}/feedback`, {
        helpful: false,
        reason: 'OUT_OF_DATE',
      }).expect(200);
      const { body } = await post('agent', '/exports', {
        kind: 'MY_DATA',
      }).expect(201);
      await app.get(DataExportService).tick();
      const file = await get(
        'agent',
        `/exports/${(body as { id: number }).id}/file`,
      )
        .buffer(true)
        .parse((response, done) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const zip = file.body as Buffer;
      const chats = zipEntry(zip, 'assistant-conversations.jsonl');
      expect(chats).toContain('"reason":"NOT_ANSWERED"');
      expect(chats).toContain(
        `"missingArticle":{"phrase":"how to order a ${word} headset"`,
      );
      expect(chats).not.toContain('lamp');
      expect(zipEntry(zip, 'suggested-solution-votes.csv')).toMatch(
        new RegExp(`${ticketId},"?Not helpful"?,"?Out of date`),
      );
    });
  });
});
