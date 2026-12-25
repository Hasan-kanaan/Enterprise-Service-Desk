CREATE TABLE "TicketEvent" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "cycleId" INTEGER,
    "subtaskId" INTEGER,
    "messageId" INTEGER,
    "fromStatus" "TicketStatus",
    "toStatus" "TicketStatus",
    "fromSubtaskStatus" "SubtaskStatus",
    "toSubtaskStatus" "SubtaskStatus",
    "fromPriority" "TicketPriority",
    "toPriority" "TicketPriority",
    "fromTeamId" INTEGER,
    "toTeamId" INTEGER,
    "fromAgentId" INTEGER,
    "toAgentId" INTEGER,
    "reason" TEXT,
    "changedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TicketEvent_ticketId_createdAt_id_idx" ON "TicketEvent"("ticketId", "createdAt", "id");
CREATE INDEX "TicketEvent_cycleId_changedById_idx" ON "TicketEvent"("cycleId", "changedById");
CREATE INDEX "TicketEvent_subtaskId_idx" ON "TicketEvent"("subtaskId");
CREATE INDEX "TicketEvent_messageId_idx" ON "TicketEvent"("messageId");
CREATE INDEX "TicketEvent_changedById_idx" ON "TicketEvent"("changedById");
CREATE INDEX "TicketEvent_fromAgentId_idx" ON "TicketEvent"("fromAgentId");

ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "TicketWorkCycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_subtaskId_fkey" FOREIGN KEY ("subtaskId") REFERENCES "Subtask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "TicketMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_fromTeamId_fkey" FOREIGN KEY ("fromTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_toTeamId_fkey" FOREIGN KEY ("toTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_fromAgentId_fkey" FOREIGN KEY ("fromAgentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "TicketEvent" ADD CONSTRAINT "TicketEvent_toAgentId_fkey" FOREIGN KEY ("toAgentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE FUNCTION "TicketEventImmutable"() RETURNS trigger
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
        OR (NEW."reason" IS NOT NULL AND NEW."reason" IS DISTINCT FROM OLD."reason")
        OR (NEW."changedById" IS NOT NULL AND NEW."changedById" IS DISTINCT FROM OLD."changedById"
            AND NOT (OLD."changedById" IS NOT NULL AND EXISTS (
                SELECT 1 FROM "User" WHERE "id" = NEW."changedById" AND "systemAccount" IS NOT NULL))) THEN
        RAISE EXCEPTION 'Ticket events are immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END
$fn$;

CREATE TRIGGER "TicketEvent_immutable"
    BEFORE UPDATE OR DELETE ON "TicketEvent"
    FOR EACH ROW EXECUTE FUNCTION "TicketEventImmutable"();

CREATE FUNCTION "TicketEventFromTicket"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    before "Ticket";
BEGIN
    IF TG_OP = 'UPDATE' THEN
        before := OLD;
        IF NEW."status" = OLD."status"
            AND NEW."priority" = OLD."priority"
            AND NEW."assignedTeamId" IS NOT DISTINCT FROM OLD."assignedTeamId"
            AND NEW."assignedAgentId" IS NOT DISTINCT FROM OLD."assignedAgentId" THEN
            RETURN NULL;
        END IF;
    END IF;
    INSERT INTO "TicketEvent" (
        "ticketId", "cycleId", "messageId", "fromStatus", "toStatus", "fromPriority", "toPriority",
        "fromTeamId", "toTeamId", "fromAgentId", "toAgentId", "reason", "changedById", "createdAt")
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
        NULLIF(current_setting('esd.event_reason', true), ''),
        NULLIF(current_setting('esd.actor_id', true), '')::integer,
        clock_timestamp() AT TIME ZONE 'UTC');
    PERFORM set_config('esd.event_reason', '', true), set_config('esd.event_message_id', '', true);
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "Ticket_event_insert"
    AFTER INSERT ON "Ticket"
    FOR EACH ROW EXECUTE FUNCTION "TicketEventFromTicket"();
CREATE TRIGGER "Ticket_event_update"
    AFTER UPDATE OF "status", "priority", "assignedTeamId", "assignedAgentId" ON "Ticket"
    FOR EACH ROW EXECUTE FUNCTION "TicketEventFromTicket"();

CREATE FUNCTION "TicketEventFromSubtask"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    before "Subtask";
BEGIN
    IF TG_OP = 'UPDATE' THEN
        before := OLD;
        IF NEW."status" = OLD."status"
            AND NEW."assignedTeamId" IS NOT DISTINCT FROM OLD."assignedTeamId"
            AND NEW."assignedAgentId" IS NOT DISTINCT FROM OLD."assignedAgentId" THEN
            RETURN NULL;
        END IF;
    END IF;
    INSERT INTO "TicketEvent" (
        "ticketId", "cycleId", "subtaskId", "fromSubtaskStatus", "toSubtaskStatus",
        "fromTeamId", "toTeamId", "fromAgentId", "toAgentId", "reason", "changedById", "createdAt")
    VALUES (
        NEW."ticketId", NEW."createdInCycleId", NEW."id",
        CASE WHEN NEW."status" IS DISTINCT FROM before."status" THEN before."status" END,
        CASE WHEN NEW."status" IS DISTINCT FROM before."status" THEN NEW."status" END,
        CASE WHEN NEW."assignedTeamId" IS DISTINCT FROM before."assignedTeamId" THEN (SELECT "id" FROM "Team" WHERE "id" = before."assignedTeamId") END,
        CASE WHEN NEW."assignedTeamId" IS DISTINCT FROM before."assignedTeamId" THEN NEW."assignedTeamId" END,
        CASE WHEN NEW."assignedAgentId" IS DISTINCT FROM before."assignedAgentId" THEN (SELECT "id" FROM "User" WHERE "id" = before."assignedAgentId") END,
        CASE WHEN NEW."assignedAgentId" IS DISTINCT FROM before."assignedAgentId" THEN NEW."assignedAgentId" END,
        NULLIF(current_setting('esd.event_reason', true), ''),
        NULLIF(current_setting('esd.actor_id', true), '')::integer,
        clock_timestamp() AT TIME ZONE 'UTC');
    PERFORM set_config('esd.event_reason', '', true);
    RETURN NULL;
END
$fn$;

CREATE TRIGGER "Subtask_event_insert"
    AFTER INSERT ON "Subtask"
    FOR EACH ROW EXECUTE FUNCTION "TicketEventFromSubtask"();
CREATE TRIGGER "Subtask_event_update"
    AFTER UPDATE OF "status", "assignedTeamId", "assignedAgentId" ON "Subtask"
    FOR EACH ROW EXECUTE FUNCTION "TicketEventFromSubtask"();
