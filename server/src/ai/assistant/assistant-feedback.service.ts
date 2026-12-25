import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AiFeedbackReason, Prisma } from '../../../generated/prisma/client';
import {
  HELP_SUGGESTION_MIN_CHARS,
  normalizeSearchText,
} from '../../help/help-search.service';
import { MissingArticlesService } from '../../help/missing-articles.service';
import { PrismaService } from '../../prisma/prisma.service';
import { TicketAuthorizationUser } from '../../tickets/ticket-authorization.types';
import { AiFeedbackDto, feedbackSelect, feedbackVote } from '../ai-feedback';
import { redact } from '../ai-contract';
import {
  ASSISTANT_LIMITS,
  SUPPORT_TOOLS,
  ToolDisplay,
} from './assistant.contract';

type Db = Prisma.TransactionClient;
type StoredTool = {
  toolName?: string | null;
  toolResult?: unknown;
  toolArgs?: unknown;
};

const NEEDS_ARTICLE: readonly (AiFeedbackReason | null)[] = [
  AiFeedbackReason.NOT_ANSWERED,
  AiFeedbackReason.OUT_OF_DATE,
];

const displayKind = ({ toolResult }: StoredTool) =>
  (toolResult as ToolDisplay | null | undefined)?.kind;

function articleSearch({ toolName, toolResult, toolArgs }: StoredTool) {
  const display = toolResult as ToolDisplay | null | undefined;
  if (toolName !== 'search_help_articles' || display?.kind !== 'articles')
    return null;
  const query = (toolArgs as { query?: unknown } | null | undefined)?.query;
  return {
    phrase:
      typeof query === 'string'
        ? redact(query, ASSISTANT_LIMITS.queryChars)
        : null,
    found: display.articles.length > 0 || !!display.documents?.length,
  };
}

export function unansweredSearch<T extends StoredTool>(messages: readonly T[]) {
  const searches = messages.flatMap((message) => {
    const search = articleSearch(message);
    return search ? [{ ...search, message }] : [];
  });
  if (searches.some(({ found }) => found)) return null;
  for (const { phrase, message } of searches)
    if (
      phrase &&
      normalizeSearchText(phrase).length >= HELP_SUGGESTION_MIN_CHARS
    )
      return { phrase, message };
  return null;
}

export function withRating<
  T extends StoredTool & { role: string; feedback: unknown },
>(messages: readonly T[]) {
  let drafted = false;
  return messages.map((message) => {
    if (message.role === 'USER') drafted = false;
    else if (displayKind(message) === 'draft') drafted = true;
    return {
      ...message,
      canRate:
        message.role === 'ASSISTANT' &&
        !drafted &&
        displayKind(message) !== 'error',
    };
  });
}

@Injectable()
export class AssistantFeedbackService {
  private readonly logger = new Logger(AssistantFeedbackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly missing: MissingArticlesService,
  ) {}

  async rate(
    actor: TicketAuthorizationUser,
    messageId: string,
    dto: AiFeedbackDto,
  ) {
    const vote = feedbackVote(dto);
    return this.prisma.$transaction(async (db) => {
      const answer = await this.answer(db, actor, messageId);
      const tools = await this.turnTools(db, answer);
      if (
        displayKind(answer) === 'error' ||
        tools.some((tool) => displayKind(tool) === 'draft')
      )
        throw new ConflictException("This reply can't be rated");
      const saved = await db.assistantMessageFeedback.upsert({
        where: { messageId },
        create: { messageId, ...vote },
        update: vote,
        select: feedbackSelect,
      });
      await this.missing.forget(db, messageId);
      const phrase = tools
        .map((tool) => articleSearch(tool)?.phrase)
        .findLast(Boolean);
      if (
        phrase &&
        NEEDS_ARTICLE.includes(vote.reason) &&
        !(await this.usedWorkTools(db, answer.conversationId, answer.createdAt))
      )
        await this.missing.record(db, messageId, phrase, answer.createdAt);
      return saved;
    });
  }

  async unrate(actor: TicketAuthorizationUser, messageId: string) {
    await this.prisma.$transaction(async (db) => {
      await this.answer(db, actor, messageId);
      await db.assistantMessageFeedback.deleteMany({ where: { messageId } });
      await this.missing.forget(db, messageId);
    });
  }

  async recordUnanswered(conversationId: string) {
    try {
      await this.prisma.$transaction(async (db) => {
        const answer = await db.assistantMessage.findFirst({
          where: { conversationId, role: 'ASSISTANT' },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        });
        if (!answer) return;
        const { createdAt } = answer;
        const unanswered = unansweredSearch(
          await this.turnTools(db, { conversationId, createdAt }),
        );
        if (
          !unanswered ||
          (await this.usedWorkTools(db, conversationId, createdAt))
        )
          return;
        const { phrase, message } = unanswered;
        await this.missing.record(db, message.id, phrase, message.createdAt);
      });
    } catch (error) {
      this.logger.warn(
        `Could not record an unanswered question: ${
          error instanceof Error ? error.name : 'unknown error'
        }`,
      );
    }
  }

  private async answer(
    db: Db,
    actor: TicketAuthorizationUser,
    messageId: string,
  ) {
    const [answer] = await db.$queryRaw<
      { conversationId: string; createdAt: Date; toolResult: unknown }[]
    >`
      SELECT message."conversationId", message."createdAt", message."toolResult"
      FROM "AssistantMessage" message
      JOIN "AssistantConversation" chat ON chat."id" = message."conversationId"
      WHERE message."id" = ${messageId}::uuid AND message."role" = 'ASSISTANT'
        AND chat."userId" = ${actor.id} AND chat."deletedAt" IS NULL
      FOR UPDATE OF message`;
    if (!answer) throw new NotFoundException('Answer not found');
    return answer;
  }

  private async turnTools(
    db: Db,
    { conversationId, createdAt }: { conversationId: string; createdAt: Date },
  ) {
    const question = await db.assistantMessage.findFirst({
      where: { conversationId, role: 'USER', createdAt: { lt: createdAt } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return db.assistantMessage.findMany({
      where: {
        conversationId,
        role: 'TOOL',
        createdAt: {
          lt: createdAt,
          ...(question ? { gt: question.createdAt } : {}),
        },
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        createdAt: true,
        toolName: true,
        toolResult: true,
        toolArgs: true,
      },
    });
  }

  private async usedWorkTools(db: Db, conversationId: string, until: Date) {
    return Boolean(
      await db.assistantMessage.findFirst({
        where: {
          conversationId,
          toolName: { in: [...SUPPORT_TOOLS] },
          createdAt: { lte: until },
        },
        select: { id: true },
      }),
    );
  }
}
