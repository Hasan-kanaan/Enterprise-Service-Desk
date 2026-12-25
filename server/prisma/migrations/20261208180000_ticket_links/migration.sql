-- Links between tickets: related, duplicate of, caused by (major incidents).
CREATE TYPE "TicketLinkType" AS ENUM ('RELATED', 'DUPLICATE_OF', 'CAUSED_BY');
-- A duplicate closes without being resolved, like a no-response close.
ALTER TYPE "TicketCloseSource" ADD VALUE 'DUPLICATE';
ALTER TYPE "NotificationType" ADD VALUE 'CLOSED_DUPLICATE';

CREATE TABLE "TicketLink" (
    "id" SERIAL NOT NULL,
    "fromTicketId" INTEGER NOT NULL,
    "toTicketId" INTEGER NOT NULL,
    "type" "TicketLinkType" NOT NULL,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TicketLink_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TicketLink_not_self" CHECK ("fromTicketId" <> "toTicketId")
);
-- One link per pair of tickets, whichever way round.
CREATE UNIQUE INDEX "TicketLink_pair_key" ON "TicketLink"
    (LEAST("fromTicketId", "toTicketId"), GREATEST("fromTicketId", "toTicketId"));
-- A ticket duplicates at most one ticket, and belongs to at most one incident.
CREATE UNIQUE INDEX "TicketLink_one_duplicate_key" ON "TicketLink"("fromTicketId") WHERE "type" = 'DUPLICATE_OF';
CREATE UNIQUE INDEX "TicketLink_one_cause_key" ON "TicketLink"("fromTicketId") WHERE "type" = 'CAUSED_BY';
CREATE INDEX "TicketLink_fromTicketId_idx" ON "TicketLink"("fromTicketId");
CREATE INDEX "TicketLink_toTicketId_type_idx" ON "TicketLink"("toTicketId", "type");
ALTER TABLE "TicketLink" ADD CONSTRAINT "TicketLink_fromTicketId_fkey" FOREIGN KEY ("fromTicketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketLink" ADD CONSTRAINT "TicketLink_toTicketId_fkey" FOREIGN KEY ("toTicketId") REFERENCES "Ticket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TicketLink" ADD CONSTRAINT "TicketLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Both ends' open pages refresh when a link appears or goes.
CREATE FUNCTION "TicketLinkLiveSignal"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
DECLARE
    row_data "TicketLink";
BEGIN
    IF TG_OP = 'DELETE' THEN row_data := OLD; ELSE row_data := NEW; END IF;
    PERFORM pg_notify('ticket_changed', row_data."fromTicketId"::text);
    PERFORM pg_notify('ticket_changed', row_data."toTicketId"::text);
    RETURN NULL;
END
$fn$;
CREATE TRIGGER "TicketLink_live_signal"
    AFTER INSERT OR DELETE ON "TicketLink"
    FOR EACH ROW EXECUTE FUNCTION "TicketLinkLiveSignal"();
