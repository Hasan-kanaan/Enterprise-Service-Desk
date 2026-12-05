-- Saved AI answers for tickets, grounded in published Company Knowledge.
-- CreateEnum
CREATE TYPE "TicketKnowledgeSuggestionBasis" AS ENUM ('KNOWLEDGE', 'MIXED', 'GENERAL');

-- CreateTable
CREATE TABLE "TicketKnowledgeSuggestion" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "requestedById" INTEGER,
    "basis" "TicketKnowledgeSuggestionBasis" NOT NULL,
    "summary" TEXT NOT NULL,
    "points" JSONB NOT NULL,
    "citations" JSONB NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "promptVersion" VARCHAR(50) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketKnowledgeSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TicketKnowledgeSuggestion_ticketId_createdAt_idx" ON "TicketKnowledgeSuggestion"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "TicketKnowledgeSuggestion_requestedById_idx" ON "TicketKnowledgeSuggestion"("requestedById");

-- AddForeignKey
ALTER TABLE "TicketKnowledgeSuggestion" ADD CONSTRAINT "TicketKnowledgeSuggestion_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketKnowledgeSuggestion" ADD CONSTRAINT "TicketKnowledgeSuggestion_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

