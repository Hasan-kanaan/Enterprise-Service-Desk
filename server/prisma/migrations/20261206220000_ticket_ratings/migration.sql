-- Requester ratings of resolved work cycles, and low-rating alerts for managers.
-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'LOW_RATING';

-- CreateTable
CREATE TABLE "TicketRating" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "cycleId" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "comment" VARCHAR(2000),
    "clearedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketRating_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TicketRating_score_check" CHECK ("score" BETWEEN 1 AND 5)
);

-- CreateIndex
CREATE UNIQUE INDEX "TicketRating_cycleId_key" ON "TicketRating"("cycleId");

-- CreateIndex
CREATE INDEX "TicketRating_ticketId_clearedAt_idx" ON "TicketRating"("ticketId", "clearedAt");

-- CreateIndex
CREATE INDEX "TicketRating_createdAt_idx" ON "TicketRating"("createdAt");

-- AddForeignKey
ALTER TABLE "TicketRating" ADD CONSTRAINT "TicketRating_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketRating" ADD CONSTRAINT "TicketRating_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "TicketWorkCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
