import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { MailProvider } from '../src/auth/mail.provider';
import { jwtConstants } from '../src/auth/auth.constants';
import { SystemSettingsService } from '../src/settings/system-settings.service';
import { AiRateLimiter } from '../src/ai/ai-rate-limiter';
import { localLimits } from '../src/limits/local-limits';
import * as gemini from '../src/ai/gemini.provider';
import {
  AssistantModel,
  type ChatRequest,
  type ModelTurn,
} from '../src/ai/assistant/assistant-model';
import { CompanyKnowledgeEmbeddingProvider } from '../src/company-knowledge/company-knowledge-embedding.provider';
import { CompanyKnowledgeRerankProvider } from '../src/company-knowledge/company-knowledge-rerank.provider';
import type { CompanyKnowledgeAudience } from '../generated/prisma/client';
import { FakeMailProvider } from './fake-mail.provider';
import { configureTestSecurity } from './security-test-app';
import { removeFixtures, removeKnowledgeDocuments } from './fixture-cleanup';
import request from './http-test';

const QUESTION = 'How do I set up the zebrafish tunnel on my laptop?';
const SECRETS = {
  EVERYONE: 'everyone-passage',
  SUPPORT: 'support-passage',
  ADMINS: 'admins-passage',
};

function vector(similarity: number) {
  const values = new Array<number>(768).fill(0);
  values[0] = similarity;
  values[1] = Math.sqrt(1 - similarity ** 2);
  return values;
}

class TestLimiter extends AiRateLimiter {
  inner = new AiRateLimiter(localLimits());
  constructor() {
    super(localLimits());
  }
  override consumeAssistant(
    ...given: Parameters<AiRateLimiter['consumeAssistant']>
  ) {
    return this.inner.consumeAssistant(...given);
  }
}

describe('Who may read a company document (PostgreSQL and HTTP)', () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let storageDir: string;
  const limiter = new TestLimiter();
  const previousStorage = process.env.ATTACHMENT_STORAGE_DIR;
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const marker = `55501234-${randomUUID().slice(0, 8)}`;
  const users: Record<string, number> = {};
  const sessions: Record<string, string> = {};
  const documents: Record<CompanyKnowledgeAudience, number> = {
    EVERYONE: 0,
    SUPPORT: 0,
    ADMINS: 0,
  };
  let categoryId: number, ticketId: number;
  let original: Awaited<
    ReturnType<PrismaService['systemSettings']['findUnique']>
  >;
  let script: ModelTurn[] = [];
  let chats: ChatRequest[] = [];
  const model = {
    chat: jest.fn((chat: ChatRequest) => {
      chats.push(JSON.parse(JSON.stringify(chat)) as ChatRequest);
      return Promise.resolve(script.shift()!);
    }),
  };
  const embeddings = {
    enabled: true,
    model: `fake-audience-${marker}`,
    embedDocuments: jest.fn(),
    embedQuery: jest.fn(() => Promise.resolve(vector(1))),
  };
  const reranker = {
    enabled: true,
    rerank: jest.fn((_query: string, passages: { text: string }[]) =>
      Promise.resolve(passages.map(() => 3)),
    ),
  };

  const token = (who: string) =>
    `Bearer ${jwt.sign({ sub: users[who], sid: sessions[who], sessionVersion: 0 })}`;
  const http = () => request(app.getHttpServer());
  const get = (who: string, path: string) =>
    http().get(path).set('Authorization', token(who));
  const post = (who: string, path: string, body: object = {}) =>
    http().post(path).set('Authorization', token(who)).send(body);
  const setAudience = (who: string, id: number, audience: string) =>
    http()
      .put(`/company-knowledge/documents/${id}/audience`)
      .set('Authorization', token(who))
      .send({ audience });
  const search = (): ModelTurn => {
    const call = { name: 'search_help_articles', args: { query: QUESTION } };
    return { parts: [{ functionCall: call }], text: '', calls: [call] };
  };
  const reply = (text: string): ModelTurn => ({
    parts: [{ text }],
    text,
    calls: [],
  });
  const ask = async (who = 'employee', conversation?: string) => {
    const id =
      conversation ??
      (
        (await post(who, '/assistant/conversations').expect(201)).body as {
          id: string;
        }
      ).id;
    chats = [];
    limiter.inner = new AiRateLimiter(localLimits());
    script = [search(), reply('Here is the answer.')];
    const { body } = await post(
      who,
      `/assistant/conversations/${id}/messages`,
      {
        text: QUESTION,
        clientMessageId: randomUUID(),
      },
    ).expect(200);
    return { id, body: body as object, sent: JSON.stringify(chats) };
  };
  const searchMode = async (helpSearchMode: 'HYBRID' | 'KEYWORD') => {
    await db.systemSettings.update({
      where: { id: 1 },
      data: { helpSearchMode },
    });
    await app.get(SystemSettingsService).get();
  };

  async function publish(
    audience: CompanyKnowledgeAudience,
    similarity: number,
  ) {
    const text = `Set up the zebrafish tunnel on a laptop: ${SECRETS[audience]}.`;
    const document = await db.companyKnowledgeDocument.create({
      data: {
        title: `${audience.toLowerCase()}-${marker}.md`,
        audience,
        versions: {
          create: {
            versionNumber: 1,
            uploadedById: users.superAdmin,
            originalName: 'policy.md',
            contentType: 'text/markdown',
            byteSize: 10,
            sha256: randomUUID().replaceAll('-', '').repeat(2),
            storageKey: randomUUID(),
            status: 'READY_FOR_REVIEW',
          },
        },
      },
      select: { id: true, versions: { select: { id: true } } },
    });
    const versionId = document.versions[0].id;
    const revision = await db.companyKnowledgeExtractionRevision.create({
      data: {
        versionId,
        revisionNumber: 1,
        text,
        sourceSha256: 'a'.repeat(64),
        extractorVersion: 'test',
        normalizationVersion: 'test',
        projectionVersion: 'test',
        provenanceStatus: 'UNAVAILABLE',
      },
    });
    const run = await db.companyKnowledgeChunkingRun.create({
      data: {
        revisionId: revision.id,
        algorithm: 'markdown-sections',
        algorithmVersion: 'v1',
        configurationHash: 'b'.repeat(64),
      },
    });
    const chunk = await db.companyKnowledgeChunk.create({
      data: {
        runId: run.id,
        revisionId: revision.id,
        ordinal: 1,
        startUtf16: 0,
        endUtf16: text.length,
        sectionPath: ['Tunnel'],
        text,
      },
    });
    await db.$executeRaw`
      INSERT INTO "CompanyKnowledgeChunkEmbedding" ("chunkId", "revisionId", "model", "embedding")
      VALUES (${chunk.id}, ${revision.id}, ${embeddings.model},
              ${`[${vector(similarity).join(',')}]`}::public.vector)
    `;
    await db.companyKnowledgeDocumentVersion.update({
      where: { id: versionId },
      data: {
        status: 'PUBLISHED',
        approvedExtractionRevisionId: revision.id,
        approvedById: users.superAdmin,
        approvedAt: new Date(),
        searchIndexStatus: 'READY',
        searchIndexedAt: new Date(),
      },
    });
    documents[audience] = document.id;
  }

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'eds-audience-test-'));
    process.env.ATTACHMENT_STORAGE_DIR = storageDir;
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .overrideProvider(AssistantModel)
      .useValue(model)
      .overrideProvider(AiRateLimiter)
      .useValue(limiter)
      .overrideProvider(CompanyKnowledgeEmbeddingProvider)
      .useValue(embeddings)
      .overrideProvider(CompanyKnowledgeRerankProvider)
      .useValue(reranker)
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app);
    await app.init();
    db = app.get(PrismaService);
    original = await db.systemSettings.findUnique({ where: { id: 1 } });
  });

  beforeEach(async () => {
    const on = {
      aiAgent: true,
      aiKnowledgeSuggestions: true,
      helpSearchMode: 'HYBRID' as const,
    };
    await db.systemSettings.upsert({
      where: { id: 1 },
      create: { id: 1, ...on },
      update: on,
    });
    await app.get(SystemSettingsService).get();
    for (const [name, role] of Object.entries({
      superAdmin: 'SUPER_ADMIN',
      admin: 'ADMIN',
      manager: 'MANAGER',
      agent: 'AGENT',
      employee: 'EMPLOYEE',
    } as const)) {
      sessions[name] = randomUUID();
      users[name] = (
        await db.user.create({
          data: {
            sessions: { create: { id: sessions[name] } },
            displayName: `${name}-${marker}`,
            email: `${name}-${randomUUID()}@test.invalid`,
            password: 'unused',
            activatedAt: new Date(),
            role,
            status: 'ACTIVE',
          },
        })
      ).id;
    }
    categoryId = (
      await db.ticketCategory.create({
        data: { name: `audience-${randomUUID()}` },
      })
    ).id;
    ticketId = (
      await db.ticket.create({
        data: {
          title: 'Zebrafish tunnel on a laptop',
          description: QUESTION,
          requesterId: users.employee,
          categoryId,
          status: 'IN_PROGRESS',
          allRegions: true,
          allDepartments: true,
          assignedAgentId: users.agent,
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
    await publish('ADMINS', 1);
    await publish('SUPPORT', 0.95);
    await publish('EVERYONE', 0.9);
    embeddings.embedQuery.mockClear();
    reranker.rerank.mockClear();
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    const uploaded = await db.companyKnowledgeDocument.findMany({
      where: { versions: { some: { uploadedById: users.superAdmin } } },
      select: { id: true },
    });
    await removeKnowledgeDocuments(
      db,
      uploaded.map(({ id }) => id),
    );
    await db.$executeRaw`DELETE FROM "HelpQueryEmbedding" WHERE "model" = ${embeddings.model}`;
    await removeFixtures(db, {
      users: Object.values(users),
      categories: [categoryId],
    });
  });

  afterAll(async () => {
    await db.systemSettings.deleteMany({ where: { id: 1 } });
    if (original) await db.systemSettings.create({ data: original });
    await app?.close();
    await rm(storageDir, { recursive: true, force: true });
    if (previousStorage === undefined)
      delete process.env.ATTACHMENT_STORAGE_DIR;
    else process.env.ATTACHMENT_STORAGE_DIR = previousStorage;
  });

  describe('the choice', () => {
    it('is changed by the super admin only, with one audit entry per change', async () => {
      const id = documents.SUPPORT;
      for (const who of ['admin', 'manager', 'agent', 'employee'])
        await setAudience(who, id, 'EVERYONE').expect(403);
      await setAudience('superAdmin', id, 'PUBLIC').expect(400);
      await setAudience('superAdmin', 2147483647, 'EVERYONE').expect(404);
      const { body } = await setAudience('superAdmin', id, 'EVERYONE').expect(
        200,
      );
      expect(body).toEqual({ documentId: id, audience: 'EVERYONE' });
      await setAudience('superAdmin', id, 'EVERYONE').expect(200);
      const events = await db.auditEvent.findMany({
        where: {
          action: 'knowledge.audience_changed',
          entityType: 'KnowledgeDocument',
          entityId: String(id),
        },
      });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        actorId: users.superAdmin,
        changes: { audience: { from: 'SUPPORT', to: 'EVERYONE' } },
      });
    });

    it('is set on upload, is support staff by default, and stays with new versions', async () => {
      const upload = (path: string, text: string, audience?: string) => {
        const sent = http()
          .post(path)
          .set('Authorization', token('superAdmin'));
        return (
          audience === undefined ? sent : sent.field('audience', audience)
        ).attach('file', Buffer.from(text), {
          filename: 'policy.txt',
          contentType: 'text/plain',
        });
      };
      const path = '/company-knowledge/documents';
      const plain = await upload(path, `one ${randomUUID()}`).expect(201);
      expect(plain.body).toMatchObject({ audience: 'SUPPORT' });
      await upload(path, `two ${randomUUID()}`, 'NOBODY').expect(400);
      const admins = await upload(
        path,
        `three ${randomUUID()}`,
        'ADMINS',
      ).expect(201);
      const id = (admins.body as { id: number }).id;
      expect(
        await db.auditEvent.findFirst({
          where: { action: 'knowledge.uploaded', entityId: String(id) },
        }),
      ).toMatchObject({ changes: { audience: { from: null, to: 'ADMINS' } } });
      await upload(`${path}/${id}/versions`, `four ${randomUUID()}`).expect(
        201,
      );
      await upload(
        `${path}/${id}/versions`,
        `five ${randomUUID()}`,
        'EVERYONE',
      ).expect(400);
      const { body } = await get('admin', `${path}/${id}`).expect(200);
      expect(body).toMatchObject({ audience: 'ADMINS' });
      const list = await get('admin', path).expect(200);
      expect(
        (list.body as { items: { id: number; audience: string }[] }).items.find(
          (item) => item.id === id,
        ),
      ).toMatchObject({ audience: 'ADMINS' });
    });
  });

  it('lets the admin search find every document', async () => {
    const { body } = await get(
      'admin',
      '/company-knowledge/search?q=zebrafish',
    ).expect(200);
    expect(
      (body as { results: { documentId: number }[] }).results
        .map(({ documentId }) => documentId)
        .sort(),
    ).toEqual(Object.values(documents).sort());
  });

  describe('the assistant', () => {
    it.each(['HYBRID', 'KEYWORD'] as const)(
      'only gets documents for everyone (%s)',
      async (mode) => {
        await searchMode(mode);
        for (const who of ['employee', 'agent', 'admin', 'superAdmin']) {
          const { body, sent } = await ask(who);
          expect(sent).toContain(SECRETS.EVERYONE);
          expect(sent).toContain('company document');
          expect(sent).not.toContain(SECRETS.SUPPORT);
          expect(sent).not.toContain(SECRETS.ADMINS);
          expect(body).toMatchObject({
            messages: [
              { role: 'USER' },
              {
                role: 'TOOL',
                toolResult: {
                  kind: 'articles',
                  documents: [
                    { id: documents.EVERYONE, title: `everyone-${marker}.md` },
                  ],
                },
              },
              { role: 'ASSISTANT' },
            ],
          });
        }
        expect(embeddings.embedQuery).toHaveBeenCalledTimes(
          mode === 'HYBRID' ? 1 : 0,
        );
        expect(reranker.rerank).not.toHaveBeenCalled();
      },
    );

    it('follows a change at once, also in a running conversation', async () => {
      const { id, sent } = await ask();
      expect(sent).toContain(SECRETS.EVERYONE);
      await setAudience('superAdmin', documents.EVERYONE, 'ADMINS').expect(200);
      const after = await ask('employee', id);
      for (const secret of Object.values(SECRETS))
        expect(after.sent).not.toContain(secret);
      expect(JSON.stringify(chats[0])).not.toContain('Here is the answer.');
      await setAudience('superAdmin', documents.SUPPORT, 'EVERYONE').expect(
        200,
      );
      expect((await ask()).sent).toContain(SECRETS.SUPPORT);
    });

    it('withholds the summary of an older chat once its document is no longer for everyone', async () => {
      const { id } = await ask();
      await db.assistantConversation.update({
        where: { id },
        data: { summary: SECRETS.EVERYONE },
      });
      const older = async () => {
        const { id: current } = await ask();
        chats = [];
        limiter.inner = new AiRateLimiter(localLimits());
        const call = { name: 'look_in_older_chats', args: {} };
        script = [
          { parts: [{ functionCall: call }], text: '', calls: [call] },
          reply('Here it is.'),
        ];
        await post('employee', `/assistant/conversations/${current}/messages`, {
          text: 'What did I ask before?',
          clientMessageId: randomUUID(),
        }).expect(200);
        return JSON.stringify(chats.at(-1));
      };
      expect(await older()).toContain(SECRETS.EVERYONE);
      await setAudience('superAdmin', documents.EVERYONE, 'ADMINS').expect(200);
      expect(await older()).not.toContain(SECRETS.EVERYONE);
    });
  });

  describe('suggested solutions', () => {
    const path = () => `/tickets/${ticketId}/knowledge-suggestions`;
    const answer = (sources: number[]) =>
      jest.spyOn(gemini, 'requestGeminiJson').mockResolvedValue({
        summary: 'Set up the tunnel.',
        points: [{ text: 'Follow the policy.', sources }],
      });

    it('never use an admin document, also when it matches best', async () => {
      const spy = answer([1, 2]);
      for (const provider of [true, false]) {
        embeddings.enabled = provider;
        try {
          const { body } = await post('agent', path()).expect(200);
          const { citations } = (
            body as { suggestion: { citations: { documentId: number }[] } }
          ).suggestion;
          expect(citations.map(({ documentId }) => documentId).sort()).toEqual(
            [documents.EVERYONE, documents.SUPPORT].sort(),
          );
        } finally {
          embeddings.enabled = true;
        }
      }
      const seen = JSON.stringify([
        spy.mock.calls.map(([input]) => input),
        reranker.rerank.mock.calls,
      ]);
      expect(seen).toContain(SECRETS.EVERYONE);
      expect(seen).toContain(SECRETS.SUPPORT);
      expect(seen).not.toContain(SECRETS.ADMINS);
    });

    it('are hidden while a cited document is for admins only', async () => {
      answer([1, 2]);
      await post('agent', path()).expect(200);
      const latest = async () =>
        (await get('manager', `${path()}/latest`).expect(200)).body as object;
      const saved = await latest();
      expect(JSON.stringify(saved)).toContain(SECRETS.SUPPORT);
      await setAudience('superAdmin', documents.SUPPORT, 'ADMINS').expect(200);
      expect(await latest()).toEqual({ suggestion: null });
      await setAudience('superAdmin', documents.SUPPORT, 'EVERYONE').expect(
        200,
      );
      expect(await latest()).toEqual(saved);
    });
  });
});
