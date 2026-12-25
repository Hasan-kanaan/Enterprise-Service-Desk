import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { paged, pageWindow } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { ListMissingArticlesQuery, periodStart } from './missing-articles.dto';

type UnsourcedTicket = {
  ticketId: number;
  title: string;
  category: string;
  at: Date;
  noSource: boolean;
};

const listed = (from: Date) => Prisma.sql`
WITH latest AS (
  SELECT DISTINCT ON (main.id) main.id AS "ticketId", main.title, main."categoryId",
    suggestion.id AS "suggestionId", suggestion."ticketId" AS "suggestedOn",
    suggestion.citations, suggestion."createdAt", jsonb_array_length(suggestion.citations) = 0 AS "noSource"
  FROM "TicketKnowledgeSuggestion" suggestion
  JOIN "Ticket" ticket ON ticket.id = suggestion."ticketId"
  JOIN "Ticket" main ON main.id = COALESCE(ticket."mergedIntoId", ticket.id)
  WHERE ticket.status <> 'PENDING_APPROVAL' AND main.status <> 'PENDING_APPROVAL'
    AND ticket."anonymizedAt" IS NULL AND main."anonymizedAt" IS NULL
  ORDER BY main.id, (ticket.id = main.id) DESC, suggestion."createdAt" DESC, suggestion.id DESC
), listed AS (
  SELECT latest."ticketId", latest.title, latest."categoryId", latest."noSource",
    CASE WHEN latest."noSource" THEN latest."createdAt" ELSE vote.at END AS at
  FROM latest
  CROSS JOIN LATERAL (
    SELECT max(feedback."updatedAt") AS at FROM "TicketKnowledgeSuggestionFeedback" feedback
    WHERE feedback."suggestionId" = latest."suggestionId" AND NOT feedback.helpful
      AND feedback.reason IN ('NOT_ANSWERED', 'OUT_OF_DATE')
  ) vote
  WHERE (latest."noSource" OR vote.at IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM "TicketKnowledgeSuggestion" dismissed
      WHERE dismissed."ticketId" = latest."suggestedOn" AND dismissed."dismissedAt" IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(latest.citations) citation
      JOIN "CompanyKnowledgeDocument" document ON document.id = (citation->>'documentId')::int
      WHERE document.audience = 'ADMINS')
), shown AS (
  SELECT * FROM listed WHERE at >= ${from}
)`;

@Injectable()
export class UnsourcedTicketsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: ListMissingArticlesQuery) {
    const window = pageWindow(query);
    const tickets = listed(periodStart(query.days));
    const [{ total }] = await this.prisma.$queryRaw<{ total: number }[]>`
      ${tickets} SELECT count(*)::int AS total FROM shown`;
    const items = await this.prisma.$queryRaw<UnsourcedTicket[]>`
      ${tickets}
      SELECT shown."ticketId", shown.title, category.name AS category, shown.at, shown."noSource"
      FROM shown JOIN "TicketCategory" category ON category.id = shown."categoryId"
      ORDER BY shown.at DESC, shown."ticketId" DESC
      LIMIT ${window.take} OFFSET ${window.skip}`;
    return paged(items, total, window);
  }

  async setDismissed(ticketId: number, dismissed: boolean) {
    const { count } = await this.prisma.ticketKnowledgeSuggestion.updateMany({
      where: {
        ticket: {
          status: { not: 'PENDING_APPROVAL' },
          OR: [{ id: ticketId }, { mergedIntoId: ticketId }],
        },
      },
      data: { dismissedAt: dismissed ? new Date() : null },
    });
    if (!count) throw new NotFoundException('Ticket not found');
  }
}
