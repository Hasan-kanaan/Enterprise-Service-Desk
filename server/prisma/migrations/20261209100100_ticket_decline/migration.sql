ALTER TABLE "TicketWorkCycle"
  ADD COLUMN "declineSource" "DeclineSource",
  ADD COLUMN "declineCategory" "DeclineCategory",
  ADD COLUMN "declineReason" VARCHAR(2000);

-- A declined cycle carries all three details; no other cycle carries any.
ALTER TABLE "TicketWorkCycle" ADD CONSTRAINT "TicketWorkCycle_decline_details" CHECK (
  ("outcome" IS NOT DISTINCT FROM 'DECLINED') = ("declineReason" IS NOT NULL)
  AND ("declineSource" IS NULL) = ("declineReason" IS NULL)
  AND ("declineCategory" IS NULL) = ("declineReason" IS NULL)
  AND ("declineReason" IS NULL OR char_length(btrim("declineReason")) BETWEEN 10 AND 2000)
);

-- Analytics reads declines by the time they happened.
CREATE INDEX "TicketWorkCycle_declined_endedAt_idx" ON "TicketWorkCycle"("endedAt") WHERE "outcome" = 'DECLINED';
