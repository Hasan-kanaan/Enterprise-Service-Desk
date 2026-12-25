-- An administrator approved on behalf of an approver, or skipped approval.

ALTER TABLE "TicketApprover"
  ADD COLUMN "actedById" INTEGER,
  ADD COLUMN "actedReason" VARCHAR(500),
  ADD CONSTRAINT "TicketApprover_actedById_fkey" FOREIGN KEY ("actedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "TicketApprover_acted" CHECK (("actedById" IS NULL) = ("actedReason" IS NULL)),
  ADD CONSTRAINT "TicketApprover_acted_approves" CHECK ("actedById" IS NULL OR "decision" = 'APPROVED');

ALTER TABLE "TicketApproval" ADD COLUMN "skipNote" VARCHAR(500);

-- An admin skip happens to a round that was already asked: it keeps its
-- approver source and records when it was decided.
ALTER TABLE "TicketApproval" DROP CONSTRAINT "TicketApproval_source";
ALTER TABLE "TicketApproval" ADD CONSTRAINT "TicketApproval_source" CHECK (
  ("state" = 'SKIPPED' AND "skipReason" <> 'ADMIN_SKIPPED') = ("source" IS NULL)
);
ALTER TABLE "TicketApproval" DROP CONSTRAINT "TicketApproval_decided";
ALTER TABLE "TicketApproval" ADD CONSTRAINT "TicketApproval_decided" CHECK (
  ("state" = 'PENDING' OR ("state" = 'SKIPPED' AND "skipReason" <> 'ADMIN_SKIPPED')) = ("decidedAt" IS NULL)
);
ALTER TABLE "TicketApproval" ADD CONSTRAINT "TicketApproval_admin_skip" CHECK (
  COALESCE("skipReason" = 'ADMIN_SKIPPED', false) = ("skipNote" IS NOT NULL)
  AND ("skipNote" IS NULL OR "recordedById" IS NOT NULL)
);

CREATE INDEX "TicketApproval_pending_idx" ON "TicketApproval" ("requestedAt", "id") WHERE "state" = 'PENDING';
