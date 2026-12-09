ALTER TABLE "TicketCategory" ADD COLUMN "approvalRule" "ApprovalRule";
ALTER TABLE "Department" ADD COLUMN "headUserId" INTEGER;
ALTER TABLE "Department" ADD CONSTRAINT "Department_headUserId_fkey" FOREIGN KEY ("headUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Ticket" ADD COLUMN "approvedAt" TIMESTAMP(3);

ALTER TABLE "SystemSettings"
  ADD COLUMN "approvalReminderHours" INTEGER NOT NULL DEFAULT 48,
  ADD COLUMN "approvalReminderMax" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN "approvalEscalationDays" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "SystemSettings" ADD CONSTRAINT "SystemSettings_approval_timings" CHECK (
  "approvalReminderHours" BETWEEN 1 AND 8760
  AND "approvalReminderMax" BETWEEN 0 AND 10
  AND "approvalEscalationDays" BETWEEN 1 AND 365
);

CREATE TABLE "TicketApproval" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "rule" "ApprovalRule" NOT NULL,
    "state" "TicketApprovalState" NOT NULL,
    "source" "ApproverSource",
    "skipReason" "ApprovalSkipReason",
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "recordedById" INTEGER,
    CONSTRAINT "TicketApproval_pkey" PRIMARY KEY ("id"),
    -- A skip has a reason and no approvers' source; a real round has a source.
    CONSTRAINT "TicketApproval_skip_reason" CHECK (("state" = 'SKIPPED') = ("skipReason" IS NOT NULL)),
    CONSTRAINT "TicketApproval_source" CHECK (("state" = 'SKIPPED') = ("source" IS NULL)),
    CONSTRAINT "TicketApproval_decided" CHECK (("state" IN ('PENDING', 'SKIPPED')) = ("decidedAt" IS NULL))
);

CREATE TABLE "TicketApprover" (
    "id" SERIAL NOT NULL,
    "approvalId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "slot" "ApproverSlot" NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "decision" "ApproverDecision",
    "decidedAt" TIMESTAMP(3),
    "comment" VARCHAR(2000),
    "remindersSent" INTEGER NOT NULL DEFAULT 0,
    "lastRemindedAt" TIMESTAMP(3),
    "escalatedAt" TIMESTAMP(3),
    "chainEnded" BOOLEAN NOT NULL DEFAULT false,
    "escalatedFromId" INTEGER,
    CONSTRAINT "TicketApprover_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TicketApprover_decided" CHECK (("decision" IS NULL) = ("decidedAt" IS NULL)),
    -- Escalation rows say who they came from; nobody else does.
    CONSTRAINT "TicketApprover_escalation" CHECK (("slot" = 'ESCALATION') = ("escalatedFromId" IS NOT NULL))
);

CREATE INDEX "TicketApproval_ticketId_id_idx" ON "TicketApproval"("ticketId", "id");
-- At most one approval round in progress per ticket.
CREATE UNIQUE INDEX "TicketApproval_one_pending" ON "TicketApproval"("ticketId") WHERE "state" = 'PENDING';
CREATE INDEX "TicketApprover_userId_decision_idx" ON "TicketApprover"("userId", "decision");
CREATE UNIQUE INDEX "TicketApprover_approvalId_userId_key" ON "TicketApprover"("approvalId", "userId");

ALTER TABLE "TicketApproval" ADD CONSTRAINT "TicketApproval_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketApproval" ADD CONSTRAINT "TicketApproval_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TicketApprover" ADD CONSTRAINT "TicketApprover_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "TicketApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketApprover" ADD CONSTRAINT "TicketApprover_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TicketApprover" ADD CONSTRAINT "TicketApprover_escalatedFromId_fkey" FOREIGN KEY ("escalatedFromId") REFERENCES "TicketApprover"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An approver's decline is text only; support's has a category.
ALTER TABLE "TicketWorkCycle" DROP CONSTRAINT "TicketWorkCycle_decline_details";
ALTER TABLE "TicketWorkCycle" ADD CONSTRAINT "TicketWorkCycle_decline_details" CHECK (
  ("outcome" IS NOT DISTINCT FROM 'DECLINED') = ("declineReason" IS NOT NULL)
  AND ("declineSource" IS NULL) = ("declineReason" IS NULL)
  AND ("declineCategory" IS NOT NULL) = ("declineSource" IS NOT DISTINCT FROM 'SUPPORT')
  AND ("declineReason" IS NULL OR char_length(btrim("declineReason")) BETWEEN 10 AND 2000)
);
