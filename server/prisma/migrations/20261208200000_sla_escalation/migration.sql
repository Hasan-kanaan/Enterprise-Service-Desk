-- Escalate missed response targets: tell the team lead, then the manager.
ALTER TYPE "NotificationType" ADD VALUE 'SLA_BREACHED';
ALTER TYPE "NotificationType" ADD VALUE 'SLA_ESCALATED';

CREATE TYPE "SlaEscalationLevel" AS ENUM ('TEAM_LEAD', 'MANAGER');

ALTER TABLE "SystemSettings" ADD COLUMN "slaManagerEscalationHours" INTEGER NOT NULL DEFAULT 4;

CREATE TABLE "TicketSlaEscalation" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "level" "SlaEscalationLevel" NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TicketSlaEscalation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TicketSlaEscalation_ticketId_level_createdAt_idx"
    ON "TicketSlaEscalation"("ticketId", "level", "createdAt");

ALTER TABLE "TicketSlaEscalation" ADD CONSTRAINT "TicketSlaEscalation_ticketId_fkey"
    FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Deadlines already missed before this feature count as escalated, so the
-- first sweep does not flood leads and managers with old tickets. A step
-- dated now only covers deadlines up to now, so later ones still escalate
-- (this also covers due times the start-up backfill fills in the past).
INSERT INTO "TicketSlaEscalation" ("ticketId", "level", "dueAt")
SELECT t."id", l."level", COALESCE(t."currentDueAt", CURRENT_TIMESTAMP)
FROM "Ticket" t
CROSS JOIN (VALUES ('TEAM_LEAD'::"SlaEscalationLevel"), ('MANAGER'::"SlaEscalationLevel")) AS l("level")
WHERE t."status" IN ('NEW', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'WAITING_FOR_EMPLOYEE')
  AND (t."currentDueAt" IS NULL OR t."currentDueAt" <= CURRENT_TIMESTAMP);
