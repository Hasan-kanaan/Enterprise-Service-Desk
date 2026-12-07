-- Smarter work queues: sort by the deadline that matters now, flag tickets
-- nobody has touched for a while, and let people save filter sets.

-- The deadline that matters now. Generated, so it can never drift from the
-- response-target columns it is derived from, and it pages with a plain index.
ALTER TABLE "Ticket" ADD COLUMN "currentDueAt" TIMESTAMP(3) GENERATED ALWAYS AS (
    CASE
        WHEN "status" IN ('NEW', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED') THEN
            CASE WHEN "firstRespondedAt" IS NULL
                THEN "firstResponseDueAt"
                ELSE "resolutionDueAt"
            END
    END
) STORED;

ALTER TABLE "Ticket" ADD COLUMN "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Backfill from what already happened, without waking every live page.
ALTER TABLE "Ticket" DISABLE TRIGGER "Ticket_live_signal";
UPDATE "Ticket" t SET "lastActivityAt" = GREATEST(
    t."createdAt",
    COALESCE(t."resolvedAt", t."createdAt"),
    COALESCE(t."closedAt", t."createdAt"),
    COALESCE((SELECT max(m."createdAt") FROM "TicketMessage" m WHERE m."ticketId" = t."id"), t."createdAt"),
    COALESCE((SELECT max(n."createdAt") FROM "TicketInternalNote" n WHERE n."ticketId" = t."id"), t."createdAt"),
    COALESCE((SELECT max(c."startedAt") FROM "TicketWorkCycle" c WHERE c."ticketId" = t."id"), t."createdAt")
);
ALTER TABLE "Ticket" ENABLE TRIGGER "Ticket_live_signal";

-- Real work on the ticket row itself: status, priority, ownership, details.
-- Scheduler bookkeeping (reminders, deadlines) does not count.
CREATE FUNCTION "TicketActivityTouch"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    IF NEW."status" IS DISTINCT FROM OLD."status"
        OR NEW."priority" IS DISTINCT FROM OLD."priority"
        OR NEW."assignedManagerId" IS DISTINCT FROM OLD."assignedManagerId"
        OR NEW."assignedTeamId" IS DISTINCT FROM OLD."assignedTeamId"
        OR NEW."assignedAgentId" IS DISTINCT FROM OLD."assignedAgentId"
        OR NEW."title" IS DISTINCT FROM OLD."title"
        OR NEW."description" IS DISTINCT FROM OLD."description"
        OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId"
    THEN
        NEW."lastActivityAt" := GREATEST(OLD."lastActivityAt", now() AT TIME ZONE 'UTC');
    END IF;
    RETURN NEW;
END
$fn$;

CREATE TRIGGER "Ticket_activity"
    BEFORE UPDATE ON "Ticket"
    FOR EACH ROW EXECUTE FUNCTION "TicketActivityTouch"();

-- Messages, internal notes and subtask work count as activity on the parent.
CREATE FUNCTION "TicketActivityFromChild"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE "Ticket"
    SET "lastActivityAt" = now() AT TIME ZONE 'UTC'
    WHERE "id" = NEW."ticketId"
      AND "lastActivityAt" < now() AT TIME ZONE 'UTC';
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "TicketMessage_activity"
    AFTER INSERT ON "TicketMessage"
    FOR EACH ROW EXECUTE FUNCTION "TicketActivityFromChild"();
CREATE TRIGGER "TicketInternalNote_activity"
    AFTER INSERT ON "TicketInternalNote"
    FOR EACH ROW EXECUTE FUNCTION "TicketActivityFromChild"();
CREATE TRIGGER "Subtask_activity"
    AFTER INSERT OR UPDATE OF "status" ON "Subtask"
    FOR EACH ROW EXECUTE FUNCTION "TicketActivityFromChild"();

CREATE INDEX "Ticket_currentDueAt_id_idx" ON "Ticket"("currentDueAt", "id");
CREATE INDEX "Ticket_lastActivityAt_id_idx" ON "Ticket"("lastActivityAt", "id");

ALTER TABLE "SystemSettings" ADD COLUMN "staleTicketDays" INTEGER NOT NULL DEFAULT 3;

CREATE TABLE "SavedTicketView" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "page" VARCHAR(16) NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "filters" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SavedTicketView_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SavedTicketView_userId_page_name_key" ON "SavedTicketView"("userId", "page", "name");
CREATE INDEX "SavedTicketView_userId_page_idx" ON "SavedTicketView"("userId", "page");
ALTER TABLE "SavedTicketView" ADD CONSTRAINT "SavedTicketView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
