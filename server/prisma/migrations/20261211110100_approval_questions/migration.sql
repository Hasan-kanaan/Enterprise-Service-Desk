-- An approver asks the requester a question before deciding.

CREATE TABLE "TicketApprovalQuestion" (
    "id" SERIAL NOT NULL,
    "approvalId" INTEGER NOT NULL,
    "approverId" INTEGER NOT NULL,
    "askedById" INTEGER NOT NULL,
    "question" VARCHAR(2000) NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL,
    "answer" VARCHAR(2000),
    "answeredAt" TIMESTAMP(3),
    "answeredById" INTEGER,
    "closedAt" TIMESTAMP(3),
    "remindersSent" INTEGER NOT NULL DEFAULT 0,
    "lastRemindedAt" TIMESTAMP(3),
    CONSTRAINT "TicketApprovalQuestion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TicketApprovalQuestion_answered" CHECK (
      ("answer" IS NULL) = ("answeredAt" IS NULL) AND ("answer" IS NULL) = ("answeredById" IS NULL)
    ),
    CONSTRAINT "TicketApprovalQuestion_open_or_closed" CHECK ("answeredAt" IS NULL OR "closedAt" IS NULL)
);

ALTER TABLE "TicketApprovalQuestion" ADD CONSTRAINT "TicketApprovalQuestion_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "TicketApproval"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketApprovalQuestion" ADD CONSTRAINT "TicketApprovalQuestion_approverId_fkey" FOREIGN KEY ("approverId") REFERENCES "TicketApprover"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketApprovalQuestion" ADD CONSTRAINT "TicketApprovalQuestion_askedById_fkey" FOREIGN KEY ("askedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TicketApprovalQuestion" ADD CONSTRAINT "TicketApprovalQuestion_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "TicketApprovalQuestion_approvalId_id_idx" ON "TicketApprovalQuestion"("approvalId", "id");
-- One open question per approver at a time.
CREATE UNIQUE INDEX "TicketApprovalQuestion_one_open" ON "TicketApprovalQuestion"("approverId")
  WHERE "answeredAt" IS NULL AND "closedAt" IS NULL;

-- When the asking approver's reminder and escalation clock restarted (after an answer).
ALTER TABLE "TicketApprover" ADD COLUMN "clockStartedAt" TIMESTAMP(3);
