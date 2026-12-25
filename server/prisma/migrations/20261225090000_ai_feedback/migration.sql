CREATE TYPE "AiFeedbackReason" AS ENUM ('WRONG', 'NOT_ANSWERED', 'OUT_OF_DATE', 'OTHER');

CREATE TABLE "TicketKnowledgeSuggestionFeedback" (
    "suggestionId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "helpful" BOOLEAN NOT NULL,
    "reason" "AiFeedbackReason",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketKnowledgeSuggestionFeedback_pkey" PRIMARY KEY ("suggestionId","userId")
);

CREATE TABLE "AssistantMessageFeedback" (
    "messageId" UUID NOT NULL,
    "helpful" BOOLEAN NOT NULL,
    "reason" "AiFeedbackReason",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssistantMessageFeedback_pkey" PRIMARY KEY ("messageId")
);

CREATE TABLE "MissingArticle" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissedAt" TIMESTAMP(3),

    CONSTRAINT "MissingArticle_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MissingArticleQuestion" (
    "messageId" UUID NOT NULL,
    "missingArticleId" INTEGER NOT NULL,
    "phrase" VARCHAR(300) NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MissingArticleQuestion_pkey" PRIMARY KEY ("messageId")
);

CREATE INDEX "TicketKnowledgeSuggestionFeedback_userId_idx" ON "TicketKnowledgeSuggestionFeedback"("userId");

CREATE INDEX "TicketKnowledgeSuggestionFeedback_updatedAt_idx" ON "TicketKnowledgeSuggestionFeedback"("updatedAt");

CREATE INDEX "AssistantMessageFeedback_updatedAt_idx" ON "AssistantMessageFeedback"("updatedAt");

CREATE INDEX "MissingArticleQuestion_missingArticleId_askedAt_idx" ON "MissingArticleQuestion"("missingArticleId", "askedAt");

ALTER TABLE "TicketKnowledgeSuggestionFeedback" ADD CONSTRAINT "TicketKnowledgeSuggestionFeedback_suggestionId_fkey" FOREIGN KEY ("suggestionId") REFERENCES "TicketKnowledgeSuggestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TicketKnowledgeSuggestionFeedback" ADD CONSTRAINT "TicketKnowledgeSuggestionFeedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AssistantMessageFeedback" ADD CONSTRAINT "AssistantMessageFeedback_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AssistantMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MissingArticleQuestion" ADD CONSTRAINT "MissingArticleQuestion_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AssistantMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MissingArticleQuestion" ADD CONSTRAINT "MissingArticleQuestion_missingArticleId_fkey" FOREIGN KEY ("missingArticleId") REFERENCES "MissingArticle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TicketKnowledgeSuggestionFeedback" ADD CONSTRAINT "TicketKnowledgeSuggestionFeedback_reason"
  CHECK ("reason" IS NULL OR NOT "helpful");

ALTER TABLE "AssistantMessageFeedback" ADD CONSTRAINT "AssistantMessageFeedback_reason"
  CHECK ("reason" IS NULL OR NOT "helpful");
