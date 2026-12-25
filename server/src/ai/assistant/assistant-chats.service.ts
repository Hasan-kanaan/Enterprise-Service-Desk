import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { rankByKeywords } from '../../common/search/keyword-ranking';
import { TicketAuthorizationUser } from '../../tickets/ticket-authorization.types';
import { redact } from '../ai-contract';
import { withdrawnSearches } from './assistant-documents';
import { ASSISTANT_LIMITS, localTime } from './assistant.contract';

const CHAT_SEARCH_COVERAGE = 0.25;

type Draft = {
  kind: 'REQUEST' | 'REPLY';
  status: 'PROPOSED' | 'CREATED' | 'SENT' | 'DISCARDED';
  ticketId: number | null;
  payload: unknown;
};

const draftSelect = {
  kind: true,
  status: true,
  ticketId: true,
  payload: true,
} as const;

export function draftOutcome({ kind, status, ticketId, payload }: Draft) {
  const title = (payload as { title?: unknown } | null)?.title;
  const outcome =
    status === 'DISCARDED'
      ? 'discarded'
      : status === 'PROPOSED'
        ? 'not sent yet'
        : kind === 'REPLY'
          ? `sent on request ${ticketId ?? '(no longer exists)'}`
          : `sent as request ${ticketId ?? '(no longer exists)'}`;
  return {
    draft: kind === 'REPLY' ? 'reply' : 'new request',
    ...(kind === 'REPLY' && ticketId ? { requestId: ticketId } : {}),
    title: typeof title === 'string' ? redact(title, 200) : null,
    outcome,
  };
}

@Injectable()
export class AssistantChatsService {
  constructor(private readonly prisma: PrismaService) {}

  async draftOutcomes(conversationId: string) {
    const drafts = await this.prisma.assistantTicketDraft.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: ASSISTANT_LIMITS.draftOutcomes,
      select: draftSelect,
    });
    return drafts.reverse().map(draftOutcome);
  }

  async older(
    actor: TicketAuthorizationUser,
    currentId: string,
    query?: string,
  ) {
    const ranked = query ? await this.search(actor.id, currentId, query) : null;
    if (ranked && !ranked.length) return [];
    const chats = await this.prisma.assistantConversation.findMany({
      where: {
        userId: actor.id,
        deletedAt: null,
        messages: { some: { role: 'USER' } },
        id: { not: currentId, ...(ranked ? { in: ranked } : {}) },
      },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      take: ASSISTANT_LIMITS.olderChats,
      select: {
        id: true,
        title: true,
        summary: true,
        lastMessageAt: true,
        drafts: {
          orderBy: { createdAt: 'asc' },
          take: ASSISTANT_LIMITS.draftOutcomes,
          select: draftSelect,
        },
      },
    });
    if (ranked)
      chats.sort((a, b) => ranked.indexOf(a.id) - ranked.indexOf(b.id));
    const withdrawn = new Set(
      (
        await withdrawnSearches(this.prisma, {
          conversationId: { in: chats.map(({ id }) => id) },
        })
      ).map(({ conversationId }) => conversationId),
    );
    return chats.map((chat) => ({
      id: chat.id,
      title: chat.title ? redact(chat.title, 120) : null,
      lastMessage: localTime(chat.lastMessageAt),
      summary: withdrawn.has(chat.id) ? null : chat.summary,
      drafts: chat.drafts.map(draftOutcome),
    }));
  }

  private async search(userId: number, currentId: string, query: string) {
    const chats = Prisma.sql`
      FROM "AssistantConversation" chat
      WHERE chat."userId" = ${userId}
        AND chat."deletedAt" IS NULL
        AND chat."id" <> ${currentId}::uuid`;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(
      rankByKeywords({
        text: query,
        entries: Prisma.sql`
          SELECT chat."id" AS id,
                 to_tsvector('english', coalesce(chat."title", '')) AS title,
                 ''::tsvector AS heading,
                 to_tsvector('english', coalesce(chat."summary", '')) AS body
          ${chats}`,
        vocabulary: Prisma.sql`(
          SELECT DISTINCT part.lexeme AS word
          FROM (SELECT chat."title", chat."summary" ${chats}) known
          CROSS JOIN LATERAL unnest(to_tsvector('simple',
            coalesce(known."title", '') || ' ' || coalesce(known."summary", '')
          )) part
        )`,
        minCoverage: CHAT_SEARCH_COVERAGE,
        limit: ASSISTANT_LIMITS.olderChats,
      }),
    );
    return rows.map(({ id }) => id);
  }
}
