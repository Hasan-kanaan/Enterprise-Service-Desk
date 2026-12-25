ALTER TYPE "NotificationType" ADD VALUE 'ARTICLE_REQUESTED';
ALTER TYPE "NotificationType" ADD VALUE 'ARTICLE_NOT_USEFUL';
ALTER TYPE "NotificationType" ADD VALUE 'ARTICLE_NEEDS_PERSON';
ALTER TYPE "NotificationType" ADD VALUE 'ARTICLE_READY';
ALTER TYPE "NotificationType" ADD VALUE 'ARTICLE_SENT_BACK';
ALTER TYPE "NotificationType" ADD VALUE 'ARTICLE_REJECTED';
CREATE TYPE "TicketArticleState" AS ENUM ('OPEN', 'PUBLISHED', 'NOT_USEFUL', 'REJECTED', 'ARCHIVED', 'ENDED');

ALTER TABLE "HelpArticleVersion" ADD COLUMN "requestId" INTEGER;

CREATE TABLE "TicketArticleRequest" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "state" "TicketArticleState" NOT NULL DEFAULT 'OPEN',
    "requestedById" INTEGER,
    "writerId" INTEGER,
    "articleId" INTEGER,
    "note" VARCHAR(1000),
    "reason" VARCHAR(2000),
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketArticleRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TicketArticleRequest_ticketId_id_idx" ON "TicketArticleRequest"("ticketId", "id");

CREATE INDEX "TicketArticleRequest_writerId_state_idx" ON "TicketArticleRequest"("writerId", "state");

CREATE INDEX "TicketArticleRequest_requestedById_state_idx" ON "TicketArticleRequest"("requestedById", "state");

CREATE INDEX "TicketArticleRequest_articleId_idx" ON "TicketArticleRequest"("articleId");

CREATE UNIQUE INDEX "TicketArticleRequest_one_per_ticket" ON "TicketArticleRequest"("ticketId") WHERE "state" IN ('OPEN', 'PUBLISHED');

CREATE UNIQUE INDEX "TicketArticleRequest_one_open_per_article" ON "TicketArticleRequest"("articleId") WHERE "state" = 'OPEN';

CREATE INDEX "HelpArticleVersion_requestId_idx" ON "HelpArticleVersion"("requestId");

ALTER TABLE "HelpArticleVersion" ADD CONSTRAINT "HelpArticleVersion_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "TicketArticleRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TicketArticleRequest" ADD CONSTRAINT "TicketArticleRequest_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TicketArticleRequest" ADD CONSTRAINT "TicketArticleRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TicketArticleRequest" ADD CONSTRAINT "TicketArticleRequest_writerId_fkey" FOREIGN KEY ("writerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TicketArticleRequest" ADD CONSTRAINT "TicketArticleRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TicketArticleRequest" ADD CONSTRAINT "TicketArticleRequest_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "HelpArticle"("id") ON DELETE SET NULL ON UPDATE CASCADE;
