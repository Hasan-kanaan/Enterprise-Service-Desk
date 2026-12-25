import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '../../generated/prisma/client';
import { AiProviderError } from '../ai/ai-contract';
import { AiRateLimiter, TokenReservation } from '../ai/ai-rate-limiter';
import type { UsageReport } from '../ai/gemini.provider';
import {
  assistantPrompt,
  assistantTools,
  type DraftPayload,
  type ReplyPayload,
} from '../ai/assistant/assistant.contract';
import { AssistantChatsService } from '../ai/assistant/assistant-chats.service';
import {
  AssistantModel,
  type ChatRequest,
} from '../ai/assistant/assistant-model';
import { AssistantToolsService } from '../ai/assistant/assistant-tools.service';
import { AssistantService } from '../ai/assistant/assistant.service';
import { rankByKeywords } from '../common/search/keyword-ranking';
import type { CompanyKnowledgeEmbeddingProvider } from '../company-knowledge/company-knowledge-embedding.provider';
import {
  COMPANY_KNOWLEDGE_MIN_COVERAGE,
  type CompanyKnowledgeSearchService,
} from '../company-knowledge/company-knowledge-search.service';
import {
  fuseHelpResults,
  HELP_SUGGESTION_MIN_CHARS,
  HelpSearchLimiter,
  HelpSearchService,
  type HelpSuggestions,
  normalizeSearchText,
} from '../help/help-search.service';
import { localLimits } from '../limits/local-limits';
import type { PrismaService } from '../prisma/prisma.service';
import type { SystemSettingsService } from '../settings/system-settings.service';
import type { AttachmentStorage } from '../tickets/attachment-storage';
import { TicketCommunicationService } from '../tickets/ticket-communication.service';
import { TicketVisibilityService } from '../tickets/ticket-visibility.service';
import type { TicketsService } from '../tickets/tickets.service';
import type { UserRole } from '../users/user-role.enum';
import type { SeenDraft, SeenTurn } from './evaluation-checks';
import type { Chat } from './evaluation-run';
import {
  DOCUMENTS,
  type EvaluationWorld,
  type Person,
} from './evaluation-world';

const FIRST_DOCUMENT_ID = 2_000_000_000;

export const promptHash = () =>
  createHash('sha256')
    .update(assistantPrompt(false))
    .update(assistantPrompt(true))
    .update(JSON.stringify(assistantTools(true)))
    .digest('hex')
    .slice(0, 12);

type Read = {
  args: { where?: unknown };
  query: (args: never) => Promise<unknown>;
};

export function onlyThisWorld(prisma: PrismaClient, world: EvaluationWorld) {
  const plain = (row: unknown) => {
    const { name } = (row ?? {}) as { name?: unknown };
    return typeof name === 'string'
      ? { ...(row as object), name: name.replace(world.prefix, '') }
      : row;
  };
  const within = (ids: Map<string, number>) => {
    const read = ({ args, query }: Read) =>
      query({
        ...args,
        where: { AND: [args.where ?? {}, { id: { in: [...ids.values()] } }] },
      } as never);
    return {
      findMany: async (step: Read) =>
        ((await read(step)) as unknown[]).map(plain),
      findFirst: async (step: Read) => plain(await read(step)),
    };
  };
  return prisma.$extends({
    query: {
      ticketCategory: within(world.categories),
      region: within(world.regions),
      department: within(world.departments),
    },
  }) as unknown as PrismaService;
}

class WorldArticles extends HelpSearchService {
  constructor(
    prisma: PrismaService,
    private readonly categoryId: number,
  ) {
    super(
      prisma,
      {} as SystemSettingsService,
      { enabled: false } as CompanyKnowledgeEmbeddingProvider,
      new HelpSearchLimiter(localLimits()),
    );
  }

  override async suggest(_: number, text: string): Promise<HelpSuggestions> {
    const query = normalizeSearchText(text);
    const ranked =
      query.length < HELP_SUGGESTION_MIN_CHARS
        ? []
        : await this['rank'](query, {
            published: true,
            categoryId: this.categoryId,
          });
    const articles = await this['published'](ranked.map(({ id }) => id));
    return {
      mode: 'KEYWORD',
      keywordOnlyReason: 'TURNED_OFF',
      articles: fuseHelpResults(articles, []),
    };
  }
}

const worldDocuments = (prisma: PrismaService) =>
  ({
    async searchForEveryone({ query, limit }) {
      const rows = Prisma.sql`(VALUES ${Prisma.join(
        DOCUMENTS.map(
          ({ title, section, text }, index) =>
            Prisma.sql`(${index}::int, ${title}::text, ${section}::text, ${text}::text)`,
        ),
      )}) document(id, title, section, body)`;
      const ranked = await prisma.$queryRaw<{ id: number }[]>(
        rankByKeywords({
          text: query,
          entries: Prisma.sql`
            SELECT id, to_tsvector('english', title) AS title,
                   to_tsvector('english', section) AS heading,
                   to_tsvector('english', body) AS body
            FROM ${rows}`,
          vocabulary: Prisma.sql`(
            SELECT DISTINCT part.lexeme AS word
            FROM ${rows}
            CROSS JOIN LATERAL unnest(to_tsvector('simple', title || ' ' || body)) part
          )`,
          minCoverage: COMPANY_KNOWLEDGE_MIN_COVERAGE,
          limit,
        }),
      );
      return ranked.map(({ id }) => ({
        documentId: FIRST_DOCUMENT_ID + id,
        documentTitle: DOCUMENTS[id].title,
        sectionPath: [DOCUMENTS[id].section],
        text: DOCUMENTS[id].text,
      }));
    },
  }) as Pick<
    CompanyKnowledgeSearchService,
    'searchForEveryone'
  > as CompanyKnowledgeSearchService;

export class EvaluationModel extends AssistantModel {
  lastProblem: string | null = null;

  constructor(
    private readonly model: AssistantModel,
    private readonly prefix: string,
    private readonly stopping: AbortSignal,
  ) {
    super();
  }

  get enabled() {
    return this.model.enabled;
  }

  summarize(): Promise<string> {
    return Promise.reject(new AiProviderError('unavailable'));
  }

  async chat(
    request: ChatRequest,
    usage: UsageReport,
    timeoutMs: number,
    model?: string,
  ) {
    if (this.stopping.aborted) throw new AiProviderError('unavailable');
    this.lastProblem = null;
    try {
      return await this.model.chat(
        {
          ...request,
          contents: JSON.parse(
            JSON.stringify(request.contents).replaceAll(this.prefix, ''),
          ) as ChatRequest['contents'],
        },
        usage,
        timeoutMs,
        model,
      );
    } catch (error) {
      this.lastProblem =
        error instanceof AiProviderError
          ? `${error.category}${error.httpStatus ? ` ${error.httpStatus}` : ''}`
          : 'unknown';
      throw error;
    }
  }
}

export class CallPacer extends AiRateLimiter {
  calls = 0;
  private recent: number[] = [];

  constructor(
    private readonly perMinute: number,
    private readonly room: number,
    private readonly sleep: (ms: number) => Promise<void>,
    private readonly now: () => number = Date.now,
  ) {
    super(localLimits(now));
  }

  async waitForRoom() {
    for (;;) {
      const since = this.now() - 60_000;
      this.recent = this.recent.filter((at) => at > since);
      const tooMany = this.recent.length + this.room - this.perMinute;
      if (tooMany <= 0) return;
      await this.sleep(this.recent[tooMany - 1] - since + 250);
    }
  }

  override consumeAssistant(_: number, tokens = 0) {
    this.calls += 1;
    this.recent.push(this.now());
    return Promise.resolve(
      new TokenReservation(tokens, () => Promise.resolve()),
    );
  }
}

export function openAssistant(
  prisma: PrismaClient,
  world: EvaluationWorld,
  model: EvaluationModel,
  pacer: CallPacer,
) {
  const database = prisma as unknown as PrismaService;
  const visible = onlyThisWorld(prisma, world);
  const visibility = new TicketVisibilityService(database);
  const communication = new TicketCommunicationService(
    database,
    visibility,
    {} as AttachmentStorage,
  );
  const chats = new AssistantChatsService(database);
  const assistant = new AssistantService(
    database,
    new AssistantToolsService(
      visible,
      new WorldArticles(database, world.articleCategoryId),
      visibility,
      worldDocuments(database),
      communication,
      chats,
    ),
    model,
    pacer,
    {} as TicketsService,
    communication,
    chats,
  );
  const names = (known: Map<string, number>, ids: number[]) =>
    [...known].flatMap(([name, id]) => (ids.includes(id) ? [name] : []));
  const seenDraft = (kind: string, payload: unknown): SeenDraft => {
    if (kind === 'REPLY') {
      const { ticketId, text } = payload as ReplyPayload;
      return { kind: 'REPLY', ticketId, text };
    }
    const draft = payload as DraftPayload;
    const [category = 'unknown'] = names(world.categories, [draft.categoryId]);
    return {
      kind: 'REQUEST',
      category,
      title: draft.title,
      description: draft.description,
      answers: Object.fromEntries(
        [...(world.questions.get(category) ?? [])].flatMap(([label, key]) =>
          draft.formAnswers[key] === undefined
            ? []
            : [[label, draft.formAnswers[key]]],
        ),
      ),
      regions: draft.allRegions
        ? ['all']
        : names(world.regions, draft.affectedRegionIds),
      departments: draft.allDepartments
        ? ['all']
        : names(world.departments, draft.affectedDepartmentIds),
    };
  };

  return async (person: Person): Promise<Chat> => {
    const actor = {
      ...world.users[person],
      role: world.users[person].role as UserRole,
    };
    const { id } = await assistant.create(actor);
    let messagesSeen = 0;
    let draftsSeen = 0;
    return {
      async say(text): Promise<SeenTurn> {
        await pacer.waitForRoom();
        const view = await assistant.send(actor, id, {
          text,
          clientMessageId: randomUUID(),
        });
        const messages = view.messages.slice(messagesSeen);
        const drafts = view.drafts.slice(draftsSeen);
        messagesSeen = view.messages.length;
        draftsSeen = view.drafts.length;
        const error = 'error' in view ? view.error : undefined;
        return {
          said: text,
          reply:
            messages.findLast(({ role }) => role === 'ASSISTANT')?.content ??
            '',
          tools: messages.flatMap(({ role, toolName }) =>
            role === 'TOOL' && toolName ? [toolName] : [],
          ),
          drafts: drafts.map(({ kind, payload }) => seenDraft(kind, payload)),
          ...(error
            ? {
                problem: `${error.code}${model.lastProblem ? ` (${model.lastProblem})` : ''}`,
              }
            : {}),
        };
      },
      async close() {
        await prisma.assistantConversation.deleteMany({ where: { id } });
      },
    };
  };
}
