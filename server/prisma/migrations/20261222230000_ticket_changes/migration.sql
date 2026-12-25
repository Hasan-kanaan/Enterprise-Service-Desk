CREATE TYPE "TicketField" AS ENUM ('TITLE', 'DESCRIPTION', 'CATEGORY', 'REGIONS', 'DEPARTMENTS', 'TAGS', 'ANSWER');

CREATE TABLE "TicketChange" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "field" "TicketField" NOT NULL,
    "question" VARCHAR(120),
    "before" TEXT,
    "after" TEXT,
    "changedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TicketChange_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TicketChange_ticketId_createdAt_id_idx" ON "TicketChange"("ticketId", "createdAt", "id");
CREATE INDEX "TicketChange_changedById_idx" ON "TicketChange"("changedById");

ALTER TABLE "TicketChange" ADD CONSTRAINT "TicketChange_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketChange" ADD CONSTRAINT "TicketChange_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE FUNCTION "TicketChangeImmutable"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
    IF ROW(NEW."ticketId", NEW."field", NEW."question", NEW."before", NEW."after", NEW."createdAt")
        IS DISTINCT FROM ROW(OLD."ticketId", OLD."field", OLD."question", OLD."before", OLD."after", OLD."createdAt") THEN
        RAISE EXCEPTION 'Ticket change history is immutable' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
END
$fn$;

CREATE TRIGGER "TicketChange_immutable"
    BEFORE UPDATE ON "TicketChange"
    FOR EACH ROW EXECUTE FUNCTION "TicketChangeImmutable"();
CREATE TRIGGER "TicketChange_activity"
    AFTER INSERT ON "TicketChange"
    FOR EACH ROW EXECUTE FUNCTION "TicketActivityFromChild"();
CREATE TRIGGER "TicketChange_requester_activity"
    AFTER INSERT ON "TicketChange"
    FOR EACH ROW EXECUTE FUNCTION "TicketRequesterActivityFromChild"();
CREATE TRIGGER "TicketChange_live_signal"
    AFTER INSERT ON "TicketChange"
    FOR EACH ROW EXECUTE FUNCTION "TicketLiveSignal"();
