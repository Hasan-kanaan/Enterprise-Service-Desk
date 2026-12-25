import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CompanyKnowledgeAudience,
  Prisma,
  TicketKnowledgeSuggestionBasis,
  UserRole,
} from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { TicketAuthorizationUser } from '../tickets/ticket-authorization.types';
import { TicketVisibilityService } from '../tickets/ticket-visibility.service';
import {
  CompanyKnowledgeSearchService,
  SUPPORT_AUDIENCES,
  type CompanyKnowledgeSearchResult,
} from '../company-knowledge/company-knowledge-search.service';
import { HelpSearchService } from '../help/help-search.service';
import { redact, redactPublishedTitle } from './ai-contract';
import {
  type AiFeedback,
  type AiFeedbackDto,
  feedbackSelect,
  feedbackVote,
} from './ai-feedback';
import { isEasyTicket } from './ai-difficulty';
import { AiRateLimiter } from './ai-rate-limiter';
import { AiUnavailableException } from './ai-unavailable.exception';
import { askModels } from './ask-models';
import { isAnotherLanguage, isEnglish } from './ticket-language';
import {
  estimateTokens,
  requestBody,
  requestGeminiJson,
} from './gemini.provider';
import {
  KNOWLEDGE_ENGLISH_PROMPT,
  KNOWLEDGE_PROMPT_VERSION,
  KNOWLEDGE_SYSTEM_PROMPT,
  type KnowledgeAiInput,
  type KnowledgeAiResult,
  knowledgeResponseSchema,
  validateKnowledgeResult,
} from './ticket-knowledge.contract';

const MIN_RELEVANCE = 2;
const MAX_PASSAGES = 6;
const UNRANKED_PASSAGES = 4;
const PASSAGE_CHARS = 2_500;
const EXCERPT_CHARS = 1_500;
const SEARCH_QUERY_CHARS = 2_000;
const RERANK_QUERY_CHARS = 1_500;
const CLOSED_STATUSES = ['RESOLVED', 'CLOSED', 'CANCELLED', 'DECLINED'];

/** A published help article used as a source; agents can link employees to it. */
export type HelpPassage = {
  helpArticleId: number;
  title: string;
  text: string;
};
type Passage = CompanyKnowledgeSearchResult | HelpPassage;
const isHelp = (passage: Passage): passage is HelpPassage =>
  'helpArticleId' in passage;
const HELP_PASSAGES = 2;

export type HelpArticleCitation = {
  number: number;
  helpArticleId: number;
  documentTitle: string;
  sectionPath: [];
  pageStart: null;
  pageEnd: null;
  excerpt: string;
};

export type KnowledgeCitation = DocumentCitation | HelpArticleCitation;
export type DocumentCitation = {
  number: number;
  documentId: number;
  versionId: number;
  chunkId: number;
  documentTitle: string;
  sectionPath: string[];
  pageStart: number | null;
  pageEnd: number | null;
  excerpt: string;
};

export type KnowledgePoint = { text: string; sources: number[] };

export type TicketKnowledgeSuggestionView = {
  id: number;
  ticketId: number;
  basis: TicketKnowledgeSuggestionBasis;
  summary: string;
  points: KnowledgePoint[];
  citations: KnowledgeCitation[];
  requestedBy: { id: number; displayName: string } | null;
  createdAt: string;
  myFeedback: AiFeedback | null;
};

const ticketSelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  allRegions: true,
  allDepartments: true,
  category: { select: { name: true } },
  tags: {
    take: 30,
    orderBy: { tagId: 'asc' },
    select: { tag: { select: { name: true } } },
  },
  affectedRegions: {
    take: 30,
    orderBy: { regionId: 'asc' },
    select: { region: { select: { name: true } } },
  },
  affectedDepartments: {
    take: 30,
    orderBy: { departmentId: 'asc' },
    select: { department: { select: { name: true } } },
  },
} satisfies Prisma.TicketSelect;

type TicketSnapshot = Prisma.TicketGetPayload<{ select: typeof ticketSelect }>;

const suggestionSelect = (userId: number) =>
  ({
    id: true,
    ticketId: true,
    basis: true,
    summary: true,
    points: true,
    citations: true,
    createdAt: true,
    requestedBy: { select: { id: true, displayName: true } },
    feedback: { where: { userId }, select: feedbackSelect },
  }) satisfies Prisma.TicketKnowledgeSuggestionSelect;

function pagesLabel(start: number | null, end: number | null) {
  if (start === null) return null;
  return end !== null && end !== start ? `${start}-${end}` : `${start}`;
}

function clip(value: string, limit: number) {
  const compact = value.replace(/\s+/g, ' ').trim();
  return compact.length > limit ? `${compact.slice(0, limit)}…` : compact;
}

export function knowledgeBasis(
  points: readonly KnowledgePoint[],
): TicketKnowledgeSuggestionBasis {
  const cited = points.filter((point) => point.sources.length > 0).length;
  if (cited === 0) return TicketKnowledgeSuggestionBasis.GENERAL;
  return cited === points.length
    ? TicketKnowledgeSuggestionBasis.KNOWLEDGE
    : TicketKnowledgeSuggestionBasis.MIXED;
}

export function citeKnowledge(
  result: KnowledgeAiResult,
  passages: readonly Passage[],
): { points: KnowledgePoint[]; citations: KnowledgeCitation[] } {
  const numbers = new Map<number, number>();
  const citations: KnowledgeCitation[] = [];
  const points = result.points.map((point) => ({
    text: point.text,
    sources: point.sources.map((source) => {
      let number = numbers.get(source);
      if (number === undefined) {
        const passage = passages[source - 1];
        number = citations.length + 1;
        numbers.set(source, number);
        if (isHelp(passage)) {
          citations.push({
            number,
            helpArticleId: passage.helpArticleId,
            documentTitle: passage.title,
            sectionPath: [],
            pageStart: null,
            pageEnd: null,
            excerpt: clip(passage.text, EXCERPT_CHARS),
          });
          return number;
        }
        citations.push({
          number,
          documentId: passage.documentId,
          versionId: passage.versionId,
          chunkId: passage.chunkId,
          documentTitle: passage.documentTitle,
          sectionPath: passage.sectionPath,
          pageStart: passage.pageStart,
          pageEnd: passage.pageEnd,
          excerpt: clip(passage.text, EXCERPT_CHARS),
        });
      }
      return number;
    }),
  }));
  return { points, citations };
}

const allText = ({ summary, points }: KnowledgeAiResult) =>
  [summary, ...points.map((point) => point.text)].join(' ');

@Injectable()
export class TicketKnowledgeSuggestionsService {
  private readonly logger = new Logger(TicketKnowledgeSuggestionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
    private readonly search: CompanyKnowledgeSearchService,
    private readonly limiter: AiRateLimiter,
    private readonly help: HelpSearchService,
  ) {}

  private async loadTicket(
    db: Prisma.TransactionClient,
    ticketId: number,
    actor: TicketAuthorizationUser,
  ): Promise<TicketSnapshot> {
    if (actor.role !== UserRole.AGENT && actor.role !== UserRole.MANAGER)
      throw new ForbiddenException();
    await requireActiveActor(db, actor);
    const ticket = await db.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.actWhere(actor)] },
      select: ticketSelect,
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    return ticket;
  }

  async latest(ticketId: number, actor: TicketAuthorizationUser) {
    return this.prisma.$transaction(async (db) => {
      await this.loadTicket(db, ticketId, actor);
      const row = await db.ticketKnowledgeSuggestion.findFirst({
        where: { ticketId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: suggestionSelect(actor.id),
      });
      if (!row || (await this.usesAdminDocument(db, row.citations)))
        return { suggestion: null };
      return { suggestion: this.present(row) };
    });
  }

  async generate(ticketId: number, actor: TicketAuthorizationUser) {
    const ticket = await this.prisma.$transaction((db) =>
      this.loadTicket(db, ticketId, actor),
    );
    if (CLOSED_STATUSES.includes(ticket.status))
      throw new ConflictException(
        'AI suggestions are not available for resolved, closed or cancelled tickets.',
      );

    const tags = ticket.tags.map((t) => t.tag.name);
    let documents: CompanyKnowledgeSearchResult[];
    try {
      documents = await this.retrieve(ticket, tags);
    } catch (error) {
      this.logger.error(
        `Company Knowledge search failed for ticket ${ticketId}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw new AiUnavailableException();
    }
    // Help articles are an extra source: a failure there keeps the documents.
    const articles = await this.helpArticles(actor.id, ticket, tags).catch(
      (error: unknown) => {
        this.logger.warn(
          `Help article search failed for ticket ${ticketId}: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
        return [] as HelpPassage[];
      },
    );
    const passages: Passage[] = [...documents, ...articles];

    const input: KnowledgeAiInput = {
      ticket: {
        title: redact(ticket.title, 200),
        description: redact(ticket.description, 6000),
        category: redact(ticket.category.name, 100),
        priority: ticket.priority,
        tags: tags.map((tag) => redact(tag, 100)),
        regions: ticket.allRegions
          ? ['All regions']
          : ticket.affectedRegions.map((r) => redact(r.region.name, 100)),
        departments: ticket.allDepartments
          ? ['All departments']
          : ticket.affectedDepartments.map((d) =>
              redact(d.department.name, 100),
            ),
      },
      passages: passages.map((passage, index) =>
        isHelp(passage)
          ? {
              id: index + 1,
              document: `Help article: ${redactPublishedTitle(passage.title, 200)}`,
              section: '',
              pages: null,
              text: clip(passage.text, PASSAGE_CHARS),
            }
          : {
              id: index + 1,
              document: passage.documentTitle,
              section: passage.sectionPath.join(' > '),
              pages: pagesLabel(passage.pageStart, passage.pageEnd),
              text: clip(passage.text, PASSAGE_CHARS),
            },
      ),
    };

    const english = isEnglish(`${ticket.title} ${ticket.description}`);
    const prompt = english ? KNOWLEDGE_ENGLISH_PROMPT : KNOWLEDGE_SYSTEM_PROMPT;
    const tokens = estimateTokens(
      requestBody(input, prompt, knowledgeResponseSchema),
    );
    const suggest = (firstTry: boolean) =>
      askModels({
        easy: isEasyTicket({
          title: ticket.title,
          description: ticket.description,
          relevance: documents.map(({ relevance }) => relevance),
        }),
        reserve: (chosen, countPerson) =>
          this.limiter.consumeKnowledge(
            actor.id,
            tokens,
            chosen,
            firstTry && countPerson,
          ),
        ask: async (chosen, usage) =>
          validateKnowledgeResult(
            await requestGeminiJson(
              input,
              prompt,
              knowledgeResponseSchema,
              usage,
              chosen,
            ),
            passages.length,
          ),
      });
    let suggested = await suggest(true).catch((error: unknown) => {
      if (error instanceof HttpException) throw error;
      throw new AiUnavailableException();
    });
    if (english && isAnotherLanguage(allText(suggested.answer))) {
      this.logger.warn(
        `${suggested.model} did not answer ticket ${ticketId} in English; asking once more`,
      );
      suggested = await suggest(false).catch(() => suggested);
    }
    const { model, answer: result } = suggested;

    const { points, citations } = citeKnowledge(result, passages);
    const row = await this.prisma.$transaction(async (db) => {
      await this.loadTicket(db, ticketId, actor);
      if (await this.usesAdminDocument(db, citations))
        throw new AiUnavailableException();
      return db.ticketKnowledgeSuggestion.create({
        data: {
          ticketId,
          requestedById: actor.id,
          basis: knowledgeBasis(points),
          summary: result.summary,
          points,
          citations,
          model,
          promptVersion: KNOWLEDGE_PROMPT_VERSION,
        },
        select: suggestionSelect(actor.id),
      });
    });
    return { suggestion: this.present(row) };
  }

  async rate(
    ticketId: number,
    suggestionId: number,
    actor: TicketAuthorizationUser,
    dto: AiFeedbackDto,
  ) {
    const vote = feedbackVote(dto);
    return this.prisma.$transaction(async (db) => {
      await this.requireSuggestion(db, ticketId, suggestionId, actor);
      return db.ticketKnowledgeSuggestionFeedback.upsert({
        where: { suggestionId_userId: { suggestionId, userId: actor.id } },
        create: { suggestionId, userId: actor.id, ...vote },
        update: vote,
        select: feedbackSelect,
      });
    });
  }

  async unrate(
    ticketId: number,
    suggestionId: number,
    actor: TicketAuthorizationUser,
  ) {
    await this.prisma.$transaction(async (db) => {
      await this.requireSuggestion(db, ticketId, suggestionId, actor);
      await db.ticketKnowledgeSuggestionFeedback.deleteMany({
        where: { suggestionId, userId: actor.id },
      });
    });
  }

  private async requireSuggestion(
    db: Prisma.TransactionClient,
    ticketId: number,
    suggestionId: number,
    actor: TicketAuthorizationUser,
  ) {
    await this.loadTicket(db, ticketId, actor);
    const [suggestion] = await db.$queryRaw<{ citations: unknown }[]>`
      SELECT "citations" FROM "TicketKnowledgeSuggestion"
      WHERE "id" = ${suggestionId} AND "ticketId" = ${ticketId}
      FOR UPDATE`;
    if (!suggestion || (await this.usesAdminDocument(db, suggestion.citations)))
      throw new NotFoundException('Suggestion not found');
  }

  private async helpArticles(
    userId: number,
    ticket: TicketSnapshot,
    tags: string[],
  ): Promise<HelpPassage[]> {
    const rows = await this.help.articlesForTicket(
      userId,
      clip(
        [
          ticket.title,
          ticket.category.name,
          tags.join(', '),
          ticket.description,
        ]
          .filter(Boolean)
          .join('\n'),
        SEARCH_QUERY_CHARS,
      ),
      HELP_PASSAGES,
    );
    return rows.map((row) => ({
      helpArticleId: row.id,
      title: row.title,
      text: row.body,
    }));
  }

  private async retrieve(ticket: TicketSnapshot, tags: string[]) {
    const query = clip(
      [ticket.title, ticket.category.name, tags.join(', '), ticket.description]
        .filter(Boolean)
        .join('\n'),
      SEARCH_QUERY_CHARS,
    );
    const response = await this.search.search({
      query,
      audiences: SUPPORT_AUDIENCES,
      hybridWords: 'ranked',
      rerankQuery: clip(
        `${ticket.title}\n${ticket.description}`,
        RERANK_QUERY_CHARS,
      ),
      limit: MAX_PASSAGES,
    });
    return response.reranked
      ? response.results.filter(
          (result) => (result.relevance ?? 0) >= MIN_RELEVANCE,
        )
      : response.results.slice(0, UNRANKED_PASSAGES);
  }

  private async usesAdminDocument(
    db: Prisma.TransactionClient,
    citations: unknown,
  ) {
    const ids = (citations as KnowledgeCitation[]).flatMap((citation) =>
      'documentId' in citation ? [citation.documentId] : [],
    );
    if (!ids.length) return false;
    const hidden = await db.companyKnowledgeDocument.count({
      where: { id: { in: ids }, audience: CompanyKnowledgeAudience.ADMINS },
    });
    return hidden > 0;
  }

  private present(
    row: Prisma.TicketKnowledgeSuggestionGetPayload<{
      select: ReturnType<typeof suggestionSelect>;
    }>,
  ): TicketKnowledgeSuggestionView {
    return {
      id: row.id,
      ticketId: row.ticketId,
      basis: row.basis,
      summary: row.summary,
      points: row.points as KnowledgePoint[],
      citations: row.citations as KnowledgeCitation[],
      requestedBy: row.requestedBy,
      createdAt: row.createdAt.toISOString(),
      myFeedback: row.feedback[0] ?? null,
    };
  }
}
