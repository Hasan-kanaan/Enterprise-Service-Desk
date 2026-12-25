ALTER TABLE "Ticket"
    ADD COLUMN "mergedIntoId" INTEGER,
    ADD COLUMN "mergedAt" TIMESTAMP(3),
    ADD COLUMN "mergedById" INTEGER;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_not_merged_into_itself" CHECK ("mergedIntoId" <> "id");
CREATE INDEX "Ticket_mergedIntoId_idx" ON "Ticket"("mergedIntoId");
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_mergedById_fkey" FOREIGN KEY ("mergedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TicketWorkCycle" ADD COLUMN "resolvedWithCycleId" INTEGER;
CREATE INDEX "TicketWorkCycle_resolvedWithCycleId_idx" ON "TicketWorkCycle"("resolvedWithCycleId");
ALTER TABLE "TicketWorkCycle" ADD CONSTRAINT "TicketWorkCycle_resolvedWithCycleId_fkey" FOREIGN KEY ("resolvedWithCycleId") REFERENCES "TicketWorkCycle"("id") ON DELETE SET NULL ON UPDATE CASCADE;
DROP TRIGGER "TicketWorkCycle_requester_activity_original" ON "TicketWorkCycle";
ALTER TABLE "TicketWorkCycle" DROP COLUMN "originalResolvedAt";

ALTER TABLE "TicketMessage" ADD COLUMN "copyOfId" INTEGER;
CREATE INDEX "TicketMessage_copyOfId_idx" ON "TicketMessage"("copyOfId");
ALTER TABLE "TicketMessage" ADD CONSTRAINT "TicketMessage_copyOfId_fkey" FOREIGN KEY ("copyOfId") REFERENCES "TicketMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "TicketEvent"
    ADD COLUMN "fromMergedIntoId" INTEGER,
    ADD COLUMN "toMergedIntoId" INTEGER;
CREATE INDEX "TicketEvent_fromMergedIntoId_idx" ON "TicketEvent"("fromMergedIntoId");
CREATE INDEX "TicketEvent_toMergedIntoId_idx" ON "TicketEvent"("toMergedIntoId");
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_fromMergedIntoId_fkey" FOREIGN KEY ("fromMergedIntoId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_toMergedIntoId_fkey" FOREIGN KEY ("toMergedIntoId") REFERENCES "Ticket"("id") ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "Ticket" t SET "mergedIntoId" = l."toTicketId", "mergedAt" = l."createdAt", "mergedById" = l."createdById"
FROM "TicketLink" l
WHERE l."fromTicketId" = t."id" AND l."type" = 'DUPLICATE_OF';
DELETE FROM "TicketLink" WHERE "type" = 'DUPLICATE_OF';
DROP INDEX "TicketLink_one_duplicate_key";
DROP INDEX "TicketLink_one_cause_key";
DROP INDEX "TicketLink_toTicketId_type_idx";
ALTER TYPE "TicketLinkType" RENAME TO "TicketLinkType_old";
CREATE TYPE "TicketLinkType" AS ENUM ('RELATED', 'CAUSED_BY');
ALTER TABLE "TicketLink" ALTER COLUMN "type" TYPE "TicketLinkType" USING ("type"::text::"TicketLinkType");
DROP TYPE "TicketLinkType_old";
CREATE UNIQUE INDEX "TicketLink_one_cause_key" ON "TicketLink"("fromTicketId") WHERE "type" = 'CAUSED_BY';
CREATE INDEX "TicketLink_toTicketId_type_idx" ON "TicketLink"("toTicketId", "type");

ALTER TYPE "NotificationType" RENAME TO "NotificationType_old";
CREATE TYPE "NotificationType" AS ENUM (
    'PRIMARY_AGENT_ASSIGNED',
    'SUBTASK_ASSIGNED',
    'REQUESTER_MESSAGE',
    'SUPPORT_MESSAGE',
    'WAITING_FOR_EMPLOYEE',
    'RESOLVED',
    'REOPENED',
    'AUTO_CLOSE_WARNING',
    'WAITING_REMINDER',
    'LOW_RATING',
    'CLOSED_NO_RESPONSE',
    'WAITING_CLOSE_WARNING',
    'CLOSED_AUTOMATICALLY',
    'WATCHER_ADDED',
    'TICKET_MERGED',
    'SLA_BREACHED',
    'LINE_MANAGERS_CHANGED',
    'TICKET_DECLINED',
    'APPROVAL_REQUESTED',
    'APPROVAL_REMINDER',
    'APPROVAL_ESCALATED',
    'APPROVAL_GRANTED',
    'APPROVAL_STILL_WAITING',
    'APPROVAL_WITHDRAWN',
    'APPROVAL_DECIDED',
    'APPROVED_TICKET_DECLINED',
    'BACKUP_FAILED',
    'APPROVAL_ADMIN_APPROVED',
    'APPROVAL_ADMIN_SKIPPED',
    'APPROVAL_ADMIN_ACTED',
    'APPROVAL_QUESTION',
    'APPROVAL_QUESTION_REMINDER',
    'APPROVAL_ANSWERED',
    'DATA_EXPORT_REQUESTED',
    'TICKET_UNMERGED',
    'REQUEST_WATCHER_ADDED',
    'TICKET_REACHED_TEAM',
    'SUBTASK_REACHED_TEAM',
    'PRIMARY_AGENT_UNASSIGNED',
    'SUBTASK_UNASSIGNED',
    'REQUESTER_CANCELLED',
    'REQUESTER_CLOSED'
);
ALTER TABLE "Notification" ALTER COLUMN "type" TYPE "NotificationType" USING (
    CASE "type"::text
        WHEN 'CLOSED_DUPLICATE' THEN 'TICKET_MERGED'
        WHEN 'DUPLICATE_ORIGINAL_DONE' THEN 'RESOLVED'
        WHEN 'DUPLICATE_ORIGINAL_WITHDRAWN' THEN 'TICKET_UNMERGED'
        ELSE "type"::text
    END::"NotificationType"
);
DELETE FROM "NotificationPreference" WHERE "type" = 'DUPLICATE_ORIGINAL_DONE';
ALTER TABLE "NotificationPreference" ALTER COLUMN "type" TYPE "NotificationType" USING (
    CASE "type"::text
        WHEN 'CLOSED_DUPLICATE' THEN 'TICKET_MERGED'
        WHEN 'DUPLICATE_ORIGINAL_DONE' THEN 'RESOLVED'
        WHEN 'DUPLICATE_ORIGINAL_WITHDRAWN' THEN 'TICKET_UNMERGED'
        ELSE "type"::text
    END::"NotificationType"
);
DROP TYPE "NotificationType_old";

DROP INDEX "Ticket_currentDueAt_id_idx";
ALTER TABLE "Ticket" DROP COLUMN "currentDueAt";
ALTER TABLE "Ticket" ADD COLUMN "currentDueAt" TIMESTAMP(3) GENERATED ALWAYS AS (
    CASE
        WHEN "mergedIntoId" IS NULL AND "status" IN ('NEW', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED') THEN
            CASE WHEN "firstRespondedAt" IS NULL
                THEN "firstResponseDueAt"
                ELSE "resolutionDueAt"
            END
    END
) STORED;
CREATE INDEX "Ticket_currentDueAt_id_idx" ON "Ticket"("currentDueAt", "id");

CREATE OR REPLACE FUNCTION "TicketLiveSignal"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    row_data jsonb;
    ticket_id integer;
    main_id integer;
    old_main_id integer;
BEGIN
    IF TG_OP = 'DELETE' THEN
        row_data := to_jsonb(OLD);
    ELSE
        row_data := to_jsonb(NEW);
    END IF;
    IF TG_TABLE_NAME = 'Ticket' THEN
        ticket_id := (row_data ->> 'id')::integer;
    ELSE
        ticket_id := (row_data ->> 'ticketId')::integer;
    END IF;
    IF ticket_id IS NULL AND TG_TABLE_NAME = 'Attachment' THEN
        SELECT m."ticketId" INTO ticket_id FROM "TicketMessage" m
        WHERE m."id" = (row_data ->> 'messageId')::integer;
        IF ticket_id IS NULL THEN
            SELECT n."ticketId" INTO ticket_id FROM "TicketInternalNote" n
            WHERE n."id" = (row_data ->> 'internalNoteId')::integer;
        END IF;
    END IF;
    IF ticket_id IS NOT NULL THEN
        PERFORM pg_notify('ticket_changed', ticket_id::text);
        IF TG_TABLE_NAME = 'Ticket' THEN
            main_id := (row_data ->> 'mergedIntoId')::integer;
            IF TG_OP = 'UPDATE' THEN
                old_main_id := (to_jsonb(OLD) ->> 'mergedIntoId')::integer;
                IF row_data ->> 'status' IS DISTINCT FROM to_jsonb(OLD) ->> 'status' THEN
                    PERFORM pg_notify('ticket_changed', m."id"::text)
                    FROM "Ticket" m WHERE m."mergedIntoId" = ticket_id;
                END IF;
            END IF;
        ELSE
            SELECT t."mergedIntoId" INTO main_id FROM "Ticket" t WHERE t."id" = ticket_id;
        END IF;
        IF main_id IS NOT NULL THEN
            PERFORM pg_notify('ticket_changed', main_id || ':staff');
        END IF;
        IF old_main_id IS DISTINCT FROM main_id AND old_main_id IS NOT NULL THEN
            PERFORM pg_notify('ticket_changed', old_main_id || ':staff');
        END IF;
    END IF;
    RETURN NULL;
END
$fn$;

CREATE OR REPLACE FUNCTION "TicketEventImmutable"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF EXISTS (SELECT 1 FROM "Ticket" WHERE "id" = OLD."ticketId")
            AND (OLD."subtaskId" IS NULL
                OR EXISTS (SELECT 1 FROM "Subtask" WHERE "id" = OLD."subtaskId"))
            AND (OLD."cycleId" IS NULL
                OR EXISTS (SELECT 1 FROM "TicketWorkCycle" WHERE "id" = OLD."cycleId")) THEN
            RAISE EXCEPTION 'Ticket events are immutable' USING ERRCODE = '55000';
        END IF;
        RETURN OLD;
    END IF;
    IF ROW(NEW."id", NEW."ticketId", NEW."cycleId", NEW."subtaskId", NEW."fromStatus", NEW."toStatus",
           NEW."fromSubtaskStatus", NEW."toSubtaskStatus", NEW."fromPriority", NEW."toPriority", NEW."createdAt")
        IS DISTINCT FROM ROW(OLD."id", OLD."ticketId", OLD."cycleId", OLD."subtaskId", OLD."fromStatus", OLD."toStatus",
           OLD."fromSubtaskStatus", OLD."toSubtaskStatus", OLD."fromPriority", OLD."toPriority", OLD."createdAt")
        OR (NEW."messageId" IS NOT NULL AND NEW."messageId" IS DISTINCT FROM OLD."messageId")
        OR (NEW."fromTeamId" IS NOT NULL AND NEW."fromTeamId" IS DISTINCT FROM OLD."fromTeamId")
        OR (NEW."toTeamId" IS NOT NULL AND NEW."toTeamId" IS DISTINCT FROM OLD."toTeamId")
        OR (NEW."fromAgentId" IS NOT NULL AND NEW."fromAgentId" IS DISTINCT FROM OLD."fromAgentId")
        OR (NEW."toAgentId" IS NOT NULL AND NEW."toAgentId" IS DISTINCT FROM OLD."toAgentId")
        OR (NEW."fromMergedIntoId" IS NOT NULL AND NEW."fromMergedIntoId" IS DISTINCT FROM OLD."fromMergedIntoId")
        OR (NEW."toMergedIntoId" IS NOT NULL AND NEW."toMergedIntoId" IS DISTINCT FROM OLD."toMergedIntoId")
        OR (NEW."reason" IS NOT NULL AND NEW."reason" IS DISTINCT FROM OLD."reason")
        OR (NEW."changedById" IS NOT NULL AND NEW."changedById" IS DISTINCT FROM OLD."changedById"
            AND NOT (OLD."changedById" IS NOT NULL AND EXISTS (
                SELECT 1 FROM "User" WHERE "id" = NEW."changedById" AND "systemAccount" IS NOT NULL))) THEN
        RAISE EXCEPTION 'Ticket events are immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END
$fn$;

CREATE OR REPLACE FUNCTION "TicketEventFromTicket"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    before "Ticket";
    merge_changed boolean := false;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        before := OLD;
        merge_changed := NEW."mergedIntoId" IS DISTINCT FROM OLD."mergedIntoId"
            AND (NEW."mergedIntoId" IS NOT NULL
                OR EXISTS (SELECT 1 FROM "Ticket" WHERE "id" = OLD."mergedIntoId"));
        IF NEW."status" = OLD."status"
            AND NEW."priority" = OLD."priority"
            AND NEW."assignedTeamId" IS NOT DISTINCT FROM OLD."assignedTeamId"
            AND NEW."assignedAgentId" IS NOT DISTINCT FROM OLD."assignedAgentId"
            AND NOT merge_changed THEN
            RETURN NULL;
        END IF;
    END IF;
    INSERT INTO "TicketEvent" (
        "ticketId", "cycleId", "messageId", "fromStatus", "toStatus", "fromPriority", "toPriority",
        "fromTeamId", "toTeamId", "fromAgentId", "toAgentId", "fromMergedIntoId", "toMergedIntoId", "reason", "changedById", "createdAt")
    VALUES (
        NEW."id",
        (SELECT c."id" FROM "TicketWorkCycle" c WHERE c."ticketId" = NEW."id"
            ORDER BY c."sequenceNumber" DESC LIMIT 1),
        NULLIF(current_setting('esd.event_message_id', true), '')::integer,
        CASE WHEN NEW."status" IS DISTINCT FROM before."status" THEN before."status" END,
        CASE WHEN NEW."status" IS DISTINCT FROM before."status" THEN NEW."status" END,
        CASE WHEN TG_OP = 'UPDATE' AND NEW."priority" <> before."priority" THEN before."priority" END,
        CASE WHEN TG_OP = 'UPDATE' AND NEW."priority" <> before."priority" THEN NEW."priority" END,
        CASE WHEN NEW."assignedTeamId" IS DISTINCT FROM before."assignedTeamId" THEN (SELECT "id" FROM "Team" WHERE "id" = before."assignedTeamId") END,
        CASE WHEN NEW."assignedTeamId" IS DISTINCT FROM before."assignedTeamId" THEN NEW."assignedTeamId" END,
        CASE WHEN NEW."assignedAgentId" IS DISTINCT FROM before."assignedAgentId" THEN (SELECT "id" FROM "User" WHERE "id" = before."assignedAgentId") END,
        CASE WHEN NEW."assignedAgentId" IS DISTINCT FROM before."assignedAgentId" THEN NEW."assignedAgentId" END,
        CASE WHEN merge_changed THEN before."mergedIntoId" END,
        CASE WHEN merge_changed THEN NEW."mergedIntoId" END,
        NULLIF(current_setting('esd.event_reason', true), ''),
        NULLIF(current_setting('esd.actor_id', true), '')::integer,
        clock_timestamp() AT TIME ZONE 'UTC');
    PERFORM set_config('esd.event_reason', '', true), set_config('esd.event_message_id', '', true);
    RETURN NULL;
END
$fn$;

DROP TRIGGER "Ticket_event_update" ON "Ticket";
CREATE TRIGGER "Ticket_event_update"
    AFTER UPDATE OF "status", "priority", "assignedTeamId", "assignedAgentId", "mergedIntoId" ON "Ticket"
    FOR EACH ROW EXECUTE FUNCTION "TicketEventFromTicket"();
