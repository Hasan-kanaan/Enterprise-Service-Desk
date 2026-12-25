ALTER TABLE "Ticket" ADD COLUMN "requesterActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Ticket" DISABLE TRIGGER "Ticket_live_signal";
UPDATE "Ticket" t SET "requesterActivityAt" = GREATEST(
    t."createdAt",
    t."approvedAt",
    t."waitingSince",
    t."resolvedAt",
    t."closedAt",
    (SELECT max(GREATEST(c."startedAt", c."endedAt", c."closedAt", c."originalResolvedAt")) FROM "TicketWorkCycle" c WHERE c."ticketId" = t."id"),
    (SELECT max(GREATEST(m."createdAt", m."editedAt", m."deletedAt")) FROM "TicketMessage" m WHERE m."ticketId" = t."id"),
    (SELECT max(a."createdAt") FROM "Attachment" a WHERE a."ticketId" = t."id" AND a."internalNoteId" IS NULL AND NOT a."retentionRemoved"),
    (SELECT max(f."createdAt") FROM "TicketFormSubmission" f WHERE f."ticketId" = t."id"),
    (SELECT max(p."createdAt") FROM "TicketPriorityChange" p WHERE p."ticketId" = t."id"),
    (SELECT max(w."createdAt") FROM "TicketWatcher" w WHERE w."ticketId" = t."id"),
    (SELECT max(GREATEST(v."requestedAt", v."decidedAt")) FROM "TicketApproval" v WHERE v."ticketId" = t."id"),
    (SELECT max(r."decidedAt") FROM "TicketApprover" r JOIN "TicketApproval" v ON v."id" = r."approvalId" WHERE v."ticketId" = t."id"),
    (SELECT max(GREATEST(q."askedAt", q."answeredAt", q."closedAt")) FROM "TicketApprovalQuestion" q JOIN "TicketApproval" v ON v."id" = q."approvalId" WHERE v."ticketId" = t."id")
);
ALTER TABLE "Ticket" ENABLE TRIGGER "Ticket_live_signal";

CREATE FUNCTION "TicketRequesterActivityTouch"() RETURNS trigger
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
        OR NEW."allRegions" IS DISTINCT FROM OLD."allRegions"
        OR NEW."allDepartments" IS DISTINCT FROM OLD."allDepartments"
    THEN
        NEW."requesterActivityAt" := GREATEST(OLD."requesterActivityAt", now() AT TIME ZONE 'UTC');
    END IF;
    RETURN NEW;
END
$fn$;

CREATE TRIGGER "Ticket_requester_activity"
    BEFORE UPDATE ON "Ticket"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityTouch"();

CREATE FUNCTION "TicketRequesterActivityFromChild"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    row_data jsonb;
    ticket_id integer;
    at timestamp(3) := now() AT TIME ZONE 'UTC';
BEGIN
    IF TG_OP = 'DELETE' THEN
        row_data := to_jsonb(OLD);
    ELSE
        row_data := to_jsonb(NEW);
    END IF;
    IF TG_TABLE_NAME = 'Attachment' AND (row_data ->> 'internalNoteId') IS NOT NULL THEN
        RETURN NULL;
    END IF;
    ticket_id := (row_data ->> 'ticketId')::integer;
    IF ticket_id IS NULL AND TG_TABLE_NAME = 'Attachment' THEN
        SELECT m."ticketId" INTO ticket_id FROM "TicketMessage" m
        WHERE m."id" = (row_data ->> 'messageId')::integer;
    END IF;
    IF ticket_id IS NULL AND TG_TABLE_NAME IN ('TicketApprover', 'TicketApprovalQuestion') THEN
        SELECT v."ticketId" INTO ticket_id FROM "TicketApproval" v
        WHERE v."id" = (row_data ->> 'approvalId')::integer;
    END IF;
    UPDATE "Ticket"
    SET "requesterActivityAt" = at
    WHERE "id" = ticket_id
      AND "requesterActivityAt" < at;
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "TicketMessage_requester_activity_added"
    AFTER INSERT ON "TicketMessage"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketMessage_requester_activity_changed"
    AFTER UPDATE ON "TicketMessage"
    FOR EACH ROW WHEN (OLD."editedAt" IS DISTINCT FROM NEW."editedAt" OR OLD."deletedAt" IS DISTINCT FROM NEW."deletedAt") EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketApproval_requester_activity_added"
    AFTER INSERT ON "TicketApproval"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketApproval_requester_activity_changed"
    AFTER UPDATE ON "TicketApproval"
    FOR EACH ROW WHEN (OLD."decidedAt" IS DISTINCT FROM NEW."decidedAt") EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketApprovalQuestion_requester_activity_added"
    AFTER INSERT ON "TicketApprovalQuestion"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketApprovalQuestion_requester_activity_changed"
    AFTER UPDATE ON "TicketApprovalQuestion"
    FOR EACH ROW WHEN (OLD."answeredAt" IS DISTINCT FROM NEW."answeredAt" OR OLD."closedAt" IS DISTINCT FROM NEW."closedAt") EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketRating_requester_activity_added"
    AFTER INSERT ON "TicketRating"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketRating_requester_activity_changed"
    AFTER UPDATE ON "TicketRating"
    FOR EACH ROW WHEN (OLD."score" IS DISTINCT FROM NEW."score" OR OLD."comment" IS DISTINCT FROM NEW."comment") EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketApprover_requester_activity_decided"
    AFTER UPDATE ON "TicketApprover"
    FOR EACH ROW WHEN (OLD."decidedAt" IS DISTINCT FROM NEW."decidedAt") EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketWorkCycle_requester_activity_original"
    AFTER UPDATE ON "TicketWorkCycle"
    FOR EACH ROW WHEN (OLD."originalResolvedAt" IS DISTINCT FROM NEW."originalResolvedAt") EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "Attachment_requester_activity_added"
    AFTER INSERT ON "Attachment"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "Attachment_requester_activity_removed"
    AFTER UPDATE ON "Attachment"
    FOR EACH ROW WHEN (OLD."deletedAt" IS DISTINCT FROM NEW."deletedAt" AND NOT NEW."retentionRemoved") EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketWatcher_requester_activity"
    AFTER INSERT OR DELETE ON "TicketWatcher"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketTagOnTicket_requester_activity"
    AFTER INSERT OR DELETE ON "TicketTagOnTicket"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketRegion_requester_activity"
    AFTER INSERT OR DELETE ON "TicketRegion"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketDepartment_requester_activity"
    AFTER INSERT OR DELETE ON "TicketDepartment"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();

CREATE TRIGGER "TicketFormSubmission_requester_activity"
    AFTER INSERT ON "TicketFormSubmission"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();
