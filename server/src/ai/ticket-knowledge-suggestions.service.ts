import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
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
  type CompanyKnowledgeSearchResult,
} from '../company-knowledge/company-knowledge-search.service';
import { HelpSearchService } from '../help/help-search.service';
import { AI_MODEL, redact } from './ai-contract';
import { AiRateLimiter } from './ai-rate-limiter';
import { AiUnavailableException } from './ai-unavailable.exception';
import {
  estimateTokens,
  requestBody,
  requestGeminiJson,
} from './gemini.provider';
import {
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
};

const ticketSelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  assignedAgentId: true,
  assignedManagerId: true,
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

const suggestionSelect = {
  id: true,
  ticketId: true,
  basis: true,
  summary: true,
  points: true,
  citations: true,
  createdAt: true,
  requestedBy: { select: { id: true, displayName: true } },
} satisfies Prisma.TicketKnowledgeSuggestionSelect;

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

  private assertAssigned(
    actor: TicketAuthorizationUser,
    ticket: {
      assignedAgentId: number | null;
      assignedManagerId: number | null;
    },
  ) {
    const assigned =
      (actor.role === UserRole.AGENT && ticket.assignedAgentId === actor.id) ||
      (actor.role === UserRole.MANAGER &&
        ticket.assignedManagerId === actor.id);
    if (!assigned)
      throw new ForbiddenException(
        "Only the ticket's assigned agent or responsible manager can use AI suggestions.",
      );
  }

  private async loadTicket(
    db: Prisma.TransactionClient,
    ticketId: number,
    actor: TicketAuthorizationUser,
  ): Promise<TicketSnapshot> {
    if (actor.role !== UserRole.AGENT && actor.role !== UserRole.MANAGER)
      throw new ForbiddenException();
    await requireActiveActor(db, actor);
    const ticket = await db.ticket.findFirst({
      where: { AND: [{ id: ticketId }, this.visibility.buildWhere(actor)] },
      select: ticketSelect,
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    this.assertAssigned(actor, ticket);
    return ticket;
  }

  async latest(ticketId: number, actor: TicketAuthorizationUser) {
    return this.prisma.$transaction(async (db) => {
      await this.loadTicket(db, ticketId, actor);
      const row = await db.ticketKnowledgeSuggestion.findFirst({
        where: { ticketId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: suggestionSelect,
      });
      return { suggestion: row ? this.present(row) : null };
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
              document: `Help article: ${redact(passage.title, 200)}`,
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

    const reservation = this.limiter.consumeKnowledge(
      actor.id,
      undefined,
      estimateTokens(
        requestBody(input, KNOWLEDGE_SYSTEM_PROMPT, knowledgeResponseSchema),
      ),
    );
    let used: number | null = null;
    let raw: unknown;
    try {
      raw = await requestGeminiJson(
        input,
        KNOWLEDGE_SYSTEM_PROMPT,
        knowledgeResponseSchema,
        (tokens) => {
          used = tokens;
        },
      );
    } catch {
      reservation.settle(used, false);
      throw new AiUnavailableException();
    }
    reservation.settle(used, true);
    let result: KnowledgeAiResult;
    try {
      result = validateKnowledgeResult(raw, passages.length);
    } catch {
      throw new AiUnavailableException();
    }

    const { points, citations } = citeKnowledge(result, passages);
    const row = await this.prisma.$transaction(async (db) => {
      await this.loadTicket(db, ticketId, actor);
      return db.ticketKnowledgeSuggestion.create({
        data: {
          ticketId,
          requestedById: actor.id,
          basis: knowledgeBasis(points),
          summary: result.summary,
          points,
          citations,
          model: AI_MODEL,
          promptVersion: KNOWLEDGE_PROMPT_VERSION,
        },
        select: suggestionSelect,
      });
    });
    return { suggestion: this.present(row) };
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
      match: 'any',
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

  private present(
    row: Prisma.TicketKnowledgeSuggestionGetPayload<{
      select: typeof suggestionSelect;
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
    };
  }
}
